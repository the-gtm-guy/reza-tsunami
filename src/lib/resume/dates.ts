import type { WorkExperienceEntry } from "../schema/resumeSchema";

/**
 * Date edit for a role. Any change to the start date, end date or "current role" resets
 * `datesConfirmed`, because a confirmation covers the dates that were on screen when it was
 * given. The editor routes every date input through this so the rule lives in one place.
 */
export function patchRoleDates(
  entry: WorkExperienceEntry,
  patch: Partial<Pick<WorkExperienceEntry, "startDate" | "endDate" | "isCurrentRole">>
): WorkExperienceEntry {
  return { ...entry, ...patch, datesConfirmed: false };
}

export function confirmRoleDates(entry: WorkExperienceEntry, confirmed: boolean): WorkExperienceEntry {
  return { ...entry, datesConfirmed: confirmed };
}
