import { describe, expect, it } from "vitest";
import { computeQuantity } from "../../src/sizing/quantity.js";

describe("computeQuantity — spec §8.1", () => {
  it("1000 USDT @ 10x @ 100 USDT/contract → notional 10000 → qty 100 (contract_size=1)", () => {
    const r = computeQuantity({
      balanceUsdt: "1000",
      marginFraction: 1.0,
      leverage: 10,
      currentPrice: "100",
      contractSize: "1",
      qtyStep: "0.001",
      minQty: "0.001",
    });
    expect(r.ok).toBe(true);
    expect(r.marginUsdt).toBe("1000.00000000");
    expect(r.notionalUsdt).toBe("10000.00000000");
    expect(Number(r.qty)).toBe(100);
  });

  it("partial margin fraction halves notional and qty", () => {
    const r = computeQuantity({
      balanceUsdt: "1000",
      marginFraction: 0.5,
      leverage: 10,
      currentPrice: "100",
      contractSize: "1",
      qtyStep: "0.001",
      minQty: "0.001",
    });
    expect(r.ok).toBe(true);
    expect(Number(r.qty)).toBe(50);
  });

  it("rounds DOWN to qty_step — never overshoots notional", () => {
    const r = computeQuantity({
      balanceUsdt: "1000",
      marginFraction: 1.0,
      leverage: 10,
      currentPrice: "100",
      contractSize: "1",
      qtyStep: "0.1",
      minQty: "0.1",
    });
    expect(Number(r.qty)).toBe(100);
  });

  it("step rounding example with awkward division", () => {
    const r = computeQuantity({
      balanceUsdt: "100",
      marginFraction: 1.0,
      leverage: 10,
      currentPrice: "37.31",
      contractSize: "1",
      qtyStep: "0.001",
      minQty: "0.001",
    });
    // notional 1000 / 37.31 = 26.8024... → floor to 0.001 = 26.802
    expect(r.qty).toBe("26.802");
    expect(r.ok).toBe(true);
  });

  it("refuses when result < min_qty", () => {
    const r = computeQuantity({
      balanceUsdt: "0.1",
      marginFraction: 1.0,
      leverage: 10,
      currentPrice: "100000",
      contractSize: "1",
      qtyStep: "0.001",
      minQty: "0.01",
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("BELOW_MIN_QTY");
  });

  it("refuses on zero balance", () => {
    const r = computeQuantity({
      balanceUsdt: "0",
      marginFraction: 1.0,
      leverage: 10,
      currentPrice: "100",
      contractSize: "1",
      qtyStep: "0.001",
      minQty: "0.001",
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("ZERO_BALANCE");
  });
});
