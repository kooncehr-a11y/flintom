"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createRequisition, submitRestock } from "../actions";
import { money } from "@/lib/format";
import { shrinkPhoto } from "./photo";
import { ItemPicker, type CatalogItem } from "./item-picker";
import { useToast } from "../toast";
import { CameraIcon, PencilIcon, ShelfIcon, XIcon } from "../icons";

type Department = { id: string; name: string };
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
  editing?: boolean;
};

type Tab = "rec_sheet" | "restock" | "manual";

export function NewRequest({ departments, items, locations }: { departments: Department[]; items: CatalogItem[]; locations: Location[] }) {
  const [tab, setTab] = useState<Tab>("rec_sheet");
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "rec_sheet", label: "Rec sheet", icon: <CameraIcon size={18} /> },
    { id: "restock", label: "Restock", icon: <ShelfIcon size={18} /> },
    { id: "manual", label: "Type it", icon: <PencilIcon size={18} /> },
  ];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
                <h1>{tab === "restock" ? "Restock a shelf" : "What do you need?"}</h1>
      </div>
      <div className="tabs" role="tablist" aria-label="How to add items">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.icon}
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

function useElapsed(running: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!running) return setS(0);
    const t0 = Date.now();
    const id = setInterval(() => setS(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(id);
  }, [running]);
  return s;
}

function Requisition({ mode, departments, items }: { mode: "rec_sheet" | "manual"; departments: Department[]; items: CatalogItem[] }) {
  const router = useRouter();
  const toast = useToast();
  const [departmentId, setDepartmentId] = useState(departments[0]?.id ?? "");
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | "pending" | "auto">(null);
  const [saving, startSaving] = useTransition();
  const elapsed = useElapsed(reading);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const total = lines.reduce((s, l) => s + l.qty * (l.item_id ? byId.get(l.item_id)?.last_price ?? 0 : 0), 0);
  const needsCheck = lines.filter((l) => !l.confident).length;

  async function onPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    setReading(true);
    try {
      const { base64, url } = await shrinkPhoto(file, 1400);
      setPreview(url);
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "rec_sheet", image: base64, media_type: "image/jpeg" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      if (data.department_id) setDepartmentId(data.department_id);
      const read: Line[] = data.lines.map(
        (l: { text: string; qty: number; unit: string | null; item_id: string | null; item_name: string | null; confident: boolean; alternatives: Line["alternatives"] }, n: number) => ({
          key: `p${n}-${Date.now()}`,
          item_id: l.item_id,
          description: l.item_name ?? l.text,
          qty: l.qty,
          unit: l.unit,
          confident: l.confident,
          alternatives: l.alternatives,
        }),
      );
      setLines(read);
      const unsure = read.filter((l) => !l.confident).length;
      toast(unsure ? `Read ${read.length} items · ${unsure} to check` : `Read ${read.length} items`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  function update(key: string, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function remove(key: string) {
    const idx = lines.findIndex((l) => l.key === key);
    const removed = lines[idx];
    if (!removed) return;
    setLines((ls) => ls.filter((l) => l.key !== key));
    toast(`Removed ${removed.description}`, {
      action: { label: "Undo", run: () => setLines((ls) => [...ls.slice(0, idx), removed, ...ls.slice(idx)]) },
    });
  }

  function addCatalogItem(item: CatalogItem) {
    const existing = lines.find((l) => l.item_id === item.id);
    if (existing) return update(existing.key, { qty: existing.qty + 1 });
    setLines((ls) => [...ls, { key: `m${Date.now()}`, item_id: item.id, description: item.name, qty: 1, unit: item.unit, confident: true, alternatives: [] }]);
  }

  function addFreeText(text: string) {
    setLines((ls) => [...ls, { key: `f${Date.now()}`, item_id: null, description: text, qty: 1, unit: null, confident: true, alternatives: [] }]);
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
      const auto = "autoApproved" in res && res.autoApproved;
      toast(auto ? "Auto-approved · on the order sheet" : "Sent for approval");
      setDone(auto ? "auto" : "pending");
      setLines([]);
      setPreview(null);
      setNote("");
      router.refresh();
    });
  }

  if (done) {
    return (
      <div className="card card-pad stack" role="status" style={{ alignItems: "flex-start" }}>
        <span className="pill pill-good">{done === "auto" ? "Auto-approved" : "Sent"}</span>
        <h2>{done === "auto" ? "Approved automatically" : "Your manager has it"}</h2>
        <p className="muted">
          {done === "auto"
            ? "It's within your department's auto-approve limit, so it went straight to the order sheet."
            : "It's waiting under Approvals. You'll see it in Purchasing once it's approved."}
        </p>
        <div className="row wrap">
          <button className="btn btn-primary" onClick={() => setDone(null)}>Start another</button>
          <Link className="btn" href={done === "auto" ? "/purchasing" : "/approvals"}>{done === "auto" ? "View order sheet" : "View approvals"}</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <label className="field">
        Department
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </label>

      {mode === "rec_sheet" && (
        <div className="capture">
          {preview ? (
            <div className="preview-wrap">
              <img src={preview} alt="Your rec sheet photo" className="preview" />
              {reading && <div className="scan" aria-hidden="true" />}
            </div>
          ) : (
            <>
              <span className="capture-icon"><CameraIcon size={26} /></span>
              <div className="stack" style={{ gap: 2 }}>
                <strong>Snap the rec sheet</strong>
                <span className="small muted">Lay it flat in good light. Claude reads it and matches your catalog.</span>
              </div>
            </>
          )}
          {reading ? (
            <p className="small" role="status"><strong>Reading the sheet…</strong> <span className="muted">{elapsed}s</span></p>
          ) : (
            <>
              <input type="file" accept="image/*" capture="environment" className="sr-only" id="rec-photo" onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              <label htmlFor="rec-photo" className={`btn ${preview ? "" : "btn-primary"}`}>
                <CameraIcon size={18} />
                {preview ? "Retake" : "Take photo"}
              </label>
            </>
          )}
        </div>
      )}

      {(mode === "manual" || lines.length > 0) && (
        <ItemPicker
          items={items}
          label={mode === "manual" && lines.length === 0 ? "Add items" : "Add another item"}
          onPick={addCatalogItem}
          onFreeText={addFreeText}
          autoFocus={mode === "manual"}
        />
      )}

      {lines.length > 0 && (
        <div className="card">
          <ul className="lines">
            {lines.map((l) => (
              <li key={l.key} className={l.confident ? undefined : "flag"} style={{ alignItems: l.editing || !l.confident ? "flex-start" : "center" }}>
                <div className="line-main">
                  {l.editing ? (
                    <ItemPicker
                      items={items}
                      label={`Change “${l.description}”`}
                      autoFocus
                      onPick={(i) => update(l.key, { item_id: i.id, description: i.name, unit: i.unit, confident: true, editing: false })}
                      onFreeText={(t) => update(l.key, { item_id: null, description: t, confident: true, editing: false })}
                    />
                  ) : (
                    <button
                      type="button"
                      className="line-title"
                      onClick={() => update(l.key, { editing: true })}
                      style={{ all: "unset", cursor: "pointer", fontWeight: 600 }}
                      aria-label={`Change ${l.description}`}
                    >
                      {l.description}
                    </button>
                  )}
                  {!l.confident && !l.editing && (
                    <div className="stack" style={{ gap: 6 }}>
                      <span className="small" style={{ color: "var(--warn-ink)" }}>
                        {l.alternatives.length ? "Not sure. Did you mean…" : l.item_id ? "Not sure this is right." : "Not in your catalog."}
                      </span>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {l.item_id && <button className="btn btn-sm" onClick={() => update(l.key, { confident: true })}>Yes, {l.description}</button>}
                        {l.alternatives.map((a) => (
                          <button key={a.id} className="btn btn-sm" onClick={() => update(l.key, { item_id: a.id, description: a.name, unit: a.unit, confident: true })}>{a.name}</button>
                        ))}
                        {!l.item_id && <button className="btn btn-sm" onClick={() => update(l.key, { confident: true })}>Keep as written</button>}
                        <button className="btn btn-sm btn-ghost" onClick={() => update(l.key, { editing: true })}>Search…</button>
                      </div>
                    </div>
                  )}
                  {l.confident && !l.editing && (
                    <span className="small muted">
                      {l.unit ?? "each"}
                      {l.item_id && byId.get(l.item_id)?.last_price != null ? ` · ${money(byId.get(l.item_id)!.last_price!)} ea` : !l.item_id ? " · new item, purchasing will source it" : ""}
                    </span>
                  )}
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <Stepper label={l.description} value={l.qty} onChange={(qty) => (qty <= 0 ? remove(l.key) : update(l.key, { qty }))} />
                  <button className="btn btn-ghost btn-icon-sm" aria-label={`Remove ${l.description}`} onClick={() => remove(l.key)}><XIcon size={18} /></button>
                </div>
              </li>
            ))}
          </ul>
          <div className="card-foot">
            <label className="field">
              Note for manager (optional)
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Running low before the weekend" maxLength={500} />
            </label>
            <div className="row between"><span className="muted">Estimated total</span><strong>{money(total)}</strong></div>
            <button className="btn btn-primary btn-block" onClick={submit} disabled={saving}>{saving ? "Sending…" : `Send ${lines.length} item${lines.length === 1 ? "" : "s"} for approval`}</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function Restock({ locations }: { locations: Location[] }) {
  const router = useRouter();
  const toast = useToast();
  const [locationId, setLocationId] = useState(locations[0]?.id ?? "");
  const location = locations.find((l) => l.id === locationId);
  const [counts, setCounts] = useState<Record<string, { count: number; confident: boolean }> | null>(null);
  const [unlisted, setUnlisted] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const elapsed = useElapsed(reading);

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
      const { base64, url } = await shrinkPhoto(file, 1400);
      setPreview(url);
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "restock", image: base64, media_type: "image/jpeg", location_id: locationId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      setUnlisted(Array.isArray(data.unlisted) ? data.unlisted : []);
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
      toast(location!.auto_approve ? `Added ${addTotal} items to the order sheet` : "Sent for approval");
      setCounts(null);
      setPreview(null);
      router.refresh();
    });
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <label className="field">
        Location
        <select value={locationId} onChange={(e) => { setLocationId(e.target.value); setCounts(null); setPreview(null); }}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>
      <div className="capture">
        {preview ? (
          <div className="preview-wrap">
            <img src={preview} alt="Your shelf photo" className="preview" />
            {reading && <div className="scan" aria-hidden="true" />}
          </div>
        ) : (
          <>
            <span className="capture-icon"><ShelfIcon size={26} /></span>
            <div className="stack" style={{ gap: 2 }}>
              <strong>Snap the whole shelf</strong>
              <span className="small muted">Front on, everything in frame. Claude counts it against full stock.</span>
            </div>
          </>
        )}
        {reading ? (
          <p className="small" role="status"><strong>Counting…</strong> <span className="muted">{elapsed}s</span></p>
        ) : (
          <>
            <input type="file" accept="image/*" capture="environment" className="sr-only" id="shelf-photo" onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
            <label htmlFor="shelf-photo" className={`btn ${preview ? "" : "btn-primary"}`}>
              <CameraIcon size={18} />
              {preview ? "Retake" : "Take photo"}
            </label>
          </>
        )}
      </div>

      {counts && (
        <div className="card">
          <div className="card-head"><span className="small muted">Counted from your photo. Fix any count with − / +.</span></div>
          {unlisted.length > 0 && (
            <p className="warn small" style={{ margin: "12px 16px 4px" }}>
              Also in the photo, but not on this spot's list: {unlisted.join("; ")}. Add it in Settings → Restock spots if it belongs here.
            </p>
          )}
          <ul className="lines">
            {rows.map((r) => (
              <li key={r.item_id} className={r.confident ? undefined : "flag"}>
                <div className="line-main">
                  <span className="line-title">{r.name}</span>
                  <span className={`pill ${r.count >= r.par ? "pill-good" : r.count === 0 ? "pill-bad" : "pill-warn"}`} style={{ alignSelf: "flex-start" }}>
                    {r.count} of {r.par}{r.add ? ` · add ${r.add}` : " · full"}{r.confident ? "" : " · check"}
                  </span>
                </div>
                <Stepper label={`${r.name} on shelf`} value={r.count} onChange={(v) => setCount(r.item_id, v)} />
              </li>
            ))}
          </ul>
          <div className="card-foot">
            <div className="row between">
              <span className="muted small">{location.auto_approve ? "Restocks up to full skip approval" : "Needs manager approval"}</span>
              <strong>{money(cost)}</strong>
            </div>
            <button className="btn btn-primary btn-block" onClick={submit} disabled={saving || addTotal === 0}>
              {addTotal === 0 ? "Everything is full" : saving ? "Adding…" : `Add ${addTotal} item${addTotal === 1 ? "" : "s"} to the order sheet`}
            </button>
          </div>
        </div>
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
