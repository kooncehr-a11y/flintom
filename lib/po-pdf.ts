import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import { ACCENT, MARK_DOTS_SMALL, WORDMARK } from "@/lib/brand";

export type PoData = {
  poNumber: string;
  date: string;
  property: string;
  vendor: string;
  vendorEmail: string | null;
  orderedBy: string;
  lines: { description: string; qty: number; unit: string | null; price: number | null }[];
  note?: string | null;
};

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Small "Sent with Flintom" mark at the foot of a page: the dot spiral and the outlined wordmark. */
function brandFooter(page: PDFPage, x: number, y: number, muted: ReturnType<typeof rgb>, font: Awaited<ReturnType<PDFDocument["embedFont"]>>) {
  const navy = rgb(0.043, 0.106, 0.2), green = rgb(0.298, 0.765, 0.541);
  page.drawText("Sent with", { x, y: y + 4, size: 8, font, color: muted });
  const mx = x + font.widthOfTextAtSize("Sent with", 8) + 6, size = 14, k = size / 64;
  for (const [dx, dy, r] of MARK_DOTS_SMALL) page.drawCircle({ x: mx + dx * k, y: y + size - dy * k, size: r * k, color: navy });
  for (const [ax, ay, ar] of ACCENT.small) page.drawCircle({ x: mx + ax * k, y: y + size - ay * k, size: ar * k, color: green });
  const wk = 7 / WORDMARK.height;
  page.drawSvgPath(WORDMARK.d, { x: mx + size + 4, y: y + 3.5 + 7, scale: wk, color: navy });
}

/** A plain one-page-per-30-lines purchase order PDF. */
export async function renderPoPdf(po: PoData): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.36, 0.39, 0.45);
  const accent = rgb(0.043, 0.106, 0.2); // brand navy
  const W = 612, H = 792, M = 50;
  const cols = [M, M + 280, M + 340, M + 420, W - M];

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const text = (t: string, x: number, yy: number, size = 10, f = font, color = ink) => page.drawText(t, { x, y: yy, size, font: f, color });
  const right = (t: string, x: number, yy: number, size = 10, f = font) => text(t, x - f.widthOfTextAtSize(t, size), yy, size, f);
  const clip = (t: string, max: number, size = 10) => {
    let s = t;
    while (font.widthOfTextAtSize(s, size) > max && s.length > 1) s = s.slice(0, -1);
    return s === t ? s : s.slice(0, -1) + "…";
  };

  text("PURCHASE ORDER", M, y, 20, bold, accent);
  right(`PO #${po.poNumber}`, W - M, y, 12, bold);
  y -= 18;
  right(po.date, W - M, y, 10);
  y -= 30;
  text("FROM", M, y, 8, bold, muted);
  text("TO", M + 280, y, 8, bold, muted);
  y -= 14;
  text(po.property, M, y, 11, bold);
  text(po.vendor, M + 280, y, 11, bold);
  y -= 14;
  text(`Ordered by ${po.orderedBy}`, M, y, 10, font, muted);
  if (po.vendorEmail) text(po.vendorEmail, M + 280, y, 10, font, muted);
  y -= 34;

  const header = () => {
    page.drawRectangle({ x: M, y: y - 6, width: W - 2 * M, height: 20, color: rgb(0.96, 0.97, 0.98) });
    text("ITEM", cols[0] + 6, y, 8, bold, muted);
    text("QTY", cols[1], y, 8, bold, muted);
    text("UNIT", cols[2], y, 8, bold, muted);
    right("UNIT PRICE", cols[3] + 60, y, 8, bold);
    right("TOTAL", cols[4] - 6, y, 8, bold);
    y -= 24;
  };
  header();

  let total = 0;
  for (const l of po.lines) {
    if (y < M + 80) {
      page = pdf.addPage([W, H]);
      y = H - M;
      header();
    }
    const lineTotal = l.price != null ? l.qty * l.price : null;
    total += lineTotal ?? 0;
    text(clip(l.description, cols[1] - cols[0] - 16), cols[0] + 6, y);
    text(String(l.qty), cols[1], y);
    text(clip(l.unit ?? "", 70), cols[2], y);
    right(l.price != null ? money(l.price) : "—", cols[3] + 60, y);
    right(lineTotal != null ? money(lineTotal) : "—", cols[4] - 6, y);
    page.drawLine({ start: { x: M, y: y - 8 }, end: { x: W - M, y: y - 8 }, thickness: 0.5, color: rgb(0.9, 0.91, 0.93) });
    y -= 22;
  }
  y -= 6;
  right("Estimated total", cols[3] + 60, y, 10, bold);
  right(money(total), cols[4] - 6, y, 11, bold);
  y -= 30;
  text("Prices are estimates from our records. Please confirm pricing and delivery by reply.", M, y, 9, font, muted);
  if (po.note) {
    y -= 16;
    text(clip(`Note: ${po.note}`, W - 2 * M, 9), M, y, 9, font, muted);
  }
  for (const pg of pdf.getPages()) brandFooter(pg, M, 24, muted, font);
  return Buffer.from(await pdf.save());
}
