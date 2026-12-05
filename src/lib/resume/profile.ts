/**
 * Profile entry points. A REAL blank profile and the FICTIONAL demo are separate things:
 * the demo carries `profileSource: "demo"`, which the export preflight and the tailoring gate
 * both refuse, so fixture data can never be exported or used as candidate evidence.
 */
import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";

/** An empty, real profile. Nothing is pre-filled (no roles, metrics, dates or contact info). */
export function createBlankResume(): ResumeData {
  return {
    schemaVersion: "2026.2",
    profileSource: "user",
    roleTrack: "ACCOUNT_EXECUTIVE",
    targetHeadline: "",
    executiveSummary: "",
    contact: { fullName: "", email: "", phone: "", cityState: "", linkedinUrl: "", portfolioUrl: "" },
    workExperience: [],
    education: [],
    skills: [],
    certifications: [],
    templateSettings: ResumeDataSchema.shape.templateSettings.parse({}),
  };
}

export function isDemoProfile(resume: Pick<ResumeData, "profileSource" | "contact">): boolean {
  return resume.profileSource === "demo" || /@example\.(?:com|org|net)$/i.test(resume.contact.email.trim());
}
