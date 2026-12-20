"use client";

import { useState, useTransition } from "react";
import { inviteUser, revokeInvite, setRole } from "../../actions";
import { useToast } from "../../toast";

type Role = "staff" | "manager" | "purchasing" | "admin";
const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: "staff", label: "Staff", hint: "Sends requests and restocks" },
  { id: "manager", label: "Manager", hint: "Approves requests, sets budgets" },
  { id: "purchasing", label: "Purchasing", hint: "Orders, receives, checks invoices" },
  { id: "admin", label: "Admin", hint: "Everything, plus the team" },
];

export function TeamEditor({ me, people, invites }: { me: string; people: { id: string; full_name: string | null; email: string | null; role: string }[]; invites: { id: string; email: string; role: string; created_at: string }[] }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [email, setEmail] = useState("");
  const [role, setNewRole] = useState<Role>("staff");
  const [lastLink, setLastLink] = useState<string | null>(null);

  return (
    <div className="stack">
      <section className="card" aria-labelledby="people">
        <div className="card-head"><h2 id="people">People</h2></div>
        <ul className="lines">
          {people.map((p) => (
            <li key={p.id}>
              <div className="line-main">
                <span className="line-title">{p.full_name ?? p.email}{p.id === me ? " (you)" : ""}</span>
                <span className="small muted">{p.email}</span>
              </div>
              <select
                aria-label={`Role for ${p.full_name ?? p.email}`}
                value={p.role}
                disabled={p.id === me || pending}
                style={{ width: 150 }}
                onChange={(e) =>
                  start(async () => {
                    const res = await setRole({ profile_id: p.id, role: e.target.value as Role });
                    toast("error" in res && res.error ? res.error : `${p.full_name ?? p.email} is now ${e.target.value}`, { kind: "error" in res && res.error ? "error" : "ok" });
                  })
                }
              >
                {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </li>
          ))}
        </ul>
      </section>

      <section className="card" aria-labelledby="invite">
        <div className="card-head">
          <div className="stack" style={{ gap: 2 }}>
            <h2 id="invite">Invite someone</h2>
            <span className="small muted">They sign up with this email and get the role you pick. People who sign up without an invite start as Staff.</span>
          </div>
        </div>
        <div className="card-pad stack">
          <div className="row wrap" style={{ gap: 8 }}>
            <input type="email" aria-label="Email to invite" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@property.com" style={{ flex: "2 1 220px" }} />
            <select aria-label="Role" value={role} onChange={(e) => setNewRole(e.target.value as Role)} style={{ flex: "1 1 150px" }}>
              {ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}: {r.hint}</option>)}
            </select>
            <button
              className="btn btn-primary"
              disabled={pending || !email}
              onClick={() =>
                start(async () => {
                  const res = await inviteUser({ email, role });
                  if ("error" in res && res.error) return toast(res.error, { kind: "error" });
                  if (!("ok" in res)) return;
                  setLastLink(res.emailed ? null : (res.link ?? null));
                  toast(res.emailed ? `Invite emailed to ${email}` : "Invite created. Send them the link below.");
                  setEmail("");
                })
              }
            >
              Invite
            </button>
          </div>
          {lastLink && (
            <div className="warn small stack" style={{ gap: 6 }}>
              <span>Email isn't set up, so send this sign-up link yourself:</span>
              <code style={{ wordBreak: "break-all" }}>{lastLink}</code>
              <button className="btn btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => navigator.clipboard.writeText(lastLink).then(() => toast("Link copied"))}>Copy link</button>
            </div>
          )}
        </div>
        {invites.length > 0 && (
          <ul className="lines" style={{ borderTop: "1px solid var(--line)" }}>
            {invites.map((i) => (
              <li key={i.id}>
                <div className="line-main">
                  <span className="line-title">{i.email}</span>
                  <span className="small muted">Invited as {i.role} · waiting to sign up</span>
                </div>
                <button
                  className="btn btn-sm btn-ghost"
                  disabled={pending}
                  onClick={() => start(async () => { await revokeInvite(i.id); toast("Invite removed"); })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
