"use client";

import { useState, useTransition } from "react";
import { saveLocation, setAutoPars, setPar } from "../../actions";
import { useToast } from "../../toast";
import { ItemPicker, type CatalogItem } from "../../new/item-picker";

type Par = { item_id: string; name: string; unit: string; par: number; suggestion: { par: number; reason: string } | null; learning: string | null; auto: boolean; matches: boolean };
type Loc = { id: string; name: string; department_id: string | null; auto_approve: boolean; auto_pars: boolean; pars: Par[] };

export function LocationsEditor({ locations, items, departments }: { locations: Loc[]; items: CatalogItem[]; departments: { id: string; name: string }[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="stack">
      {locations.map((l) => <LocationCard key={l.id} loc={l} items={items} departments={departments} />)}
      {adding ? (
        <LocationForm departments={departments} onDone={() => setAdding(false)} />
      ) : (
        <button className="btn" onClick={() => setAdding(true)} style={{ alignSelf: "flex-start" }}>Add a restock spot</button>
      )}
    </div>
  );
}

function LocationCard({ loc, items, departments }: { loc: Loc; items: CatalogItem[]; departments: { id: string; name: string }[] }) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const toast = useToast();
  const dept = departments.find((d) => d.id === loc.department_id)?.name;

  function change(item_id: string, par: number, label: string) {
    start(async () => {
      const res = await setPar({ location_id: loc.id, item_id, par });
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast(par === 0 ? `Removed ${label}` : `${label}: full is ${par}`);
    });
  }

  const suggestions = loc.pars.filter((p) => p.suggestion);
  function applyAll() {
    start(async () => {
      for (const p of suggestions) {
        const res = await setPar({ location_id: loc.id, item_id: p.item_id, par: p.suggestion!.par });
        if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      }
      toast(`Updated ${suggestions.length} full amount${suggestions.length === 1 ? "" : "s"}`);
    });
  }
  function toggleAuto(on: boolean) {
    start(async () => {
      const res = await setAutoPars(loc.id, on);
      if ("error" in res && res.error) return toast(res.error, { kind: "error" });
      toast(on ? `Full amounts will follow usage${"changed" in res && res.changed ? ` (${res.changed} updated now)` : ""}` : "Full amounts stay as you set them");
    });
  }

  return (
    <section className="card">
      <div className="card-head">
        <div className="stack" style={{ gap: 2 }}>
          <h2>{loc.name}</h2>
          <span className="small muted">{dept ?? "No department"} · {loc.auto_approve ? "Restocks skip approval" : "Restocks need approval"}</span>
        </div>
        <button className="btn btn-sm" onClick={() => setEditing((e) => !e)}>{editing ? "Close" : "Edit"}</button>
      </div>
      {editing && <LocationForm loc={loc} departments={departments} onDone={() => setEditing(false)} />}
      <div className="card-pad row between wrap" style={{ gap: 10, borderBottom: "1px solid var(--line-soft)" }}>
        <label className="check" style={{ maxWidth: 520 }}>
          <input type="checkbox" checked={loc.auto_pars} disabled={pending} onChange={(e) => toggleAuto(e.target.checked)} />
          <span>Keep full amounts updated from usage. Only items with enough history change; the rest keep what you set.</span>
        </label>
        {!loc.auto_pars && suggestions.length > 1 && <button className="btn btn-sm" disabled={pending} onClick={applyAll}>Use all {suggestions.length} suggestions</button>}
      </div>
      <ul className="lines">
        {loc.pars.map((p) => (
          <li key={p.item_id}>
            <div className="line-main">
              <span className="line-title">{p.name}</span>
              <span className="small muted">Full = {p.par} {p.unit}{p.auto ? " · set from usage" : ""}{p.matches ? " · matches usage" : ""}</span>
              {p.suggestion && (
                <div className="stack" style={{ gap: 4 }}>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="pill pill-accent">Suggest {p.suggestion.par}</span>
                    {!loc.auto_pars && <button className="btn btn-sm" disabled={pending} onClick={() => change(p.item_id, p.suggestion!.par, p.name)}>Use {p.suggestion.par}</button>}
                  </div>
                  <span className="small muted">{p.suggestion.reason}</span>
                </div>
              )}
              {!p.suggestion && p.learning && <span className="small muted">{p.learning}</span>}
            </div>
            <div className="stepper">
              <button className="btn btn-icon" disabled={pending} aria-label={`Lower full amount of ${p.name}`} onClick={() => change(p.item_id, p.par - 1, p.name)}>−</button>
              <output>{p.par}</output>
              <button className="btn btn-icon" disabled={pending} aria-label={`Raise full amount of ${p.name}`} onClick={() => change(p.item_id, p.par + 1, p.name)}>+</button>
            </div>
          </li>
        ))}
        {loc.pars.length === 0 && <li className="small muted">No items yet. Add what belongs here.</li>}
      </ul>
      <div className="card-foot">
        <ItemPicker
          items={items.filter((i) => !loc.pars.some((p) => p.item_id === i.id))}
          label="Add an item to this spot"
          onPick={(i) => change(i.id, 1, i.name)}
        />
      </div>
    </section>
  );
}

function LocationForm({ loc, departments, onDone }: { loc?: Loc; departments: { id: string; name: string }[]; onDone: () => void }) {
  const [name, setName] = useState(loc?.name ?? "");
  const [dept, setDept] = useState(loc?.department_id ?? departments[0]?.id ?? "");
  const [auto, setAuto] = useState(loc?.auto_approve ?? true);
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <div className="card-pad stack" style={{ background: "var(--accent-soft)" }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <label className="field" style={{ flex: "2 1 200px" }}>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pool bar fridge" autoFocus /></label>
        <label className="field" style={{ flex: "1 1 160px" }}>
          Department
          <select value={dept} onChange={(e) => setDept(e.target.value)}>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      </div>
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} style={{ width: 20, minHeight: 20 }} />
        Restocks up to full skip manager approval
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button
          className="btn btn-primary"
          disabled={pending || !name.trim()}
          onClick={() =>
            start(async () => {
              const res = await saveLocation({ id: loc?.id, name, department_id: dept || null, auto_approve: auto });
              if ("error" in res && res.error) return toast(res.error, { kind: "error" });
              toast(loc ? "Saved" : `${name} added`);
              onDone();
            })
          }
        >
          {pending ? "Saving…" : "Save"}
        </button>
        <button className="btn btn-ghost" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}
