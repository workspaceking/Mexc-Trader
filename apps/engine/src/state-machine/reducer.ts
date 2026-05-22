import type { FsmEvent, FsmState, HaltReason } from "@mexc-trader/shared";
import type { Intent } from "./intents.js";

export interface ReduceResult {
  next: FsmState;
  intents: Intent[];
}

/**
 * Pure FSM reducer (no I/O). Allowed transitions:
 *
 *   IDLE → SIZING → ENTERING → ARMING → IN_POSITION → CLOSING → COOLDOWN → IDLE
 *   any → HALTED (on breaker/kill/error)
 *   ARMING (on SL placement fail) → CLOSING → HALTED
 *   HALTED → IDLE (only via RESET_HALT)
 *
 * Events that do not match the current state are ignored with an INFO intent —
 * the runner logs and continues. Recovery uses a special RECOVERY_LOAD event
 * to install a state without traversing transitions.
 */
export function reduce(state: FsmState, event: FsmEvent): ReduceResult {
  // Universal events
  if (event.type === "RECOVERY_LOAD") {
    return {
      next: event.state,
      intents: [{ kind: "EMIT_EVENT", payload: { kind: "RECOVERY", message: `loaded ${event.state.kind}` } }],
    };
  }
  if (event.type === "BREAKER_TRIPPED") {
    return halt(state, event.reason);
  }
  if (event.type === "KILL") {
    if (state.kind === "IN_POSITION") {
      return {
        next: { kind: "CLOSING", tradeId: state.tradeId, side: state.side, reason: "KILL" },
        intents: [
          {
            kind: "CANCEL_TRIGGERS_AND_KILL",
            tradeId: state.tradeId,
            side: state.side,
            tp: state.tp,
            sl: state.sl,
          },
          { kind: "EMIT_EVENT", payload: { kind: "KILL", message: "kill from IN_POSITION" } },
          { kind: "PERSIST_STATE", next: { kind: "CLOSING", tradeId: state.tradeId, side: state.side, reason: "KILL" } },
        ],
      };
    }
    if (state.kind === "ARMING") {
      return {
        next: { kind: "CLOSING", tradeId: state.tradeId, side: state.side, reason: "KILL" },
        intents: [
          { kind: "FORCE_CLOSE", tradeId: state.tradeId, side: state.side, reason: "KILL" },
          { kind: "EMIT_EVENT", payload: { kind: "KILL", message: "kill from ARMING" } },
          { kind: "PERSIST_STATE", next: { kind: "CLOSING", tradeId: state.tradeId, side: state.side, reason: "KILL" } },
        ],
      };
    }
    if (state.kind === "ENTERING" || state.kind === "CLOSING") {
      return halt(state, "KILL");
    }
    return halt(state, "KILL");
  }

  switch (state.kind) {
    case "IDLE":
      if (event.type === "START_TRADE") {
        return {
          next: { kind: "SIZING", side: event.side },
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: `IDLE→SIZING ${event.side}` } },
            { kind: "PERSIST_STATE", next: { kind: "SIZING", side: event.side } },
            { kind: "SIZE_AND_ENTER", side: event.side },
          ],
        };
      }
      return ignore(state, event);

    case "SIZING":
      if (event.type === "SIZED_OK") {
        const next: FsmState = {
          kind: "ENTERING",
          tradeId: event.tradeId,
          side: event.side,
          entryOrderId: event.entryOrderId,
        };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: "SIZING→ENTERING" } },
            { kind: "PERSIST_STATE", next },
          ],
        };
      }
      if (event.type === "SIZED_REJECTED") {
        return haltWithReason(state, "FATAL_ERROR", `sizing rejected: ${event.reason}`);
      }
      return ignore(state, event);

    case "ENTERING":
      if (event.type === "ENTRY_FILLED") {
        const next: FsmState = {
          kind: "ARMING",
          tradeId: state.tradeId,
          side: state.side,
          entryFill: event.fill,
        };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: "ENTERING→ARMING" } },
            { kind: "PERSIST_STATE", next },
            { kind: "ARM_TRIGGERS", tradeId: state.tradeId, side: state.side, entryFill: event.fill },
          ],
        };
      }
      if (event.type === "ENTRY_REJECTED") {
        return haltWithReason(state, "FATAL_ERROR", `entry rejected: ${event.reason}`);
      }
      return ignore(state, event);

    case "ARMING":
      if (event.type === "ARMED") {
        const next: FsmState = {
          kind: "IN_POSITION",
          tradeId: state.tradeId,
          side: state.side,
          entryFill: state.entryFill,
          tp: event.tp,
          sl: event.sl,
        };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: "ARMING→IN_POSITION" } },
            { kind: "PERSIST_STATE", next },
          ],
        };
      }
      if (event.type === "ARMING_FAILED") {
        const next: FsmState = {
          kind: "CLOSING",
          tradeId: state.tradeId,
          side: state.side,
          reason: "FORCE_CLOSE_ARMING_FAIL",
        };
        return {
          next,
          intents: [
            {
              kind: "EMIT_EVENT",
              payload: { kind: "ERROR", message: `arming failed: ${event.err}` },
            },
            { kind: "PERSIST_STATE", next },
            {
              kind: "FORCE_CLOSE",
              tradeId: state.tradeId,
              side: state.side,
              reason: "FORCE_CLOSE_ARMING_FAIL",
            },
          ],
        };
      }
      return ignore(state, event);

    case "IN_POSITION":
      if (event.type === "EXIT_DETECTED") {
        const next: FsmState = {
          kind: "CLOSING",
          tradeId: state.tradeId,
          side: state.side,
          reason: event.reason,
        };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: `IN_POSITION→CLOSING ${event.reason}` } },
            { kind: "PERSIST_STATE", next },
            {
              kind: "FINALIZE_TRADE",
              tradeId: state.tradeId,
              reason: event.reason,
              exitPrice: event.exitPrice,
              feesUsdt: event.feesUsdt,
            },
          ],
        };
      }
      return ignore(state, event);

    case "CLOSING":
      if (event.type === "CLOSE_CONFIRMED") {
        if (state.reason === "KILL" || state.reason === "FORCE_CLOSE_ARMING_FAIL") {
          const reason: HaltReason = state.reason === "KILL" ? "KILL" : "ARMING_FAIL";
          return halt(state, reason);
        }
        // Normal TP/SL close → COOLDOWN (cooldown duration set by runner)
        const until = 0; // placeholder; runner sets the real value via SCHEDULE_COOLDOWN_END
        const next: FsmState = { kind: "COOLDOWN", until };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: "CLOSING→COOLDOWN" } },
            { kind: "PERSIST_STATE", next },
          ],
        };
      }
      return ignore(state, event);

    case "COOLDOWN":
      if (event.type === "COOLDOWN_ELAPSED") {
        const next: FsmState = { kind: "IDLE" };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: "COOLDOWN→IDLE" } },
            { kind: "PERSIST_STATE", next },
          ],
        };
      }
      return ignore(state, event);

    case "HALTED":
      if (event.type === "RESET_HALT") {
        const next: FsmState = { kind: "IDLE" };
        return {
          next,
          intents: [
            { kind: "EMIT_EVENT", payload: { kind: "TRANSITION", message: "HALTED→IDLE (operator reset)" } },
            { kind: "PERSIST_STATE", next },
          ],
        };
      }
      return ignore(state, event);

    default: {
      const _exhaustive: never = state;
      throw new Error(`unreachable state: ${JSON.stringify(_exhaustive)}`);
    }
  }
}

function halt(state: FsmState, reason: HaltReason): ReduceResult {
  const activeTradeId =
    "tradeId" in state && typeof state.tradeId === "string" ? state.tradeId : null;
  const next: FsmState = { kind: "HALTED", reason, activeTradeId };
  return {
    next,
    intents: [
      { kind: "EMIT_EVENT", payload: { kind: "BREAKER", message: `HALTED ${reason}` } },
      { kind: "PERSIST_STATE", next, haltReason: reason },
    ],
  };
}

function haltWithReason(state: FsmState, reason: HaltReason, message: string): ReduceResult {
  const r = halt(state, reason);
  r.intents.unshift({ kind: "EMIT_EVENT", payload: { kind: "ERROR", message } });
  return r;
}

function ignore(state: FsmState, event: FsmEvent): ReduceResult {
  return {
    next: state,
    intents: [
      {
        kind: "EMIT_EVENT",
        payload: { kind: "INFO", message: `ignored event ${event.type} in state ${state.kind}` },
      },
    ],
  };
}
