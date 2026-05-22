"use client";

import { useState, useTransition } from "react";

export function TradeControls(props: {
  state: string;
  blockingReason: string | null;
  onStart: (side: "LONG" | "SHORT") => Promise<{ accepted: boolean; reason?: string }>;
  onKill: () => Promise<{ accepted: boolean }>;
}) {
  const [pending, startTransition] = useTransition();
  const [killHold, setKillHold] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canStart = props.state === "IDLE" && !props.blockingReason;
  const canKill = ["ENTERING", "ARMING", "IN_POSITION", "CLOSING"].includes(props.state);

  function start(side: "LONG" | "SHORT") {
    setFeedback(null);
    startTransition(async () => {
      const r = await props.onStart(side);
      if (!r.accepted) setFeedback(`Refused: ${r.reason ?? "unknown"}`);
    });
  }

  function holdKill() {
    let elapsed = 0;
    setKillHold(0);
    const interval = setInterval(() => {
      elapsed += 100;
      setKillHold(elapsed);
      if (elapsed >= 2000) {
        clearInterval(interval);
        startTransition(async () => {
          await props.onKill();
          setKillHold(0);
        });
      }
    }, 100);
    const stop = () => {
      clearInterval(interval);
      setKillHold(0);
      document.removeEventListener("mouseup", stop);
      document.removeEventListener("touchend", stop);
    };
    document.addEventListener("mouseup", stop);
    document.addEventListener("touchend", stop);
  }

  return (
    <div className="rounded-lg border border-border bg-panel p-4 space-y-3">
      <div className="text-sm font-medium">Controls</div>
      {props.blockingReason && (
        <div className="text-xs text-bad">Blocked: {props.blockingReason}</div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button
          disabled={!canStart || pending}
          onClick={() => start("LONG")}
          className="bg-ok/20 text-ok rounded py-2 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium"
        >
          Start LONG
        </button>
        <button
          disabled={!canStart || pending}
          onClick={() => start("SHORT")}
          className="bg-bad/20 text-bad rounded py-2 disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium"
        >
          Start SHORT
        </button>
      </div>
      <button
        disabled={!canKill || pending}
        onMouseDown={holdKill}
        onTouchStart={holdKill}
        className="w-full bg-bad text-bg rounded py-2 disabled:opacity-30 disabled:cursor-not-allowed text-sm font-semibold relative overflow-hidden"
      >
        <div
          className="absolute inset-0 bg-bg/30"
          style={{ width: `${(killHold / 2000) * 100}%` }}
        />
        <span className="relative">{killHold > 0 ? `Hold... ${((killHold / 2000) * 100).toFixed(0)}%` : "KILL — hold 2s"}</span>
      </button>
      {feedback && <div className="text-xs text-warn">{feedback}</div>}
    </div>
  );
}
