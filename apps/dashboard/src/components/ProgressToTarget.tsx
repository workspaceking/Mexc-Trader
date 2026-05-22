export function ProgressToTarget(props: { current: number; target: number }) {
  const pct = props.target > 0 ? Math.min(100, (props.current / props.target) * 100) : 0;
  return (
    <div className="rounded-lg border border-border bg-panel p-4 space-y-2">
      <div className="flex justify-between text-xs text-muted">
        <span>Progress to target</span>
        <span>
          {props.current.toFixed(2)} / {props.target.toLocaleString()} USDT — {pct.toFixed(1)}%
        </span>
      </div>
      <div className="h-2 bg-bg rounded">
        <div className="h-2 bg-ok rounded" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
