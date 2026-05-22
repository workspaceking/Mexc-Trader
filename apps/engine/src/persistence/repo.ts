import { and, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "@mexc-trader/db";
import { schema } from "@mexc-trader/db";
import type {
  Config,
  EventKind,
  FsmState,
  HaltReason,
  Side,
  CloseReason,
} from "@mexc-trader/shared";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";

type ConfigRow = typeof schema.config.$inferSelect;
type EngineStateRow = typeof schema.engine_state.$inferSelect;
type TradeRow = typeof schema.trades.$inferSelect;
type BalanceSnapshotRow = typeof schema.balance_snapshots.$inferSelect;
type EventRow = typeof schema.events_log.$inferSelect;

export interface EngineStatePersisted {
  state_kind: FsmState["kind"];
  state_data: FsmState;
  halted_reason: HaltReason | null;
  active_trade_id: string | null;
  consecutive_losses: number;
  trades_today: number;
  realized_pnl_today_usdt: string;
  trading_day: string;
  cooldown_until_ms: number | null;
  peak_equity_usdt: string;
}

export class Repo {
  constructor(private readonly db: Db) {}

  async loadConfig(): Promise<Config> {
    const rows = await this.db.select().from(schema.config).where(eq(schema.config.id, "singleton"));
    const row = rows[0];
    if (!row) {
      const inserted = await this.db
        .insert(schema.config)
        .values({ id: "singleton" })
        .returning();
      return rowToConfig(inserted[0]!);
    }
    return rowToConfig(row);
  }

  async updateConfig(patch: Partial<Config>): Promise<Config> {
    const update: Partial<ConfigRow> = {};
    if (patch.tp_pct_of_margin !== undefined) update.tp_pct_of_margin = String(patch.tp_pct_of_margin);
    if (patch.sl_pct_of_margin !== undefined) update.sl_pct_of_margin = String(patch.sl_pct_of_margin);
    if (patch.leverage !== undefined) update.leverage = patch.leverage;
    if (patch.margin_fraction !== undefined) update.margin_fraction = String(patch.margin_fraction);
    if (patch.target_balance_usdt !== undefined)
      update.target_balance_usdt = String(patch.target_balance_usdt);
    if (patch.max_consecutive_losses !== undefined)
      update.max_consecutive_losses = patch.max_consecutive_losses;
    if (patch.daily_loss_cap_pct !== undefined)
      update.daily_loss_cap_pct = String(patch.daily_loss_cap_pct);
    if (patch.max_trades_per_day !== undefined) update.max_trades_per_day = patch.max_trades_per_day;
    if (patch.drawdown_halt_pct !== undefined)
      update.drawdown_halt_pct = String(patch.drawdown_halt_pct);
    if (patch.cooldown_seconds !== undefined) update.cooldown_seconds = patch.cooldown_seconds;
    if (patch.taker_fee_rate !== undefined) update.taker_fee_rate = String(patch.taker_fee_rate);
    if (patch.symbol !== undefined) update.symbol = patch.symbol;
    if (patch.paper_mode !== undefined) update.paper_mode = patch.paper_mode;
    update.updated_at = new Date();

    const rows = await this.db
      .update(schema.config)
      .set(update)
      .where(eq(schema.config.id, "singleton"))
      .returning();
    return rowToConfig(rows[0]!);
  }

  async loadEngineState(): Promise<EngineStatePersisted> {
    const rows = await this.db
      .select()
      .from(schema.engine_state)
      .where(eq(schema.engine_state.id, "singleton"));
    let row = rows[0];
    if (!row) {
      const inserted = await this.db
        .insert(schema.engine_state)
        .values({
          id: "singleton",
          state_kind: "IDLE",
          state_data: { kind: "IDLE" },
        })
        .returning();
      row = inserted[0]!;
    }
    return rowToEngineState(row);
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
  }): Promise<void> {
    const update: Partial<EngineStateRow> = {
      state_kind: args.state.kind,
      state_data: args.state,
      updated_at: new Date(),
    };
    if (args.haltedReason !== undefined) update.halted_reason = args.haltedReason;
    if (args.activeTradeId !== undefined) update.active_trade_id = args.activeTradeId;
    if (args.consecutiveLosses !== undefined) update.consecutive_losses = args.consecutiveLosses;
    if (args.tradesToday !== undefined) update.trades_today = args.tradesToday;
    if (args.realizedPnlTodayUsdt !== undefined)
      update.realized_pnl_today_usdt = args.realizedPnlTodayUsdt;
    if (args.tradingDay !== undefined) update.trading_day = args.tradingDay;
    if (args.cooldownUntilMs !== undefined)
      update.cooldown_until = args.cooldownUntilMs === null ? null : new Date(args.cooldownUntilMs);
    if (args.peakEquityUsdt !== undefined) update.peak_equity_usdt = args.peakEquityUsdt;
    await this.db
      .update(schema.engine_state)
      .set(update)
      .where(eq(schema.engine_state.id, "singleton"));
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
    const rows = await this.db
      .insert(schema.trades)
      .values({
        symbol: args.symbol,
        side: args.side,
        leverage: args.leverage,
        margin_usdt: args.marginUsdt,
        qty: args.qty,
        intended_entry_price: args.intendedEntryPrice,
        balance_before_usdt: args.balanceBeforeUsdt,
        entry_external_oid: args.entryExternalOid,
      })
      .returning({ id: schema.trades.id });
    return rows[0]!.id;
  }

  async updateTrade(id: string, patch: Partial<TradeRow>): Promise<void> {
    await this.db.update(schema.trades).set(patch).where(eq(schema.trades.id, id));
  }

  async getTrade(id: string): Promise<TradeRow | null> {
    const rows = await this.db.select().from(schema.trades).where(eq(schema.trades.id, id));
    return rows[0] ?? null;
  }

  async listTrades(limit: number, beforeId?: string | null): Promise<TradeRow[]> {
    const where = beforeId
      ? sql`${schema.trades.opened_at} < (SELECT opened_at FROM trades WHERE id = ${beforeId})`
      : sql`true`;
    return await this.db
      .select()
      .from(schema.trades)
      .where(where)
      .orderBy(desc(schema.trades.opened_at))
      .limit(limit);
  }

  async insertBalanceSnapshot(args: {
    equityUsdt: string;
    availableUsdt: string;
    unrealizedPnlUsdt: string;
    peakEquityUsdt: string;
    source: BalanceSnapshotRow["source"];
  }): Promise<void> {
    await this.db.insert(schema.balance_snapshots).values({
      equity_usdt: args.equityUsdt,
      available_usdt: args.availableUsdt,
      unrealized_pnl_usdt: args.unrealizedPnlUsdt,
      peak_equity_usdt: args.peakEquityUsdt,
      source: args.source,
    });
  }

  async listBalanceSnapshots(limit: number): Promise<BalanceSnapshotRow[]> {
    return await this.db
      .select()
      .from(schema.balance_snapshots)
      .orderBy(desc(schema.balance_snapshots.taken_at))
      .limit(limit);
  }

  async insertEvent(args: {
    kind: EventKind;
    fromState?: string | null;
    toState?: string | null;
    tradeId?: string | null;
    payload?: Record<string, unknown>;
    message?: string | null;
  }): Promise<void> {
    await this.db.insert(schema.events_log).values({
      kind: args.kind,
      from_state: args.fromState ?? null,
      to_state: args.toState ?? null,
      trade_id: args.tradeId ?? null,
      payload: args.payload ?? {},
      message: args.message ?? null,
    });
  }

  async listEvents(limit: number, kind?: EventKind): Promise<EventRow[]> {
    if (kind) {
      return await this.db
        .select()
        .from(schema.events_log)
        .where(eq(schema.events_log.kind, kind))
        .orderBy(desc(schema.events_log.ts))
        .limit(limit);
    }
    return await this.db
      .select()
      .from(schema.events_log)
      .orderBy(desc(schema.events_log.ts))
      .limit(limit);
  }
}

function rowToConfig(row: ConfigRow): Config {
  return {
    tp_pct_of_margin: Number(row.tp_pct_of_margin),
    sl_pct_of_margin: Number(row.sl_pct_of_margin),
    leverage: row.leverage,
    margin_fraction: Number(row.margin_fraction),
    target_balance_usdt: Number(row.target_balance_usdt),
    max_consecutive_losses: row.max_consecutive_losses,
    daily_loss_cap_pct: Number(row.daily_loss_cap_pct),
    max_trades_per_day: row.max_trades_per_day,
    drawdown_halt_pct: Number(row.drawdown_halt_pct),
    cooldown_seconds: row.cooldown_seconds,
    taker_fee_rate: Number(row.taker_fee_rate),
    symbol: row.symbol,
    paper_mode: row.paper_mode,
  };
}

function rowToEngineState(row: EngineStateRow): EngineStatePersisted {
  return {
    state_kind: row.state_kind as FsmState["kind"],
    state_data: row.state_data as FsmState,
    halted_reason: row.halted_reason as HaltReason | null,
    active_trade_id: row.active_trade_id,
    consecutive_losses: row.consecutive_losses,
    trades_today: row.trades_today,
    realized_pnl_today_usdt: row.realized_pnl_today_usdt,
    trading_day: typeof row.trading_day === "string" ? row.trading_day : String(row.trading_day),
    cooldown_until_ms: row.cooldown_until ? new Date(row.cooldown_until).getTime() : null,
    peak_equity_usdt: row.peak_equity_usdt,
  };
}

export type { TradeRow, BalanceSnapshotRow, EventRow };
