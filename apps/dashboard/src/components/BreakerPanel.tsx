export interface EvaluatedBreaker {
  value: number;
  limit: number;
  tripped: boolean;
}

const LABEL: Record<string, string> = {
  consecutive_losses: "Consecutive losses",
  daily_loss_pct: "Daily loss %",
  trades_today: "Trades today",
  drawdown_from_peak_pct: "Drawdown from peak %",
  target_reached: "Target reached",
  cooldown_active: "Cooldown",
  clock_drift_ms: "Clock drift (ms)",
};

export function BreakerPanel(props: {
  evaluated: Record<string, EvaluatedBreaker>;
  blockingCooldown: boolean;
}) {
  return (
    <div className="rounded-lg border border-border bg-panel p-4 space-y-2">
      <div className="text-sm font-medium">Circuit breakers</div>
      <ul className="space-y-1">
        {Object.entries(props.evaluated).map(([key, b]) => (
          <li key={key} className="flex justify-between text-xs">
            <span>
              <span
                className={`inline-block w-2 h-2 rounded-full mr-2 ${
                  b.tripped ? "bg-bad" : "bg-ok"
                }`}
              />
              {LABEL[key] ?? key}
            </span>
            <span className="font-mono text-muted">
              {fmt(b.value)} / {fmt(b.limit)}
            </span>
          </li>
        ))}
      </ul>
      {props.blockingCooldown && (
        <div className="text-xs text-warn pt-2 border-t border-border">Cooldown active — new trades blocked.</div>
      )}
    </div>
  );
}

function fmt(n: number): string {
  if (Math.abs(n) >= 1e4) return n.toLocaleString();
  if (Math.abs(n) < 1 && n !== 0) return (n * 100).toFixed(2) + "%";
  return String(n);
}
