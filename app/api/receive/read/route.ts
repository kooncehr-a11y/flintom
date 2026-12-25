import { NextResponse } from "next/server";
import { aiUnavailable } from "@/lib/ai";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { loadOrder } from "@/lib/order";
import { matchSlipToOrder } from "@/lib/receiving";

export const maxDuration = 90;

const bodySchema = z.object({
  image: z.string().min(100),
  media_type: z.enum(["image/jpeg", "image/png", "image/webp"]).default("image/jpeg"),
});

// POST /api/receive/read → read a packing slip photo, work out which open order it is for, and count what arrived
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || profile.role === "staff") return NextResponse.json({ error: "Only purchasing and managers can receive orders." }, { status: 403 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "Photo reading isn't set up." }, { status: 503 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (parsed.data.image.length * 0.75 > 4_000_000) return NextResponse.json({ error: "Photo is too large." }, { status: 413 });

  const { data: open } = await supabase.from("purchase_orders").select("id").in("status", ["sent", "partial"]).order("created_at", { ascending: false }).limit(12);
  const orders = (await Promise.all((open ?? []).map((o) => loadOrder(supabase, o.id)))).filter((o): o is NonNullable<typeof o> => !!o && o.rows.length > 0);
  if (!orders.length) return NextResponse.json({ error: "There are no open orders waiting for delivery." }, { status: 404 });

  try {
    const match = await matchSlipToOrder(parsed.data.image, parsed.data.media_type, orders.map((o) => ({ id: o.id, po_number: o.po_number, vendor: o.vendor.name, rows: o.rows })));
    return NextResponse.json(match);
  } catch (e) {
    console.error("receive read failed", e);
    { const down = aiUnavailable(e); if (down) return NextResponse.json({ error: down }, { status: 503 }); }
    return NextResponse.json({ error: "Couldn't read that photo. Try again, or pick the order yourself." }, { status: 502 });
  }
}
