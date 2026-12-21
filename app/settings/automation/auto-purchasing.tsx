"use client";

import { useState, useTransition } from "react";
import { pauseAutoPurchasing, setAutoPurchasing } from "../../actions";
import { useToast } from "../../toast";

export type AutoCardState = {
  on: boolean;
  timing: "on_approval" | "order_day";
  poCap: number | null;
  dailyCap: number | null;
  pausedLabel: string | null;
  byName: string | null;
  spentToday: number;
  emailReady: boolean;
  nextLabel: string | null;
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const PAUSES = [
  { label: "Pause 1 day", hours: 24 },
  { label: "3 days", hours: 72 },
  { label: "1 week", hours: 168 },
];

/** The switch for auto-purchasing: timing, spend limits, pause and off. Managers and purchasing both use it. */
export function AutoPurchasing({ state, startOpen = false }: { state: AutoCardState; startOpen?: boolean }) {
  const [editing, setEditing] = useState(startOpen && !state.on);
  const [timing, setTiming] = useState(state.timing);
  // Limits start filled in when it's first turned on: a safeguard is easier to loosen than to remember.
  const [poCap, setPoCap] = useState(state.poCap != null ? String(state.poCap) : state.on ? "" : "1000");
  const [dailyCap, setDailyCap] = useState(state.dailyCap != null ? String(state.dailyCap) : state.on ? "" : "2500");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  const parse = (v: string) => (v.trim() === "" ? null : Number(v.replace(/[$,]/g, "")));

  function save(on: boolean) {
    setError(null);
    const po = parse(poCap);
    const day = parse(dailyCap);
    if ([po, day].some((x) => x != null && (!Number.isFinite(x) || x < 0))) return setError("Enter dollar amounts, or leave blank for no limit.");
    start(async () => {
      const res = await setAutoPurchasing({ on, timing, po_cap: po, daily_cap: day });
      if ("error" in res && res.error) return setError(res.error);
      setEditing(false);
      toast(on ? "Auto-purchasing is on." : "Auto-purchasing is off. Orders wait here for someone to send them.");
    });
  }

  function pause(hours: number | null) {
    setError(null);
    start(async () => {
      const res = await pauseAutoPurchasing(hours);
      if ("error" in res && res.error) return setError(res.error);
      toast(hours ? "Paused. Nothing goes out until it resumes." : "Resumed.");
    });
  }

  const status = !state.on ? "Off" : state.pausedLabel ? `Paused until ${state.pausedLabel}` : "On";
  const rules = [
    state.timing === "on_approval" ? "as soon as items are approved" : "on each vendor's order days, at its cutoff time",
    state.poCap != null ? `orders up to ${money(state.poCap)}` : null,
    state.dailyCap != null ? `up to ${money(state.dailyCap)} a day (${money(state.spentToday)} so far today)` : null,
  ].filter(Boolean).join(", ");

  return (
    <section className={`card auto-card${state.on && !state.pausedLabel ? " is-on" : ""}`} aria-labelledby="ap-title">
      <div className="auto-row">
        <div className="stack" style={{ gap: 4, minWidth: 0 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <h2 id="ap-title">Auto-purchasing</h2>
            <span className={`pill ${state.on ? (state.pausedLabel ? "pill-warn" : "pill-good") : ""}`}>{status}</span>
          </div>
          <p className="small muted">
            {state.on
              ? `Sends approved orders to the cheapest vendor ${rules}.${state.nextLabel ? ` Next: ${state.nextLabel}.` : ""}${state.byName ? ` Turned on by ${state.byName}.` : ""} Anything over a limit waits here.`
              : "Let approved orders go out on their own: right after approval, or batched on each vendor's order day. Limits, pause and per-vendor holds keep it in check. We recommend starting with review on."}
            {state.on && !state.emailReady && " Email sending isn't set up yet, so nothing goes out until it is."}
          </p>
        </div>
        <div className="row wrap" style={{ gap: 8, flex: "none" }}>
          {state.on && !state.pausedLabel && PAUSES.map((p) => (
            <button key={p.hours} className="btn btn-sm" onClick={() => pause(p.hours)} disabled={pending}>{p.label}</button>
          ))}
          {state.on && state.pausedLabel && <button className="btn btn-sm" onClick={() => pause(null)} disabled={pending}>Resume now</button>}
          {state.on ? (
            <>
              <button className="btn btn-sm" onClick={() => setEditing((v) => !v)} disabled={pending}>Change settings</button>
              <button className="btn btn-sm btn-primary" onClick={() => save(false)} disabled={pending}>{pending ? "Saving…" : "Turn off"}</button>
            </>
          ) : (
            <button className="btn btn-sm btn-primary" onClick={() => setEditing((v) => !v)} disabled={pending}>Turn on</button>
          )}
        </div>
      </div>

      {editing && (
        <div className="auto-form">
          <fieldset className="choice" style={{ gridColumn: "1 / -1" }}>
            <legend className="small">When orders go out</legend>
            <label className="check">
              <input type="radio" name="timing" checked={timing === "order_day"} onChange={() => setTiming("order_day")} />
              <span><strong>On each vendor's order days</strong>, at its cutoff time. Batches everything approved since the last order. Set days and cutoffs in Settings → Vendors; a vendor with no days set orders daily.</span>
            </label>
            <label className="check">
              <input type="radio" name="timing" checked={timing === "on_approval"} onChange={() => setTiming("on_approval")} />
              <span><strong>As soon as items are approved.</strong> Fastest, but more small orders.</span>
            </label>
          </fieldset>
          <label className="field">
            Largest single order ($)
            <input inputMode="decimal" value={poCap} onChange={(e) => setPoCap(e.target.value)} placeholder="No limit" />
          </label>
          <label className="field">
            Most to send in a day ($)
            <input inputMode="decimal" value={dailyCap} onChange={(e) => setDailyCap(e.target.value)} placeholder="No limit" />
          </label>
          <p className="small muted">Orders over a limit, vendors without an order email and items that aren't in the catalog always wait for someone to send them.</p>
          {error && <p className="small error-text" role="alert">{error}</p>}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-primary" onClick={() => save(true)} disabled={pending}>{pending ? "Saving…" : state.on ? "Save settings" : "Turn on auto-purchasing"}</button>
            <button className="btn btn-ghost" onClick={() => setEditing(false)} disabled={pending}>Cancel</button>
          </div>
        </div>
      )}
      {!editing && error && <p className="small error-text" role="alert" style={{ padding: "0 20px 14px" }}>{error}</p>}
    </section>
  );
}
