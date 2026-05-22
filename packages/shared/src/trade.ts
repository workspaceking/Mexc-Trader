import type { CloseReason, Side } from "./fsm.js";

export type TradeStatus =
  | "OPEN"
  | "CLOSED_WIN"
  | "CLOSED_LOSS"
  | "CLOSED_KILL"
  | "ABORTED"
  | "ERROR";

export interface TradeRow {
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
  opened_at: string;
  armed_at: string | null;
  closed_at: string | null;
  notes: string | null;
}

export interface BalanceSnapshotRow {
  id: number;
  taken_at: string;
  equity_usdt: string;
  available_usdt: string;
  unrealized_pnl_usdt: string;
  peak_equity_usdt: string;
  source: "TICK" | "TRADE_CLOSE" | "BOOT" | "RECOVERY";
}
