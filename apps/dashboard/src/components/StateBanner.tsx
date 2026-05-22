import type { FsmStateKind } from "@mexc-trader/shared";

const COLOR: Record<FsmStateKind, string> = {
  IDLE: "bg-panel text-text border-border",
  SIZING: "bg-warn/10 text-warn border-warn/40",
  ENTERING: "bg-warn/10 text-warn border-warn/40",
  ARMING: "bg-warn/10 text-warn border-warn/40",
  IN_POSITION: "bg-ok/10 text-ok border-ok/40",
  CLOSING: "bg-warn/10 text-warn border-warn/40",
  COOLDOWN: "bg-muted/10 text-muted border-muted/40",
  HALTED: "bg-bad/10 text-bad border-bad/40",
};

export function StateBanner(props: { state: FsmStateKind; haltedReason: string | null }) {
  return (
    <div className={`rounded-lg border px-4 py-3 text-sm font-medium ${COLOR[props.state]}`}>
      <span className="uppercase tracking-wide">{props.state}</span>
      {props.haltedReason ? <span className="ml-2 text-xs opacity-80">— {props.haltedReason}</span> : null}
    </div>
  );
}
