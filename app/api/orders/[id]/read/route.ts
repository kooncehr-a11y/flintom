import { NextResponse } from "next/server";
import { aiUnavailable } from "@/lib/ai";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { loadOrder } from "@/lib/order";
import { readInvoice, readPackingSlip } from "@/lib/receiving";

export const maxDuration = 90;

const bodySchema = z.object({
  mode: z.enum(["slip", "invoice"]),
  image: z.string().min(100),
  media_type: z.enum(["image/jpeg", "image/png", "image/webp"]).default("image/jpeg"),
});

// POST /api/orders/:id/read → read a packing slip or invoice photo against this PO
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  if (!profile || profile.role === "staff") return NextResponse.json({ error: "Only purchasing and managers can do this." }, { status: 403 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: "Photo reading isn't set up." }, { status: 503 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  if (parsed.data.image.length * 0.75 > 4_000_000) return NextResponse.json({ error: "Photo is too large." }, { status: 413 });

  const order = await loadOrder(supabase, id);
  if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });

  try {
    const { mode, image, media_type } = parsed.data;
    const result = mode === "slip" ? await readPackingSlip(image, media_type, order.rows) : await readInvoice(image, media_type, order.rows);
    return NextResponse.json(result);
  } catch (e) {
    console.error("order read failed", e);
    { const down = aiUnavailable(e); if (down) return NextResponse.json({ error: down }, { status: 503 }); }
    return NextResponse.json({ error: "Couldn't read that photo. Try again, or enter it by hand." }, { status: 502 });
  }
}
