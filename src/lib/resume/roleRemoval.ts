/**
 * Removing a work-experience role from the Tab 1 editor: pure, framework-free rules so the
 * behaviour (one-click removal of a blank role, confirmation for a populated one, undo at the
 * original index, never fewer than one role) is unit-tested without the UI.
 *
 * Nothing here touches the schema: a role is an ordinary `WorkExperienceEntry` and the resume stays
 * valid after any removal (`workExperience` keeps at least one entry).
 */
import { createAddedRole } from "./newRole.ts";
import type { ResumeData, WorkExperienceEntry } from "../schema/resumeSchema.ts";

/** The resume requires at least one work-experience entry, so the last role can never be removed. */
export const MIN_ROLES = 1;

export const LAST_ROLE_TITLE = "At least one role is required";

export interface RemovedRole {
  role: WorkExperienceEntry;
  /** Original array index, so Undo restores the role to the exact slot it came from. */
  index: number;
}

export function canRemoveRole(resume: Pick<ResumeData, "workExperience">): boolean {
  return resume.workExperience.length > MIN_ROLES;
}

/**
 * Fields that never count as "the user entered something": the id, the scorecard the app set
 * explicitly when the role was added, and the date placeholders ("+ Add Role" prefills 01/2024 and
 * the current/past flag). Company, title, location, bullets, scope/scorecard data, tools, metrics,
 * STAR notes - everything else - does count.
 */
const SYSTEM_FIELDS = ["id", "roleTrackOverride", "startDate", "endDate", "isCurrentRole", "datesConfirmed"] as const;

function contentOf(role: WorkExperienceEntry): string {
  const copy: Record<string, unknown> = { ...(role as unknown as Record<string, unknown>) };
  for (const key of SYSTEM_FIELDS) delete copy[key];
  // The blank role starts with one empty bullet whose id is derived from the role id: ids are not content.
  if (Array.isArray(copy.bullets)) {
    copy.bullets = (copy.bullets as Array<Record<string, unknown>>).map((b) => {
      const { id: _id, ...rest } = b ?? {};
      void _id;
      return rest;
    });
  }
  return stableStringify(copy);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * True when the role is exactly what "+ Add Role" creates (ignoring the system fields above):
 * no company, title, bullets, scope data, tools, metrics or notes were entered. Compares against the
 * freshly created blank so it keeps working when new optional fields are added to the schema.
 */
export function isRoleUntouched(role: WorkExperienceEntry): boolean {
  const blank = createAddedRole(role.id, 0, role.roleTrackOverride ?? "GENERAL");
  return contentOf(role) === contentOf(blank);
}

/** Removes one role. Returns null when it is the last role or the id is unknown (nothing changes). */
export function removeRole(
  resume: ResumeData,
  roleId: string
): { resume: ResumeData; removed: RemovedRole } | null {
  if (!canRemoveRole(resume)) return null;
  const index = resume.workExperience.findIndex((r) => r.id === roleId);
  if (index < 0) return null;
  const role = resume.workExperience[index];
  return {
    resume: { ...resume, workExperience: resume.workExperience.filter((_, i) => i !== index) },
    removed: { role, index },
  };
}

/** Puts a removed role back at its original index (clamped), exactly as it was. Idempotent per id. */
export function restoreRole(resume: ResumeData, removed: RemovedRole): ResumeData {
  if (resume.workExperience.some((r) => r.id === removed.role.id)) return resume;
  const at = Math.max(0, Math.min(removed.index, resume.workExperience.length));
  const next = [...resume.workExperience];
  next.splice(at, 0, removed.role);
  return { ...resume, workExperience: next };
}

/** Does a per-role UI-state key (`<id>`, `<id>-<n>`, `<id>::...`) belong to this role? */
export function isKeyOfRole(key: string, roleId: string): boolean {
  if (key === roleId) return true;
  if (key.startsWith(`${roleId}::`)) return true;
  if (!key.startsWith(`${roleId}-`)) return false;
  return /^\d+$/.test(key.slice(roleId.length + 1));
}

/** Splits a per-role UI-state record into what stays and what belonged to the removed role. */
export function splitRoleKeys<T>(
  record: Record<string, T>,
  roleId: string
): { kept: Record<string, T>; dropped: Record<string, T> } {
  const kept: Record<string, T> = {};
  const dropped: Record<string, T> = {};
  for (const [key, val] of Object.entries(record)) {
    (isKeyOfRole(key, roleId) ? dropped : kept)[key] = val;
  }
  return { kept, dropped };
}
