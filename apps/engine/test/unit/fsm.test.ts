import { describe, expect, it } from "vitest";
import { reduce } from "../../src/state-machine/reducer.js";
import type { FsmState } from "@mexc-trader/shared";

const idle: FsmState = { kind: "IDLE" };

describe("FSM reducer — allowed transitions", () => {
  it("IDLE + START_TRADE → SIZING with SIZE_AND_ENTER intent", () => {
    const r = reduce(idle, { type: "START_TRADE", side: "LONG" });
    expect(r.next.kind).toBe("SIZING");
    expect(r.intents.some((i) => i.kind === "SIZE_AND_ENTER")).toBe(true);
    expect(r.intents.some((i) => i.kind === "PERSIST_STATE")).toBe(true);
  });

  it("SIZING + SIZED_OK → ENTERING", () => {
    const r = reduce(
      { kind: "SIZING", side: "LONG" },
      { type: "SIZED_OK", tradeId: "t1", side: "LONG", entryOrderId: "o1" },
    );
    expect(r.next.kind).toBe("ENTERING");
  });

  it("ENTERING + ENTRY_FILLED → ARMING + ARM_TRIGGERS intent", () => {
    const r = reduce(
      { kind: "ENTERING", tradeId: "t1", side: "LONG", entryOrderId: "o1" },
      {
        type: "ENTRY_FILLED",
        fill: { orderId: "o1", fillPrice: "100", qty: "10", feesUsdt: "0.5" },
      },
    );
    expect(r.next.kind).toBe("ARMING");
    expect(r.intents.some((i) => i.kind === "ARM_TRIGGERS")).toBe(true);
  });

  it("ARMING + ARMED → IN_POSITION", () => {
    const r = reduce(
      {
        kind: "ARMING",
        tradeId: "t1",
        side: "LONG",
        entryFill: { orderId: "o1", fillPrice: "100", qty: "10", feesUsdt: "0.5" },
      },
      {
        type: "ARMED",
        tp: { orderId: "tp1", triggerPrice: "100.8" },
        sl: { orderId: "sl1", triggerPrice: "99.7" },
      },
    );
    expect(r.next.kind).toBe("IN_POSITION");
  });

  it("ARMING + ARMING_FAILED → CLOSING(FORCE_CLOSE_ARMING_FAIL) with FORCE_CLOSE intent", () => {
    const r = reduce(
      {
        kind: "ARMING",
        tradeId: "t1",
        side: "LONG",
        entryFill: { orderId: "o1", fillPrice: "100", qty: "10", feesUsdt: "0.5" },
      },
      { type: "ARMING_FAILED", err: "sl rejected" },
    );
    expect(r.next.kind).toBe("CLOSING");
    expect((r.next as { reason: string }).reason).toBe("FORCE_CLOSE_ARMING_FAIL");
    expect(r.intents.some((i) => i.kind === "FORCE_CLOSE")).toBe(true);
  });

  it("CLOSING(FORCE_CLOSE_ARMING_FAIL) + CLOSE_CONFIRMED → HALTED(ARMING_FAIL)", () => {
    const r = reduce(
      { kind: "CLOSING", tradeId: "t1", side: "LONG", reason: "FORCE_CLOSE_ARMING_FAIL" },
      { type: "CLOSE_CONFIRMED" },
    );
    expect(r.next.kind).toBe("HALTED");
    expect((r.next as { reason: string }).reason).toBe("ARMING_FAIL");
  });

  it("IN_POSITION + EXIT_DETECTED(TP) → CLOSING with FINALIZE_TRADE intent", () => {
    const r = reduce(
      {
        kind: "IN_POSITION",
        tradeId: "t1",
        side: "LONG",
        entryFill: { orderId: "o1", fillPrice: "100", qty: "10", feesUsdt: "0.5" },
        tp: { orderId: "tp1", triggerPrice: "100.8" },
        sl: { orderId: "sl1", triggerPrice: "99.7" },
      },
      { type: "EXIT_DETECTED", reason: "TP", exitPrice: "100.8", feesUsdt: "0.5" },
    );
    expect(r.next.kind).toBe("CLOSING");
    expect(r.intents.some((i) => i.kind === "FINALIZE_TRADE")).toBe(true);
  });

  it("CLOSING(TP) + CLOSE_CONFIRMED → COOLDOWN", () => {
    const r = reduce(
      { kind: "CLOSING", tradeId: "t1", side: "LONG", reason: "TP" },
      { type: "CLOSE_CONFIRMED" },
    );
    expect(r.next.kind).toBe("COOLDOWN");
  });

  it("COOLDOWN + COOLDOWN_ELAPSED → IDLE", () => {
    const r = reduce({ kind: "COOLDOWN", until: 0 }, { type: "COOLDOWN_ELAPSED" });
    expect(r.next.kind).toBe("IDLE");
  });
});

describe("FSM reducer — KILL and HALT", () => {
  it("KILL from IN_POSITION → CLOSING(KILL) with CANCEL_TRIGGERS_AND_KILL intent", () => {
    const r = reduce(
      {
        kind: "IN_POSITION",
        tradeId: "t1",
        side: "LONG",
        entryFill: { orderId: "o1", fillPrice: "100", qty: "10", feesUsdt: "0.5" },
        tp: { orderId: "tp1", triggerPrice: "100.8" },
        sl: { orderId: "sl1", triggerPrice: "99.7" },
      },
      { type: "KILL" },
    );
    expect(r.next.kind).toBe("CLOSING");
    expect((r.next as { reason: string }).reason).toBe("KILL");
    expect(r.intents.some((i) => i.kind === "CANCEL_TRIGGERS_AND_KILL")).toBe(true);
  });

  it("KILL from IDLE → HALTED(KILL)", () => {
    const r = reduce(idle, { type: "KILL" });
    expect(r.next.kind).toBe("HALTED");
    expect((r.next as { reason: string }).reason).toBe("KILL");
  });

  it("BREAKER_TRIPPED from any state → HALTED with that reason", () => {
    const r = reduce(idle, { type: "BREAKER_TRIPPED", reason: "DAILY_LOSS_CAP" });
    expect(r.next.kind).toBe("HALTED");
    expect((r.next as { reason: string }).reason).toBe("DAILY_LOSS_CAP");
  });

  it("HALTED + RESET_HALT → IDLE", () => {
    const r = reduce(
      { kind: "HALTED", reason: "DAILY_LOSS_CAP", activeTradeId: null },
      { type: "RESET_HALT" },
    );
    expect(r.next.kind).toBe("IDLE");
  });

  it("HALTED ignores START_TRADE", () => {
    const r = reduce(
      { kind: "HALTED", reason: "DAILY_LOSS_CAP", activeTradeId: null },
      { type: "START_TRADE", side: "LONG" },
    );
    expect(r.next.kind).toBe("HALTED");
  });
});

describe("FSM reducer — RECOVERY_LOAD installs state", () => {
  it("loads provided state without traversing transitions", () => {
    const target: FsmState = {
      kind: "IN_POSITION",
      tradeId: "t1",
      side: "LONG",
      entryFill: { orderId: "o1", fillPrice: "100", qty: "10", feesUsdt: "0.5" },
      tp: { orderId: "tp1", triggerPrice: "100.8" },
      sl: { orderId: "sl1", triggerPrice: "99.7" },
    };
    const r = reduce(idle, { type: "RECOVERY_LOAD", state: target });
    expect(r.next).toEqual(target);
  });
});
