import type { AutoStatus } from "@/lib/auto-purchase";
import { whenLabel } from "@/lib/auto-schedule";
import type { AutoCardState } from "../settings/automation/auto-purchasing";

/** What the auto-purchasing card and the Purchasing strip show, from the scheduler's status. */
export function buildCardState(auto: AutoStatus, emailReady: boolean, now = new Date()): AutoCardState {
  const tz = auto.settings.tz;
  const nextSend = auto.settings.on
    ? auto.groups.filter((g) => !g.schedule.blocked && !g.auto.hold && g.schedule.sendAt).sort((a, b) => +a.schedule.sendAt! - +b.schedule.sendAt!)[0]
    : undefined;
  return {
    on: auto.settings.on,
    timing: auto.settings.timing,
    poCap: auto.settings.poCap,
    dailyCap: auto.settings.dailyCap,
    pausedLabel: auto.settings.pausedUntil ? whenLabel(auto.settings.pausedUntil, now, tz) : null,
    byName: auto.settings.byName,
    spentToday: auto.spentToday,
    emailReady,
    nextLabel: nextSend ? `${nextSend.vendor} ${whenLabel(nextSend.schedule.sendAt!, now, tz)}` : null,
  };
}
