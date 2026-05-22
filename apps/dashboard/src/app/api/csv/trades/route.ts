import { engineFetch } from "@/lib/engine-client";
import { NextResponse } from "next/server";
import type { TradeRow } from "@mexc-trader/shared";

const COLUMNS: (keyof TradeRow)[] = [
  "id",
  "opened_at",
  "closed_at",
  "symbol",
  "side",
  "leverage",
  "margin_usdt",
  "qty",
  "intended_entry_price",
  "actual_entry_price",
  "tp_trigger_price",
  "sl_trigger_price",
  "exit_price",
  "exit_reason",
  "gross_pnl_usdt",
  "fees_usdt",
  "net_pnl_usdt",
  "pnl_pct_of_margin",
  "slippage_pct",
  "balance_before_usdt",
  "balance_after_usdt",
];

export async function GET() {
  const r = await engineFetch<{ items: TradeRow[] }>("/api/v1/trades?limit=10000");
  if (!r.ok || !r.data) return new NextResponse("error", { status: r.status });
  const header = COLUMNS.join(",");
  const lines = r.data.items.map((t) =>
    COLUMNS.map((c) => csvCell(String(t[c] ?? ""))).join(","),
  );
  const body = [header, ...lines].join("\n");
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="trades-${Date.now()}.csv"`,
    },
  });
}

function csvCell(v: string): string {
  if (v.includes(",") || v.includes('"') || v.includes("\n")) {
    return `"${v.replace(/"/g, '""')}"`;
  }
  return v;
}
