"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { reorderShortages, saveReceipt } from "../actions";
import { shrinkPhoto } from "../new/photo";
import { useToast } from "../toast";
import { CameraIcon } from "../icons";

type Row = { key: string; description: string; qty: number; unit: string | null; received: number | null; ids: { id: string; qty: number }[] };
export type OpenOrder = { id: string; po_number: number; vendor: string; sent: string; expected: string | null; partial: boolean; rows: Row[] };
type Counts = Record<string, { n: number; confident: boolean }>;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const defaults = (o: OpenOrder): Counts => Object.fromEntries(o.rows.map((r) => [r.key, { n: r.received ?? r.qty, confident: true }]));

/** The delivery screen for a phone at the dock: snap the slip (or pick the order), check the counts, save. */
export function Receiving({ orders: initial }: { orders: OpenOrder[] }) {
  const toast = useToast();
  const [orders, setOrders] = useState(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts>({});
  const [matchNote, setMatchNote] = useState<string | null>(null);
  const [slipNotes, setSlipNotes] = useState<{ notes: string | null; extras: string[] } | null>(null);
  const [photo, setPhoto] = useState<string | null>(null); // a slip we couldn't match yet
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; vendor: string; po: number; short: { description: string; missing: number; unit: string | null }[] } | null>(null);
  const [saving, start] = useTransition();

  const order = orders.find((o) => o.id === selectedId) ?? null;

  function open(o: OpenOrder) {
    setSelectedId(o.id);
    setCounts(defaults(o));
    setMatchNote(null);
    setSlipNotes(null);
    setError(null);
  }
  function back() {
    setSelectedId(null);
    setPhoto(null);
    setMatchNote(null);
    setSlipNotes(null);
    setError(null);
  }

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const { base64 } = await shrinkPhoto(file, 1600);
      if (order) {
        // Order already chosen: just count against it.
        const res = await fetch(`/api/orders/${order.id}/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "slip", image: base64 }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
        applyRead(order, data);
        return;
      }
      const res = await fetch("/api/receive/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: base64 }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      const hit = orders.find((o) => o.id === data.order_id);
      if (!hit || !data.result) {
        setPhoto(base64);
        setMatchNote(data.reason ? `Couldn't tell which order this slip is for (${String(data.reason).replace(/\.$/, "")}). Pick it below.` : "Couldn't tell which order this slip is for. Pick it below.");
        return;
      }
      setPhoto(null);
      setSelectedId(hit.id);
      setMatchNote(`Matched to PO #${hit.po_number} · ${hit.vendor}${data.reason ? `: ${String(data.reason).replace(/\.$/, "")}` : ""}.`);
      applyRead(hit, data.result, true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  function applyRead(o: OpenOrder, data: { rows: { key: string; received: number; confident: boolean }[]; notes: string | null; extras: string[] }, matched = false) {
    setCounts(Object.fromEntries(data.rows.map((r) => [r.key, { n: r.received, confident: r.confident }])));
    setSlipNotes({ notes: data.notes, extras: data.extras ?? [] });
    const short = data.rows.filter((r) => r.received < (o.rows.find((x) => x.key === r.key)?.qty ?? 0)).length;
    if (!matched) toast(short ? `Read the slip · ${short} short` : "Read the slip · everything arrived");
  }

  // A slip we couldn't match: pick the order, then count that photo against it.
  async function pickForPhoto(o: OpenOrder) {
    if (!photo) return open(o);
    setError(null);
    setReading(true);
    try {
      const res = await fetch(`/api/orders/${o.id}/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "slip", image: photo }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      setSelectedId(o.id);
      setPhoto(null);
      setMatchNote(null);
      applyRead(o, data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  function save() {
    if (!order) return;
    setError(null);
    start(async () => {
      const res = await saveReceipt({ po_id: order.id, rows: order.rows.map((r) => ({ ids: r.ids, received: counts[r.key]?.n ?? 0 })) });
      if ("error" in res && res.error) return setError(res.error);
      const short = order.rows
        .filter((r) => (counts[r.key]?.n ?? 0) < r.qty)
        .map((r) => ({ description: r.description, missing: r.qty - (counts[r.key]?.n ?? 0), unit: r.unit }));
      setDone({ id: order.id, vendor: order.vendor, po: order.po_number, short });
      // Fully received orders leave the list; short ones stay open until the rest arrives or is reordered.
      if (res.ok && res.status === "received") setOrders((os) => os.filter((o) => o.id !== order.id));
      back();
    });
  }

  function reorder(id: string) {
    start(async () => {
      const res = await reorderShortages(id);
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast("ok" in res && res.created ? "Short items are back on the order sheet" : "Those were already reordered");
      setDone(null);
    });
  }

  const snap = (label: string) => (
    <>
      <input type="file" accept="image/*" capture="environment" className="sr-only" id="slip-photo" onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
      <label htmlFor="slip-photo" className="btn btn-primary btn-block" aria-disabled={reading} style={{ minHeight: 52 }}>
        <CameraIcon size={20} />{reading ? "Reading the slip…" : label}
      </label>
    </>
  );

  if (order) {
    const shortCount = order.rows.filter((r) => (counts[r.key]?.n ?? 0) < r.qty).length;
    return (
      <div className="stack" style={{ gap: 16 }}>
        <button className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={back}>← All deliveries</button>
        <div className="page-head">
          <span className="eyebrow">PO #{order.po_number} · sent {day(order.sent)}</span>
          <h1>{order.vendor}</h1>
        </div>
        {matchNote && <p className="small" role="status">{matchNote} <button className="btn btn-ghost btn-sm" onClick={back}>Wrong order?</button></p>}
        {(slipNotes?.notes || (slipNotes?.extras.length ?? 0) > 0) && (
          <div className="warn small">
            {slipNotes?.notes && <p>{slipNotes.notes}</p>}
            {(slipNotes?.extras.length ?? 0) > 0 && <p>Not on the order: {slipNotes!.extras.join(", ")}</p>}
          </div>
        )}
        <section className="card" aria-label="What arrived">
          <ul className="lines">
            {order.rows.map((r) => {
              const c = counts[r.key] ?? { n: r.qty, confident: true };
              const short = c.n < r.qty;
              return (
                <li key={r.key} className={c.confident ? undefined : "flag"}>
                  <div className="line-main">
                    <span className="line-title">{r.description}</span>
                    <span className={`pill ${short ? (c.n === 0 ? "pill-bad" : "pill-warn") : "pill-good"}`} style={{ alignSelf: "flex-start" }}>
                      {c.n} of {r.qty}{r.unit ? ` ${r.unit}` : ""}{short ? ` · ${r.qty - c.n} short` : " · all here"}{c.confident ? "" : " · check"}
                    </span>
                  </div>
                  <div className="stepper">
                    <button className="btn btn-icon" aria-label={`Fewer ${r.description} received`} onClick={() => setCounts((cs) => ({ ...cs, [r.key]: { n: Math.max(0, c.n - 1), confident: true } }))}>−</button>
                    <output aria-live="polite">{c.n}</output>
                    <button className="btn btn-icon" aria-label={`More ${r.description} received`} onClick={() => setCounts((cs) => ({ ...cs, [r.key]: { n: c.n + 1, confident: true } }))}>+</button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="card-foot stack" style={{ gap: 10 }}>
            <button className="btn btn-primary btn-block" style={{ minHeight: 52 }} disabled={saving || reading} onClick={save}>
              {saving ? "Saving…" : shortCount ? `Save · ${shortCount} item${shortCount === 1 ? "" : "s"} short` : "Save · everything arrived"}
            </button>
            {error && <p className="error" role="alert">{error}</p>}
          </div>
        </section>
        <div>{snap(slipNotes ? "Retake packing slip" : "Snap packing slip to fill this in")}</div>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <h1 className="page-title">Deliveries</h1>
        <p className="small muted">{orders.length ? "Snap the packing slip and the app finds the order and counts what came. Or tap an order." : "Nothing is waiting for delivery."}</p>
      </div>

      {done && (
        <section className="card card-pad stack" role="status" style={{ gap: 8 }}>
          <strong>{done.short.length ? `Saved · ${done.vendor} PO #${done.po} came up short` : `Saved · ${done.vendor} PO #${done.po} received`}</strong>
          {done.short.length > 0 && (
            <>
              <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
                {done.short.map((s) => <li key={s.description}>{s.missing}{s.unit ? ` ${s.unit}` : ""} short: {s.description}</li>)}
              </ul>
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn btn-primary btn-sm" disabled={saving} onClick={() => reorder(done.id)}>Reorder what's short</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setDone(null)}>Not now</button>
              </div>
            </>
          )}
          <Link className="small" href={`/orders/${done.id}`}>Check the invoice for this order</Link>
        </section>
      )}

      {orders.length > 0 && <div>{snap(photo ? "Retake packing slip" : "Snap packing slip")}</div>}
      {matchNote && photo && <div className="warn small" role="status">{matchNote}</div>}
      {error && <p className="error" role="alert">{error}</p>}

      <ul className="stack" style={{ gap: 10, listStyle: "none", padding: 0, margin: 0 }}>
        {orders.map((o) => {
          const late = o.expected && new Date(o.expected).getTime() < Date.now() - 86400_000;
          return (
            <li key={o.id}>
              <button className="card card-pad row between" style={{ width: "100%", textAlign: "left", gap: 12, minHeight: 64 }} onClick={() => pickForPhoto(o)} disabled={reading}>
                <span className="stack" style={{ gap: 2 }}>
                  <strong>{o.vendor}</strong>
                  <span className="small muted">PO #{o.po_number} · sent {day(o.sent)} · {o.rows.length} item{o.rows.length === 1 ? "" : "s"}{o.expected ? ` · expected ${day(o.expected)}` : ""}</span>
                </span>
                <span className={`pill ${late ? "pill-warn" : o.partial ? "pill-warn" : ""}`}>{late ? "Late" : o.partial ? "Partly in" : photo ? "This one" : "Receive"}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
