import { FAST_MODEL, STRONG_MODEL, readImageAsJson, type Media } from "./claude-vision";

export type PoRow = { key: string; description: string; qty: number; unit: string | null; price: number | null; received: number | null };

export type SlipResult = {
  rows: { key: string; received: number; confident: boolean }[];
  extras: string[];
  notes: string | null;
};

/** Read a packing slip / delivery photo and count what arrived for each ordered row. */
export async function readPackingSlip(image: string, media_type: Media, rows: PoRow[]): Promise<SlipResult> {
  const list = rows.map((r, i) => `${i}: ${r.description} — ordered ${r.qty}${r.unit ? " " + r.unit : ""}`).join("\n");
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      received: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { index: { type: "integer" }, qty: { type: "number" }, confident: { type: "boolean" } },
          required: ["index", "qty", "confident"],
        },
      },
      extra_items: { type: "array", items: { type: "string" } },
      notes: { type: ["string", "null"] },
    },
    required: ["received", "extra_items", "notes"],
  };
  const prompt =
    "This photo is a packing slip, delivery ticket, or the delivered goods for a purchase order. " +
    "For each ordered line below, give the quantity that was delivered/shipped according to the photo (0 if missing or marked backordered). " +
    "Mark confident false if you can't tell. List anything delivered that isn't on the order in extra_items, and note substitutions, backorders or damage in notes.\n\n" +
    list;
  let out: { received: { index: number; qty: number; confident: boolean }[]; extra_items: string[]; notes: string | null };
  try {
    out = await readImageAsJson({ model: FAST_MODEL, image, media_type, prompt, schema });
  } catch {
    out = await readImageAsJson({ model: STRONG_MODEL, image, media_type, prompt, schema });
  }
  const byIndex = new Map(out.received.map((r) => [r.index, r]));
  return {
    rows: rows.map((r, i) => {
      const got = byIndex.get(i);
      return { key: r.key, received: Math.max(0, Math.min(Number(got?.qty ?? 0), r.qty * 10)), confident: got ? !!got.confident : false };
    }),
    extras: (out.extra_items ?? []).slice(0, 20).map((s) => String(s).slice(0, 120)),
    notes: out.notes ? String(out.notes).slice(0, 400) : null,
  };
}

export type InvoiceLine = { text: string; qty: number; unit_price: number; line_total: number; po_key: string | null };
export type InvoiceFlag = { kind: "price_up" | "price_down" | "over_received" | "over_ordered" | "not_on_order" | "math" | "not_billed"; message: string; po_key?: string };
export type InvoiceResult = {
  invoice_number: string | null;
  invoice_date: string | null;
  total: number | null;
  lines: InvoiceLine[];
  flags: InvoiceFlag[];
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Read a vendor invoice and check it against what was ordered and what was received. */
export async function readInvoice(image: string, media_type: Media, rows: PoRow[]): Promise<InvoiceResult> {
  const list = rows.map((r, i) => `${i}: ${r.description} — ordered ${r.qty}${r.unit ? " " + r.unit : ""}${r.price != null ? ` at ${money(r.price)}` : ""}`).join("\n");
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      invoice_number: { type: ["string", "null"] },
      invoice_date: { type: ["string", "null"], description: "YYYY-MM-DD" },
      total: { type: ["number", "null"] },
      lines: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            text: { type: "string" },
            qty: { type: "number" },
            unit_price: { type: "number" },
            line_total: { type: "number" },
            po_index: { type: ["integer", "null"] },
          },
          required: ["text", "qty", "unit_price", "line_total", "po_index"],
        },
      },
    },
    required: ["invoice_number", "invoice_date", "total", "lines"],
  };
  const prompt =
    "This photo is a vendor invoice. Read the invoice number, date, grand total, and every billed line (quantity, unit price, line total). " +
    "Match each billed line to the purchase order line it refers to (po_index), or null if it isn't on the order. " +
    "Use the invoice's own numbers; do not correct them.\n\nPurchase order:\n" +
    list;
  // Money is involved, so use the stronger model.
  const out = await readImageAsJson<{ invoice_number: string | null; invoice_date: string | null; total: number | null; lines: { text: string; qty: number; unit_price: number; line_total: number; po_index: number | null }[] }>({
    model: STRONG_MODEL,
    image,
    media_type,
    prompt,
    schema,
    maxTokens: 4000,
  });

  const lines: InvoiceLine[] = (out.lines ?? []).slice(0, 200).map((l) => ({
    text: String(l.text).slice(0, 200),
    qty: Number(l.qty) || 0,
    unit_price: Number(l.unit_price) || 0,
    line_total: Number(l.line_total) || 0,
    po_key: l.po_index != null && rows[l.po_index] ? rows[l.po_index]!.key : null,
  }));

  const flags: InvoiceFlag[] = [];
  const billedByKey = new Map<string, { qty: number; price: number }>();
  for (const l of lines) {
    if (!l.po_key) {
      flags.push({ kind: "not_on_order", message: `“${l.text}” (${money(l.line_total)}) isn't on the order.` });
      continue;
    }
    const b = billedByKey.get(l.po_key) ?? { qty: 0, price: l.unit_price };
    b.qty += l.qty;
    billedByKey.set(l.po_key, b);
    if (Math.abs(l.qty * l.unit_price - l.line_total) > 0.05) {
      flags.push({ kind: "math", message: `“${l.text}”: ${l.qty} × ${money(l.unit_price)} isn't ${money(l.line_total)}.`, po_key: l.po_key });
    }
  }
  for (const r of rows) {
    const b = billedByKey.get(r.key);
    if (!b) {
      flags.push({ kind: "not_billed", message: `${r.description} was ordered but isn't on the invoice.`, po_key: r.key });
      continue;
    }
    if (r.price != null && r.price > 0) {
      const change = (b.price - r.price) / r.price;
      if (change > 0.02) flags.push({ kind: "price_up", message: `${r.description}: billed ${money(b.price)} vs ${money(r.price)} expected (+${Math.round(change * 100)}%).`, po_key: r.key });
      else if (change < -0.02) flags.push({ kind: "price_down", message: `${r.description}: billed ${money(b.price)}, ${Math.round(-change * 100)}% below expected.`, po_key: r.key });
    }
    if (r.received != null && b.qty > r.received) flags.push({ kind: "over_received", message: `${r.description}: billed for ${b.qty} but ${r.received} were received.`, po_key: r.key });
    else if (b.qty > r.qty) flags.push({ kind: "over_ordered", message: `${r.description}: billed for ${b.qty} but ${r.qty} were ordered.`, po_key: r.key });
  }
  const sum = lines.reduce((s, l) => s + l.line_total, 0);
  if (out.total != null && Math.abs(sum - Number(out.total)) > 0.05 * Math.max(1, lines.length)) {
    flags.push({ kind: "math", message: `Lines add up to ${money(sum)} but the invoice total is ${money(Number(out.total))} (could be tax, shipping or fees).` });
  }

  return {
    invoice_number: out.invoice_number ? String(out.invoice_number).slice(0, 60) : null,
    invoice_date: out.invoice_date && /^\d{4}-\d{2}-\d{2}$/.test(out.invoice_date) ? out.invoice_date : null,
    total: out.total == null ? null : Number(out.total),
    lines,
    flags,
  };
}

export type OpenOrderForMatch = { id: string; po_number: number; vendor: string; rows: PoRow[] };
export type SlipMatch = { order_id: string | null; reason: string | null; result: SlipResult | null };

/**
 * Read a packing slip and work out which open order it belongs to (vendor name, PO number printed on it, items),
 * then count what arrived for that order. order_id is null when the slip can't be tied to one order.
 */
export async function matchSlipToOrder(image: string, media_type: Media, orders: OpenOrderForMatch[]): Promise<SlipMatch> {
  const list = orders
    .map((o, oi) => `Order ${oi}: PO #${o.po_number} · ${o.vendor}\n` + o.rows.map((r, i) => `  ${i}: ${r.description} — ordered ${r.qty}${r.unit ? " " + r.unit : ""}`).join("\n"))
    .join("\n\n");
  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      order_index: { type: ["integer", "null"] },
      reason: { type: ["string", "null"] },
      received: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: { index: { type: "integer" }, qty: { type: "number" }, confident: { type: "boolean" } },
          required: ["index", "qty", "confident"],
        },
      },
      extra_items: { type: "array", items: { type: "string" } },
      notes: { type: ["string", "null"] },
    },
    required: ["order_index", "reason", "received", "extra_items", "notes"],
  };
  const prompt =
    "This photo is a packing slip or delivery ticket for goods that just arrived. Below are our open purchase orders. " +
    "Decide which ONE order the slip belongs to, using the vendor name, a PO number printed on the slip, and the items. " +
    "Give its order_index, or null if you can't tell or it matches none (a wrong match is worse than null). Put the evidence in reason, in one short sentence. " +
    "Then, for that order's lines only, give the quantity delivered (0 if missing or backordered), with confident false if you can't tell. " +
    "List anything delivered that isn't on the order in extra_items, and note substitutions, backorders or damage in notes.\n\n" +
    list;
  const run = (model: string) =>
    readImageAsJson<{ order_index: number | null; reason: string | null; received: { index: number; qty: number; confident: boolean }[]; extra_items: string[]; notes: string | null }>({ model, image, media_type, prompt, schema, maxTokens: 4000 });
  // Picking the wrong order would record counts against the wrong delivery, so use the stronger model.
  const out = await run(STRONG_MODEL).catch(() => run(FAST_MODEL));
  const order = out.order_index != null ? orders[out.order_index] : undefined;
  if (!order) return { order_id: null, reason: out.reason ? String(out.reason).slice(0, 200) : null, result: null };
  const byIndex = new Map((out.received ?? []).map((r) => [r.index, r]));
  return {
    order_id: order.id,
    reason: out.reason ? String(out.reason).slice(0, 200) : null,
    result: {
      rows: order.rows.map((r, i) => {
        const got = byIndex.get(i);
        return { key: r.key, received: Math.max(0, Math.min(Number(got?.qty ?? 0), r.qty * 10)), confident: got ? !!got.confident : false };
      }),
      extras: (out.extra_items ?? []).slice(0, 20).map((s) => String(s).slice(0, 120)),
      notes: out.notes ? String(out.notes).slice(0, 400) : null,
    },
  };
}
