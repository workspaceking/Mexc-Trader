import { Decimal } from "decimal.js";

export interface QuantityInput {
  balanceUsdt: string;
  marginFraction: number;
  leverage: number;
  currentPrice: string;
  contractSize: string;
  qtyStep: string;
  minQty: string;
}

export interface QuantityResult {
  marginUsdt: string;
  notionalUsdt: string;
  qty: string;
  ok: boolean;
  reason?: string;
}

/**
 * Per-trade sizing (spec §8.1).
 *   margin   = balance × margin_fraction
 *   notional = margin × leverage
 *   qty      = floor(notional / (current_price × contract_size), qty_step)
 *
 * Always round DOWN — overshooting notional could exceed available margin.
 * If the resulting qty < min_qty, refuse with reason BELOW_MIN_QTY (the operator
 * needs to deposit more or reduce leverage).
 */
export function computeQuantity(input: QuantityInput): QuantityResult {
  const balance = new Decimal(input.balanceUsdt);
  const fraction = new Decimal(input.marginFraction);
  const lev = new Decimal(input.leverage);
  const price = new Decimal(input.currentPrice);
  const contractSize = new Decimal(input.contractSize);
  const step = new Decimal(input.qtyStep);
  const minQty = new Decimal(input.minQty);

  if (balance.lte(0)) {
    return { marginUsdt: "0", notionalUsdt: "0", qty: "0", ok: false, reason: "ZERO_BALANCE" };
  }
  if (price.lte(0) || contractSize.lte(0) || step.lte(0)) {
    return { marginUsdt: "0", notionalUsdt: "0", qty: "0", ok: false, reason: "INVALID_CONTRACT" };
  }

  const margin = balance.mul(fraction);
  const notional = margin.mul(lev);
  const rawQty = notional.div(price.mul(contractSize));

  const steps = rawQty.div(step).floor();
  const qty = steps.mul(step);

  if (qty.lt(minQty)) {
    return {
      marginUsdt: margin.toFixed(8),
      notionalUsdt: notional.toFixed(8),
      qty: qty.toFixed(),
      ok: false,
      reason: "BELOW_MIN_QTY",
    };
  }
  if (qty.lte(0)) {
    return {
      marginUsdt: margin.toFixed(8),
      notionalUsdt: notional.toFixed(8),
      qty: "0",
      ok: false,
      reason: "QTY_ZERO_AFTER_ROUNDING",
    };
  }

  return {
    marginUsdt: margin.toFixed(8),
    notionalUsdt: notional.toFixed(8),
    qty: qty.toFixed(),
    ok: true,
  };
}
