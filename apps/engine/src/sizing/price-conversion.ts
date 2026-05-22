import { Decimal } from "decimal.js";
import type { Side } from "@mexc-trader/shared";

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

export interface PriceConversionInput {
  entryFillPrice: string;
  side: Side;
  leverage: number;
  tpPctOfMargin: number;
  slPctOfMargin: number;
  takerFeeRate: number;
  tickSize: string;
}

export interface PriceConversionResult {
  tpTriggerPrice: string;
  slTriggerPrice: string;
  tpPriceMovePct: string;
  slPriceMovePct: string;
  roundTripFeePctOfMargin: string;
}

/**
 * TP/SL semantics (spec §3):
 *   tp_pct and sl_pct are percentages of *committed margin*.
 *   price_move_pct = pct_of_margin / leverage
 *
 * Fee-aware widening (spec §6.5):
 *   round_trip_fee_pct_of_margin = 2 * taker_fee_rate * leverage
 *   We widen the TP by this amount so the *net* gain hits the configured TP%.
 *   The SL is NOT widened — we want to honour the loss budget gross-of-fees so
 *   the realised loss never exceeds the configured limit.
 *
 * Tick rounding (spec §3 & §9.3):
 *   - LONG TP rounds DOWN (toward entry) so we exit a tick early, never miss.
 *   - LONG SL rounds DOWN (away from entry, deeper into loss) so a rounding tick
 *     doesn't stop us out prematurely.
 *   - SHORT TP rounds UP (toward entry).
 *   - SHORT SL rounds UP (further away).
 */
export function computeTriggerPrices(input: PriceConversionInput): PriceConversionResult {
  const entry = new Decimal(input.entryFillPrice);
  const lev = new Decimal(input.leverage);
  const tpPct = new Decimal(input.tpPctOfMargin);
  const slPct = new Decimal(input.slPctOfMargin);
  const fee = new Decimal(input.takerFeeRate);
  const tick = new Decimal(input.tickSize);

  if (entry.lte(0)) throw new Error("entryFillPrice must be > 0");
  if (lev.lte(0)) throw new Error("leverage must be > 0");
  if (tick.lte(0)) throw new Error("tickSize must be > 0");

  const roundTripFeePct = fee.mul(2).mul(lev);
  const tpGrossPct = tpPct.plus(roundTripFeePct);
  const tpMove = tpGrossPct.div(lev);
  const slMove = slPct.div(lev);

  let tpRaw: Decimal;
  let slRaw: Decimal;
  if (input.side === "LONG") {
    tpRaw = entry.mul(new Decimal(1).plus(tpMove));
    slRaw = entry.mul(new Decimal(1).minus(slMove));
  } else {
    tpRaw = entry.mul(new Decimal(1).minus(tpMove));
    slRaw = entry.mul(new Decimal(1).plus(slMove));
  }

  const tpRounded = roundToTick(tpRaw, tick, input.side === "LONG" ? "DOWN" : "UP");
  const slRounded = roundToTick(slRaw, tick, input.side === "LONG" ? "DOWN" : "UP");

  return {
    tpTriggerPrice: tpRounded.toFixed(),
    slTriggerPrice: slRounded.toFixed(),
    tpPriceMovePct: tpMove.toFixed(8),
    slPriceMovePct: slMove.toFixed(8),
    roundTripFeePctOfMargin: roundTripFeePct.toFixed(8),
  };
}

export function roundToTick(price: Decimal, tick: Decimal, mode: "DOWN" | "UP"): Decimal {
  const ticks = price.div(tick);
  const rounded = mode === "DOWN" ? ticks.floor() : ticks.ceil();
  return rounded.mul(tick);
}

export interface LiquidationSanityInput {
  entryPrice: string;
  slTriggerPrice: string;
  side: Side;
  leverage: number;
  maintenanceMarginRate: number;
  feeAndSlippageCushionPct: number;
}

/**
 * Approximate liquidation check (spec §9.4).
 * Estimated liquidation price under isolated margin:
 *   LONG:  liq ≈ entry * (1 - (1/leverage) + mmr)
 *   SHORT: liq ≈ entry * (1 + (1/leverage) - mmr)
 *
 * The SL must sit closer to entry than liquidation, by at least the cushion.
 * If SL is on the wrong side of liq, refuse the trade.
 */
export function liquidationSafetyOk(input: LiquidationSanityInput): {
  ok: boolean;
  liqPrice: string;
  reason?: string;
} {
  const entry = new Decimal(input.entryPrice);
  const sl = new Decimal(input.slTriggerPrice);
  const lev = new Decimal(input.leverage);
  const mmr = new Decimal(input.maintenanceMarginRate);
  const cushion = new Decimal(input.feeAndSlippageCushionPct);

  const oneOverLev = new Decimal(1).div(lev);
  const liq =
    input.side === "LONG"
      ? entry.mul(new Decimal(1).minus(oneOverLev).plus(mmr))
      : entry.mul(new Decimal(1).plus(oneOverLev).minus(mmr));

  const slDistance = entry.minus(sl).abs();
  const liqDistance = entry.minus(liq).abs();
  const requiredGap = liqDistance.mul(cushion);

  if (input.side === "LONG" && sl.lte(liq)) {
    return { ok: false, liqPrice: liq.toFixed(), reason: "SL_AT_OR_BELOW_LIQUIDATION" };
  }
  if (input.side === "SHORT" && sl.gte(liq)) {
    return { ok: false, liqPrice: liq.toFixed(), reason: "SL_AT_OR_ABOVE_LIQUIDATION" };
  }
  if (liqDistance.minus(slDistance).lt(requiredGap)) {
    return { ok: false, liqPrice: liq.toFixed(), reason: "SL_TOO_CLOSE_TO_LIQUIDATION" };
  }
  return { ok: true, liqPrice: liq.toFixed() };
}
