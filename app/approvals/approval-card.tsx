"use client";

import { useState, useTransition } from "react";
import { decideRequisition } from "../actions";
import { money } from "@/lib/format";
import { useToast } from "../toast";

export type PendingReq = {
  id: string;
  created_at: string;
  note: string | null;
  source: string;
  department: string;
  requester: string;
  budget: number | null;
  spent: number;
  lines: { id: string; description: string; qty: number; unit: string | null; price: number | null; recentOrders: number; unmatched: boolean }[];
};

const sourceLabel: Record<string, string> = { rec_sheet: "Rec sheet photo", restock: "Restock photo", manual: "Typed in" };

export function ApprovalCard({ req, canDecide }: { req: PendingReq; canDecide: boolean }) {
  const [qtys, setQtys] = useState<Record<string, number>>(Object.fromEntries(req.lines.map((l) => [l.id, l.qty])));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [gone, setGone] = useState<null | "approved" | "denied">(null);
  const toast = useToast();

  const total = req.lines.reduce((s, l) => s + (qtys[l.id] ?? 0) * (l.price ?? 0), 0);
  const itemCount = req.lines.filter((l) => (qtys[l.id] ?? 0) > 0).length;
  const flags = [
    ...req.lines.filter((l) => l.recentOrders >= 2).map((l) => `${l.description} was already approved ${l.recentOrders} times this week.`),
    ...req.lines.filter((l) => l.unmatched).map((l) => `“${l.description}” isn't in the catalog, so it has no vendor or price yet.`),
  ];
  const after = req.spent + total;

  function decide(decision: "approved" | "denied") {
    setError(null);
    setGone(decision); // hide right away; put it back if the save fails
    start(async () => {
      const res = await decideRequisition({ requisition_id: req.id, decision, qtys });
      if ("error" in res && res.error) {
        setGone(null);
        setError(res.error);
        toast(res.error, { kind: "error" });
        return;
      }
      toast(decision === "approved" ? `Approved · ${req.department} is on the order sheet` : "Request denied");
    });
  }

  if (gone) return null;

  return (
    <section className="card" aria-labelledby={`req-${req.id}`}>
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <span className="small muted">
            {req.department} · {req.requester} · {new Date(req.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {sourceLabel[req.source] ?? req.source}
          </span>
          <h2 id={`req-${req.id}`}>{itemCount} item{itemCount === 1 ? "" : "s"} · {money(total)}</h2>
        </div>
      </div>

      <div className="card-pad stack">
        {req.budget != null && (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row between small"><strong>{req.department} budget this month</strong><span className="muted">{money(req.spent)} of {money(req.budget)}</span></div>
            <div className="bar" aria-hidden="true">
              <span style={{ width: `${Math.min(100, (req.spent / req.budget) * 100)}%` }} />
              <span style={{ width: `${Math.max(0, Math.min(100, (after / req.budget) * 100) - Math.min(100, (req.spent / req.budget) * 100))}%` }} />
            </div>
            <span className="small muted">This request brings it to {money(after)} ({Math.round((after / req.budget) * 100)}%)</span>
          </div>
        )}
        {flags.length > 0 && (
          <div className="warn stack" style={{ gap: 6 }}>
            <strong className="small" style={{ textTransform: "uppercase", letterSpacing: ".04em" }}>Worth a look</strong>
            {flags.map((f) => <span key={f} className="small">{f}</span>)}
          </div>
        )}
        {req.note && <p className="small"><strong>Note:</strong> {req.note}</p>}
      </div>

      <ul className="lines" style={{ borderTop: "1px solid var(--line)" }}>
        {req.lines.map((l) => (
          <li key={l.id}>
            <div className="stack" style={{ gap: 2 }}>
              <span style={{ fontWeight: 600, textDecoration: (qtys[l.id] ?? 0) === 0 ? "line-through" : undefined }}>{l.description}</span>
              <span className="small muted">{l.price != null ? `${money(l.price)} / ${l.unit ?? "each"}` : l.unit ?? "No price yet"}</span>
            </div>
            {canDecide ? (
              <div className="stepper">
                <button className="btn btn-icon" aria-label={`Less ${l.description}`} onClick={() => setQtys((q) => ({ ...q, [l.id]: Math.max(0, (q[l.id] ?? 0) - 1) }))}>−</button>
                <output aria-live="polite">{qtys[l.id]}</output>
                <button className="btn btn-icon" aria-label={`More ${l.description}`} onClick={() => setQtys((q) => ({ ...q, [l.id]: (q[l.id] ?? 0) + 1 }))}>+</button>
              </div>
            ) : (
              <strong>{l.qty}</strong>
            )}
          </li>
        ))}
      </ul>

      {canDecide && (
        <div className="card-foot">
          <button className="btn btn-primary btn-block" disabled={pending || itemCount === 0} onClick={() => decide("approved")}>
            {pending ? "Saving…" : "Approve and send to purchasing"}
          </button>
          <button className="btn btn-danger" disabled={pending} onClick={() => decide("denied")}>Deny</button>
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}
    </section>
  );
}
