import { Decimal } from "decimal.js";
import type { Config, FsmState, Side, CloseSide } from "@mexc-trader/shared";
import { computeTriggerPrices } from "../sizing/price-conversion.js";
import type { MexcClient } from "../mexc/client.js";
import type { Repo, EngineStatePersisted } from "../persistence/repo.js";
import { externalOid } from "../util/oid.js";
import type { Logger } from "../util/logger.js";
import { computePnl } from "../sizing/pnl.js";

export interface ReconcileResult {
  state: FsmState;
  events: { kind: string; message: string }[];
}

/**
 * Boot-time reconciliation (spec §7 recovery). Reads persisted state, consults
 * MEXC truth, and resolves to a definite FsmState. May force-close and HALT if
 * the SL invariant cannot be restored.
 */
export async function reconcile(args: {
  persisted: EngineStatePersisted;
  config: Config;
  mexc: MexcClient;
  repo: Repo;
  log: Logger;
}): Promise<ReconcileResult> {
  const { persisted, config, mexc, repo, log } = args;
  const events: ReconcileResult["events"] = [];
  const symbol = config.symbol;

  if (persisted.state_kind === "HALTED") {
    return { state: persisted.state_data, events: [{ kind: "RECOVERY", message: "halted on boot" }] };
  }

  const livePos = await mexc.getPosition(symbol);
  const liveOrders = await mexc.listOpenOrders(symbol);
  const activeTradeId = persisted.active_trade_id;

  switch (persisted.state_kind) {
    case "IDLE":
    case "COOLDOWN": {
      if (livePos) {
        return {
          state: { kind: "HALTED", reason: "UNEXPECTED_POSITION_ON_BOOT", activeTradeId: null },
          events: [{ kind: "RECOVERY", message: "unexpected live position on boot" }],
        };
      }
      return { state: persisted.state_data, events: [{ kind: "RECOVERY", message: "resumed" }] };
    }

    case "SIZING":
    case "ENTERING": {
      if (livePos && activeTradeId) {
        // entered but crashed before recording fill
        const trade = await repo.getTrade(activeTradeId);
        if (trade) {
          await repo.updateTrade(activeTradeId, {
            actual_entry_price: livePos.entry_price,
            armed_at: new Date(),
          });
          // try to arm now
          return await tryArmFromRecovery({
            trade: { ...trade, actual_entry_price: livePos.entry_price },
            pos: livePos,
            config,
            mexc,
            repo,
            log,
            existingOrders: liveOrders,
            events,
          });
        }
      }
      // No live position: cancel any leftover entry order and abort the trade
      if (activeTradeId) {
        const trade = await repo.getTrade(activeTradeId);
        if (trade?.entry_order_id) {
          try {
            await mexc.cancelOrder({ symbol, orderId: trade.entry_order_id });
          } catch {
            /* may already be closed */
          }
        }
        await repo.updateTrade(activeTradeId, {
          exit_reason: "ABORTED_NO_FILL",
          closed_at: new Date(),
        });
      }
      return {
        state: { kind: "IDLE" },
        events: [{ kind: "RECOVERY", message: "aborted unsettled entry" }],
      };
    }

    case "ARMING": {
      if (!livePos || !activeTradeId) {
        // closed during outage
        if (activeTradeId) await finalizeOutageClose(activeTradeId, livePos, config, mexc, repo);
        return {
          state: { kind: "HALTED", reason: "CLOSED_DURING_OUTAGE", activeTradeId },
          events: [{ kind: "RECOVERY", message: "ARMING but no live position" }],
        };
      }
      const trade = await repo.getTrade(activeTradeId);
      if (!trade) {
        return {
          state: { kind: "HALTED", reason: "FATAL_ERROR", activeTradeId },
          events: [{ kind: "RECOVERY", message: "active trade row missing" }],
        };
      }
      return await tryArmFromRecovery({
        trade,
        pos: livePos,
        config,
        mexc,
        repo,
        log,
        existingOrders: liveOrders,
        events,
      });
    }

    case "IN_POSITION": {
      if (!livePos || !activeTradeId) {
        if (activeTradeId) await finalizeOutageClose(activeTradeId, livePos, config, mexc, repo);
        return {
          state: { kind: "HALTED", reason: "CLOSED_DURING_OUTAGE", activeTradeId },
          events: [{ kind: "RECOVERY", message: "IN_POSITION but no live position" }],
        };
      }
      const trade = await repo.getTrade(activeTradeId);
      if (!trade || !trade.sl_trigger_price) {
        return {
          state: { kind: "HALTED", reason: "FATAL_ERROR", activeTradeId },
          events: [{ kind: "RECOVERY", message: "IN_POSITION but trade row incomplete" }],
        };
      }
      return await tryArmFromRecovery({
        trade,
        pos: livePos,
        config,
        mexc,
        repo,
        log,
        existingOrders: liveOrders,
        events,
      });
    }

    case "CLOSING": {
      if (livePos && activeTradeId) {
        // retry the close
        const closeSide: CloseSide = (livePos.side === "LONG" ? "CLOSE_LONG" : "CLOSE_SHORT") as CloseSide;
        try {
          await mexc.closePositionMarket({
            symbol,
            qty: livePos.qty,
            side: closeSide,
            externalOid: externalOid("rfc"),
          });
        } catch (err) {
          log.error({ err: String(err) }, "recovery_force_close_failed");
        }
      }
      if (activeTradeId) {
        await repo.updateTrade(activeTradeId, {
          exit_reason: "RECOVERY_FORCE_CLOSE",
          closed_at: new Date(),
        });
      }
      return {
        state: { kind: "HALTED", reason: "CLOSED_DURING_OUTAGE", activeTradeId },
        events: [{ kind: "RECOVERY", message: "finished CLOSING during outage" }],
      };
    }

    default:
      return {
        state: { kind: "HALTED", reason: "FATAL_ERROR", activeTradeId: null },
        events: [{ kind: "RECOVERY", message: `unknown state_kind ${persisted.state_kind}` }],
      };
  }
}

async function tryArmFromRecovery(args: {
  trade: Awaited<ReturnType<Repo["getTrade"]>>;
  pos: NonNullable<Awaited<ReturnType<MexcClient["getPosition"]>>>;
  config: Config;
  mexc: MexcClient;
  repo: Repo;
  log: Logger;
  existingOrders: Awaited<ReturnType<MexcClient["listOpenOrders"]>>;
  events: ReconcileResult["events"];
}): Promise<ReconcileResult> {
  const { trade, pos, config, mexc, repo, log, existingOrders, events } = args;
  if (!trade) {
    return {
      state: { kind: "HALTED", reason: "FATAL_ERROR", activeTradeId: null },
      events: [...events, { kind: "RECOVERY", message: "no trade row" }],
    };
  }
  const side = trade.side as Side;
  const contract = await mexc.getContractDetail(config.symbol);
  const triggers = computeTriggerPrices({
    entryFillPrice: trade.actual_entry_price ?? pos.entry_price,
    side,
    leverage: config.leverage,
    tpPctOfMargin: config.tp_pct_of_margin,
    slPctOfMargin: config.sl_pct_of_margin,
    takerFeeRate: config.taker_fee_rate,
    tickSize: contract.tick_size,
  });

  const slPresent = existingOrders.find(
    (o) => o.reduce_only && o.trigger_type === "SL" && o.state === "NEW",
  );
  const tpPresent = existingOrders.find(
    (o) => o.reduce_only && o.trigger_type === "TP" && o.state === "NEW",
  );

  const closeSide: CloseSide = side === "LONG" ? "CLOSE_LONG" : "CLOSE_SHORT";
  let slOrderId = slPresent?.order_id ?? trade.sl_order_id;
  let slTrigger = slPresent?.trigger_price ?? trade.sl_trigger_price ?? triggers.slTriggerPrice;

  if (!slPresent) {
    try {
      const ack = await mexc.placeTriggerOrder({
        symbol: config.symbol,
        side: closeSide,
        triggerPrice: triggers.slTriggerPrice,
        triggerType: "SL",
        qty: pos.qty,
        externalOid: externalOid("rsl"),
        reduceOnly: true,
      });
      slOrderId = ack.order_id;
      slTrigger = triggers.slTriggerPrice;
      await repo.updateTrade(trade.id, { sl_order_id: ack.order_id, sl_trigger_price: triggers.slTriggerPrice });
      events.push({ kind: "RECOVERY", message: "re-armed SL" });
    } catch (err) {
      log.error({ err: String(err) }, "recovery_sl_arm_failed");
      try {
        await mexc.closePositionMarket({
          symbol: config.symbol,
          qty: pos.qty,
          side: closeSide,
          externalOid: externalOid("rfc"),
        });
      } catch (closeErr) {
        log.error({ err: String(closeErr) }, "recovery_force_close_failed");
      }
      await repo.updateTrade(trade.id, {
        exit_reason: "FORCE_CLOSE_ARMING_FAIL",
        closed_at: new Date(),
      });
      return {
        state: { kind: "HALTED", reason: "ARMING_FAIL", activeTradeId: trade.id },
        events: [...events, { kind: "RECOVERY", message: "force-closed: could not re-arm SL" }],
      };
    }
  }

  let tpOrderId = tpPresent?.order_id ?? trade.tp_order_id ?? "";
  let tpTrigger = tpPresent?.trigger_price ?? trade.tp_trigger_price ?? triggers.tpTriggerPrice;
  if (!tpPresent) {
    try {
      const ack = await mexc.placeTriggerOrder({
        symbol: config.symbol,
        side: closeSide,
        triggerPrice: triggers.tpTriggerPrice,
        triggerType: "TP",
        qty: pos.qty,
        externalOid: externalOid("rtp"),
        reduceOnly: true,
      });
      tpOrderId = ack.order_id;
      tpTrigger = triggers.tpTriggerPrice;
      await repo.updateTrade(trade.id, { tp_order_id: ack.order_id, tp_trigger_price: triggers.tpTriggerPrice });
      events.push({ kind: "RECOVERY", message: "re-armed TP" });
    } catch (err) {
      // TP failure is non-fatal — SL is in place
      log.warn({ err: String(err) }, "recovery_tp_arm_failed_non_fatal");
    }
  }

  return {
    state: {
      kind: "IN_POSITION",
      tradeId: trade.id,
      side,
      entryFill: {
        orderId: trade.entry_order_id ?? "",
        fillPrice: trade.actual_entry_price ?? pos.entry_price,
        qty: pos.qty,
        feesUsdt: trade.fees_usdt ?? "0",
      },
      tp: { orderId: tpOrderId, triggerPrice: tpTrigger },
      sl: { orderId: slOrderId ?? "", triggerPrice: slTrigger },
    },
    events: [...events, { kind: "RECOVERY", message: "IN_POSITION restored" }],
  };
}

async function finalizeOutageClose(
  tradeId: string,
  livePos: Awaited<ReturnType<MexcClient["getPosition"]>>,
  config: Config,
  mexc: MexcClient,
  repo: Repo,
): Promise<void> {
  const trade = await repo.getTrade(tradeId);
  if (!trade) return;
  const account = await mexc.getAccount();
  const contract = await mexc.getContractDetail(config.symbol);
  const exitPrice = livePos?.mark_price ?? trade.actual_entry_price ?? "0";
  const pnl = computePnl({
    side: trade.side as Side,
    entryPrice: trade.actual_entry_price ?? "0",
    exitPrice,
    qty: trade.qty,
    contractSize: contract.contract_size,
    feesUsdt: trade.fees_usdt ?? "0",
    marginUsdt: trade.margin_usdt,
  });
  await repo.updateTrade(tradeId, {
    exit_reason: "RECOVERY_FORCE_CLOSE",
    exit_price: exitPrice,
    gross_pnl_usdt: pnl.grossPnlUsdt,
    net_pnl_usdt: pnl.netPnlUsdt,
    pnl_pct_of_margin: pnl.pnlPctOfMargin,
    balance_after_usdt: account.equity_usdt,
    closed_at: new Date(),
  });
}
