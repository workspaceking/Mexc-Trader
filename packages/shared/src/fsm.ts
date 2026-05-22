export const FSM_STATES = [
  "IDLE",
  "SIZING",
  "ENTERING",
  "ARMING",
  "IN_POSITION",
  "CLOSING",
  "COOLDOWN",
  "HALTED",
] as const;

export type FsmStateKind = (typeof FSM_STATES)[number];

export type Side = "LONG" | "SHORT";

export type HaltReason =
  | "KILL"
  | "MAX_CONSECUTIVE_LOSSES"
  | "DAILY_LOSS_CAP"
  | "MAX_TRADES_PER_DAY"
  | "DRAWDOWN_FROM_PEAK"
  | "TARGET_REACHED"
  | "ARMING_FAIL"
  | "UNEXPECTED_POSITION_ON_BOOT"
  | "CLOSED_DURING_OUTAGE"
  | "MONITOR_DRIFT"
  | "CLOCK_DRIFT"
  | "OPERATOR_PAUSED"
  | "FATAL_ERROR";

export type CloseReason =
  | "TP"
  | "SL"
  | "KILL"
  | "FORCE_CLOSE_ARMING_FAIL"
  | "RECOVERY_FORCE_CLOSE"
  | "ABORTED_PRE_FILL"
  | "ABORTED_NO_FILL";

export interface FillInfo {
  orderId: string;
  fillPrice: string;
  qty: string;
  feesUsdt: string;
}

export interface TriggerInfo {
  orderId: string;
  triggerPrice: string;
}

export type FsmState =
  | { kind: "IDLE" }
  | { kind: "SIZING"; side: Side }
  | { kind: "ENTERING"; tradeId: string; side: Side; entryOrderId: string }
  | { kind: "ARMING"; tradeId: string; side: Side; entryFill: FillInfo }
  | {
      kind: "IN_POSITION";
      tradeId: string;
      side: Side;
      entryFill: FillInfo;
      tp: TriggerInfo;
      sl: TriggerInfo;
    }
  | { kind: "CLOSING"; tradeId: string; side: Side; reason: CloseReason }
  | { kind: "COOLDOWN"; until: number }
  | { kind: "HALTED"; reason: HaltReason; activeTradeId: string | null };

export type FsmEvent =
  | { type: "START_TRADE"; side: Side }
  | { type: "SIZED_OK"; tradeId: string; side: Side; entryOrderId: string }
  | { type: "SIZED_REJECTED"; reason: string }
  | { type: "ENTRY_FILLED"; fill: FillInfo }
  | { type: "ENTRY_REJECTED"; reason: string }
  | { type: "ARMED"; tp: TriggerInfo; sl: TriggerInfo }
  | { type: "ARMING_FAILED"; err: string }
  | { type: "EXIT_DETECTED"; reason: CloseReason; exitPrice: string; feesUsdt: string }
  | { type: "CLOSE_CONFIRMED" }
  | { type: "COOLDOWN_ELAPSED" }
  | { type: "BREAKER_TRIPPED"; reason: HaltReason }
  | { type: "KILL" }
  | { type: "RESET_HALT" }
  | { type: "RECOVERY_LOAD"; state: FsmState };
