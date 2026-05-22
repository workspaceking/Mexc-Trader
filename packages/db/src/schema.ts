import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const config = pgTable("config", {
  id: text("id").primaryKey().default("singleton"),
  tp_pct_of_margin: numeric("tp_pct_of_margin", { precision: 6, scale: 4 }).notNull().default("0.0800"),
  sl_pct_of_margin: numeric("sl_pct_of_margin", { precision: 6, scale: 4 }).notNull().default("0.0300"),
  leverage: integer("leverage").notNull().default(10),
  margin_fraction: numeric("margin_fraction", { precision: 4, scale: 3 }).notNull().default("1.000"),
  target_balance_usdt: numeric("target_balance_usdt", { precision: 18, scale: 8 }).notNull().default("45000"),
  max_consecutive_losses: integer("max_consecutive_losses").notNull().default(4),
  daily_loss_cap_pct: numeric("daily_loss_cap_pct", { precision: 5, scale: 4 }).notNull().default("0.1000"),
  max_trades_per_day: integer("max_trades_per_day").notNull().default(10),
  drawdown_halt_pct: numeric("drawdown_halt_pct", { precision: 5, scale: 4 }).notNull().default("0.2500"),
  cooldown_seconds: integer("cooldown_seconds").notNull().default(60),
  taker_fee_rate: numeric("taker_fee_rate", { precision: 6, scale: 5 }).notNull().default("0.00050"),
  symbol: text("symbol").notNull().default("BTC_USDT"),
  paper_mode: boolean("paper_mode").notNull().default(false),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const trades = pgTable(
  "trades",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    symbol: text("symbol").notNull(),
    side: text("side", { enum: ["LONG", "SHORT"] }).notNull(),
    leverage: integer("leverage").notNull(),
    margin_usdt: numeric("margin_usdt", { precision: 18, scale: 8 }).notNull(),
    qty: numeric("qty", { precision: 28, scale: 10 }).notNull(),
    intended_entry_price: numeric("intended_entry_price", { precision: 18, scale: 8 }),
    actual_entry_price: numeric("actual_entry_price", { precision: 18, scale: 8 }),
    tp_trigger_price: numeric("tp_trigger_price", { precision: 18, scale: 8 }),
    sl_trigger_price: numeric("sl_trigger_price", { precision: 18, scale: 8 }),
    exit_price: numeric("exit_price", { precision: 18, scale: 8 }),
    exit_reason: text("exit_reason", {
      enum: [
        "TP",
        "SL",
        "KILL",
        "FORCE_CLOSE_ARMING_FAIL",
        "RECOVERY_FORCE_CLOSE",
        "ABORTED_PRE_FILL",
        "ABORTED_NO_FILL",
      ],
    }),
    gross_pnl_usdt: numeric("gross_pnl_usdt", { precision: 18, scale: 8 }),
    fees_usdt: numeric("fees_usdt", { precision: 18, scale: 8 }),
    net_pnl_usdt: numeric("net_pnl_usdt", { precision: 18, scale: 8 }),
    pnl_pct_of_margin: numeric("pnl_pct_of_margin", { precision: 8, scale: 5 }),
    slippage_pct: numeric("slippage_pct", { precision: 8, scale: 5 }),
    balance_before_usdt: numeric("balance_before_usdt", { precision: 18, scale: 8 }).notNull(),
    balance_after_usdt: numeric("balance_after_usdt", { precision: 18, scale: 8 }),
    entry_order_id: text("entry_order_id"),
    tp_order_id: text("tp_order_id"),
    sl_order_id: text("sl_order_id"),
    exit_order_id: text("exit_order_id"),
    entry_external_oid: text("entry_external_oid").notNull(),
    opened_at: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
    armed_at: timestamp("armed_at", { withTimezone: true }),
    closed_at: timestamp("closed_at", { withTimezone: true }),
    notes: text("notes"),
  },
  (t) => ({
    opened_at_idx: index("trades_opened_at_idx").on(t.opened_at.desc()),
    closed_at_idx: index("trades_closed_at_idx").on(t.closed_at.desc()),
  }),
);

export const balance_snapshots = pgTable(
  "balance_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taken_at: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    equity_usdt: numeric("equity_usdt", { precision: 18, scale: 8 }).notNull(),
    available_usdt: numeric("available_usdt", { precision: 18, scale: 8 }).notNull(),
    unrealized_pnl_usdt: numeric("unrealized_pnl_usdt", { precision: 18, scale: 8 }).notNull().default("0"),
    peak_equity_usdt: numeric("peak_equity_usdt", { precision: 18, scale: 8 }).notNull(),
    source: text("source", { enum: ["TICK", "TRADE_CLOSE", "BOOT", "RECOVERY"] }).notNull(),
  },
  (t) => ({
    taken_at_idx: index("balance_snapshots_taken_at_idx").on(t.taken_at.desc()),
  }),
);

export const engine_state = pgTable("engine_state", {
  id: text("id").primaryKey().default("singleton"),
  state_kind: text("state_kind").notNull().default("IDLE"),
  state_data: jsonb("state_data").notNull().default(sql`'{}'::jsonb`),
  halted_reason: text("halted_reason"),
  active_trade_id: uuid("active_trade_id"),
  consecutive_losses: integer("consecutive_losses").notNull().default(0),
  trades_today: integer("trades_today").notNull().default(0),
  realized_pnl_today_usdt: numeric("realized_pnl_today_usdt", { precision: 18, scale: 8 }).notNull().default("0"),
  trading_day: date("trading_day").notNull().defaultNow(),
  cooldown_until: timestamp("cooldown_until", { withTimezone: true }),
  peak_equity_usdt: numeric("peak_equity_usdt", { precision: 18, scale: 8 }).notNull().default("0"),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const events_log = pgTable(
  "events_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    ts: timestamp("ts", { withTimezone: true }).notNull().defaultNow(),
    kind: text("kind", {
      enum: ["TRANSITION", "ORDER", "BREAKER", "KILL", "ERROR", "RECOVERY", "INFO"],
    }).notNull(),
    from_state: text("from_state"),
    to_state: text("to_state"),
    trade_id: uuid("trade_id"),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    message: text("message"),
  },
  (t) => ({
    ts_idx: index("events_log_ts_idx").on(t.ts.desc()),
    kind_ts_idx: index("events_log_kind_ts_idx").on(t.kind, t.ts.desc()),
    trade_idx: index("events_log_trade_idx").on(t.trade_id),
  }),
);
