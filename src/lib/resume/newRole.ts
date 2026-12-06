/**
 * "+ Add Role" defaults. The first role a candidate adds is usually the one they hold now; every
 * role added after that is usually past work, so it starts as a PAST role with an unlocked,
 * empty end date (placeholder MM/YYYY) instead of a "Current Role" they must untick on each job.
 * Pure and framework-free so the rule is unit-tested without the UI.
 */
import { createEmptyWorkExperience, type ResumeData, type RoleTrack, type WorkExperienceEntry } from "../schema/resumeSchema.ts";

/**
 * @param existingRoleCount how many roles the resume already has (`experience.length`)
 * @param targetTrack       the Target Role Track; a new role starts on it, set EXPLICITLY so
 *                          changing the target later never changes this role's own scorecard
 */
export function createAddedRole(id: string, existingRoleCount: number, targetTrack: RoleTrack): WorkExperienceEntry {
  const base = { ...createEmptyWorkExperience(id), roleTrackOverride: targetTrack };
  if (existingRoleCount < 1) return base;
  // Past role: not current, end date empty and editable, dates still unconfirmed (never a guess).
  return { ...base, isCurrentRole: false, endDate: "", datesConfirmed: false };
}

/** Immutable helper used by the editor's "+ Add Role" button. */
export function addRoleToResume(resume: ResumeData, id: string): ResumeData {
  return {
    ...resume,
    workExperience: [...resume.workExperience, createAddedRole(id, resume.workExperience.length, resume.roleTrack)],
  };
}
