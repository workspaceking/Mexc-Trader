export type EventKind =
  | "TRANSITION"
  | "ORDER"
  | "BREAKER"
  | "KILL"
  | "ERROR"
  | "RECOVERY"
  | "INFO";

export interface EventRow {
  id: number;
  ts: string;
  kind: EventKind;
  from_state: string | null;
  to_state: string | null;
  trade_id: string | null;
  payload: Record<string, unknown>;
  message: string | null;
}
