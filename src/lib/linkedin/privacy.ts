import type { ResumeData } from "../schema/resumeSchema.ts";
import { isDemoProfile } from "../resume/profile.ts";

/**
 * Data minimisation for LinkedIn sync: no contact channel or name is needed to write LinkedIn
 * copy, so a constant non-candidate identity is substituted (after the demo gate is preserved),
 * and private working material — interview STAR notes, raw drafts, private per-win evidence and
 * verified-metric notes — is dropped. Safe in the browser and again on the server.
 */
export function projectForLinkedIn(r: ResumeData): ResumeData {
  return {
    ...r,
    profileSource: isDemoProfile(r) ? "demo" : r.profileSource,
    contact: { fullName: "Withheld", email: "withheld@privacy.invalid", phone: "", cityState: "", linkedinUrl: "", portfolioUrl: "" },
    workExperience: r.workExperience.map(({ interviewStarNotes: _notes, ...e }) => ({
      ...e,
      bullets: e.bullets.map(({ confirmedWin: _win, ...b }) => ({ ...b, rawText: "", verifiedMetrics: [] })),
    })),
  };
}

