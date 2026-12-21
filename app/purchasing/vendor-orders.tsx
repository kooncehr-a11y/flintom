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
  orderDaysLabel: string | null;
  orderDayDue: boolean;
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function pricesFor(lines: PlanLine[]) {
  return Object.fromEntries(lines.filter((l) => l.switched && l.price != null).map((l) => [l.id, l.price!]));
}

/** Same item from several departments becomes one row. */
function combineLines(lines: PlanLine[]) {
  const rows = new Map<string, { key: string; description: string; unit: string | null; qty: number; price: number | null; from: Map<string, number>; switched: boolean; usualVendor: string; usualPrice: number | null }>();
  for (const l of lines) {
    const key = `${l.description}|${l.unit ?? ""}`;
    const r = rows.get(key) ?? { key, description: l.description, unit: l.unit, qty: 0, price: l.price, from: new Map<string, number>(), switched: l.switched, usualVendor: l.usualVendor, usualPrice: l.usualPrice };
    r.qty += l.qty;
    r.from.set(l.department, (r.from.get(l.department) ?? 0) + l.qty);
    rows.set(key, r);
  }
  return [...rows.values()].map((r) => ({ ...r, fromLabel: r.from.size === 1 ? [...r.from.keys()][0] : [...r.from.entries()].map(([d, q]) => `${d} (${q})`).join(", ") }));
}

/** One card per vendor: what's going to them, when it sends, and the overrides (send now, hold, skip). */
export function VendorOrders({ groups, savings, autoOn, paused, canSend }: {
  groups: PlanView[]; savings: number; autoOn: boolean; paused: boolean; canSend: boolean;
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
    if (g.sendLabel && g.skipped) return <span className="pill" title="You skipped the next send. Undo skip to send on the normal schedule.">Skipped. Now sends {g.sendLabel}</span>;
    if (g.sendLabel) return <span className="pill pill-good">{g.sendLabel === "now" ? "Sending now" : `Sends ${g.sendLabel}`}</span>;
    return null;
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <p className="small muted">
          {`${groups.length} order${groups.length === 1 ? "" : "s"} · est. ${money(total)}`}
          {savings > 0 ? ` · saves ${money(savings)} by moving ${switched} item${switched === 1 ? "" : "s"} to a cheaper vendor` : ""}
        </p>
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

      {groups.map((g) => {
        const rows = combineLines(g.lines);
        return (
          <section key={g.vendor_id} className="card" aria-labelledby={`v-${g.vendor_id}`}>
            <div className="card-head">
              <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                <div className="row wrap" style={{ gap: 8 }}>
                  <h2 id={`v-${g.vendor_id}`}>{g.vendor}</h2>
                  {statusPill(g)}
                  {g.orderDaysLabel && <span className={`pill ${g.orderDayDue ? "pill-accent" : ""}`}>{g.orderDaysLabel}</span>}
                </div>
                <span className="small muted">
                  {g.email ? `PO goes to ${g.email}` : "No order email yet. Sending saves a PDF you can send yourself."}
                  {g.leadLabel ? ` · ${g.leadLabel}` : ""}
                </span>
              </div>
              {canSend && (
                <div className="row wrap" style={{ gap: 6 }}>
                  {confirming === g.vendor_id ? (
                    <>
                      <span className="small">Send {money(g.total)} now?</span>
                      <button className="btn btn-primary btn-sm" onClick={() => send([g])} disabled={pending}>{pending ? "Sending…" : "Yes, send"}</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(null)} disabled={pending}>Cancel</button>
                    </>
                  ) : (
                    <>
                      {autoOn && !g.hold && (g.skipped
                        ? <button className="btn btn-sm btn-ghost" onClick={() => vendorAction(g, "unskip")} disabled={pending}>Undo skip</button>
                        : g.skipUntil && <button className="btn btn-sm btn-ghost" onClick={() => vendorAction(g, "skip")} disabled={pending}>Skip this one</button>)}
                      {autoOn && (g.hold
                        ? <button className="btn btn-sm" onClick={() => vendorAction(g, "release")} disabled={pending}>Release hold</button>
                        : <button className="btn btn-sm" onClick={() => vendorAction(g, "hold")} disabled={pending}>Hold</button>)}
                      <button className="btn btn-sm btn-primary" onClick={() => setConfirming(g.vendor_id)} disabled={pending}>Send now</button>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="tbl-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: "40%" }}>Item</th>
                    <th scope="col" style={{ width: "14%" }}>Qty</th>
                    <th scope="col" style={{ width: "28%" }}>Requested by</th>
                    <th scope="col" className="num" style={{ width: "18%" }}>Est.</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <th scope="row">
                        {r.description}
                        {r.switched && r.usualPrice != null && r.price != null && (
                          <span className="plan-switch"> · {money(r.usualPrice - r.price)} less each than {r.usualVendor}</span>
                        )}
                      </th>
                      <td>{r.qty} {r.unit ?? ""}</td>
                      <td className="muted">{r.fromLabel}</td>
                      <td className="num">{r.price != null ? money(r.price * r.qty) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th scope="row">Total</th><td></td><td></td><td className="num">{money(g.total)}</td></tr>
                </tfoot>
              </table>
            </div>
          </section>
        );
      })}
      {error && <p className="small error-text" role="alert">{error}</p>}
    </div>
  );
}
