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

/**
 * Should this role's outgoing text be masked?
 *  - the role's own "Mask Raw Dollar Quotas" flag (per-role masking) always counts, and
 *  - the global current-role toggle masks every CURRENT role when it is `true`.
 * The global toggle only ever ADDS masking. `false`/omitted means "no global masking", never
 * "unmask roles the user masked individually" — a confidentiality flag fails closed.
 */
export function isRoleMasked(
  entry: { isCurrentRole: boolean; endDate: string; scopeHeader: { confidentialityMode: boolean } },
  maskCurrentRoles?: boolean
): boolean {
  return entry.scopeHeader.confidentialityMode || (maskCurrentRoles === true && isCurrentRole(entry));
}

/**
 * Returns a copy whose per-role `confidentialityMode` equals the effective mask
 * (`isRoleMasked`), so the header formatter, the preflight and both exporters agree.
 * Pure; the caller's object (the private source) is never mutated, and no bullet or
 * free-text field is rewritten.
 */
export function applyEffectiveMasks(resume: ResumeData, maskCurrentRoles?: boolean): ResumeData {
  return {
    ...resume,
    workExperience: resume.workExperience.map((e) => {
      const masked = isRoleMasked(e, maskCurrentRoles);
      return masked === e.scopeHeader.confidentialityMode
        ? e
        : { ...e, scopeHeader: { ...e.scopeHeader, confidentialityMode: masked } };
    }),
  };
}
