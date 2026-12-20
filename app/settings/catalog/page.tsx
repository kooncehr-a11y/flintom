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
      <CatalogEditor
        items={(items ?? []).map((i) => ({ ...i, last_price: i.last_price == null ? null : Number(i.last_price) }))}
        vendors={vendors ?? []}
      />
    </Frame>
  );
}
