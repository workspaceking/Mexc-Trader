import { describe, expect, it } from "vitest";
import { computeSlippagePct } from "../../src/sizing/slippage.js";

describe("computeSlippagePct — spec §9.5", () => {
  it("LONG paying more than intended → positive %", () => {
    const s = computeSlippagePct({
      intendedPrice: "100",
      actualPrice: "100.3",
      side: "LONG",
      leverage: 10,
    });
    // 0.3% price * 10x * 100 = 3.00000% of margin
    expect(s).toBe("3.00000");
  });

  it("LONG paying less than intended → negative %", () => {
    const s = computeSlippagePct({
      intendedPrice: "100",
      actualPrice: "99.8",
      side: "LONG",
      leverage: 10,
    });
    expect(s).toBe("-2.00000");
  });

  it("SHORT selling at lower price → positive (bad)", () => {
    const s = computeSlippagePct({
      intendedPrice: "100",
      actualPrice: "99.8",
      side: "SHORT",
      leverage: 10,
    });
    expect(s).toBe("2.00000");
  });

  it("returns 0 when intended is 0 (defensive)", () => {
    expect(
      computeSlippagePct({ intendedPrice: "0", actualPrice: "100", side: "LONG", leverage: 10 }),
    ).toBe("0");
  });
});
