import { describe, expect, it } from "vitest";
import { evaluateBreakers, type BreakerSnapshot } from "../../src/breakers/index.js";
import { DEFAULT_CONFIG } from "@mexc-trader/shared";

const baseSnapshot: BreakerSnapshot = {
  consecutive_losses: 0,
  trades_today: 0,
  realized_pnl_today_usdt: "0",
  day_start_equity_usdt: "1000",
  current_equity_usdt: "1000",
  peak_equity_usdt: "1000",
  cooldown_until_ms: null,
  now_ms: 1_000_000,
  clock_drift_ms: 0,
  feed_lost: false,
  monitor_drift: false,
};

describe("evaluateBreakers — spec §9.1", () => {
  it("clean snapshot returns no halt reason at PRE_SIZING", () => {
    const r = evaluateBreakers(baseSnapshot, DEFAULT_CONFIG, "PRE_SIZING");
    expect(r.reason).toBeNull();
    expect(r.blocking_cooldown).toBe(false);
  });

  it("MAX_CONSECUTIVE_LOSSES trips at threshold", () => {
    const r = evaluateBreakers(
      { ...baseSnapshot, consecutive_losses: 4 },
      DEFAULT_CONFIG,
      "ON_CLOSE",
    );
    expect(r.reason).toBe("MAX_CONSECUTIVE_LOSSES");
  });

  it("DAILY_LOSS_CAP trips when realized loss ≥ 10% of day-start equity", () => {
    const r = evaluateBreakers(
      {
        ...baseSnapshot,
        realized_pnl_today_usdt: "-100",
        day_start_equity_usdt: "1000",
      },
      DEFAULT_CONFIG,
      "ON_CLOSE",
    );
    expect(r.reason).toBe("DAILY_LOSS_CAP");
  });

  it("MAX_TRADES_PER_DAY trips only at PRE_SIZING (you can finish the in-flight trade)", () => {
    const r1 = evaluateBreakers(
      { ...baseSnapshot, trades_today: 10 },
      DEFAULT_CONFIG,
      "PRE_SIZING",
    );
    expect(r1.reason).toBe("MAX_TRADES_PER_DAY");
    const r2 = evaluateBreakers(
      { ...baseSnapshot, trades_today: 10 },
      DEFAULT_CONFIG,
      "ON_TICK",
    );
    expect(r2.reason).toBeNull();
  });

  it("DRAWDOWN_FROM_PEAK trips at 25% drawdown", () => {
    const r = evaluateBreakers(
      { ...baseSnapshot, peak_equity_usdt: "1000", current_equity_usdt: "750" },
      DEFAULT_CONFIG,
      "ON_TICK",
    );
    expect(r.reason).toBe("DRAWDOWN_FROM_PEAK");
  });

  it("TARGET_REACHED supersedes everything", () => {
    const r = evaluateBreakers(
      {
        ...baseSnapshot,
        current_equity_usdt: "45000",
        peak_equity_usdt: "45000",
      },
      DEFAULT_CONFIG,
      "ON_CLOSE",
    );
    expect(r.reason).toBe("TARGET_REACHED");
  });

  it("CLOCK_DRIFT trips at PRE_SIZING (not ON_TICK to avoid spurious halts mid-position)", () => {
    const r1 = evaluateBreakers(
      { ...baseSnapshot, clock_drift_ms: 2000 },
      DEFAULT_CONFIG,
      "PRE_SIZING",
    );
    expect(r1.reason).toBe("CLOCK_DRIFT");
    const r2 = evaluateBreakers(
      { ...baseSnapshot, clock_drift_ms: 2000 },
      DEFAULT_CONFIG,
      "ON_TICK",
    );
    expect(r2.reason).toBeNull();
  });

  it("cooldown only blocks at PRE_SIZING; surfaces via blocking_cooldown not halt", () => {
    const r = evaluateBreakers(
      {
        ...baseSnapshot,
        cooldown_until_ms: 2_000_000,
        now_ms: 1_000_000,
      },
      DEFAULT_CONFIG,
      "PRE_SIZING",
    );
    expect(r.reason).toBeNull();
    expect(r.blocking_cooldown).toBe(true);
  });

  it("MONITOR_DRIFT trips only at ON_TICK", () => {
    const r = evaluateBreakers(
      { ...baseSnapshot, monitor_drift: true },
      DEFAULT_CONFIG,
      "ON_TICK",
    );
    expect(r.reason).toBe("MONITOR_DRIFT");
  });
});
