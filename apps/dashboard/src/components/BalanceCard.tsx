export function BalanceCard(props: {
  equity: string;
  available: string;
  unrealized: string;
  peak: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-panel p-4 grid grid-cols-2 gap-3 text-sm">
      <div>
        <div className="text-muted text-xs">Equity</div>
        <div className="text-lg font-mono">{Number(props.equity).toFixed(2)} USDT</div>
      </div>
      <div>
        <div className="text-muted text-xs">Available</div>
        <div className="text-lg font-mono">{Number(props.available).toFixed(2)} USDT</div>
      </div>
      <div>
        <div className="text-muted text-xs">Unrealized PnL</div>
        <div className="text-lg font-mono">{Number(props.unrealized).toFixed(2)} USDT</div>
      </div>
      <div>
        <div className="text-muted text-xs">Peak</div>
        <div className="text-lg font-mono">{Number(props.peak).toFixed(2)} USDT</div>
      </div>
    </div>
  );
}
