/**
 * In-memory integration harness: a stub Repo that lives in plain JS maps so
 * integration tests can drive the runner without a real Postgres.
 *
 * Only the Repo methods that the runner actually uses are implemented.
 */
import type {
  Config,
  FsmState,
  EventKind,
  CloseReason,
  Side,
  HaltReason,
} from "@mexc-trader/shared";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";
import { randomUUID } from "node:crypto";
import type { Repo } from "../../src/persistence/repo.js";

export interface StubTradeRow {
  id: string;
  symbol: string;
  side: Side;
  leverage: number;
  margin_usdt: string;
  qty: string;
  intended_entry_price: string | null;
  actual_entry_price: string | null;
  tp_trigger_price: string | null;
  sl_trigger_price: string | null;
  exit_price: string | null;
  exit_reason: CloseReason | null;
  gross_pnl_usdt: string | null;
  fees_usdt: string | null;
  net_pnl_usdt: string | null;
  pnl_pct_of_margin: string | null;
  slippage_pct: string | null;
  balance_before_usdt: string;
  balance_after_usdt: string | null;
  entry_order_id: string | null;
  tp_order_id: string | null;
  sl_order_id: string | null;
  exit_order_id: string | null;
  entry_external_oid: string;
  opened_at: Date;
  armed_at: Date | null;
  closed_at: Date | null;
  notes: string | null;
}

export interface StubEventRow {
  id: number;
  ts: Date;
  kind: EventKind;
  from_state: string | null;
  to_state: string | null;
  trade_id: string | null;
  payload: Record<string, unknown>;
  message: string | null;
}

export class StubRepo {
  config: Config = { ...DEFAULT_CONFIG };
  state: {
    state: FsmState;
    state_kind: FsmState["kind"];
    halted_reason: HaltReason | null;
    active_trade_id: string | null;
    consecutive_losses: number;
    trades_today: number;
    realized_pnl_today_usdt: string;
    trading_day: string;
    cooldown_until_ms: number | null;
    peak_equity_usdt: string;
  } = {
    state: { kind: "IDLE" },
    state_kind: "IDLE",
    halted_reason: null,
    active_trade_id: null,
    consecutive_losses: 0,
    trades_today: 0,
    realized_pnl_today_usdt: "0",
    trading_day: new Date().toISOString().slice(0, 10),
    cooldown_until_ms: null,
    peak_equity_usdt: "0",
  };
  trades: StubTradeRow[] = [];
  events: StubEventRow[] = [];
  balances: Array<{ equity: string; available: string; peak: string; source: string; at: Date }> = [];

  // ---- Repo surface ----
  async loadConfig() {
    return this.config;
  }
  async updateConfig(patch: Partial<Config>) {
    this.config = { ...this.config, ...patch };
    return this.config;
  }
  async loadEngineState() {
    return {
      state_kind: this.state.state_kind,
      state_data: this.state.state,
      halted_reason: this.state.halted_reason,
      active_trade_id: this.state.active_trade_id,
      consecutive_losses: this.state.consecutive_losses,
      trades_today: this.state.trades_today,
      realized_pnl_today_usdt: this.state.realized_pnl_today_usdt,
      trading_day: this.state.trading_day,
      cooldown_until_ms: this.state.cooldown_until_ms,
      peak_equity_usdt: this.state.peak_equity_usdt,
    };
  }
  async saveEngineState(args: {
    state: FsmState;
    haltedReason?: HaltReason | null;
    activeTradeId?: string | null;
    consecutiveLosses?: number;
    tradesToday?: number;
    realizedPnlTodayUsdt?: string;
    tradingDay?: string;
    cooldownUntilMs?: number | null;
    peakEquityUsdt?: string;
  }) {
    this.state.state = args.state;
    this.state.state_kind = args.state.kind;
    if (args.haltedReason !== undefined) this.state.halted_reason = args.haltedReason;
    if (args.activeTradeId !== undefined) this.state.active_trade_id = args.activeTradeId;
    if (args.consecutiveLosses !== undefined) this.state.consecutive_losses = args.consecutiveLosses;
    if (args.tradesToday !== undefined) this.state.trades_today = args.tradesToday;
    if (args.realizedPnlTodayUsdt !== undefined)
      this.state.realized_pnl_today_usdt = args.realizedPnlTodayUsdt;
    if (args.tradingDay !== undefined) this.state.trading_day = args.tradingDay;
    if (args.cooldownUntilMs !== undefined) this.state.cooldown_until_ms = args.cooldownUntilMs;
    if (args.peakEquityUsdt !== undefined) this.state.peak_equity_usdt = args.peakEquityUsdt;
  }
  async insertTrade(args: {
    symbol: string;
    side: Side;
    leverage: number;
    marginUsdt: string;
    qty: string;
    intendedEntryPrice: string;
    balanceBeforeUsdt: string;
    entryExternalOid: string;
  }): Promise<string> {
    const id = randomUUID();
    this.trades.push({
      id,
      symbol: args.symbol,
      side: args.side,
      leverage: args.leverage,
      margin_usdt: args.marginUsdt,
      qty: args.qty,
      intended_entry_price: args.intendedEntryPrice,
      actual_entry_price: null,
      tp_trigger_price: null,
      sl_trigger_price: null,
      exit_price: null,
      exit_reason: null,
      gross_pnl_usdt: null,
      fees_usdt: null,
      net_pnl_usdt: null,
      pnl_pct_of_margin: null,
      slippage_pct: null,
      balance_before_usdt: args.balanceBeforeUsdt,
      balance_after_usdt: null,
      entry_order_id: null,
      tp_order_id: null,
      sl_order_id: null,
      exit_order_id: null,
      entry_external_oid: args.entryExternalOid,
      opened_at: new Date(),
      armed_at: null,
      closed_at: null,
      notes: null,
    });
    return id;
  }
  async updateTrade(id: string, patch: Partial<StubTradeRow>) {
    const t = this.trades.find((x) => x.id === id);
    if (!t) return;
    Object.assign(t, patch);
  }
  async getTrade(id: string) {
    return this.trades.find((x) => x.id === id) ?? null;
  }
  async listTrades(limit: number, _beforeId?: string | null) {
    return this.trades.slice(-limit).reverse();
  }
  async insertBalanceSnapshot(args: {
    equityUsdt: string;
    availableUsdt: string;
    unrealizedPnlUsdt: string;
    peakEquityUsdt: string;
    source: "TICK" | "TRADE_CLOSE" | "BOOT" | "RECOVERY";
  }) {
    this.balances.push({
      equity: args.equityUsdt,
      available: args.availableUsdt,
      peak: args.peakEquityUsdt,
      source: args.source,
      at: new Date(),
    });
  }
  async listBalanceSnapshots(limit: number) {
    return this.balances.slice(-limit).reverse() as any[];
  }
  async insertEvent(args: {
    kind: EventKind;
    fromState?: string | null;
    toState?: string | null;
    tradeId?: string | null;
    payload?: Record<string, unknown>;
    message?: string | null;
  }) {
    this.events.push({
      id: this.events.length + 1,
      ts: new Date(),
      kind: args.kind,
      from_state: args.fromState ?? null,
      to_state: args.toState ?? null,
      trade_id: args.tradeId ?? null,
      payload: args.payload ?? {},
      message: args.message ?? null,
    });
  }
  async listEvents(limit: number, kind?: EventKind) {
    const filtered = kind ? this.events.filter((e) => e.kind === kind) : this.events;
    return filtered.slice(-limit).reverse() as any[];
  }
}

// The StubRepo duck-types Repo
export function asRepo(stub: StubRepo): Repo {
  return stub as unknown as Repo;
}

export function silentLogger() {
  // pino-flavored shape; the runner only calls .error/.warn/.info
  const noop = () => undefined;
  return {
    error: noop,
    warn: noop,
    info: noop,
    debug: noop,
    trace: noop,
    fatal: noop,
    child: () => silentLogger(),
  } as any;
}

export async function flush(ms = 30): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
