"use client";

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

export function VendorRow({ vendor, canEdit }: { vendor: { id: string; name: string; email: string | null }; canEdit: boolean }) {
  const [email, setEmail] = useState(vendor.email ?? "");
  const [pending, start] = useTransition();
  const toast = useToast();
  const dirty = email !== (vendor.email ?? "");
  return (
    <li style={{ flexWrap: "wrap" }}>
      <strong style={{ minWidth: 160 }}>{vendor.name}</strong>
      <div className="row" style={{ gap: 8, flex: 1, minWidth: 240 }}>
        <input type="email" aria-label={`${vendor.name} order email`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="orders@vendor.com" disabled={!canEdit} />
        {canEdit && (
          <button
            className="btn"
            disabled={!dirty || pending}
            onClick={() =>
              start(async () => {
                const res = await updateVendor({ id: vendor.id, email });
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
