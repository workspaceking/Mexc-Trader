import { redirect } from "next/navigation";
import { engineFetch } from "@/lib/engine-client";
import type { TradeRow, EventRow } from "@mexc-trader/shared";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const trades = await engineFetch<{ items: TradeRow[] }>("/api/v1/trades?limit=100");
  if (trades.status === 401) redirect("/login");
  const events = await engineFetch<{ items: EventRow[] }>("/api/v1/events?limit=200");

  return (
    <main className="p-6 max-w-7xl mx-auto space-y-6">
      <h1 className="text-lg font-semibold">Trade history & events</h1>
      <section className="space-y-2">
        <h2 className="text-sm font-medium">Trades</h2>
        <div className="overflow-x-auto rounded-lg border border-border bg-panel">
          <table className="w-full text-xs">
            <thead className="text-muted">
              <tr>
                {[
                  "opened_at",
                  "symbol",
                  "side",
                  "lev",
                  "entry",
                  "exit",
                  "exit_reason",
                  "net_pnl",
                  "pnl_%_margin",
                  "slippage_%",
                  "balance_after",
                ].map((h) => (
                  <th key={h} className="text-left px-2 py-2 font-normal">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(trades.data?.items ?? []).map((t) => (
                <tr key={t.id} className="border-t border-border font-mono">
                  <td className="px-2 py-1.5">{new Date(t.opened_at).toISOString().slice(0, 19)}</td>
                  <td className="px-2 py-1.5">{t.symbol}</td>
                  <td className="px-2 py-1.5">{t.side}</td>
                  <td className="px-2 py-1.5">{t.leverage}x</td>
                  <td className="px-2 py-1.5">{t.actual_entry_price ?? "—"}</td>
                  <td className="px-2 py-1.5">{t.exit_price ?? "—"}</td>
                  <td className="px-2 py-1.5">{t.exit_reason ?? "—"}</td>
                  <td
                    className={`px-2 py-1.5 ${
                      Number(t.net_pnl_usdt) > 0 ? "text-ok" : Number(t.net_pnl_usdt) < 0 ? "text-bad" : ""
                    }`}
                  >
                    {t.net_pnl_usdt ?? "—"}
                  </td>
                  <td className="px-2 py-1.5">{t.pnl_pct_of_margin ?? "—"}</td>
                  <td className="px-2 py-1.5">{t.slippage_pct ?? "—"}</td>
                  <td className="px-2 py-1.5">{t.balance_after_usdt ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <a href="/api/csv/trades" className="text-xs text-muted underline">
          Export CSV
        </a>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Events</h2>
        <div className="rounded-lg border border-border bg-panel p-3 space-y-1 max-h-96 overflow-auto">
          {(events.data?.items ?? []).map((e) => (
            <div key={e.id} className="text-xs font-mono flex gap-3">
              <span className="text-muted">{new Date(e.ts).toISOString().slice(11, 19)}</span>
              <span
                className={
                  e.kind === "ERROR" ? "text-bad" : e.kind === "BREAKER" ? "text-warn" : "text-muted"
                }
              >
                {e.kind}
              </span>
              <span className="flex-1">{e.message ?? ""}</span>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
