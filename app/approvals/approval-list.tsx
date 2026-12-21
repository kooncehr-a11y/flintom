"use client";

import { useMemo, useState, useTransition } from "react";
import { decideMany } from "../actions";
import { money } from "@/lib/format";
import { useToast } from "../toast";
import { ApprovalCard, type PendingReq } from "./approval-card";

/** Why a request needs a human look before it's approved in bulk. Empty means it's routine. */
function concerns(r: PendingReq) {
  const total = r.lines.reduce((s, l) => s + l.qty * (l.price ?? 0), 0);
  const out: string[] = [];
  if (r.lines.some((l) => l.unmatched)) out.push("item not in catalog");
  if (r.lines.some((l) => l.recentOrders >= 2)) out.push("ordered several times this week");
  if (r.budget != null && r.spent + total > r.budget) out.push("over budget");
  return { total, out };
}

/** Requests as one table: tick the routine ones and approve them together, or open any to review and change quantities. */
export function ApprovalList({ reqs, canDecide }: { reqs: PendingReq[]; canDecide: boolean }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Set<string>>(new Set(reqs.length === 1 ? [reqs[0]!.id] : []));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();

  const rows = useMemo(() => reqs.filter((r) => !gone.has(r.id)).map((r) => ({ r, ...concerns(r) })), [reqs, gone]);
  const routine = rows.filter((x) => x.out.length === 0);
  const selected = rows.filter((x) => picked.has(x.r.id));
  const selectedTotal = selected.reduce((s, x) => s + x.total, 0);
  const toggle = (set: Set<string>, id: string) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };

  function approveSelected() {
    setError(null);
    const ids = selected.map((x) => x.r.id);
    start(async () => {
      const res = await decideMany({ ids, decision: "approved" });
      if (!res.ok) return setError(res.error ?? "Couldn't approve those.");
      const failed = new Set(res.failed);
      setGone((g) => new Set([...g, ...ids.filter((id) => !failed.has(id))]));
      setPicked(new Set(ids.filter((id) => failed.has(id))));
      if (failed.size) setError(`${failed.size} couldn't be approved. Open them to see why.`);
      toast(`${res.done} request${res.done === 1 ? "" : "s"} approved and sent to purchasing`);
    });
  }

  if (rows.length === 0) return null;

  return (
    <div className="stack" style={{ gap: 12 }}>
      {canDecide && rows.length > 1 && (
        <div className="row between wrap" style={{ gap: 8 }}>
          <span className="small muted">{routine.length} of {rows.length} look routine: everything is in the catalog, within budget, and not a repeat.</span>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn btn-sm" onClick={() => setPicked(new Set(routine.map((x) => x.r.id)))} disabled={routine.length === 0 || pending}>Select routine ones</button>
            {picked.size > 0 && <button className="btn btn-sm btn-ghost" onClick={() => setPicked(new Set())}>Clear</button>}
          </div>
        </div>
      )}

      <ul className="stack" style={{ gap: 10, listStyle: "none", padding: 0, margin: 0 }}>
        {rows.map(({ r, total, out }) => {
          const isOpen = open.has(r.id);
          const items = r.lines.length;
          return (
            <li key={r.id}>
              <div className="card card-pad row between wrap" style={{ gap: 12, alignItems: "center" }}>
                {canDecide && (
                  <input type="checkbox" aria-label={`Select ${r.department} request from ${r.requester}`} checked={picked.has(r.id)} onChange={() => setPicked((p) => toggle(p, r.id))} style={{ width: 20, height: 20, flex: "none" }} />
                )}
                <div className="stack" style={{ gap: 2, flex: "1 1 220px", minWidth: 0 }}>
                  <strong>{r.department} · {items} item{items === 1 ? "" : "s"} · {money(total)}</strong>
                  <span className="small muted">
                    {r.requester} · {new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </span>
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  {out.map((c) => <span key={c} className="pill pill-warn">{c}</span>)}
                  <button className="btn btn-sm" aria-expanded={isOpen} onClick={() => setOpen((o) => toggle(o, r.id))}>{isOpen ? "Hide" : "Review"}</button>
                </div>
              </div>
              {isOpen && (
                <div style={{ marginTop: 8 }}>
                  <ApprovalCard req={r} canDecide={canDecide} onDecided={() => setGone((g) => new Set([...g, r.id]))} />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {canDecide && picked.size > 0 && (
        <div className="card card-pad row between wrap" style={{ gap: 12, position: "sticky", bottom: 12 }}>
          <span className="small">{selected.length} selected · {money(selectedTotal)}{selected.some((x) => x.out.length) ? ". Some have a flag, so check them first." : ""}</span>
          <button className="btn btn-primary" onClick={approveSelected} disabled={pending}>{pending ? "Approving…" : `Approve ${selected.length} and send to purchasing`}</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
