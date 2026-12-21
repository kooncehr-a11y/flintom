"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { pauseAutoPurchasing } from "../actions";
import { useToast } from "../toast";
import type { AutoCardState } from "../settings/automation/auto-purchasing";

/** One line on Purchasing: is auto-purchasing on, what's next, and a quick pause. Everything else lives in Settings → Automation. */
export function AutoStrip({ state, canChange }: { state: AutoCardState; canChange: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  function pause(hours: number | null) {
    setError(null);
    start(async () => {
      const res = await pauseAutoPurchasing(hours);
      if ("error" in res && res.error) return setError(res.error);
      toast(hours ? "Paused. Nothing goes out until it resumes." : "Resumed.");
    });
  }

  const paused = !!state.pausedLabel;
  return (
    <div className={`auto-strip${state.on && !paused ? " is-on" : ""}`}>
      <div className="row wrap" style={{ gap: 8, minWidth: 0 }}>
        <span className={`pill ${state.on ? (paused ? "pill-warn" : "pill-good") : ""}`}>
          {!state.on ? "Auto-purchasing off" : paused ? `Paused until ${state.pausedLabel}` : "Auto-purchasing on"}
        </span>
        <span className="small muted">
          {!state.on
            ? "Review each order below, then send it."
            : paused
              ? "Orders wait here until it resumes."
              : state.nextLabel ? `Next out: ${state.nextLabel}.` : "Nothing is scheduled to go out."}
          {state.on && !state.emailReady && " Email isn't set up yet, so nothing is sent."}
        </span>
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        {canChange && state.on && !paused && <button className="btn btn-sm" onClick={() => pause(24)} disabled={pending}>Pause 1 day</button>}
        {canChange && state.on && paused && <button className="btn btn-sm" onClick={() => pause(null)} disabled={pending}>Resume now</button>}
        <Link className="btn btn-sm btn-ghost" href={state.on ? "/settings/automation" : "/settings/automation?turn_on=1"}>{state.on ? "Change rules" : "Turn on"}</Link>
      </div>
      {error && <p className="small error-text" role="alert" style={{ flexBasis: "100%" }}>{error}</p>}
    </div>
  );
}
