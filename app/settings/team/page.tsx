import { settingsFrame } from "../shell";
import { TeamEditor } from "./editor";

export default async function TeamPage() {
  const { supabase, user, Frame } = await settingsFrame("/settings/team", "Team", { adminOnly: true });
  const [{ data: people }, { data: invites }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, email, role").order("full_name"),
    supabase.from("invites").select("id, email, role, created_at, accepted_at").is("accepted_at", null).order("created_at", { ascending: false }),
  ]);
  return (
    <Frame>
      <TeamEditor me={user.id} people={people ?? []} invites={invites ?? []} />
    </Frame>
  );
}
