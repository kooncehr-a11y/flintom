import Link from "next/link";
import { settingsFrame } from "../shell";
import { CatalogEditor } from "./editor";

export default async function CatalogPage() {
  const { supabase, Frame } = await settingsFrame("/settings/catalog", "Catalog");
  const [{ data: items }, { data: vendors }] = await Promise.all([
    supabase.from("items").select("id, name, unit, vendor_id, last_price").order("name"),
    supabase.from("vendors").select("id, name").order("name"),
  ]);
  return (
    <Frame>
      <div className="row between wrap card card-pad" style={{ gap: 8 }}>
        <span className="small">{(items ?? []).length < 10 ? "Starting out? Upload your vendors' order guides or invoices and the app builds the catalog for you." : "Got a new order guide or invoice? Import it to add products and prices."}</span>
        <Link className="btn btn-sm" href="/settings/import">Import from files</Link>
      </div>
      <CatalogEditor
        items={(items ?? []).map((i) => ({ ...i, last_price: i.last_price == null ? null : Number(i.last_price) }))}
        vendors={vendors ?? []}
      />
    </Frame>
  );
}
