CREATE TABLE IF NOT EXISTS "balance_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL,
	"equity_usdt" numeric(18, 8) NOT NULL,
	"available_usdt" numeric(18, 8) NOT NULL,
	"unrealized_pnl_usdt" numeric(18, 8) DEFAULT '0' NOT NULL,
	"peak_equity_usdt" numeric(18, 8) NOT NULL,
	"source" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "config" (
	"id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	"tp_pct_of_margin" numeric(6, 4) DEFAULT '0.0800' NOT NULL,
	"sl_pct_of_margin" numeric(6, 4) DEFAULT '0.0300' NOT NULL,
	"leverage" integer DEFAULT 10 NOT NULL,
	"margin_fraction" numeric(4, 3) DEFAULT '1.000' NOT NULL,
	"target_balance_usdt" numeric(18, 8) DEFAULT '45000' NOT NULL,
	"max_consecutive_losses" integer DEFAULT 4 NOT NULL,
	"daily_loss_cap_pct" numeric(5, 4) DEFAULT '0.1000' NOT NULL,
	"max_trades_per_day" integer DEFAULT 10 NOT NULL,
	"drawdown_halt_pct" numeric(5, 4) DEFAULT '0.2500' NOT NULL,
	"cooldown_seconds" integer DEFAULT 60 NOT NULL,
	"taker_fee_rate" numeric(6, 5) DEFAULT '0.00050' NOT NULL,
	"symbol" text DEFAULT 'BTC_USDT' NOT NULL,
	"paper_mode" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "engine_state" (
	"id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
	"state_kind" text DEFAULT 'IDLE' NOT NULL,
	"state_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"halted_reason" text,
	"active_trade_id" uuid,
	"consecutive_losses" integer DEFAULT 0 NOT NULL,
	"trades_today" integer DEFAULT 0 NOT NULL,
	"realized_pnl_today_usdt" numeric(18, 8) DEFAULT '0' NOT NULL,
	"trading_day" date DEFAULT now() NOT NULL,
	"cooldown_until" timestamp with time zone,
	"peak_equity_usdt" numeric(18, 8) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "events_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ts" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"from_state" text,
	"to_state" text,
	"trade_id" uuid,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"message" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"side" text NOT NULL,
	"leverage" integer NOT NULL,
	"margin_usdt" numeric(18, 8) NOT NULL,
	"qty" numeric(28, 10) NOT NULL,
	"intended_entry_price" numeric(18, 8),
	"actual_entry_price" numeric(18, 8),
	"tp_trigger_price" numeric(18, 8),
	"sl_trigger_price" numeric(18, 8),
	"exit_price" numeric(18, 8),
	"exit_reason" text,
	"gross_pnl_usdt" numeric(18, 8),
	"fees_usdt" numeric(18, 8),
	"net_pnl_usdt" numeric(18, 8),
	"pnl_pct_of_margin" numeric(8, 5),
	"slippage_pct" numeric(8, 5),
	"balance_before_usdt" numeric(18, 8) NOT NULL,
	"balance_after_usdt" numeric(18, 8),
	"entry_order_id" text,
	"tp_order_id" text,
	"sl_order_id" text,
	"exit_order_id" text,
	"entry_external_oid" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"armed_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"notes" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "balance_snapshots_taken_at_idx" ON "balance_snapshots" USING btree ("taken_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_log_ts_idx" ON "events_log" USING btree ("ts" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_log_kind_ts_idx" ON "events_log" USING btree ("kind","ts" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_log_trade_idx" ON "events_log" USING btree ("trade_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trades_opened_at_idx" ON "trades" USING btree ("opened_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trades_closed_at_idx" ON "trades" USING btree ("closed_at" DESC NULLS LAST);