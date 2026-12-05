import type { ResumeData } from "../schema/resumeSchema.ts";

/** The December tailoring contract keeps the candidate's display name (including its
 * original script), but not personal contact channels, in the downloadable documents.
 * Never mutate the private profile or replace its real email before the demo check. */
export function withoutContactChannels(r: ResumeData): ResumeData {
  return {
    ...r,
    contact: {
      fullName: r.contact.fullName,
      email: "",
      phone: "",
      cityState: "",
      linkedinUrl: "",
      portfolioUrl: "",
    },
  };
}
