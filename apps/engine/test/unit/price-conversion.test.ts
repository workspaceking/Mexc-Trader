import { describe, expect, it } from "vitest";
import {
  computeTriggerPrices,
  liquidationSafetyOk,
  roundToTick,
} from "../../src/sizing/price-conversion.js";
import { Decimal } from "decimal.js";

describe("computeTriggerPrices — TP/SL as %-of-margin per spec §3", () => {
  it("LONG at 10x: 8% TP → ~0.80% price move (plus fee widening); 3% SL → 0.30% price move", () => {
    const r = computeTriggerPrices({
      entryFillPrice: "100",
      side: "LONG",
      leverage: 10,
      tpPctOfMargin: 0.08,
      slPctOfMargin: 0.03,
      takerFeeRate: 0, // fee-off for clean check first
      tickSize: "0.0001",
    });
    expect(new Decimal(r.tpTriggerPrice).toNumber()).toBeCloseTo(100.8, 4);
    expect(new Decimal(r.slTriggerPrice).toNumber()).toBeCloseTo(99.7, 4);
  });

  it("SHORT mirrors LONG: TP below entry, SL above entry", () => {
    const r = computeTriggerPrices({
      entryFillPrice: "100",
      side: "SHORT",
      leverage: 10,
      tpPctOfMargin: 0.08,
      slPctOfMargin: 0.03,
      takerFeeRate: 0,
      tickSize: "0.0001",
    });
    expect(new Decimal(r.tpTriggerPrice).toNumber()).toBeCloseTo(99.2, 4);
    expect(new Decimal(r.slTriggerPrice).toNumber()).toBeCloseTo(100.3, 4);
  });

  it("fee widening: at 10x and 0.05% taker, TP is widened by 1% of margin (= 0.1% extra price)", () => {
    const r = computeTriggerPrices({
      entryFillPrice: "100",
      side: "LONG",
      leverage: 10,
      tpPctOfMargin: 0.08,
      slPctOfMargin: 0.03,
      takerFeeRate: 0.0005,
      tickSize: "0.0001",
    });
    // gross TP% on margin = 8% + 2*0.05%*10 = 9% → price move = 0.9% → 100.9
    expect(new Decimal(r.tpTriggerPrice).toNumber()).toBeCloseTo(100.9, 4);
    // SL is NOT widened: still 0.3% away
    expect(new Decimal(r.slTriggerPrice).toNumber()).toBeCloseTo(99.7, 4);
    expect(r.roundTripFeePctOfMargin).toBe("0.01000000");
  });

  it("LONG TP rounds DOWN to tick (exits a tick early, never misses)", () => {
    const r = computeTriggerPrices({
      entryFillPrice: "100",
      side: "LONG",
      leverage: 10,
      tpPctOfMargin: 0.08,
      slPctOfMargin: 0.03,
      takerFeeRate: 0,
      tickSize: "0.5",
    });
    // raw TP = 100.8 → floor to 0.5 tick = 100.5
    expect(r.tpTriggerPrice).toBe("100.5");
    // raw SL = 99.7 → floor (DOWN means away from entry for LONG SL) = 99.5
    expect(r.slTriggerPrice).toBe("99.5");
  });

  it("SHORT TP rounds UP, SHORT SL rounds UP", () => {
    const r = computeTriggerPrices({
      entryFillPrice: "100",
      side: "SHORT",
      leverage: 10,
      tpPctOfMargin: 0.08,
      slPctOfMargin: 0.03,
      takerFeeRate: 0,
      tickSize: "0.5",
    });
    // raw TP = 99.2 → ceil = 99.5
    expect(r.tpTriggerPrice).toBe("99.5");
    // raw SL = 100.3 → ceil = 100.5 (further from entry)
    expect(r.slTriggerPrice).toBe("100.5");
  });

  it("uses actual fill price, not pre-trade reference (spec §6.4)", () => {
    const r = computeTriggerPrices({
      entryFillPrice: "101.5", // simulated slippage above intended
      side: "LONG",
      leverage: 10,
      tpPctOfMargin: 0.08,
      slPctOfMargin: 0.03,
      takerFeeRate: 0,
      tickSize: "0.0001",
    });
    // TP/SL anchor to actual fill, not the intended price
    expect(new Decimal(r.tpTriggerPrice).toNumber()).toBeCloseTo(101.5 * 1.008, 3);
    expect(new Decimal(r.slTriggerPrice).toNumber()).toBeCloseTo(101.5 * 0.997, 3);
  });

  it("throws on invalid inputs", () => {
    expect(() =>
      computeTriggerPrices({
        entryFillPrice: "0",
        side: "LONG",
        leverage: 10,
        tpPctOfMargin: 0.08,
        slPctOfMargin: 0.03,
        takerFeeRate: 0,
        tickSize: "0.0001",
      }),
    ).toThrow();
  });
});

describe("roundToTick", () => {
  it("DOWN floors to nearest tick", () => {
    expect(roundToTick(new Decimal("100.83"), new Decimal("0.5"), "DOWN").toFixed()).toBe("100.5");
  });
  it("UP ceils to nearest tick", () => {
    expect(roundToTick(new Decimal("100.13"), new Decimal("0.5"), "UP").toFixed()).toBe("100.5");
  });
});

describe("liquidationSafetyOk — spec §9.4", () => {
  it("LONG 10x with 3% SL is comfortably inside liquidation", () => {
    const r = liquidationSafetyOk({
      entryPrice: "100",
      slTriggerPrice: "99.7",
      side: "LONG",
      leverage: 10,
      maintenanceMarginRate: 0.005,
      feeAndSlippageCushionPct: 0.25,
    });
    expect(r.ok).toBe(true);
  });

  it("LONG 100x with SL beyond liquidation is REFUSED", () => {
    // at 100x leverage, liq is ~1% away; 3%-of-margin SL would be 0.03% — actually well inside.
    // Construct a case where SL is past liq: extreme leverage + custom inputs.
    const r = liquidationSafetyOk({
      entryPrice: "100",
      slTriggerPrice: "98.5",
      side: "LONG",
      leverage: 50,
      maintenanceMarginRate: 0.005,
      feeAndSlippageCushionPct: 0.25,
    });
    // liq ≈ 100*(1 - 1/50 + 0.005) = 100*0.985 = 98.5  → SL at 98.5 fails
    expect(r.ok).toBe(false);
  });
});
