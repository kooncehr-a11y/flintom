import { redirect } from "next/navigation";
import { settingsFrame } from "../shell";
import { canPurchase } from "@/lib/supabase/server";
import { ImportWizard } from "./wizard";

export default async function ImportPage() {
  const { supabase, profile, Frame } = await settingsFrame("/settings/import", "Import");
  if (profile.role === "staff") redirect("/settings");
  const [{ data: items }, { data: vendors }] = await Promise.all([
    supabase.from("items").select("id, name, vendor_id, last_price").order("name"),
    supabase.from("vendors").select("id, name").order("name"),
  ]);
  return (
    <Frame>
      <ImportWizard
        items={(items ?? []).map((i) => ({ ...i, last_price: i.last_price == null ? null : Number(i.last_price) }))}
        vendors={vendors ?? []}
        canCreateVendors={canPurchase(profile.role)}
      />
    </Frame>
  );
}
