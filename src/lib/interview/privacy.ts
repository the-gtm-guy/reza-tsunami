import type { ResumeData } from "../schema/resumeSchema.ts";
import type { TargetCompanyProfile } from "../target/schema.ts";
import { isDemoProfile } from "../resume/profile.ts";
import type { InterviewTarget } from "./types.ts";

/**
 * Data minimisation for Tab 6. This private flow NEEDS the candidate's interview STAR notes,
 * private per-win evidence and unmasked scorecard — those stay. It does NOT need any contact
 * channel: email, phone, location, LinkedIn and portfolio are replaced (after the demo gate is
 * preserved) and raw brain-dump drafts are dropped. The display name is kept only to title and
 * name the private brag book. Safe in the browser and again on the server.
 */
export function projectForInterview(r: ResumeData): ResumeData {
  return {
    ...r,
    profileSource: isDemoProfile(r) ? "demo" : r.profileSource,
    contact: { fullName: r.contact.fullName.trim() || "Candidate", email: "withheld@privacy.invalid", phone: "", cityState: "", linkedinUrl: "", portfolioUrl: "" },
    workExperience: r.workExperience.map((e) => ({
      ...e,
      bullets: e.bullets.map((b) => ({ ...b, rawText: "" })),
    })),
  };
}

/** Of the analyzed target, only what shapes questions, ranking and the one-line tie-in. */
export function toInterviewTarget(profile: TargetCompanyProfile | null | undefined): InterviewTarget | undefined {
  if (!profile) return undefined;
  const kw = (k: { term: string; acronym: string }) => ({ term: k.term, acronym: k.acronym });
  return {
    targetJobTitle: profile.targetJobTitle,
    companyName: profile.companyIndicators.companyName,
    missionStatement: profile.companyIndicators.missionStatement,
    culturalValues: profile.companyIndicators.culturalValues,
    topBusinessProblems: profile.companyIndicators.topBusinessProblems,
    tier1: profile.tiers.tier1.map(kw),
    tier2: profile.tiers.tier2.map(kw),
  };
}
