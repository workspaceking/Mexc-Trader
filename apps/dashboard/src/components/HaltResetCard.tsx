"use client";

import { useState, useTransition } from "react";

export function HaltResetCard(props: {
  reason: string;
  onReset: (typed: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [typed, setTyped] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canReset = typed === props.reason;

  function submit() {
    setError(null);
    startTransition(async () => {
      const r = await props.onReset(typed);
      if (!r.ok) setError(r.error ?? "unknown");
    });
  }

  return (
    <div className="rounded-lg border border-bad bg-bad/5 p-4 space-y-3">
      <div className="text-sm font-medium text-bad">HALTED — {props.reason}</div>
      <p className="text-xs text-muted">
        To resume trading, type the halt reason exactly as shown, then press Reset.
      </p>
      <input
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        placeholder={props.reason}
        className="w-full bg-bg border border-border rounded px-3 py-2 text-sm font-mono"
      />
      <button
        disabled={!canReset || pending}
        onClick={submit}
        className="w-full bg-warn text-bg rounded py-2 text-sm font-medium disabled:opacity-30"
      >
        Reset to IDLE
      </button>
      {error && <div className="text-xs text-bad">{error}</div>}
    </div>
  );
}
