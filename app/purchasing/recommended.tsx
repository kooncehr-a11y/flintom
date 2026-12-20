"use client";

import { useState, useTransition } from "react";
import { sendRecommended, setAutoOrder } from "../actions";
import { useToast } from "../toast";
import type { PlanGroup } from "@/lib/order-plan";

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** The cheapest-vendor plan for everything approved, with one "send all" and the auto-send switch. */
export function RecommendedOrders({ groups, savings, needsSource, autoSend, emailReady, canSend }: {
  groups: PlanGroup[]; savings: number; needsSource: number; autoSend: boolean; emailReady: boolean; canSend: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [auto, setAuto] = useState(autoSend);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const total = groups.reduce((s, g) => s + g.total, 0);
  const switched = groups.flatMap((g) => g.lines).filter((l) => l.switched).length;

  function sendAll() {
    setError(null);
    start(async () => {
      const res = await sendRecommended({
        groups: groups.map((g) => ({
          vendor_id: g.vendor_id,
          line_ids: g.lines.map((l) => l.id),
          prices: Object.fromEntries(g.lines.filter((l) => l.switched && l.price != null).map((l) => [l.id, l.price!])),
        })),
      });
      if ("error" in res && res.error) return setError(res.error);
      if (!("ok" in res)) return;
      const results = res.results ?? [];
      const sent = results.filter((r) => r.poNumber);
      const anyNote = results.some((r) => r.note);
      toast(`${sent.length} PO${sent.length === 1 ? "" : "s"} created${anyNote ? ". Some need a PDF sent by hand." : "."}`, { kind: anyNote ? "error" : "ok" });
      setConfirming(false);
      window.location.reload();
    });
  }

  function toggleAuto(on: boolean) {
    setError(null);
    setAuto(on);
    start(async () => {
      const res = await setAutoOrder(on);
      if ("error" in res && res.error) { setAuto(!on); return setError(res.error); }
      toast(on ? "Approved orders will now go out automatically." : "Orders will wait here for review.");
    });
  }

  return (
    <section className="card" aria-labelledby="plan-title" style={{ marginBottom: 20 }}>
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <h2 id="plan-title">Recommended orders</h2>
            {auto ? <span className="pill pill-good">Sending automatically</span> : <span className="pill pill-warn">Review before sending</span>}
          </div>
          <p className="small muted">
            {groups.length
              ? `${groups.length} order${groups.length === 1 ? "" : "s"} · est. ${money(total)}${savings > 0 ? ` · saves ${money(savings)} by moving ${switched} item${switched === 1 ? "" : "s"} to a cheaper vendor` : " · every item is already at its cheapest known vendor"}`
              : "Nothing approved that can be ordered from a catalog vendor yet."}
          </p>
        </div>
      </div>

      {groups.map((g) => (
        <div key={g.vendor_id} className="plan-vendor">
          <div className="row between wrap" style={{ gap: 8 }}>
            <strong>{g.vendor}</strong>
            <span className="small muted">{g.email ?? "No order email. Saves as a PDF only"} · <span className="num">{money(g.total)}</span></span>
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
        </div>
      ))}
      {needsSource > 0 && (
        <p className="small muted" style={{ padding: "0 20px 14px" }}>
          {needsSource} item{needsSource === 1 ? " isn't" : "s aren't"} in the catalog, so {needsSource === 1 ? "it isn't" : "they aren't"} included. Pick a source for {needsSource === 1 ? "it" : "them"} below.
        </p>
      )}

      {canSend && (
        <div className="plan-foot">
          <div className="stack" style={{ gap: 4, maxWidth: 560 }}>
            <label className="check">
              <input type="checkbox" checked={auto} disabled={pending} onChange={(e) => toggleAuto(e.target.checked)} />
              Send approved orders automatically
            </label>
            <span className="small muted">
              We recommend reviewing first. When this is on, approved catalog items are emailed to the cheapest vendor you buy from as soon as they're approved.
              {!emailReady && " Email isn't set up yet, so nothing goes out until it is."}
            </span>
          </div>
          {groups.length > 0 && (confirming ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <span className="small">Send {groups.length} PO{groups.length === 1 ? "" : "s"} for {money(total)}?</span>
              <button className="btn btn-primary" onClick={sendAll} disabled={pending}>{pending ? "Sending…" : "Yes, send"}</button>
              <button className="btn btn-ghost" onClick={() => setConfirming(false)} disabled={pending}>Cancel</button>
            </div>
          ) : (
            <button className="btn btn-primary" onClick={() => setConfirming(true)} disabled={pending}>Review done, send all</button>
          ))}
        </div>
      )}
      {error && <p className="small error-text" role="alert" style={{ padding: "0 20px 14px" }}>{error}</p>}
    </section>
  );
}
