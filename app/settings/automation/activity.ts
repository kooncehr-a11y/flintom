import type { createClient } from "@/lib/supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;

export type ActivityEvent = {
  at: string;
  kind: "approved" | "ordered" | "full-amount";
  title: string;
  why: string;
  href?: string;
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const one = <T,>(x: unknown): T | null => (Array.isArray(x) ? (x[0] as T) ?? null : (x as T | null));

/** Everything the app did on its own lately and the rule behind each action, newest first. */
export async function loadActivity(supabase: Supa, limit = 25): Promise<ActivityEvent[]> {
  const [approved, orders, pars] = await Promise.all([
    supabase
      .from("requisitions")
      .select("id, decided_at, auto_reason, source, departments(name), locations(name), requisition_lines(qty, est_unit_price)")
      .eq("auto_approved", true)
      .not("decided_at", "is", null)
      .order("decided_at", { ascending: false })
      .limit(limit),
    supabase
      .from("purchase_orders")
      .select("id, po_number, created_at, total, emailed, sent_to, status, vendors(name)")
      .eq("auto", true)
      .order("created_at", { ascending: false })
      .limit(limit),
    supabase
      .from("par_levels")
      .select("par, set_at, items(name), locations(name)")
      .eq("set_by", "auto")
      .not("set_at", "is", null)
      .order("set_at", { ascending: false })
      .limit(limit),
  ]);
  for (const r of [approved, orders, pars]) if (r.error) console.error("automation: activity query failed", r.error);

  const events: ActivityEvent[] = [];
  for (const r of approved.data ?? []) {
    const dept = one<{ name: string }>(r.departments)?.name;
    const spot = one<{ name: string }>(r.locations)?.name;
    const lines = r.requisition_lines ?? [];
    const total = lines.reduce((s, l) => s + Number(l.qty) * Number(l.est_unit_price ?? 0), 0);
    const what = r.source === "restock" && spot ? `Restock for ${spot}` : `${dept ?? "A"} request`;
    events.push({
      at: r.decided_at!,
      kind: "approved",
      title: `Approved: ${what}, ${lines.length} item${lines.length === 1 ? "" : "s"}, ${money(total)}`,
      why: r.auto_reason === "switch"
        ? "Auto-approve was on and the request was within its limits."
        : r.auto_reason === "limit"
          ? `Under ${dept ? `${dept}'s` : "the department's"} auto-approve limit.`
          : r.source === "restock" ? "This restock spot skips approval." : "Within an auto-approval rule.",
    });
  }
  for (const p of orders.data ?? []) {
    const v = one<{ name: string }>(p.vendors)?.name ?? "vendor";
    events.push({
      at: p.created_at,
      kind: "ordered",
      title: `Ordered: PO #${p.po_number} to ${v}, ${money(Number(p.total ?? 0))}${p.status === "cancelled" ? " (later cancelled)" : ""}`,
      why: p.emailed
        ? `Auto-purchasing emailed it${p.sent_to ? ` to ${p.sent_to}` : ""}.`
        : "Auto-purchasing created it, but it wasn't emailed. Send the PDF yourself.",
      href: `/orders/${p.id}`,
    });
  }
  for (const l of pars.data ?? []) {
    const item = one<{ name: string }>(l.items)?.name ?? "An item";
    const spot = one<{ name: string }>(l.locations)?.name ?? "a spot";
    events.push({
      at: l.set_at!,
      kind: "full-amount",
      title: `Full amount for ${item} at ${spot} is now ${Number(l.par)}`,
      why: "Updated from recent counts and deliveries (this spot keeps full amounts updated from usage).",
    });
  }
  return events.sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, limit);
}
