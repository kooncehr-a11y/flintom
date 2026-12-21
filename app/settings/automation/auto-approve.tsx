"use client";

import { useState, useTransition } from "react";
import { setAutoApprove } from "../../actions";
import { useToast } from "../../toast";

type State = { on: boolean; untilLabel: string | null; max: number | null; guard: boolean; byName: string | null };

const DURATIONS = [
  { label: "Until I turn it off", hours: null },
  { label: "For 8 hours", hours: 8 },
  { label: "For 24 hours", hours: 24 },
  { label: "For 3 days", hours: 72 },
  { label: "For a week", hours: 168 },
];

/** Manager's switch: approve requests automatically while nobody is around to review them. */
export function AutoApprove({ state, waiting }: { state: State; waiting: number }) {
  const [editing, setEditing] = useState(false);
  const [hours, setHours] = useState<number | null>(null);
  const [max, setMax] = useState(state.max == null ? "" : String(state.max));
  const [guard, setGuard] = useState(state.guard);
  const [includeWaiting, setIncludeWaiting] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  function save(on: boolean) {
    setError(null);
    const cap = max.trim() === "" ? null : Number(max);
    if (cap != null && (!Number.isFinite(cap) || cap < 0)) return setError("Enter a dollar amount, or leave it blank for no limit.");
    start(async () => {
      const res = await setAutoApprove({ on, hours: on ? hours : null, max: cap, budget_guard: guard, include_waiting: includeWaiting });
      if ("error" in res && res.error) return setError(res.error);
      if (!("ok" in res)) return;
      setEditing(false);
      toast(on ? (res.approved ? `Auto-approve is on. ${res.approved} waiting request${res.approved === 1 ? "" : "s"} approved.` : "Auto-approve is on.") : "Auto-approve is off. Requests will wait for you.");
    });
  }

  const rules = [
    state.max != null ? `requests up to $${state.max.toLocaleString("en-US")}` : "requests of any size",
    state.guard ? "while the department is within its monthly budget" : null,
  ].filter(Boolean).join(", ");

  return (
    <section className={`card auto-card${state.on ? " is-on" : ""}`} aria-labelledby="auto-title">
      <div className="auto-row">
        <div className="stack" style={{ gap: 4, minWidth: 0 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <h2 id="auto-title">Auto-approve</h2>
            <span className={`pill ${state.on ? "pill-good" : ""}`}>{state.on ? (state.untilLabel ? `On until ${state.untilLabel}` : "On") : "Off"}</span>
          </div>
          <p className="small muted">
            {state.on
              ? `Approving ${rules}${state.byName ? `. Turned on by ${state.byName}` : ""}. Anything outside these limits still waits for a manager.`
              : "Turn this on when you're off or away, and requests within your limits are approved straight to purchasing instead of waiting."}
          </p>
        </div>
        <div className="row" style={{ gap: 8, flex: "none" }}>
          {state.on ? (
            <>
              <button className="btn btn-sm" onClick={() => setEditing((v) => !v)} disabled={pending}>Change limits</button>
              <button className="btn btn-sm btn-primary" onClick={() => save(false)} disabled={pending}>{pending ? "Saving…" : "Turn off"}</button>
            </>
          ) : (
            <button className="btn btn-sm btn-primary" onClick={() => setEditing((v) => !v)} disabled={pending}>Turn on</button>
          )}
        </div>
      </div>

      {editing && (
        <div className="auto-form">
          <label className="field">
            How long
            <select value={hours ?? ""} onChange={(e) => setHours(e.target.value === "" ? null : Number(e.target.value))}>
              {DURATIONS.map((d) => <option key={d.label} value={d.hours ?? ""}>{d.label}</option>)}
            </select>
          </label>
          <label className="field">
            Largest request to approve ($)
            <input inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} placeholder="No limit" />
          </label>
          <label className="check">
            <input type="checkbox" checked={guard} onChange={(e) => setGuard(e.target.checked)} />
            Hold requests that would put a department over its monthly budget
          </label>
          {!state.on && waiting > 0 && (
            <label className="check">
              <input type="checkbox" checked={includeWaiting} onChange={(e) => setIncludeWaiting(e.target.checked)} />
              Also approve the {waiting} request{waiting === 1 ? "" : "s"} waiting now, within these limits
            </label>
          )}
          <p className="small muted">Requests with items that aren't in the catalog have no price, so they always wait for a manager.</p>
          {error && <p className="small error-text" role="alert">{error}</p>}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-primary" onClick={() => save(true)} disabled={pending}>{pending ? "Saving…" : state.on ? "Save limits" : "Turn on auto-approve"}</button>
            <button className="btn btn-ghost" onClick={() => setEditing(false)} disabled={pending}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
