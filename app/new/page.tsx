import { Nav } from "../nav";
import { requireUser } from "@/lib/supabase/server";
import { NewRequest } from "./new-request";

// Room for background supplier searches that run after a request is sent.
export const maxDuration = 300;

export default async function NewPage({ searchParams }: { searchParams: Promise<{ spot?: string }> }) {
  const { spot } = await searchParams;
  const { supabase, profile } = await requireUser();
  const [{ data: departments }, { data: items }, { data: locations }, { count }] = await Promise.all([
    supabase.from("departments").select("id, name").order("name"),
    supabase.from("items").select("id, name, unit, last_price").order("name"),
    supabase.from("locations").select("id, name, auto_approve, full_photo_at, par_levels(par, position, items(id, name, last_price))").order("name"),
    supabase.from("requisitions").select("id", { count: "exact", head: true }).eq("status", "pending"),
  ]);

  return (
    <>
      <Nav current="/new" name={profile.full_name ?? "You"} role={profile.role} pendingCount={count ?? 0} />
      <main className="shell narrow">
        <NewRequest
          initialSpot={(locations ?? []).some((l) => l.id === spot) ? spot! : null}
          departments={departments ?? []}
          items={(items ?? []).map((i) => ({ ...i, last_price: i.last_price == null ? null : Number(i.last_price) }))}
          locations={(locations ?? []).map((l) => ({
            id: l.id,
            name: l.name,
            auto_approve: l.auto_approve,
            full_photo_at: l.full_photo_at,
            pars: (l.par_levels ?? [])
              .sort((a, b) => a.position - b.position)
              .map((p) => {
                const item = p.items as unknown as { id: string; name: string; last_price: number | null };
                return { item_id: item.id, name: item.name, par: p.par, price: item.last_price == null ? null : Number(item.last_price) };
              }),
          }))}
        />
      </main>
    </>
  );
}
