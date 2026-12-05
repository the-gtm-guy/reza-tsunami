import type { ResumeData } from "../schema/resumeSchema";

/** A role counts as "current" when flagged, or when its end date is Present. */
export function isCurrentRole(e: { isCurrentRole: boolean; endDate: string }) {
  return e.isCurrentRole || e.endDate === "Present";
}

/**
 * Applies the "Mask Raw Dollar Quotas" toggle to every CURRENT role (sets the per-role
 * `scopeHeader.confidentialityMode`). Past roles keep whatever the user set on them.
 * Pure: returns a new object, never mutates.
 */
export function applyMaskToCurrentRoles(resume: ResumeData, on: boolean): ResumeData {
  return {
    ...resume,
    workExperience: resume.workExperience.map((e) =>
      isCurrentRole(e)
        ? { ...e, scopeHeader: { ...e.scopeHeader, confidentialityMode: on } }
        : e
    ),
  };
}
