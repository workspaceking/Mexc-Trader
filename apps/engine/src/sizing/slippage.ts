import { Decimal } from "decimal.js";
import type { Side } from "@mexc-trader/shared";

/**
 * Slippage as a signed percentage of margin (spec §9.5).
 *   - LONG: positive means we paid more than intended (bad).
 *   - SHORT: positive means we sold for less than intended (bad).
 *
 *   slippage_pct_of_margin = (signed_price_diff / intended_price) × leverage × 100
 *
 * Returned as a percentage (e.g. "0.15000" means 0.15% of margin).
 */
export function computeSlippagePct(args: {
  intendedPrice: string;
  actualPrice: string;
  side: Side;
  leverage: number;
}): string {
  const intended = new Decimal(args.intendedPrice);
  const actual = new Decimal(args.actualPrice);
  const lev = new Decimal(args.leverage);

  if (intended.lte(0)) return "0";

  const diff = args.side === "LONG" ? actual.minus(intended) : intended.minus(actual);
  const pctOfMargin = diff.div(intended).mul(lev).mul(100);
  return pctOfMargin.toFixed(5);
}
