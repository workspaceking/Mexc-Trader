import type { FsmState } from "@mexc-trader/shared";

/**
 * Read-only by design (spec §10). No edit controls anywhere in this component.
 * The operator cannot move TP, SL, or close early through this panel. Closing
 * early is only possible via the KILL switch, which lands in HALTED.
 */
export function PositionPanel(props: { state: FsmState; equity: string }) {
  if (props.state.kind !== "IN_POSITION") return null;
  const { side, entryFill, tp, sl } = props.state;

  return (
    <div className="rounded-lg border border-border bg-panel p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">Active position</div>
        <span
          className={`text-xs px-2 py-0.5 rounded ${
            side === "LONG" ? "bg-ok/15 text-ok" : "bg-bad/15 text-bad"
          }`}
        >
          {side}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <Field label="Entry (actual)" value={entryFill.fillPrice} />
        <Field label="Qty" value={entryFill.qty} />
        <Field label="TP trigger" value={tp.triggerPrice} />
        <Field label="SL trigger" value={sl.triggerPrice} />
      </div>
      <div className="text-xs text-muted pt-2 border-t border-border">
        No edit controls by design. TP and SL cannot be moved or removed once a trade is live.
      </div>
    </div>
  );
}

function Field(props: { label: string; value: string }) {
  return (
    <div>
      <div className="text-muted text-xs">{props.label}</div>
      <div className="font-mono">{props.value}</div>
    </div>
  );
}
