"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createRequisition, saveSpotFromPhoto, setFullPhoto, submitRestock } from "../actions";
import { money } from "@/lib/format";
import { photoStrips, shrinkPhoto } from "./photo";
import { ItemPicker, type CatalogItem } from "./item-picker";
import { useToast } from "../toast";
import { CameraIcon, PencilIcon, ShelfIcon, XIcon } from "../icons";

type Department = { id: string; name: string };
type Par = { item_id: string; name: string; par: number; price: number | null };
type Location = { id: string; name: string; auto_approve: boolean; full_photo_at: string | null; pars: Par[] };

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

export function NewRequest({ departments, items, locations, initialSpot }: { departments: Department[]; items: CatalogItem[]; locations: Location[]; initialSpot: string | null }) {
  const [tab, setTab] = useState<Tab>("restock");
  // Opened from a spot's QR sticker: that spot is already chosen and the rest of the form stays out of the way.
  const [spot, setSpot] = useState<string | null>(initialSpot);
  const spotName = locations.find((l) => l.id === spot)?.name;
  const showSpot = !!spotName && tab === "restock";
  const [shelfFile, setShelfFile] = useState<File | null>(null);
  const [sheetFile, setSheetFile] = useState<File | null>(null);
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "restock", label: "Restock", icon: <ShelfIcon size={18} /> },
    { id: "rec_sheet", label: "Rec sheet", icon: <CameraIcon size={18} /> },
    { id: "manual", label: "Type it", icon: <PencilIcon size={18} /> },
  ];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <h1>{showSpot ? `Restock ${spotName}` : tab === "restock" ? "Restock a spot" : "What do you need?"}</h1>
        {showSpot && <button className="btn btn-ghost btn-sm" onClick={() => setSpot(null)}>Not this spot?</button>}
      </div>
      {!showSpot && <div className="tabs" role="tablist" aria-label="How to add items">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>}
      {tab === "restock" ? (
        <Restock key={spot ?? "free"} initialLocationId={spot ?? ""} hidePicker={showSpot} locations={locations} departments={departments} initialFile={shelfFile} onUsedInitial={() => setShelfFile(null)} onSheetPhoto={(f) => { setSheetFile(f); setTab("rec_sheet"); }} />
      ) : (
        <Requisition key={tab} mode={tab} departments={departments} items={items} onShelfPhoto={(f) => { setShelfFile(f); setTab("restock"); }} initialFile={tab === "rec_sheet" ? sheetFile : null} onUsedInitial={() => setSheetFile(null)} />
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

function Requisition({ mode, departments, items, onShelfPhoto, initialFile, onUsedInitial }: { mode: "rec_sheet" | "manual"; departments: Department[]; items: CatalogItem[]; onShelfPhoto: (f: File) => void; initialFile: File | null; onUsedInitial: () => void }) {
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

  useEffect(() => {
    if (initialFile) {
      onUsedInitial();
      onPhoto(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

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
      if (data.photo_kind === "shelf") {
        toast("That's a shelf, not a rec sheet. Switched to Restock to work out what's missing.");
        setPreview(null);
        onShelfPhoto(file);
        return;
      }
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
      const held = "held" in res ? res.held ?? 0 : 0;
      toast(auto ? (held ? `Auto-approved · ${held} item${held === 1 ? "" : "s"} not in the catalog sent for approval` : "Auto-approved · on the order sheet") : "Sent for approval");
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
            <input type="file" accept="image/*" className="sr-only" id="rec-photo-pick" onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
            <label htmlFor="rec-photo-pick" className="btn btn-ghost btn-sm">Choose photo</label>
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

type OpenLine = { name: string; unit: string; item_id: string | null; present: number; missing: number; full: number; add: number; confident: boolean; why: string; brandSeen?: boolean };

function Restock({ initialLocationId, hidePicker, locations, departments, initialFile, onUsedInitial, onSheetPhoto }: { initialLocationId: string; hidePicker: boolean; locations: Location[]; departments: Department[]; initialFile: File | null; onUsedInitial: () => void; onSheetPhoto: (f: File) => void }) {
  const router = useRouter();
  const toast = useToast();
  const [locationId, setLocationId] = useState(initialLocationId); // "" = any shelf, no setup
  const location = locations.find((l) => l.id === locationId);
  const [counts, setCounts] = useState<Record<string, { count: number; confident: boolean }> | null>(null);
  const [unlisted, setUnlisted] = useState<string[]>([]);
  const [open, setOpen] = useState<{ layout: string; lines: OpenLine[] } | null>(null);
  const [departmentId, setDepartmentId] = useState(departments[0]?.id ?? "");
  const [saveOffer, setSaveOffer] = useState<OpenLine[] | null>(null);
  const [spotName, setSpotName] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [savingFull, setSavingFull] = useState(false);
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [notCounted, setNotCounted] = useState<string[]>([]);
  const elapsed = useElapsed(reading);

  async function onFullPhoto(file: File | undefined) {
    if (!file || !location) return;
    setSavingFull(true);
    try {
      const { base64 } = await shrinkPhoto(file, 1400);
      const strips = await photoStrips(file);
      const res = await setFullPhoto({ location_id: location.id, image: JSON.stringify({ main: base64, strips }) });
      if ("error" in res && res.error) toast(res.error, { kind: "error" });
      else {
        toast(`Saved the full photo for ${location.name}`);
        reset();
        router.refresh();
      }
    } finally {
      setSavingFull(false);
    }
  }

  const rows = (location?.pars ?? []).map((p) => {
    const c = counts?.[p.item_id];
    const count = c?.count ?? p.par;
    return { ...p, count, confident: c?.confident ?? true, add: Math.max(0, p.par - count) };
  });
  const addTotal = open ? open.lines.reduce((s, l) => s + l.add, 0) : rows.reduce((s, r) => s + r.add, 0);
  const cost = rows.reduce((s, r) => s + r.add * (r.price ?? 0), 0);

  function reset() {
    setCounts(null);
    setOpen(null);
    setPreview(null);
    setUnlisted([]);
    setError(null);
  }

  /** Step 1: the front photo. Then ask for an angled one that shows depth (skippable). */
  async function onFront(file: File | undefined) {
    if (!file) return;
    setError(null);
    setSaveOffer(null);
    setOpen(null);
    setCounts(null);
    const { url } = await shrinkPhoto(file, 900);
    setPreview(url);
    setFrontFile(file);
  }

  async function onPhoto(file: File | undefined, angle?: File) {
    if (!file) return;
    setFrontFile(null);
    setError(null);
    setSaveOffer(null);
    setReading(true);
    try {
      const { base64, url } = await shrinkPhoto(file, 1400);
      setPreview(url);
      const res = await fetch("/api/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "restock",
          image: base64,
          strips: await photoStrips(file),
          media_type: "image/jpeg",
          ...(angle ? { angle: (await shrinkPhoto(angle, 1400)).base64, angle_strips: await photoStrips(angle, 2) } : {}),
          ...(locationId ? { location_id: locationId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      if (data.photo_kind === "sheet") {
        toast("That's a rec sheet, not a shelf. Switched to Rec sheet to read it.");
        setPreview(null);
        onSheetPhoto(file);
        return;
      }
      if (data.open) {
        setNotCounted(Array.isArray(data.notCounted) ? data.notCounted : []);
        setOpen({
          layout: data.layout,
          lines: (data.lines as Omit<OpenLine, "add" | "full">[] & { full?: number }[]).map((l) => {
            const full = (l as { full?: number }).full ?? l.present + l.missing;
            return { ...l, full, add: Math.max(0, full - l.present) };
          }),
        });
      } else {
        setUnlisted(Array.isArray(data.unlisted) ? data.unlisted : []);
        setCounts(Object.fromEntries(data.counts.map((c: { item_id: string; count: number; confident: boolean }) => [c.item_id, { count: c.count, confident: c.confident }])));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that photo.");
    } finally {
      setReading(false);
    }
  }

  useEffect(() => {
    if (initialFile) {
      onUsedInitial();
      onPhoto(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  function setCount(itemId: string, count: number) {
    setCounts((cs) => ({ ...(cs ?? {}), [itemId]: { count: Math.max(0, count), confident: true } }));
  }
  /** Change the order; what "full" means for this spot moves with it (full = there now + order). */
  function setAdd(i: number, add: number) {
    setOpen((o) => (o ? { ...o, lines: o.lines.map((l, n) => (n === i ? { ...l, add: Math.max(0, add), full: l.present + Math.max(0, add), confident: true } : l)) } : o));
  }

  /** Change what's there now or what full is; the order is always full minus now. */
  function setLine(i: number, patch: { present?: number; full?: number }) {
    setOpen((o) =>
      o
        ? {
            ...o,
            lines: o.lines.map((l, n) => {
              if (n !== i) return l;
              const present = Math.max(0, patch.present ?? l.present);
              const full = Math.max(0, patch.full ?? l.full);
              return { ...l, present, full, add: Math.max(0, full - present), confident: true };
            }),
          }
        : o,
    );
  }

  function submit() {
    setError(null);
    startSaving(async () => {
      if (location && !open) {
        const res = await submitRestock({ location_id: locationId, lines: rows.map((r) => ({ item_id: r.item_id, qty: r.add })), counts: rows.map((r) => ({ item_id: r.item_id, count: Math.max(0, Math.round(r.count)) })) });
        if ("error" in res && res.error) return setError(res.error);
        toast("nothing" in res && res.nothing ? "Count saved. Everything is full." : location.auto_approve ? `Added ${addTotal} to the order sheet` : "Sent for approval");
      } else if (open) {
        const toOrder = open.lines.filter((l) => l.add > 0);
        const res = await createRequisition({
          department_id: departmentId,
          source: "restock",
          note: open.layout ? `Shelf photo: ${open.layout}`.slice(0, 500) : "Shelf photo",
          lines: toOrder.map((l) => ({ item_id: l.item_id, description: l.name, qty: l.add, unit: l.unit || null })),
        });
        if ("error" in res && res.error) return setError(res.error);
        const auto = "autoApproved" in res && res.autoApproved;
        const held = "held" in res ? res.held ?? 0 : 0;
        toast(auto ? (held ? `Added to the order sheet · ${held} item${held === 1 ? "" : "s"} not in the catalog sent for approval` : `Added ${addTotal} to the order sheet`) : "Sent for approval");
        if (!location && spotName.trim()) {
          const saved = await saveSpotFromPhoto({
            name: spotName.trim(),
            department_id: departmentId || null,
            lines: open.lines.filter((l) => l.full > 0).map((l) => ({ item_id: l.item_id, name: l.name, unit: l.unit, full: l.full })),
          });
          if ("error" in saved && saved.error) toast(saved.error, { kind: "error" });
          else toast(`Saved “${spotName.trim()}”. Next time, pick it and only the count is new.`);
          setSpotName("");
        }
      }
      reset();
      router.refresh();
    });
  }

  function saveSpot() {
    if (!saveOffer) return;
    startSaving(async () => {
      const res = await saveSpotFromPhoto({
        name: spotName,
        department_id: departmentId || null,
        lines: saveOffer.filter((l) => l.present + l.add > 0).map((l) => ({ item_id: l.item_id, name: l.name, unit: l.unit, full: l.present + l.add })),
      });
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast(`Saved “${spotName}”. Next time, pick it and snap.`);
      setSaveOffer(null);
      setSpotName("");
      router.refresh();
    });
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      {!hidePicker && (
        <div className="grid2" style={{ gridTemplateColumns: location ? "1fr" : "1fr 1fr", gap: 12 }}>
          <label className="field">
            Spot
            <select value={locationId} onChange={(e) => { setLocationId(e.target.value); reset(); }}>
              <option value="">Any spot, no setup</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          {!location && (
            <label className="field">
              Department
              <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}

      {location && (
        <div className={location.full_photo_at ? "card card-pad" : "warn"} style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
          <span className="small">
            {location.full_photo_at
              ? `Comparing against its full photo from ${new Date(location.full_photo_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`
              : "No full photo yet. Right after it's fully stocked, snap it once. Every count after that is a straight comparison."}
          </span>
          <input type="file" accept="image/*" capture="environment" className="sr-only" id="full-photo" onChange={(e) => { onFullPhoto(e.target.files?.[0]); e.target.value = ""; }} />
          <div className="row" style={{ gap: 6 }}>
            <label htmlFor="full-photo" className="btn btn-sm">{savingFull ? "Saving…" : location.full_photo_at ? "Retake full photo" : "Take full photo"}</label>
            <input type="file" accept="image/*" className="sr-only" id="full-photo-pick" onChange={(e) => { onFullPhoto(e.target.files?.[0]); e.target.value = ""; }} />
            <label htmlFor="full-photo-pick" className="btn btn-ghost btn-sm">Choose photo</label>
          </div>
        </div>
      )}

      {saveOffer && (
        <div className="card card-pad stack" style={{ gap: 10 }}>
          <strong>Save this as a restock spot?</strong>
          <span className="small muted">Once it's restocked, pick it from the list and take its full photo. After that, every count is a straight comparison.</span>
          <div className="row" style={{ gap: 8 }}>
            <input value={spotName} onChange={(e) => setSpotName(e.target.value)} placeholder="e.g. Banquet milk fridge" aria-label="Spot name" />
            <button className="btn btn-primary" disabled={saving || !spotName.trim()} onClick={saveSpot}>Save</button>
            <button className="btn btn-ghost" onClick={() => setSaveOffer(null)}>Not now</button>
          </div>
        </div>
      )}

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
              <strong>Snap the whole shelf, front on</strong>
              <span className="small muted" style={{ fontSize: 11 }}>Reader v11</span>
              <span className="small muted">
                {location ? "Front on, everything in frame. Claude counts it against full stock." : "Step back and shoot it straight on, everything in frame. Next it asks for one from above to see depth."}
              </span>
            </div>
          </>
        )}
        {reading ? (
          <p className="small" role="status"><strong>{location ? "Counting…" : "Looking for gaps…"}</strong> <span className="muted">{elapsed}s</span></p>
        ) : frontFile ? (
          <div className="stack" style={{ gap: 8, alignItems: "center", textAlign: "center" }}>
            <strong>Now one from above</strong>
            <span className="small muted" style={{ maxWidth: 340 }}>
              Hold the phone above the front edge and tilt it down about 45°, so the shelf floor behind the front row shows. This is how it sees depth.
            </span>
            <input type="file" accept="image/*" capture="environment" className="sr-only" id="angle-photo" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(frontFile, f); }} />
            <label htmlFor="angle-photo" className="btn btn-primary"><CameraIcon size={18} /> Take angled photo</label>
            <input type="file" accept="image/*" className="sr-only" id="angle-photo-pick" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPhoto(frontFile, f); }} />
            <div className="row" style={{ gap: 6 }}>
              <label htmlFor="angle-photo-pick" className="btn btn-ghost btn-sm">Choose photo</label>
              <button className="btn btn-ghost btn-sm" onClick={() => onPhoto(frontFile)}>Skip, read it now</button>
            </div>
          </div>
        ) : (
          <>
            <input type="file" accept="image/*" capture="environment" className="sr-only" id="shelf-photo" onChange={(e) => { onFront(e.target.files?.[0]); e.target.value = ""; }} />
            <label htmlFor="shelf-photo" className={`btn ${preview ? "" : "btn-primary"}`}>
              <CameraIcon size={18} />
              {preview ? "Retake" : "Take photo"}
            </label>
            <input type="file" accept="image/*" className="sr-only" id="shelf-photo-pick" onChange={(e) => { onFront(e.target.files?.[0]); e.target.value = ""; }} />
            <label htmlFor="shelf-photo-pick" className="btn btn-ghost btn-sm">Choose photo</label>
          </>
        )}
      </div>

      {open && (
        <div className="card">
          <div className="card-head"><span className="small muted">Tap Why? on any line to see what it saw. Fix an order with − / +.</span></div>
          {open.lines.length === 0 ? (
            <p className="card-pad muted">Couldn't make out any products. Try again with the whole shelf in frame.</p>
          ) : (
            <ul className="lines">
              {open.lines.map((l, i) => (
                <li key={i} className={l.confident ? undefined : "flag"}>
                  <div className="line-main">
                    <span className="line-title">{l.name}</span>
                    <span className="small muted">
                      {l.present} there · holds {l.present + l.add}
                      {!l.confident && <span className="pill pill-warn" style={{ marginLeft: 8 }}>Check</span>}
                      {l.brandSeen === false && <span className="pill" style={{ marginLeft: 8 }} title="The label wasn't readable, so it's named by product. Edit the name if you know the brand.">Couldn't see brand</span>}
                    </span>
                    {l.why && (
                      <details className="small muted">
                        <summary style={{ cursor: "pointer", width: "fit-content" }}>Why?</summary>
                        {l.why.replace(/ · two reads didn't agree$/, "")}
                        {!l.confident && " The two reads didn't agree on this one."}
                      </details>
                    )}
                  </div>
                  <div className="stack" style={{ gap: 2, alignItems: "center" }}>
                    <span className="small muted">Order</span>
                    <Stepper label={`${l.name} to order`} value={l.add} onChange={(v) => setAdd(i, v)} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="card-foot">
            {notCounted.length > 0 && (
              <span className="small muted">Not counted (equipment, not stock): {notCounted.join(", ")}</span>
            )}
            {!location && (
              <label className="field">
                Save this spot as (optional)
                <input value={spotName} onChange={(e) => setSpotName(e.target.value)} placeholder="e.g. Gift shop drinkware shelf" />
                <span className="small muted">Saved spots remember how many each item holds, so next time it only has to count.</span>
              </label>
            )}
            <button className="btn btn-primary btn-block" onClick={submit} disabled={saving || addTotal === 0 || !departmentId}>
              {addTotal === 0 ? "Nothing missing" : saving ? "Adding…" : `Order ${addTotal} to fill it`}
            </button>
          </div>
        </div>
      )}

      {location && counts && !open && (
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
            <button className="btn btn-primary btn-block" onClick={submit} disabled={saving}>
              {saving ? "Saving…" : addTotal === 0 ? "Everything is full · save the count" : `Add ${addTotal} item${addTotal === 1 ? "" : "s"} to the order sheet`}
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
