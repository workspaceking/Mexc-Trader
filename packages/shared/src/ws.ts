import type { EventRow } from "./events.js";
import type { FsmState, HaltReason } from "./fsm.js";

export interface BreakerStatus {
  consecutive_losses: { value: number; limit: number; tripped: boolean };
  daily_loss_pct: { value: number; limit: number; tripped: boolean };
  trades_today: { value: number; limit: number; tripped: boolean };
  drawdown_from_peak_pct: { value: number; limit: number; tripped: boolean };
  target_reached: { value: number; target: number; tripped: boolean };
  cooldown_active: { until: number | null; tripped: boolean };
}

export interface StateSnapshot {
  state: FsmState;
  halted_reason: HaltReason | null;
  active_trade_id: string | null;
  consecutive_losses: number;
  trades_today: number;
  realized_pnl_today_usdt: string;
  trading_day: string;
  cooldown_until: string | null;
  peak_equity_usdt: string;
  equity_usdt: string;
  available_usdt: string;
  unrealized_pnl_usdt: string;
}

export interface TickPayload {
  mark_price: string;
  unrealized_pnl_usdt: string;
  equity_usdt: string;
  available_usdt: string;
  pnl_pct_of_margin: string;
}

export type WsServerMessage =
  | { type: "state"; payload: StateSnapshot }
  | { type: "tick"; payload: TickPayload }
  | { type: "event"; payload: EventRow }
  | { type: "breaker_status"; payload: BreakerStatus }
  | { type: "error"; payload: { message: string } };
