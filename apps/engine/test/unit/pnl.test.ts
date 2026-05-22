import { describe, expect, it } from "vitest";
import { computePnl } from "../../src/sizing/pnl.js";

describe("computePnl", () => {
  it("LONG profit: 100 qty * (110-100) - fees", () => {
    const r = computePnl({
      side: "LONG",
      entryPrice: "100",
      exitPrice: "110",
      qty: "100",
      contractSize: "1",
      feesUsdt: "10",
      marginUsdt: "1000",
    });
    expect(r.grossPnlUsdt).toBe("1000.00000000");
    expect(r.netPnlUsdt).toBe("990.00000000");
    expect(r.pnlPctOfMargin).toBe("99.00000");
  });

  it("SHORT profit when price falls", () => {
    const r = computePnl({
      side: "SHORT",
      entryPrice: "100",
      exitPrice: "90",
      qty: "100",
      contractSize: "1",
      feesUsdt: "5",
      marginUsdt: "1000",
    });
    expect(r.grossPnlUsdt).toBe("1000.00000000");
    expect(r.netPnlUsdt).toBe("995.00000000");
  });

  it("LONG loss when price falls", () => {
    const r = computePnl({
      side: "LONG",
      entryPrice: "100",
      exitPrice: "99.7",
      qty: "100",
      contractSize: "1",
      feesUsdt: "5",
      marginUsdt: "1000",
    });
    expect(r.grossPnlUsdt).toBe("-30.00000000");
    expect(r.netPnlUsdt).toBe("-35.00000000");
    expect(r.pnlPctOfMargin).toBe("-3.50000");
  });

  it("8% TP net of fees scenario from spec §6.5", () => {
    // 10x lev, 1000 margin -> 10000 notional, qty 100 @ price 100
    // gross TP target = 8% + 2*0.05%*10 = 9% of margin = 90 USDT
    // round-trip fee at 0.05% taker: 2 * 10000 * 0.0005 = 10 USDT
    // → net = 90 - 10 = 80 USDT = 8% of 1000 margin ✓
    // simulate: price moves from 100 to 100.9 → gross = 100 * 0.9 = 90
    const r = computePnl({
      side: "LONG",
      entryPrice: "100",
      exitPrice: "100.9",
      qty: "100",
      contractSize: "1",
      feesUsdt: "10",
      marginUsdt: "1000",
    });
    expect(r.grossPnlUsdt).toBe("90.00000000");
    expect(r.netPnlUsdt).toBe("80.00000000");
    expect(r.pnlPctOfMargin).toBe("8.00000");
  });
});
