import type { CloseReason, FsmState, HaltReason, Side, TriggerInfo, FillInfo } from "@mexc-trader/shared";

export type Intent =
  | { kind: "SIZE_AND_ENTER"; side: Side }
  | { kind: "ARM_TRIGGERS"; tradeId: string; side: Side; entryFill: FillInfo }
  | { kind: "FORCE_CLOSE"; tradeId: string; side: Side; reason: CloseReason }
  | { kind: "CANCEL_TRIGGERS_AND_KILL"; tradeId: string; side: Side; tp: TriggerInfo; sl: TriggerInfo }
  | { kind: "FINALIZE_TRADE"; tradeId: string; reason: CloseReason; exitPrice: string; feesUsdt: string }
  | { kind: "SCHEDULE_COOLDOWN_END"; at: number }
  | { kind: "EMIT_EVENT"; payload: { kind: string; message?: string; data?: Record<string, unknown> } }
  | { kind: "PERSIST_STATE"; next: FsmState; haltReason?: HaltReason }
  | { kind: "ABORT_PRE_FILL"; tradeId: string; entryOrderId: string }
  | { kind: "MARK_ABORTED"; tradeId: string; reason: CloseReason };
