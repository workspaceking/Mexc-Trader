import { redirect } from "next/navigation";
import { engineFetch } from "@/lib/engine-client";
import { OnboardingNote } from "@/components/OnboardingNote";
import { StateBanner } from "@/components/StateBanner";
import { BalanceCard } from "@/components/BalanceCard";
import { ProgressToTarget } from "@/components/ProgressToTarget";
import { PositionPanel } from "@/components/PositionPanel";
import { TradeControls } from "@/components/TradeControls";
import { BreakerPanel } from "@/components/BreakerPanel";
import { HaltResetCard } from "@/components/HaltResetCard";
import type { FsmState } from "@mexc-trader/shared";

export const dynamic = "force-dynamic";

async function startTrade(side: "LONG" | "SHORT"): Promise<{ accepted: boolean; reason?: string }> {
  "use server";
  const r = await engineFetch<{ accepted: boolean; error?: string }>("/api/v1/trade/start", {
    method: "POST",
    body: { side },
  });
  return { accepted: r.ok, reason: r.error ?? undefined };
}

async function kill(): Promise<{ accepted: boolean }> {
  "use server";
  await engineFetch("/api/v1/kill", { method: "POST" });
  return { accepted: true };
}

async function resetHalt(reason_typed: string): Promise<{ ok: boolean; error?: string }> {
  "use server";
  const r = await engineFetch<{ state: string; error?: string }>("/api/v1/halt/reset", {
    method: "POST",
    body: { confirm: true, reason_typed },
  });
  return { ok: r.ok, error: r.error ?? undefined };
}

interface StateResponse {
  state: FsmState;
  halted_reason: string | null;
  active_trade_id: string | null;
  consecutive_losses: number;
  trades_today: number;
  cooldown_until: string | null;
  peak_equity_usdt: string;
  equity_usdt: string;
  available_usdt: string;
  unrealized_pnl_usdt: string;
}

interface BreakerResponse {
  evaluated: Record<string, { value: number; limit: number; tripped: boolean }>;
  blocking_cooldown: boolean;
}

export default async function Page() {
  const stateRes = await engineFetch<StateResponse>("/api/v1/state");
  if (stateRes.status === 401) redirect("/login");

  const breakerRes = await engineFetch<BreakerResponse>("/api/v1/breaker_status");
  const configRes = await engineFetch<{ target_balance_usdt: number; symbol: string }>(
    "/api/v1/config",
  );

  if (!stateRes.data || !breakerRes.data || !configRes.data) {
    return (
      <main className="p-6 max-w-6xl mx-auto">
        <div className="text-bad text-sm">
          Engine unreachable. Check connectivity and the OPERATOR_SHARED_SECRET cookie.
        </div>
      </main>
    );
  }

  const s = stateRes.data;
  const blockingReasons = Object.entries(breakerRes.data.evaluated)
    .filter(([, b]) => b.tripped)
    .map(([k]) => k);
  const blocking = blockingReasons[0] ?? null;

  return (
    <main className="p-6 max-w-6xl mx-auto space-y-4">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-lg font-semibold">MEXC Discipline</h1>
        <div className="text-xs text-muted">{configRes.data.symbol}</div>
      </header>

      <StateBanner state={s.state.kind} haltedReason={s.halted_reason} />
      <OnboardingNote />

      <div className="grid md:grid-cols-2 gap-4">
        <BalanceCard
          equity={s.equity_usdt}
          available={s.available_usdt}
          unrealized={s.unrealized_pnl_usdt}
          peak={s.peak_equity_usdt}
        />
        <ProgressToTarget
          current={Number(s.equity_usdt)}
          target={configRes.data.target_balance_usdt}
        />
      </div>

      {s.state.kind === "IN_POSITION" && (
        <PositionPanel state={s.state} equity={s.equity_usdt} />
      )}

      <div className="grid md:grid-cols-2 gap-4">
        <TradeControls
          state={s.state.kind}
          blockingReason={blocking}
          onStart={startTrade}
          onKill={kill}
        />
        <BreakerPanel
          evaluated={breakerRes.data.evaluated}
          blockingCooldown={breakerRes.data.blocking_cooldown}
        />
      </div>

      {s.state.kind === "HALTED" && (
        <HaltResetCard reason={s.halted_reason ?? "UNKNOWN"} onReset={resetHalt} />
      )}

      <footer className="text-xs text-muted text-center pt-4">
        Consecutive losses: {s.consecutive_losses} · Trades today: {s.trades_today}
      </footer>
    </main>
  );
}
