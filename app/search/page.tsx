import Link from "next/link";
import { Nav, EmptyState } from "../nav";
import { SearchIcon } from "../icons";
import { requireUser } from "@/lib/supabase/server";
import { money } from "@/lib/format";

/** One box for everything: catalog items, vendors, requested lines and PO numbers. */
export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { supabase, profile } = await requireUser();
  const q = ((await searchParams).q ?? "").trim().slice(0, 80);
  const like = `%${q.replace(/[%_,()]/g, " ")}%`;
  const poNumber = /^#?\d+$/.test(q) ? Number(q.replace("#", "")) : null;

  const [{ count }, items, vendors, lines, pos] = q
    ? await Promise.all([
        supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("items").select("id, name, unit, last_price, vendors(name)").ilike("name", like).limit(10),
        supabase.from("vendors").select("id, name, email").ilike("name", like).limit(6),
        supabase
          .from("requisition_lines")
          .select("id, description, qty, unit, po_id, requisitions!inner(id, status, created_at, departments(name))")
          .ilike("description", like)
          .order("id", { ascending: false })
          .limit(12),
        poNumber != null
          ? supabase.from("purchase_orders").select("id, po_number, status, total, created_at, vendors(name)").eq("po_number", poNumber).limit(3)
          : Promise.resolve({ data: [] as { id: string; po_number: number; status: string; total: number | null; created_at: string; vendors: unknown }[] }),
      ])
    : [await supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"), { data: [] }, { data: [] }, { data: [] }, { data: [] }];

  const total = (items.data?.length ?? 0) + (vendors.data?.length ?? 0) + (lines.data?.length ?? 0) + (pos.data?.length ?? 0);
  const statusPill = (s: string) => (s === "approved" ? "pill-good" : s === "denied" ? "pill-bad" : s === "pending" ? "pill-warn" : "pill-accent");

  return (
    <>
      <Nav current="/search" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <form action="/search" className="row" role="search">
          <input name="q" type="search" defaultValue={q} placeholder="Search items, vendors, requests, PO numbers" aria-label="Search" autoFocus />
          <button className="btn btn-primary">Search</button>
        </form>
        {!q ? (
          <EmptyState icon={<SearchIcon size={22} />} title="Search everything">Try an item (“oat milk”), a vendor (“Sysco”) or a PO number (“1042”).</EmptyState>
        ) : total === 0 ? (
          <EmptyState icon={<SearchIcon size={22} />} title={`Nothing matches “${q}”`}>Check the spelling, or search a shorter word.</EmptyState>
        ) : (
          <>
            {!!pos.data?.length && (
              <section className="card">
                <div className="card-head"><h2>Purchase orders</h2></div>
                <ul className="lines">
                  {pos.data.map((p) => (
                    <li key={p.id}>
                      <div className="line-main"><Link href={`/orders/${p.id}`} className="line-title">PO #{p.po_number}</Link><span className="small muted">{(p.vendors as { name: string } | null)?.name ?? "Vendor"} · {new Date(p.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span></div>
                      <span className="pill pill-accent">{p.status}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!!items.data?.length && (
              <section className="card">
                <div className="card-head"><h2>Catalog</h2><Link href="/settings/catalog" className="small">Open catalog</Link></div>
                <ul className="lines">
                  {items.data.map((i) => (
                    <li key={i.id}>
                      <div className="line-main"><span className="line-title">{i.name}</span><span className="small muted">{(i.vendors as unknown as { name: string } | null)?.name ?? "No vendor"} · per {i.unit}</span></div>
                      <span className="small" style={{ fontWeight: 600 }}>{i.last_price != null ? money(Number(i.last_price)) : "—"}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!!vendors.data?.length && (
              <section className="card">
                <div className="card-head"><h2>Vendors</h2><Link href="/settings" className="small">Manage vendors</Link></div>
                <ul className="lines">
                  {vendors.data.map((v) => (
                    <li key={v.id}><div className="line-main"><span className="line-title">{v.name}</span><span className="small muted">{v.email ?? "No email on file"}</span></div></li>
                  ))}
                </ul>
              </section>
            )}
            {!!lines.data?.length && (
              <section className="card">
                <div className="card-head"><h2>In requests</h2></div>
                <ul className="lines">
                  {lines.data.map((l) => {
                    const r = l.requisitions as unknown as { id: string; status: string; created_at: string; departments: { name: string } | null };
                    return (
                      <li key={l.id}>
                        <div className="line-main">
                          <span className="line-title">{l.qty} {l.description}</span>
                          <span className="small muted">{r.departments?.name ?? "Request"} · {new Date(r.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>
                        </div>
                        {l.po_id ? <Link href={`/orders/${l.po_id}`} className="pill pill-accent">Ordered</Link> : <span className={`pill ${statusPill(r.status)}`}>{r.status === "pending" ? "Waiting" : r.status[0].toUpperCase() + r.status.slice(1)}</span>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}
