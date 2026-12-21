"use client";

import { useState, useTransition } from "react";
import { sendRecommended, setVendorAuto } from "../actions";
import { useToast } from "../toast";
import type { PlanLine } from "@/lib/order-plan";

export type PlanView = {
  vendor_id: string;
  vendor: string;
  email: string | null;
  total: number;
  lines: PlanLine[];
  sendLabel: string | null; // "today 10:00 AM", "now"
  blocked: string | null;
  leadLabel: string | null;
  hold: boolean;
  skipped: boolean;
  skipUntil: string | null; // what "Skip this one" sets
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function pricesFor(lines: PlanLine[]) {
  return Object.fromEntries(lines.filter((l) => l.switched && l.price != null).map((l) => [l.id, l.price!]));
}

/** The cheapest-vendor plan, each vendor's send time under auto-purchasing, and the overrides. */
export function RecommendedOrders({ groups, savings, needsSource, autoOn, paused, canSend }: {
  groups: PlanView[]; savings: number; needsSource: number; autoOn: boolean; paused: boolean; canSend: boolean;
}) {
  const [confirming, setConfirming] = useState<string | null>(null); // vendor id, or "all"
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const total = groups.reduce((s, g) => s + g.total, 0);
  const switched = groups.flatMap((g) => g.lines).filter((l) => l.switched).length;

  function send(gs: PlanView[]) {
    setError(null);
    start(async () => {
      const res = await sendRecommended({ groups: gs.map((g) => ({ vendor_id: g.vendor_id, line_ids: g.lines.map((l) => l.id), prices: pricesFor(g.lines) })) });
      if ("error" in res && res.error) return setError(res.error);
      if (!("ok" in res)) return;
      const results = res.results ?? [];
      const sent = results.filter((r) => r.poNumber);
      const anyNote = results.some((r) => r.note);
      toast(`${sent.length} PO${sent.length === 1 ? "" : "s"} created${anyNote ? ". Some need a PDF sent by hand." : "."}`, { kind: anyNote ? "error" : "ok" });
      setConfirming(null);
      window.location.reload();
    });
  }

  function vendorAction(g: PlanView, action: "hold" | "release" | "skip" | "unskip") {
    setError(null);
    start(async () => {
      const res = await setVendorAuto({ vendor_id: g.vendor_id, action, skip_until: action === "skip" ? g.skipUntil ?? undefined : undefined });
      if ("error" in res && res.error) return setError(res.error);
      toast({ hold: `${g.vendor} is on hold.`, release: `${g.vendor} released.`, skip: `Skipped ${g.vendor}'s next order.`, unskip: `${g.vendor} back on schedule.` }[action]);
    });
  }

  function statusPill(g: PlanView) {
    if (!autoOn) return null;
    if (g.hold) return <span className="pill pill-warn">On hold</span>;
    if (g.blocked) return <span className="pill pill-warn" title={g.blocked}>Waiting: {g.blocked.toLowerCase()}</span>;
    if (paused) return <span className="pill">Paused · then {g.sendLabel}</span>;
    if (g.sendLabel) return <span className="pill pill-good">{g.sendLabel === "now" ? "Sending now" : `Sends ${g.sendLabel}`}{g.skipped ? " (skipped one)" : ""}</span>;
    return null;
  }

  return (
    <section className="card" aria-labelledby="plan-title" style={{ marginBottom: 20 }}>
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <h2 id="plan-title">Recommended orders</h2>
            {!autoOn && <span className="pill pill-warn">Review before sending</span>}
          </div>
          <p className="small muted">
            {groups.length
              ? `${groups.length} order${groups.length === 1 ? "" : "s"} · est. ${money(total)}${savings > 0 ? ` · saves ${money(savings)} by moving ${switched} item${switched === 1 ? "" : "s"} to a cheaper vendor` : " · every item is already at its cheapest known vendor"}`
              : "Nothing approved that can be ordered from a catalog vendor yet."}
          </p>
        </div>
        {canSend && groups.length > 1 && (confirming === "all" ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <span className="small">Send {groups.length} POs for {money(total)}?</span>
            <button className="btn btn-primary btn-sm" onClick={() => send(groups)} disabled={pending}>{pending ? "Sending…" : "Yes, send all"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(null)} disabled={pending}>Cancel</button>
          </div>
        ) : (
          <button className="btn btn-sm" onClick={() => setConfirming("all")} disabled={pending}>Send all now</button>
        ))}
      </div>

      {groups.map((g) => (
        <div key={g.vendor_id} className="plan-vendor">
          <div className="row between wrap" style={{ gap: 8 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <strong>{g.vendor}</strong>
              {statusPill(g)}
            </div>
            <span className="small muted">{g.email ?? "No order email. Saves as a PDF only"}{g.leadLabel ? ` · ${g.leadLabel}` : ""} · <span className="num">{money(g.total)}</span></span>
          </div>
          <ul className="plan-lines">
            {g.lines.map((l) => (
              <li key={l.id}>
                <span>
                  {l.qty}{l.unit ? ` ${l.unit}` : ""} × {l.description}
                  {l.switched && l.usualPrice != null && l.price != null && (
                    <span className="plan-switch"> · {money(l.usualPrice - l.price)} less each than {l.usualVendor}</span>
                  )}
                </span>
                <span className="num">{l.price != null ? money(l.price * l.qty) : "No price"}</span>
              </li>
            ))}
          </ul>
          {canSend && (
            <div className="row wrap" style={{ gap: 6, marginTop: 10 }}>
              {confirming === g.vendor_id ? (
                <>
                  <span className="small">Send {g.vendor} {money(g.total)} now?</span>
                  <button className="btn btn-primary btn-sm" onClick={() => send([g])} disabled={pending}>{pending ? "Sending…" : "Yes, send"}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(null)} disabled={pending}>Cancel</button>
                </>
              ) : (
                <>
                  <button className="btn btn-sm btn-primary" onClick={() => setConfirming(g.vendor_id)} disabled={pending}>Send now</button>
                  {autoOn && (g.hold
                    ? <button className="btn btn-sm" onClick={() => vendorAction(g, "release")} disabled={pending}>Release hold</button>
                    : <button className="btn btn-sm" onClick={() => vendorAction(g, "hold")} disabled={pending}>Hold</button>)}
                  {autoOn && !g.hold && (g.skipped
                    ? <button className="btn btn-sm btn-ghost" onClick={() => vendorAction(g, "unskip")} disabled={pending}>Undo skip</button>
                    : g.skipUntil && <button className="btn btn-sm btn-ghost" onClick={() => vendorAction(g, "skip")} disabled={pending}>Skip this one</button>)}
                </>
              )}
            </div>
          )}
        </div>
      ))}
      {needsSource > 0 && (
        <p className="small muted" style={{ padding: "0 20px 14px" }}>
          {needsSource} item{needsSource === 1 ? " isn't" : "s aren't"} in the catalog, so {needsSource === 1 ? "it isn't" : "they aren't"} included. Pick a source for {needsSource === 1 ? "it" : "them"} below.
        </p>
      )}
      {error && <p className="small error-text" role="alert" style={{ padding: "0 20px 14px" }}>{error}</p>}
    </section>
  );
}
