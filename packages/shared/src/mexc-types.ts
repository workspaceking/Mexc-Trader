import type { Side } from "./fsm.js";

export interface AccountSnapshot {
  equity_usdt: string;
  available_usdt: string;
  unrealized_pnl_usdt: string;
}

export interface ContractDetail {
  symbol: string;
  contract_size: string;
  tick_size: string;
  qty_step: string;
  min_qty: string;
  max_leverage: number;
  taker_fee_rate: string;
  maker_fee_rate: string;
}

export interface OrderAck {
  order_id: string;
  external_oid: string;
}

export type CloseSide = "CLOSE_LONG" | "CLOSE_SHORT";
export type TriggerType = "TP" | "SL";

export interface OrderSnapshot {
  order_id: string;
  external_oid: string;
  symbol: string;
  state: "NEW" | "FILLED" | "PARTIAL" | "CANCELED" | "REJECTED" | "TRIGGERED";
  side: Side | CloseSide;
  type: "MARKET" | "LIMIT" | "TRIGGER";
  trigger_type?: TriggerType;
  trigger_price?: string;
  reduce_only: boolean;
  qty: string;
  filled_qty: string;
  avg_fill_price: string | null;
  fees_usdt: string;
  created_at: number;
  updated_at: number;
}

export interface PositionSnapshot {
  symbol: string;
  side: Side;
  qty: string;
  entry_price: string;
  mark_price: string;
  leverage: number;
  margin_usdt: string;
  liq_price: string;
  unrealized_pnl_usdt: string;
}
