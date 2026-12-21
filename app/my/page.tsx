import Link from "next/link";
import { Nav, EmptyState } from "../nav";
import { ListIcon } from "../icons";
import { requireUser } from "@/lib/supabase/server";

/** For whoever sends requests from the floor: did it go through, and has it been ordered or delivered? */
export default async function MyRequests() {
  const { supabase, user, profile } = await requireUser();
  const [{ data: reqs }, { count }] = await Promise.all([
    supabase
      .from("requisitions")
      .select("id, created_at, status, source, auto_approved, decided_at, departments(name), requisition_lines(id, description, qty, unit, po_id, received_qty)")
      .eq("created_by", user.id)
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);

  type Line = { id: string; description: string; qty: number; unit: string | null; po_id: string | null; received_qty: number | null };
  const stage = (r: { status: string; auto_approved: boolean }, lines: Line[]) => {
    if (r.status === "denied") return { text: "Denied", cls: "pill-bad" };
    if (r.status === "pending") return { text: "Waiting for approval", cls: "pill-warn" };
    if (lines.length && lines.every((l) => l.received_qty != null && Number(l.received_qty) >= Number(l.qty))) return { text: "Delivered", cls: "pill-good" };
    if (lines.some((l) => l.po_id)) return { text: "Ordered", cls: "pill-accent" };
    return { text: r.auto_approved ? "Approved automatically" : "Approved", cls: "pill-good" };
  };
  const sourceText: Record<string, string> = { rec_sheet: "Rec sheet", restock: "Restock photo", manual: "Typed" };

  return (
    <>
      <Nav current="/my" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <div className="page-head">
          <h1 className="page-title">My requests</h1>
          <p className="muted">What you've sent, and where each one is.</p>
        </div>
        {!reqs?.length ? (
          <EmptyState icon={<ListIcon size={22} />} title="Nothing sent yet">
            <Link href="/new">Take a restock photo or a rec sheet</Link> and it shows up here.
          </EmptyState>
        ) : (
          <section className="card">
            <ul className="lines">
              {reqs.map((r) => {
                const lines = r.requisition_lines as unknown as Line[];
                const st = stage(r, lines);
                return (
                  <li key={r.id} style={{ alignItems: "flex-start" }}>
                    <div className="line-main">
                      <span className="line-title">
                        {(r.departments as unknown as { name: string } | null)?.name ?? "Request"} · {sourceText[r.source] ?? r.source}
                      </span>
                      <span className="small muted">
                        {new Date(r.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                      </span>
                      <span className="small">
                        {lines.slice(0, 4).map((l) => `${l.qty} ${l.description}`).join(", ")}
                        {lines.length > 4 ? ` and ${lines.length - 4} more` : ""}
                      </span>
                    </div>
                    <span className={`pill ${st.cls}`}>{st.text}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
