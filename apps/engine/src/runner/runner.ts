import { Decimal } from "decimal.js";
import { EventEmitter } from "node:events";
import type {
  Config,
  FsmEvent,
  FsmState,
  HaltReason,
  Side,
  CloseReason,
  CloseSide,
  TriggerInfo,
} from "@mexc-trader/shared";
import { reduce } from "../state-machine/reducer.js";
import type { Intent } from "../state-machine/intents.js";
import type { MexcClient, MexcStreamEvent } from "../mexc/client.js";
import { Repo } from "../persistence/repo.js";
import { computeTriggerPrices, liquidationSafetyOk } from "../sizing/price-conversion.js";
import { computeQuantity } from "../sizing/quantity.js";
import { computeSlippagePct } from "../sizing/slippage.js";
import { computePnl } from "../sizing/pnl.js";
import { evaluateBreakers, type BreakerSnapshot } from "../breakers/index.js";
import { externalOid } from "../util/oid.js";
import type { Logger } from "../util/logger.js";

export interface RunnerDeps {
  mexc: MexcClient;
  stream?: { on(event: "message", cb: (msg: MexcStreamEvent) => void): unknown; isConnected?: () => boolean };
  repo: Repo;
  log: Logger;
  config: Config;
  getNowMs?: () => number;
  getClockDriftMs?: () => number;
}

export interface Counters {
  consecutive_losses: number;
  trades_today: number;
  realized_pnl_today_usdt: string;
  trading_day: string;
  peak_equity_usdt: string;
  day_start_equity_usdt: string;
  cooldown_until_ms: number | null;
  last_balance_usdt: string;
  last_available_usdt: string;
  last_unrealized_usdt: string;
}

export class EngineRunner extends EventEmitter {
  private state: FsmState = { kind: "IDLE" };
  private counters: Counters;
  private queue: FsmEvent[] = [];
  private processing = false;
  private cooldownTimer: NodeJS.Timeout | null = null;
  private now: () => number;
  private getDrift: () => number;
  private feedLost = false;
  private monitorDrift = false;
  private lastTickMs: number | null = null;

  constructor(private readonly deps: RunnerDeps) {
    super();
    this.now = deps.getNowMs ?? (() => Date.now());
    this.getDrift = deps.getClockDriftMs ?? (() => 0);
    this.counters = {
      consecutive_losses: 0,
      trades_today: 0,
      realized_pnl_today_usdt: "0",
      trading_day: tradingDay(this.now()),
      peak_equity_usdt: "0",
      day_start_equity_usdt: "0",
      cooldown_until_ms: null,
      last_balance_usdt: "0",
      last_available_usdt: "0",
      last_unrealized_usdt: "0",
    };
    deps.stream?.on("message", (msg) => this.onStream(msg));
  }

  getState(): FsmState {
    return this.state;
  }
  getCounters(): Counters {
    return { ...this.counters };
  }
  setState(state: FsmState, counters?: Partial<Counters>): void {
    this.state = state;
    if (counters) this.counters = { ...this.counters, ...counters };
    if (state.kind === "COOLDOWN") this.startCooldownTimer(state.until);
  }
  getLastTickMs(): number | null {
    return this.lastTickMs;
  }
  isFeedLost(): boolean {
    return this.feedLost;
  }
  setFeedLost(v: boolean): void {
    this.feedLost = v;
  }
  setMonitorDrift(v: boolean): void {
    this.monitorDrift = v;
  }

  /**
   * External entry point. Returns a result describing whether the command was
   * accepted, and if not, why.
   */
  async dispatch(event: FsmEvent): Promise<{ accepted: boolean; reason?: string }> {
    if (event.type === "START_TRADE") {
      if (this.state.kind !== "IDLE") {
        return { accepted: false, reason: `state=${this.state.kind}` };
      }
      await this.refreshAccountAndPeak();
      const snap = await this.snapshotForBreakers();
      const r = evaluateBreakers(snap, this.deps.config, "PRE_SIZING");
      if (r.reason) {
        await this.deps.repo.insertEvent({
          kind: "BREAKER",
          message: `pre-sizing blocked: ${r.reason}`,
          payload: r.evaluated,
        });
        return { accepted: false, reason: r.reason };
      }
      if (r.blocking_cooldown) {
        return { accepted: false, reason: "COOLDOWN_ACTIVE" };
      }
    }
    this.queue.push(event);
    void this.drainQueue();
    return { accepted: true };
  }

  private async drainQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const ev = this.queue.shift()!;
        const prev = this.state;
        const { next, intents } = reduce(prev, ev);
        // If the reducer emitted a COOLDOWN placeholder (until=0), patch it
        // here with the real timestamp so the cooldown timer schedules properly.
        if (next.kind === "COOLDOWN" && next.until === 0) {
          const until =
            this.counters.cooldown_until_ms ??
            this.now() + this.deps.config.cooldown_seconds * 1000;
          this.counters.cooldown_until_ms = until;
          this.state = { kind: "COOLDOWN", until };
        } else {
          this.state = next;
        }
        if (this.state.kind === "COOLDOWN" && prev.kind !== "COOLDOWN") {
          this.startCooldownTimer(this.state.until);
        }
        for (const intent of intents) {
          try {
            await this.runIntent(intent, prev, next, ev);
          } catch (err) {
            this.deps.log.error({ err: String(err), intent: intent.kind }, "intent_failed");
            await this.deps.repo.insertEvent({
              kind: "ERROR",
              message: `intent ${intent.kind} failed: ${String(err)}`,
            });
            // For order-placement-style failures inside ARMING/CLOSING we already
            // signal the FSM. For everything else, halt to be safe.
            if (intent.kind !== "EMIT_EVENT" && intent.kind !== "PERSIST_STATE") {
              this.queue.unshift({ type: "BREAKER_TRIPPED", reason: "FATAL_ERROR" });
            }
          }
        }
        this.emit("state", this.state);
      }
    } finally {
      this.processing = false;
    }
  }

  private async runIntent(
    intent: Intent,
    prev: FsmState,
    next: FsmState,
    event: FsmEvent,
  ): Promise<void> {
    switch (intent.kind) {
      case "EMIT_EVENT":
        await this.deps.repo.insertEvent({
          kind: (intent.payload.kind as "INFO") ?? "INFO",
          fromState: prev.kind,
          toState: next.kind,
          message: intent.payload.message ?? null,
          payload: intent.payload.data ?? {},
        });
        return;

      case "PERSIST_STATE": {
        const toPersist = this.state; // patched COOLDOWN-until is already here
        await this.deps.repo.saveEngineState({
          state: toPersist,
          haltedReason:
            toPersist.kind === "HALTED" ? (toPersist as { reason: HaltReason }).reason : null,
          activeTradeId:
            "tradeId" in toPersist && typeof toPersist.tradeId === "string"
              ? toPersist.tradeId
              : null,
          consecutiveLosses: this.counters.consecutive_losses,
          tradesToday: this.counters.trades_today,
          realizedPnlTodayUsdt: this.counters.realized_pnl_today_usdt,
          tradingDay: this.counters.trading_day,
          cooldownUntilMs: this.counters.cooldown_until_ms,
          peakEquityUsdt: this.counters.peak_equity_usdt,
        });
        return;
      }

      case "SIZE_AND_ENTER":
        await this.sizeAndEnter(intent.side);
        return;

      case "ARM_TRIGGERS":
        await this.armTriggers(intent.tradeId, intent.side, intent.entryFill);
        return;

      case "FORCE_CLOSE":
        await this.forceClose(intent.tradeId, intent.side, intent.reason);
        return;

      case "CANCEL_TRIGGERS_AND_KILL":
        await this.cancelTriggersAndKill(intent.tradeId, intent.side, intent.tp, intent.sl);
        return;

      case "FINALIZE_TRADE":
        await this.finalizeTrade(intent.tradeId, intent.reason, intent.exitPrice, intent.feesUsdt);
        return;

      case "SCHEDULE_COOLDOWN_END":
        this.startCooldownTimer(intent.at);
        return;

      case "ABORT_PRE_FILL":
        await this.deps.mexc.cancelOrder({
          symbol: this.deps.config.symbol,
          orderId: intent.entryOrderId,
        });
        await this.deps.repo.updateTrade(intent.tradeId, {
          exit_reason: "ABORTED_PRE_FILL",
          closed_at: new Date(),
        });
        return;

      case "MARK_ABORTED":
        await this.deps.repo.updateTrade(intent.tradeId, {
          exit_reason: intent.reason,
          closed_at: new Date(),
        });
        return;

      default: {
        const _: never = intent;
        return;
      }
    }
  }

  // ---- intent implementations ----

  private async sizeAndEnter(side: Side): Promise<void> {
    const cfg = this.deps.config;
    const account = await this.deps.mexc.getAccount();
    const contract = await this.deps.mexc.getContractDetail(cfg.symbol);
    const markPrice = await this.bestPriceReference(cfg.symbol);

    const q = computeQuantity({
      balanceUsdt: account.available_usdt,
      marginFraction: cfg.margin_fraction,
      leverage: cfg.leverage,
      currentPrice: markPrice,
      contractSize: contract.contract_size,
      qtyStep: contract.qty_step,
      minQty: contract.min_qty,
    });
    if (!q.ok) {
      await this.queueInternal({ type: "SIZED_REJECTED", reason: q.reason ?? "UNKNOWN" });
      return;
    }

    // Liquidation sanity using the prospective SL trigger
    const triggers = computeTriggerPrices({
      entryFillPrice: markPrice,
      side,
      leverage: cfg.leverage,
      tpPctOfMargin: cfg.tp_pct_of_margin,
      slPctOfMargin: cfg.sl_pct_of_margin,
      takerFeeRate: cfg.taker_fee_rate,
      tickSize: contract.tick_size,
    });
    const safety = liquidationSafetyOk({
      entryPrice: markPrice,
      slTriggerPrice: triggers.slTriggerPrice,
      side,
      leverage: cfg.leverage,
      maintenanceMarginRate: 0.005,
      feeAndSlippageCushionPct: 0.25,
    });
    if (!safety.ok) {
      await this.queueInternal({ type: "SIZED_REJECTED", reason: safety.reason ?? "UNSAFE" });
      return;
    }

    await this.deps.mexc.setLeverage({
      symbol: cfg.symbol,
      leverage: cfg.leverage,
      openType: "ISOLATED",
      positionType: side === "LONG" ? 1 : 2,
    });

    const entryOid = externalOid("entry");
    const tradeId = await this.deps.repo.insertTrade({
      symbol: cfg.symbol,
      side,
      leverage: cfg.leverage,
      marginUsdt: q.marginUsdt,
      qty: q.qty,
      intendedEntryPrice: markPrice,
      balanceBeforeUsdt: account.equity_usdt,
      entryExternalOid: entryOid,
    });

    let ack;
    try {
      ack = await this.deps.mexc.placeMarketOrder({
        symbol: cfg.symbol,
        side,
        qty: q.qty,
        externalOid: entryOid,
      });
    } catch (err) {
      await this.queueInternal({ type: "ENTRY_REJECTED", reason: String(err) });
      return;
    }
    await this.deps.repo.updateTrade(tradeId, { entry_order_id: ack.order_id });
    await this.queueInternal({
      type: "SIZED_OK",
      tradeId,
      side,
      entryOrderId: ack.order_id,
    });

    // For paper/REST clients that fill synchronously, the position will already
    // be open by now. The stream / monitor will surface ENTRY_FILLED.
    const filled = await this.deps.mexc.getOrder(ack.order_id);
    if (filled.state === "FILLED" && filled.avg_fill_price) {
      await this.queueInternal({
        type: "ENTRY_FILLED",
        fill: {
          orderId: filled.order_id,
          fillPrice: filled.avg_fill_price,
          qty: filled.filled_qty,
          feesUsdt: filled.fees_usdt,
        },
      });
    }
  }

  private async armTriggers(
    tradeId: string,
    side: Side,
    entryFill: { fillPrice: string; qty: string; feesUsdt: string },
  ): Promise<void> {
    const cfg = this.deps.config;
    const contract = await this.deps.mexc.getContractDetail(cfg.symbol);
    const triggers = computeTriggerPrices({
      entryFillPrice: entryFill.fillPrice,
      side,
      leverage: cfg.leverage,
      tpPctOfMargin: cfg.tp_pct_of_margin,
      slPctOfMargin: cfg.sl_pct_of_margin,
      takerFeeRate: cfg.taker_fee_rate,
      tickSize: contract.tick_size,
    });
    const trade = await this.deps.repo.getTrade(tradeId);
    const slippage = trade?.intended_entry_price
      ? computeSlippagePct({
          intendedPrice: trade.intended_entry_price,
          actualPrice: entryFill.fillPrice,
          side,
          leverage: cfg.leverage,
        })
      : null;
    await this.deps.repo.updateTrade(tradeId, {
      actual_entry_price: entryFill.fillPrice,
      tp_trigger_price: triggers.tpTriggerPrice,
      sl_trigger_price: triggers.slTriggerPrice,
      slippage_pct: slippage,
      armed_at: new Date(),
    });

    const closeSide: CloseSide = side === "LONG" ? "CLOSE_LONG" : "CLOSE_SHORT";
    let slAck: { order_id: string } | null = null;
    try {
      // SL first — it is sacred.
      slAck = await this.deps.mexc.placeTriggerOrder({
        symbol: cfg.symbol,
        side: closeSide,
        triggerPrice: triggers.slTriggerPrice,
        triggerType: "SL",
        qty: entryFill.qty,
        externalOid: externalOid("sl"),
        reduceOnly: true,
      });
      await this.deps.repo.updateTrade(tradeId, { sl_order_id: slAck.order_id });
    } catch (err) {
      await this.queueInternal({ type: "ARMING_FAILED", err: String(err) });
      return;
    }

    let tpAck: { order_id: string };
    try {
      tpAck = await this.deps.mexc.placeTriggerOrder({
        symbol: cfg.symbol,
        side: closeSide,
        triggerPrice: triggers.tpTriggerPrice,
        triggerType: "TP",
        qty: entryFill.qty,
        externalOid: externalOid("tp"),
        reduceOnly: true,
      });
      await this.deps.repo.updateTrade(tradeId, { tp_order_id: tpAck.order_id });
    } catch (err) {
      // TP failure is NOT sacred — log and continue. SL is in place.
      await this.deps.repo.insertEvent({
        kind: "ERROR",
        message: `TP placement failed; SL is active; continuing: ${String(err)}`,
        tradeId,
      });
      tpAck = { order_id: "" };
    }

    await this.queueInternal({
      type: "ARMED",
      tp: { orderId: tpAck.order_id, triggerPrice: triggers.tpTriggerPrice },
      sl: { orderId: slAck.order_id, triggerPrice: triggers.slTriggerPrice },
    });
  }

  private async forceClose(tradeId: string, side: Side, reason: CloseReason): Promise<void> {
    const cfg = this.deps.config;
    const pos = await this.deps.mexc.getPosition(cfg.symbol);
    if (!pos) {
      await this.queueInternal({ type: "CLOSE_CONFIRMED" });
      return;
    }
    const closeSide: CloseSide = side === "LONG" ? "CLOSE_LONG" : "CLOSE_SHORT";
    try {
      await this.deps.mexc.closePositionMarket({
        symbol: cfg.symbol,
        qty: pos.qty,
        side: closeSide,
        externalOid: externalOid("fc"),
      });
    } catch (err) {
      this.deps.log.error({ err: String(err), tradeId }, "force_close_failed");
    }
    const after = await this.deps.mexc.getPosition(cfg.symbol);
    if (!after) {
      // Compute PnL from current mark
      const trade = await this.deps.repo.getTrade(tradeId);
      if (trade) {
        await this.finalizeTrade(tradeId, reason, pos.mark_price, "0");
      }
      await this.queueInternal({ type: "CLOSE_CONFIRMED" });
    }
  }

  private async cancelTriggersAndKill(
    tradeId: string,
    side: Side,
    tp: TriggerInfo,
    sl: TriggerInfo,
  ): Promise<void> {
    const cfg = this.deps.config;
    if (tp.orderId) {
      try {
        await this.deps.mexc.cancelOrder({ symbol: cfg.symbol, orderId: tp.orderId });
      } catch {
        /* ignore — already filled or canceled */
      }
    }
    if (sl.orderId) {
      try {
        await this.deps.mexc.cancelOrder({ symbol: cfg.symbol, orderId: sl.orderId });
      } catch {
        /* ignore */
      }
    }
    await this.forceClose(tradeId, side, "KILL");
  }

  private async finalizeTrade(
    tradeId: string,
    reason: CloseReason,
    exitPrice: string,
    feesUsdt: string,
  ): Promise<void> {
    const trade = await this.deps.repo.getTrade(tradeId);
    if (!trade) return;
    const contract = await this.deps.mexc.getContractDetail(trade.symbol);
    const totalFees = new Decimal(trade.fees_usdt ?? "0").plus(feesUsdt).toFixed(8);
    const pnl = computePnl({
      side: trade.side as Side,
      entryPrice: trade.actual_entry_price ?? trade.intended_entry_price ?? "0",
      exitPrice,
      qty: trade.qty,
      contractSize: contract.contract_size,
      feesUsdt: totalFees,
      marginUsdt: trade.margin_usdt,
    });
    const account = await this.deps.mexc.getAccount();
    await this.deps.repo.updateTrade(tradeId, {
      exit_price: exitPrice,
      exit_reason: reason,
      gross_pnl_usdt: pnl.grossPnlUsdt,
      fees_usdt: pnl.feesUsdt,
      net_pnl_usdt: pnl.netPnlUsdt,
      pnl_pct_of_margin: pnl.pnlPctOfMargin,
      balance_after_usdt: account.equity_usdt,
      closed_at: new Date(),
    });
    await this.deps.repo.insertBalanceSnapshot({
      equityUsdt: account.equity_usdt,
      availableUsdt: account.available_usdt,
      unrealizedPnlUsdt: "0",
      peakEquityUsdt: Decimal.max(this.counters.peak_equity_usdt, account.equity_usdt).toFixed(8),
      source: "TRADE_CLOSE",
    });

    // Update counters
    const isLoss = new Decimal(pnl.netPnlUsdt).lt(0);
    const isWin = new Decimal(pnl.netPnlUsdt).gt(0);
    this.counters.consecutive_losses =
      reason === "KILL" || reason === "FORCE_CLOSE_ARMING_FAIL"
        ? this.counters.consecutive_losses + 1
        : isLoss
          ? this.counters.consecutive_losses + 1
          : isWin
            ? 0
            : this.counters.consecutive_losses;
    this.counters.trades_today += 1;
    this.counters.realized_pnl_today_usdt = new Decimal(this.counters.realized_pnl_today_usdt)
      .plus(pnl.netPnlUsdt)
      .toFixed(8);
    this.counters.peak_equity_usdt = Decimal.max(
      this.counters.peak_equity_usdt,
      account.equity_usdt,
    ).toFixed(8);
    this.counters.last_balance_usdt = account.equity_usdt;
    this.counters.last_available_usdt = account.available_usdt;
    this.counters.cooldown_until_ms = this.now() + this.deps.config.cooldown_seconds * 1000;

    // Evaluate ON_CLOSE breakers
    const snap = await this.snapshotForBreakers();
    const r = evaluateBreakers(snap, this.deps.config, "ON_CLOSE");
    if (r.reason) {
      await this.queueInternal({ type: "BREAKER_TRIPPED", reason: r.reason });
      return;
    }

    await this.queueInternal({ type: "CLOSE_CONFIRMED" });
  }

  private startCooldownTimer(until: number): void {
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    const delay = Math.max(0, until - this.now());
    this.cooldownTimer = setTimeout(() => {
      void this.dispatch({ type: "COOLDOWN_ELAPSED" });
    }, delay);
  }

  private async refreshAccountAndPeak(): Promise<void> {
    const account = await this.deps.mexc.getAccount();
    if (this.counters.peak_equity_usdt === "0") {
      this.counters.peak_equity_usdt = account.equity_usdt;
    }
    this.counters.peak_equity_usdt = Decimal.max(
      this.counters.peak_equity_usdt,
      account.equity_usdt,
    ).toFixed(8);
    this.counters.last_balance_usdt = account.equity_usdt;
    this.counters.last_available_usdt = account.available_usdt;
    this.counters.last_unrealized_usdt = account.unrealized_pnl_usdt;
    const day = tradingDay(this.now());
    if (day !== this.counters.trading_day) {
      this.counters.trading_day = day;
      this.counters.trades_today = 0;
      this.counters.realized_pnl_today_usdt = "0";
      this.counters.day_start_equity_usdt = account.equity_usdt;
    } else if (this.counters.day_start_equity_usdt === "0") {
      this.counters.day_start_equity_usdt = account.equity_usdt;
    }
  }

  async snapshotForBreakers(): Promise<BreakerSnapshot> {
    return {
      consecutive_losses: this.counters.consecutive_losses,
      trades_today: this.counters.trades_today,
      realized_pnl_today_usdt: this.counters.realized_pnl_today_usdt,
      day_start_equity_usdt: this.counters.day_start_equity_usdt,
      current_equity_usdt: this.counters.last_balance_usdt,
      peak_equity_usdt: this.counters.peak_equity_usdt,
      cooldown_until_ms: this.counters.cooldown_until_ms,
      now_ms: this.now(),
      clock_drift_ms: this.getDrift(),
      feed_lost: this.feedLost,
      monitor_drift: this.monitorDrift,
    };
  }

  private async bestPriceReference(symbol: string): Promise<string> {
    const pos = await this.deps.mexc.getPosition(symbol);
    if (pos?.mark_price && pos.mark_price !== "0") return pos.mark_price;
    const ticker = await this.deps.mexc.getTicker(symbol);
    return ticker.mark_price;
  }

  private async queueInternal(ev: FsmEvent): Promise<void> {
    this.queue.push(ev);
    void this.drainQueue();
  }

  private onStream(msg: MexcStreamEvent): void {
    this.lastTickMs = this.now();
    if (msg.type === "order") {
      const o = msg.order;
      // Detect entry fill
      if (
        this.state.kind === "ENTERING" &&
        o.order_id === this.state.entryOrderId &&
        o.state === "FILLED" &&
        o.avg_fill_price
      ) {
        void this.dispatch({
          type: "ENTRY_FILLED",
          fill: {
            orderId: o.order_id,
            fillPrice: o.avg_fill_price,
            qty: o.filled_qty,
            feesUsdt: o.fees_usdt,
          },
        });
        return;
      }
      // Detect TP/SL fill while IN_POSITION
      if (this.state.kind === "IN_POSITION" && o.state === "FILLED" && o.reduce_only) {
        const reason: CloseReason = o.trigger_type === "TP" ? "TP" : "SL";
        void this.dispatch({
          type: "EXIT_DETECTED",
          reason,
          exitPrice: o.avg_fill_price ?? o.trigger_price ?? "0",
          feesUsdt: o.fees_usdt,
        });
        return;
      }
    }
    if (msg.type === "position" && msg.position === null && this.state.kind === "IN_POSITION") {
      // Position vanished but no order fill seen — recover via REST
      void this.dispatch({ type: "EXIT_DETECTED", reason: "SL", exitPrice: "0", feesUsdt: "0" });
    }
    this.emit("stream", msg);
  }
}

function tradingDay(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}
