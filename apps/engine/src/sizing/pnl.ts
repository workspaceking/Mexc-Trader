import { Decimal } from "decimal.js";
import type { Side } from "@mexc-trader/shared";

export interface PnlInput {
  side: Side;
  entryPrice: string;
  exitPrice: string;
  qty: string;
  contractSize: string;
  feesUsdt: string;
  marginUsdt: string;
}

export interface PnlResult {
  grossPnlUsdt: string;
  feesUsdt: string;
  netPnlUsdt: string;
  pnlPctOfMargin: string;
}

export function computePnl(input: PnlInput): PnlResult {
  const entry = new Decimal(input.entryPrice);
  const exit = new Decimal(input.exitPrice);
  const qty = new Decimal(input.qty);
  const contractSize = new Decimal(input.contractSize);
  const fees = new Decimal(input.feesUsdt);
  const margin = new Decimal(input.marginUsdt);

  const priceDiff = input.side === "LONG" ? exit.minus(entry) : entry.minus(exit);
  const gross = priceDiff.mul(qty).mul(contractSize);
  const net = gross.minus(fees);
  const pctOfMargin = margin.gt(0) ? net.div(margin).mul(100) : new Decimal(0);

  return {
    grossPnlUsdt: gross.toFixed(8),
    feesUsdt: fees.toFixed(8),
    netPnlUsdt: net.toFixed(8),
    pnlPctOfMargin: pctOfMargin.toFixed(5),
  };
}
