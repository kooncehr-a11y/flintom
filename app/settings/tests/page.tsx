import { settingsFrame } from "../shell";
import { TestBench, type TestRow } from "./bench";

// Each run reads every test photo twice with thinking time; give it room.
export const maxDuration = 300;

export default async function TestsPage() {
  const { supabase, Frame } = await settingsFrame("/settings/tests", "Photo tests", { adminOnly: true });
  const { data } = await supabase.from("shelf_tests").select("id, name, expected, last_result, last_score, last_run_at").order("created_at");
  return (
    <Frame>
      <p className="small muted">
        Photos where you know the right answer. Run them after any change to see how accurate shelf reading really is, across every kind of shelf at once.
      </p>
      <TestBench tests={(data ?? []) as TestRow[]} />
    </Frame>
  );
}
