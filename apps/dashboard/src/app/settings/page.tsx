import { redirect } from "next/navigation";
import { engineFetch } from "@/lib/engine-client";
import type { Config } from "@mexc-trader/shared";

export const dynamic = "force-dynamic";

async function saveConfig(formData: FormData) {
  "use server";
  const patch: Record<string, unknown> = {};
  for (const key of [
    "tp_pct_of_margin",
    "sl_pct_of_margin",
    "leverage",
    "margin_fraction",
    "target_balance_usdt",
    "max_consecutive_losses",
    "daily_loss_cap_pct",
    "max_trades_per_day",
    "drawdown_halt_pct",
    "cooldown_seconds",
    "taker_fee_rate",
    "symbol",
  ] as const) {
    const v = formData.get(key);
    if (v === null) continue;
    patch[key] = key === "symbol" ? String(v) : Number(v);
  }
  await engineFetch("/api/v1/config", { method: "PATCH", body: patch });
  redirect("/settings");
}

export default async function SettingsPage() {
  const cfgRes = await engineFetch<Config>("/api/v1/config");
  const stateRes = await engineFetch<{ state: { kind: string } }>("/api/v1/state");
  if (cfgRes.status === 401) redirect("/login");
  const cfg = cfgRes.data;
  const fsmKind = stateRes.data?.state.kind ?? "IDLE";
  const editable = fsmKind === "IDLE" || fsmKind === "HALTED";

  if (!cfg) {
    return <main className="p-6">Engine unreachable.</main>;
  }

  return (
    <main className="p-6 max-w-2xl mx-auto space-y-6">
      <h1 className="text-lg font-semibold">Settings</h1>
      {!editable && (
        <div className="text-xs text-warn">
          Config editing is disabled while the engine is in {fsmKind}. Edits are only allowed in IDLE or HALTED.
        </div>
      )}
      <p className="text-xs text-muted">
        TP and SL are <strong>percentages of committed margin</strong>, not raw price moves. Higher leverage
        multiplies fee drag and shrinks the SL cushion — proceed knowing this.
      </p>

      <form action={saveConfig} className="space-y-3">
        {(
          [
            ["tp_pct_of_margin", "Take profit (% of margin, decimal)"],
            ["sl_pct_of_margin", "Stop loss (% of margin, decimal)"],
            ["leverage", "Leverage"],
            ["margin_fraction", "Margin fraction (0–1)"],
            ["target_balance_usdt", "Target balance (USDT)"],
            ["max_consecutive_losses", "Max consecutive losses"],
            ["daily_loss_cap_pct", "Daily loss cap (decimal)"],
            ["max_trades_per_day", "Max trades/day"],
            ["drawdown_halt_pct", "Drawdown halt (decimal)"],
            ["cooldown_seconds", "Cooldown (seconds)"],
            ["taker_fee_rate", "Taker fee rate (decimal)"],
            ["symbol", "Symbol"],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="block text-xs">
            <span className="text-muted">{label}</span>
            <input
              name={key}
              defaultValue={String(cfg[key as keyof Config])}
              disabled={!editable}
              className="mt-1 w-full bg-bg border border-border rounded px-3 py-2 text-sm font-mono disabled:opacity-50"
            />
          </label>
        ))}
        <button
          type="submit"
          disabled={!editable}
          className="bg-ok text-bg rounded px-4 py-2 text-sm font-medium disabled:opacity-30"
        >
          Save
        </button>
      </form>
    </main>
  );
}
