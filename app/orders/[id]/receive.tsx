"use client";

import { useState, useTransition } from "react";
import { reorderShortages, saveReceipt } from "../../actions";
import { shrinkPhoto } from "../../new/photo";
import { useToast } from "../../toast";
import { CameraIcon } from "../../icons";

type Row = { key: string; description: string; qty: number; unit: string | null; received: number | null; ids: { id: string; qty: number }[] };

export function ReceiveCard({ poId, rows }: { poId: string; rows: Row[] }) {
  const toast = useToast();
  const alreadyReceived = rows.some((r) => r.received != null);
  const [open, setOpen] = useState(!alreadyReceived);
  const [counts, setCounts] = useState<Record<string, { n: number; confident: boolean }>>(
    Object.fromEntries(rows.map((r) => [r.key, { n: r.received ?? r.qty, confident: true }])),
  );
  const [reading, setReading] = useState(false);
  const [notes, setNotes] = useState<string | null>(null);
  const [extras, setExtras] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const { base64 } = await shrinkPhoto(file, 1600);
      const res = await fetch(`/api/orders/${poId}/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "slip", image: base64 }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      setCounts(Object.fromEntries(data.rows.map((r: { key: string; received: number; confident: boolean }) => [r.key, { n: r.received, confident: r.confident }])));
      setNotes(data.notes);
      setExtras(data.extras ?? []);
      const short = data.rows.filter((r: { key: string; received: number }) => r.received < (rows.find((x) => x.key === r.key)?.qty ?? 0)).length;
      toast(short ? `Read the slip · ${short} short` : "Read the slip · everything arrived");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  function save() {
    setError(null);
    start(async () => {
      const res = await saveReceipt({ po_id: poId, rows: rows.map((r) => ({ ids: r.ids, received: counts[r.key]?.n ?? 0 })) });
      if ("error" in res && res.error) return setError(res.error);
      toast(res.ok && res.status === "partial" ? "Saved · marked partly received" : "Saved · order received");
      setOpen(false);
    });
  }

  const shortRows = rows.filter((r) => r.received != null && r.received < r.qty);

  function reorder() {
    start(async () => {
      const res = await reorderShortages(poId);
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast("ok" in res && res.created ? `${shortRows.length} short item(s) are back on the order sheet` : "Those were already reordered");
    });
  }

  if (!open) {
    return (
      <section className="card card-pad row between wrap">
        <div className="stack" style={{ gap: 2 }}>
          <h2>Receiving</h2>
          <span className="small muted">
            {rows.filter((r) => r.received != null && r.received < r.qty).length
              ? `${rows.filter((r) => r.received != null && r.received < r.qty).length} item(s) came up short`
              : "Everything ordered was received"}
          </span>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {shortRows.length > 0 && <button className="btn btn-primary" disabled={saving} onClick={reorder}>Reorder what's short</button>}
          <button className="btn" onClick={() => setOpen(true)}>Edit counts</button>
        </div>
      </section>
    );
  }

  return (
    <section className="card" aria-labelledby="recv">
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <h2 id="recv">Receive this delivery</h2>
          <span className="small muted">Snap the packing slip, or adjust the counts by hand.</span>
        </div>
        <div>
          <input type="file" accept="image/*" capture="environment" className="sr-only" id="slip-photo" onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          <label htmlFor="slip-photo" className="btn" aria-disabled={reading}><CameraIcon size={18} />{reading ? "Reading…" : "Snap packing slip"}</label>
        </div>
      </div>
      {(notes || extras.length > 0) && (
        <div className="warn small" style={{ margin: "12px 18px 0" }}>
          {notes && <p>{notes}</p>}
          {extras.length > 0 && <p>Not on the order: {extras.join(", ")}</p>}
        </div>
      )}
      <ul className="lines">
        {rows.map((r) => {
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
      <div className="card-foot">
        <button className="btn btn-primary btn-block" disabled={saving || reading} onClick={save}>{saving ? "Saving…" : "Save what arrived"}</button>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
