import { NextResponse } from "next/server";
import { z } from "zod";
import { canPurchase, createClient, type Role } from "@/lib/supabase/server";
import { queryKey, sourceItem } from "@/lib/sourcing";

export const maxDuration = 120;

const bodySchema = z.object({
  description: z.string().trim().min(1).max(200),
  qty: z.number().positive().max(100000),
  unit: z.string().trim().max(40).nullable().optional(),
  force: z.boolean().optional(),
});

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role, property_id").eq("id", user.id).single();
  if (!profile || !canPurchase(profile.role as Role)) {
    return NextResponse.json({ error: "Only purchasing can look up suppliers." }, { status: 403 });
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json({ error: "Add ANTHROPIC_API_KEY in Vercel to look up suppliers." }, { status: 503 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const { description, qty, unit, force } = parsed.data;

  // A background search for this item may already be running; tell the page to check back.
  if (!force) {
    const { data: row } = await supabase.from("sourcing_results").select("status, searched_at").eq("query_key", queryKey(description)).maybeSingle();
    if (row?.status === "searching" && Date.now() - new Date(row.searched_at).getTime() < 3 * 60_000) {
      return NextResponse.json({ pending: true }, { status: 202 });
    }
  }

  try {
    return NextResponse.json(await sourceItem(supabase, profile.property_id, description, qty, unit, { force }));
  } catch (e) {
    console.error("find-options failed", e);
    return NextResponse.json({ error: "Couldn't find options right now. Try again in a minute." }, { status: 502 });
  }
}
