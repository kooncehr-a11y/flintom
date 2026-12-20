"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createRequisition, submitRestock } from "../actions";
import { money } from "@/lib/format";
import { shrinkPhoto } from "./photo";

type Department = { id: string; name: string };
type Item = { id: string; name: string; unit: string; last_price: number | null };
type Par = { item_id: string; name: string; par: number; price: number | null };
type Location = { id: string; name: string; auto_approve: boolean; pars: Par[] };

type Line = {
  key: string;
  item_id: string | null;
  description: string;
  qty: number;
  unit: string | null;
  confident: boolean;
  alternatives: { id: string; name: string; unit: string }[];
};

type Tab = "rec_sheet" | "restock" | "manual";

export function NewRequest({ departments, items, locations }: { departments: Department[]; items: Item[]; locations: Location[] }) {
  const [tab, setTab] = useState<Tab>("rec_sheet");
  const tabs: { id: Tab; label: string }[] = [
    { id: "rec_sheet", label: "Rec sheet" },
    { id: "restock", label: "Restock" },
    { id: "manual", label: "Type it in" },
  ];
  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label="How to add items">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "restock" ? (
        <Restock locations={locations} />
      ) : (
        <Requisition key={tab} mode={tab} departments={departments} items={items} />
      )}
    </div>
  );
}

function Requisition({ mode, departments, items }: { mode: "rec_sheet" | "manual"; departments: Department[]; items: Item[] }) {
  const router = useRouter();
  const [departmentId, setDepartmentId] = useState(departments[0]?.id ?? "");
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [saving, startSaving] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const total = lines.reduce((s, l) => s + l.qty * (l.item_id ? byId.get(l.item_id)?.last_price ?? 0 : 0), 0);
  const needsCheck = lines.filter((l) => !l.confident).length;

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const { base64, url } = await shrinkPhoto(file);
      setPreview(url);
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "rec_sheet", image: base64, media_type: "image/jpeg" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      if (data.department_id) setDepartmentId(data.department_id);
      setLines(
        data.lines.map((l: { text: string; qty: number; unit: string | null; item_id: string | null; item_name: string | null; confident: boolean; alternatives: Line["alternatives"] }, n: number) => ({
          key: `p${n}-${Date.now()}`,
          item_id: l.item_id,
          description: l.item_name ?? l.text,
          qty: l.qty,
          unit: l.unit,
          confident: l.confident,
          alternatives: l.alternatives,
        })),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  function update(key: string, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function addCatalogItem(id: string) {
    const item = byId.get(id);
    if (!item) return;
    setLines((ls) => [...ls, { key: `m${Date.now()}`, item_id: item.id, description: item.name, qty: 1, unit: item.unit, confident: true, alternatives: [] }]);
  }

  function submit() {
    setError(null);
    if (needsCheck) return setError(`Check the ${needsCheck === 1 ? "highlighted item" : `${needsCheck} highlighted items`} first.`);
    startSaving(async () => {
      const res = await createRequisition({
        department_id: departmentId,
        source: mode,
        note,
        lines: lines.map((l) => ({ item_id: l.item_id, description: l.description, qty: l.qty, unit: l.unit })),
      });
      if ("error" in res && res.error) return setError(res.error);
      setDone(true);
      setLines([]);
      setPreview(null);
      setNote("");
      router.refresh();
    });
  }

  if (done) {
    return (
      <div className="card card-pad stack" role="status">
        <h1>Sent for approval</h1>
        <p className="muted">Your manager will see it under Approvals.</p>
        <button className="btn btn-primary" onClick={() => setDone(false)}>Start another request</button>
      </div>
    );
  }

  return (
    <div className="stack">
      <label className="field">
        Department
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>

      {mode === "rec_sheet" && (
        <div className="dropzone">
          {preview ? <img src={preview} alt="Your rec sheet photo" className="preview" /> : <p className="muted">Take a photo of the paper rec sheet. Lay it flat, in good light.</p>}
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" id="rec-photo" onChange={(e) => onPhoto(e.target.files?.[0])} />
          <label htmlFor="rec-photo" className="btn btn-primary" aria-disabled={reading}>
            {reading ? "Reading the sheet…" : preview ? "Retake photo" : "Snap rec sheet"}
          </label>
        </div>
      )}

      {mode === "manual" && (
        <label className="field">
          Add an item
          <select value="" onChange={(e) => addCatalogItem(e.target.value)}>
            <option value="">Choose from the catalog…</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
          </select>
        </label>
      )}

      {lines.length > 0 && (
        <div className="card">
          <ul className="lines">
            {lines.map((l) => (
              <li key={l.key} className={l.confident ? undefined : "flag"}>
                <div className="stack" style={{ gap: 6, flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{l.description}</span>
                  {!l.confident && (
                    <div className="stack" style={{ gap: 6 }}>
                      <span className="small" style={{ color: "var(--warn-ink)" }}>
                        {l.alternatives.length ? "Not sure. Did you mean…" : l.item_id ? "Not sure this is right. Confirm or pick another." : "Not in the catalog. Keep as written or pick one."}
                      </span>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {l.item_id && <button className="btn" onClick={() => update(l.key, { confident: true })}>Yes, {l.description}</button>}
                        {l.alternatives.map((a) => (
                          <button key={a.id} className="btn" onClick={() => update(l.key, { item_id: a.id, description: a.name, unit: a.unit, confident: true })}>{a.name}</button>
                        ))}
                        {!l.item_id && <button className="btn" onClick={() => update(l.key, { confident: true })}>Keep “{l.description}”</button>}
                      </div>
                    </div>
                  )}
                  {l.unit && l.confident && <span className="small muted">{l.unit}</span>}
                </div>
                <Stepper
                  label={l.description}
                  value={l.qty}
                  onChange={(qty) => (qty <= 0 ? setLines((ls) => ls.filter((x) => x.key !== l.key)) : update(l.key, { qty }))}
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      {lines.length > 0 && (
        <>
          <label className="field">
            Note for manager (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Running low before the weekend" maxLength={500} />
          </label>
          <div className="row between"><span className="muted">Estimated total</span><strong>{money(total)}</strong></div>
          <button className="btn btn-primary btn-block" onClick={submit} disabled={saving}>{saving ? "Sending…" : "Send for approval"}</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function Restock({ locations }: { locations: Location[] }) {
  const router = useRouter();
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const location = locations.find((l) => l.id === locationId);
  const [counts, setCounts] = useState<Record<string, { count: number; confident: boolean }> | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  if (!location) return <p className="muted">No restock locations yet. Ask a manager to set one up with its full-stock amounts.</p>;

  const rows = location.pars.map((p) => {
    const c = counts?.[p.item_id];
    const count = c?.count ?? p.par;
    return { ...p, count, confident: c?.confident ?? true, add: Math.max(0, p.par - count) };
  });
  const addTotal = rows.reduce((s, r) => s + r.add, 0);
  const cost = rows.reduce((s, r) => s + r.add * (r.price ?? 0), 0);

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const { base64, url } = await shrinkPhoto(file);
      setPreview(url);
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "restock", image: base64, media_type: "image/jpeg", location_id: locationId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      setCounts(Object.fromEntries(data.counts.map((c: { item_id: string; count: number; confident: boolean }) => [c.item_id, { count: c.count, confident: c.confident }])));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  function setCount(itemId: string, count: number) {
    setCounts((cs) => ({ ...(cs ?? {}), [itemId]: { count: Math.max(0, count), confident: true } }));
  }

  function submit() {
    setError(null);
    startSaving(async () => {
      const res = await submitRestock({ location_id: locationId, lines: rows.map((r) => ({ item_id: r.item_id, qty: r.add })) });
      if ("error" in res && res.error) return setError(res.error);
      setDone(location!.auto_approve ? "Added to the order sheet." : "Sent for approval.");
      setCounts(null);
      setPreview(null);
      router.refresh();
    });
  }

  if (done) {
    return (
      <div className="card card-pad stack" role="status">
        <h1>{done}</h1>
        <button className="btn btn-primary" onClick={() => setDone(null)}>Check another shelf</button>
      </div>
    );
  }

  return (
    <div className="stack">
      <label className="field">
        Location
        <select value={locationId} onChange={(e) => { setLocationId(e.target.value); setCounts(null); setPreview(null); }}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <div className="dropzone">
        {preview ? <img src={preview} alt="Your shelf photo" className="preview" /> : <p className="muted">Take one photo that shows the whole shelf, front on.</p>}
        <input type="file" accept="image/*" capture="environment" className="sr-only" id="shelf-photo" onChange={(e) => onPhoto(e.target.files?.[0])} />
        <label htmlFor="shelf-photo" className="btn btn-primary">{reading ? "Counting…" : preview ? "Retake photo" : "Snap the shelf"}</label>
      </div>

      {counts && (
        <>
          <p className="small muted">Counted from your photo. Fix any count with − / +.</p>
          <div className="card">
            <ul className="lines">
              {rows.map((r) => (
                <li key={r.item_id} className={r.confident ? undefined : "flag"}>
                  <div className="stack" style={{ gap: 4 }}>
                    <span style={{ fontWeight: 600 }}>{r.name}</span>
                    <span className={`pill ${r.count >= r.par ? "pill-good" : r.count === 0 ? "pill-bad" : "pill-warn"}`} style={{ alignSelf: "flex-start" }}>
                      {r.count} of {r.par}{r.add ? ` · add ${r.add}` : " · full"}{r.confident ? "" : " · check"}
                    </span>
                  </div>
                  <Stepper label={`${r.name} on shelf`} value={r.count} onChange={(v) => setCount(r.item_id, v)} />
                </li>
              ))}
            </ul>
          </div>
          <div className="row between">
            <span className="muted">{location.auto_approve ? "Restocks up to full skip approval" : "Needs manager approval"}</span>
            <strong>{money(cost)}</strong>
          </div>
          <button className="btn btn-primary btn-block" onClick={submit} disabled={saving || addTotal === 0}>
            {addTotal === 0 ? "Everything is full" : saving ? "Adding…" : `Add ${addTotal} item${addTotal === 1 ? "" : "s"} to the order sheet`}
          </button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="stepper">
      <button className="btn btn-icon" aria-label={`Less ${label}`} onClick={() => onChange(value - 1)}>−</button>
      <output aria-live="polite">{value}</output>
      <button className="btn btn-icon" aria-label={`More ${label}`} onClick={() => onChange(value + 1)}>+</button>
    </div>
  );
}
