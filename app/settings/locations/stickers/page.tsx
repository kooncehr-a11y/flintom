import { headers } from "next/headers";
import Link from "next/link";
import QRCode from "qrcode";
import { settingsFrame } from "../../shell";
import { Logo } from "../../../icons";
import { PrintButton } from "./print-button";

export default async function StickersPage() {
  const { supabase, Frame } = await settingsFrame("/settings/locations", "Spot stickers");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const origin = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;
  const { data: spots } = await supabase.from("locations").select("id, name").order("name");
  const stickers = await Promise.all(
    (spots ?? []).map(async (s) => ({
      ...s,
      url: `${origin}/s/${s.id}`,
      svg: await QRCode.toString(`${origin}/s/${s.id}`, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0B1B33", light: "#ffffff" } }),
    })),
  );

  return (
    <Frame>
      <div className="no-print stack" style={{ gap: 12 }}>
        <p className="small muted">
          Stick one on each fridge or shelf. Staff point their phone camera at it, the app opens on that spot, and they take one photo. The spot, its full amounts and its approval rule come from the sticker, so there's nothing to pick.
        </p>
        <p className="small muted">
          The codes point to <strong>{origin}</strong>. If you move the app to your own domain later, print new stickers.
        </p>
        <div className="row wrap" style={{ gap: 8 }}>
          {stickers.length > 0 && <PrintButton />}
          <Link className="btn" href="/settings/locations">Back to restock spots</Link>
        </div>
        {stickers.length === 0 && <p className="small">No restock spots yet. Add one first, then print its sticker.</p>}
      </div>
      <div className="sticker-sheet">
        {stickers.map((s) => (
          <figure key={s.id} className="sticker">
            <div className="sticker-brand"><Logo size={22} /><span>Flintom</span></div>
            <figcaption className="sticker-name">{s.name}</figcaption>
            <div className="sticker-qr" role="img" aria-label={`QR code for ${s.name}`} dangerouslySetInnerHTML={{ __html: s.svg }} />
            <p className="sticker-hint">Scan, take one photo, done.</p>
          </figure>
        ))}
      </div>
    </Frame>
  );
}
