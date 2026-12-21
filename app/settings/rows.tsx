"use client";

import { fmtDays } from "@/lib/forecast";

import { useState, useTransition } from "react";
import { updateDepartment, updateVendor } from "../actions";
import { useToast } from "../toast";

const toNum = (s: string) => (s.trim() === "" ? null : Number(s));

export function DepartmentRow({ dept, canEdit }: { dept: { id: string; name: string; monthly_budget: number | null; auto_approve_limit: number | null }; canEdit: boolean }) {
  const [budget, setBudget] = useState(dept.monthly_budget?.toString() ?? "");
  const [limit, setLimit] = useState(dept.auto_approve_limit?.toString() ?? "");
  const [pending, start] = useTransition();
  const toast = useToast();
  const dirty = budget !== (dept.monthly_budget?.toString() ?? "") || limit !== (dept.auto_approve_limit?.toString() ?? "");

  function save() {
    const b = toNum(budget), l = toNum(limit);
    if ((b != null && !(b >= 0)) || (l != null && !(l >= 0))) return toast("Use dollar amounts, like 250", { kind: "error" });
    start(async () => {
      const res = await updateDepartment({ id: dept.id, monthly_budget: b, auto_approve_limit: l });
      toast("error" in res && res.error ? res.error : `${dept.name} saved`, { kind: "error" in res && res.error ? "error" : "ok" });
    });
  }

  return (
    <li style={{ flexWrap: "wrap" }}>
      <strong style={{ minWidth: 120 }}>{dept.name}</strong>
      <div className="row wrap" style={{ gap: 8, flex: 1, justifyContent: "flex-end" }}>
        <label className="field" style={{ width: 140 }}>
          Monthly budget
          <input inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="None" disabled={!canEdit} />
        </label>
        <label className="field" style={{ width: 140 }}>
          Auto-approve up to
          <input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Always ask" disabled={!canEdit} />
        </label>
        {canEdit && <button className="btn" style={{ alignSelf: "flex-end" }} disabled={!dirty || pending} onClick={save}>{pending ? "Saving…" : "Save"}</button>}
      </div>
    </li>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function VendorRow({ vendor, canEdit }: { vendor: { id: string; name: string; email: string | null; order_days: number[]; order_cutoff: string; lead_days: number | null; lead: { avg: number; worst: number; n: number; fromHistory: boolean } | null }; canEdit: boolean }) {
  const [email, setEmail] = useState(vendor.email ?? "");
  const [days, setDays] = useState<number[]>(vendor.order_days);
  const [cutoff, setCutoff] = useState(vendor.order_cutoff);
  const [lead, setLead] = useState(vendor.lead_days == null ? "" : String(vendor.lead_days));
  const leadNum = lead.trim() === "" ? null : Number(lead);
  const fromHistory = !!vendor.lead?.fromHistory;
  const [pending, start] = useTransition();
  const toast = useToast();
  const dirty = email !== (vendor.email ?? "") || days.join() !== [...vendor.order_days].sort().join() || cutoff !== vendor.order_cutoff || (!fromHistory && leadNum !== vendor.lead_days);
  return (
    <li style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <strong>{vendor.name}</strong>
        <span className="small muted">
          {fromHistory
            ? `Delivers in about ${fmtDays(vendor.lead!.avg)} · slowest ${fmtDays(vendor.lead!.worst)} · from ${vendor.lead!.n} order${vendor.lead!.n === 1 ? "" : "s"}`
            : "No deliveries yet: using the days you set below"}
        </span>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <input type="email" aria-label={`${vendor.name} order email`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="orders@vendor.com" disabled={!canEdit} style={{ flex: "1 1 220px" }} />
        <div className="row" role="group" aria-label={`${vendor.name} order days`} style={{ gap: 4, flexWrap: "wrap" }}>
          {DAYS.map((d, i) => {
            const on = days.includes(i);
            return (
              <button
                key={d}
                type="button"
                className={`btn btn-sm ${on ? "btn-primary" : ""}`}
                aria-pressed={on}
                disabled={!canEdit}
                style={{ minWidth: 44 }}
                onClick={() => setDays((ds) => (on ? ds.filter((x) => x !== i) : [...ds, i].sort()))}
              >
                {d}
              </button>
            );
          })}
        </div>
        {!fromHistory && (
          <label className="row small muted" style={{ gap: 6 }}>
            Delivers in
            <input inputMode="decimal" value={lead} onChange={(e) => setLead(e.target.value)} placeholder="2" disabled={!canEdit} aria-label={`${vendor.name} usual delivery days`} style={{ width: 64 }} />
            days
          </label>
        )}
        <label className="row small muted" style={{ gap: 6 }}>
          Order by
          <input type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} disabled={!canEdit} aria-label={`${vendor.name} order cutoff time`} style={{ width: 120 }} />
        </label>
        {canEdit && (
          <button
            className="btn"
            disabled={!dirty || pending}
            onClick={() =>
              start(async () => {
                const res = await updateVendor({ id: vendor.id, email, order_days: days, order_cutoff: cutoff, ...(!fromHistory && (leadNum == null || Number.isFinite(leadNum)) ? { lead_days: leadNum } : {}) });
                toast("error" in res && res.error ? res.error : `${vendor.name} saved`, { kind: "error" in res && res.error ? "error" : "ok" });
              })
            }
          >
            {pending ? "Saving…" : "Save"}
          </button>
        )}
      </div>
    </li>
  );
}

export function NewVendor() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  return (
    <div className="card-foot">
      <div className="row wrap" style={{ gap: 8 }}>
        <input aria-label="New vendor name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New vendor name" style={{ flex: "1 1 180px" }} />
        <input type="email" aria-label="New vendor email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="orders@vendor.com" style={{ flex: "1 1 200px" }} />
        <button
          className="btn"
          disabled={!name.trim() || pending}
          onClick={() =>
            start(async () => {
              const res = await updateVendor({ name, email, order_days: [] });
              if ("error" in res && res.error) return toast(res.error, { kind: "error" });
              toast(`${name} added`);
              setName("");
              setEmail("");
            })
          }
        >
          Add vendor
        </button>
      </div>
    </div>
  );
}
