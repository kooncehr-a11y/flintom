"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { canPurchase, requireUser } from "@/lib/supabase/server";
import { queryKey, sourceItem, type SourcingOption } from "@/lib/sourcing";

const MAX_WATCHES = 25;
const RECHECK_GAP_MS = 60 * 60_000; // a product is re-checked at most once an hour
const BATCH = 8;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supa = any;

async function recordCheck(supabase: Supa, propertyId: string, watchId: string, options: SourcingOption[], searchedAt: string) {
  const best = options[0];
  await supabase.from("price_watch_checks").insert({
    watch_id: watchId,
    property_id: propertyId,
    checked_at: searchedAt,
    best_price: best?.unit_price ?? null,
    unit_label: best?.unit_label ?? null,
    seller: best?.seller ?? null,
    url: best?.url ?? null,
    title: best?.title ?? null,
    option_count: options.length,
  });
  await supabase.from("price_watch").update({ status: "ready", last_checked_at: searchedAt }).eq("id", watchId);
}

const watchSchema = z.object({
  query: z.string().trim().min(1).max(200),
  pay_price: z.number().min(0).max(1_000_000).nullable(),
  target_price: z.number().min(0).max(1_000_000).nullable(),
});

/** Start watching a product that was just searched. The first check comes from that search's saved results. */
export async function watchProduct(input: z.infer<typeof watchSchema>) {
  const parsed = watchSchema.safeParse(input);
  if (!parsed.success) return { error: "Check the product name and prices." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can add to the watchlist." };
  const d = parsed.data;
  const { count } = await supabase.from("price_watch").select("id", { count: "exact", head: true });
  if ((count ?? 0) >= MAX_WATCHES) return { error: `The watchlist holds ${MAX_WATCHES} products. Stop watching one first.` };
  const { data: cached } = await supabase.from("sourcing_results").select("options, searched_at, status").eq("query_key", queryKey(d.query)).maybeSingle();
  const { data: w, error } = await supabase
    .from("price_watch")
    .insert({ property_id: profile.property_id, query: d.query, pay_price: d.pay_price, target_price: d.target_price })
    .select("id")
    .single();
  if (error || !w) return { error: error?.code === "23505" ? "You're already watching that product." : "Couldn't add it to the watchlist." };
  if (cached?.status === "ready") await recordCheck(supabase, profile.property_id, w.id, (cached.options ?? []) as SourcingOption[], cached.searched_at);
  revalidatePath("/insights");
  return { ok: true as const };
}

/** Re-check one watched product now (about a minute). */
export async function recheckWatch(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "Invalid item." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can re-check prices." };
  if (!process.env.ANTHROPIC_API_KEY) return { error: "Web lookups aren't set up." };
  const { data: w } = await supabase.from("price_watch").select("id, query, last_checked_at").eq("id", id).maybeSingle();
  if (!w) return { error: "That product isn't on the watchlist." };
  if (w.last_checked_at && Date.now() - new Date(w.last_checked_at).getTime() < RECHECK_GAP_MS) {
    return { error: "Checked within the last hour. Prices rarely move that fast." };
  }
  try {
    const result = await sourceItem(supabase, profile.property_id, w.query, 1, null, { force: true });
    await recordCheck(supabase, profile.property_id, w.id, result.options, result.searched_at);
  } catch (e) {
    console.error("watch recheck failed", w.query, e);
    await supabase.from("price_watch").update({ status: "failed" }).eq("id", w.id);
    revalidatePath("/insights");
    return { error: "Couldn't check that right now. Try again in a minute." };
  }
  revalidatePath("/insights");
  return { ok: true as const };
}

/** Re-check every watched product that hasn't been checked in the last hour (runs after the response). */
export async function recheckAllWatches() {
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can re-check prices." };
  if (!process.env.ANTHROPIC_API_KEY) return { error: "Web lookups aren't set up." };
  const cutoff = new Date(Date.now() - RECHECK_GAP_MS).toISOString();
  const { data: due } = await supabase
    .from("price_watch")
    .select("id, query")
    .neq("status", "searching")
    .or(`last_checked_at.is.null,last_checked_at.lt.${cutoff}`)
    .order("last_checked_at", { ascending: true, nullsFirst: true })
    .limit(BATCH);
  if (!due?.length) return { error: "Everything was checked within the last hour." };
  await supabase.from("price_watch").update({ status: "searching" }).in("id", due.map((d: { id: string }) => d.id));
  after(async () => {
    for (const w of due) {
      try {
        const result = await sourceItem(supabase, profile.property_id, w.query, 1, null, { force: true });
        await recordCheck(supabase, profile.property_id, w.id, result.options, result.searched_at);
      } catch (e) {
        console.error("watch recheck failed", w.query, e);
        await supabase.from("price_watch").update({ status: "failed" }).eq("id", w.id);
      }
    }
  });
  revalidatePath("/insights");
  return { ok: true as const, count: due.length };
}

export async function stopWatching(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return { error: "Invalid item." };
  const { supabase, profile } = await requireUser();
  if (!canPurchase(profile.role)) return { error: "Only purchasing can change the watchlist." };
  const { error } = await supabase.from("price_watch").delete().eq("id", id);
  if (error) return { error: "Couldn't remove it." };
  revalidatePath("/insights");
  return { ok: true as const };
}
