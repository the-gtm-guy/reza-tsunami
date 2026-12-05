/**
 * FICTIONAL demo data (Alex Morgan / Northwind / Ledgerline / Harbor are not real).
 * Numbers mirror the Scope & Attainment spec examples so previews and tests can be
 * checked against them. Never ship this as a user's resume.
 */
import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";

export function makeSampleResume(): ResumeData {
  return ResumeDataSchema.parse({
    // Fixture, not a candidate: the export preflight and tailoring gate refuse "demo" profiles.
    profileSource: "demo",
    roleTrack: "ACCOUNT_EXECUTIVE",
    targetHeadline: "Account Executive | Mid-Market FinTech",
    executiveSummary:
      "Quota-carrying Account Executive with SDR and Customer Success roots, selling payments software to finance leaders.",
    contact: {
      fullName: "Alex Morgan",
      email: "alex.morgan@example.com",
      phone: "555-010-0142",
      cityState: "Oakland, CA",
      linkedinUrl: "linkedin.com/in/alexmorgan-demo",
    },
    workExperience: [
      {
        id: "exp-ae",
        company: "Northwind Payments",
        roleTitle: "Account Executive",
        location: "Remote, CA",
        startDate: "03/2023",
        endDate: "Present",
        isCurrentRole: true,
        scopeHeader: {
          segmentOrTerritory: "Mid-Market FinTech",
          ae: {
            multiYearAttainment: [
              { fiscalYear: "FY25", attainmentPct: 127, closedAmount: 3100000, quotaAmount: 2450000 },
              { fiscalYear: "FY24", attainmentPct: 104, closedAmount: 2300000, quotaAmount: 2200000 },
              { fiscalYear: "FY23", attainmentPct: 91, closedAmount: 1600000, quotaAmount: 1750000 },
            ],
            acv: 85000,
            salesCycleLength: "4-mo",
            winRate: 29,
            rankOrClub: "President's Club",
          },
        },
        bullets: [
          { framework: "XYZ", finalBullet: "Closed $3.1M against a $2.45M quota (127%) in FY25 by running multi-threaded finance-and-IT evaluations." },
          { framework: "CAR", finalBullet: "Shortened mid-market cycles by standing up a mutual close plan that pulled legal review ahead of pricing." },
          { framework: "XYZ", finalBullet: "Lifted win rate to 29% by qualifying out stalled deals earlier using a documented champion test." },
        ],
        interviewStarNotes: {
          situation: "STAR-SECRET-SITUATION",
          task: "", action: "", result: "", objectionOrFailureLesson: "",
        },
      },
      {
        id: "exp-cs",
        company: "Harbor Analytics",
        roleTitle: "Customer Success Manager",
        location: "Oakland, CA",
        startDate: "08/2021",
        endDate: "02/2023",
        roleTrackOverride: "CUSTOMER_SUCCESS",
        scopeHeader: {
          segmentOrTerritory: "Mid-Market",
          cs: { bookSizeArr: 6000000, accountCount: 45, nrrPct: 112, grrPct: 94, expansionArr: 1100000 },
        },
        bullets: [
          { framework: "XYZ", finalBullet: "Grew expansion ARR to $1.1M across 45 accounts by running quarterly business reviews tied to renewal dates." },
          { framework: "CAR", finalBullet: "Cut surprise churn by building a health score that flagged at-risk accounts 90 days before renewal." },
        ],
      },
      {
        id: "exp-sdr",
        company: "Ledgerline",
        roleTitle: "Senior Sales Development Representative",
        location: "San Francisco, CA",
        startDate: "06/2019",
        endDate: "07/2021",
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          segmentOrTerritory: "Enterprise FinTech",
          targetPersona: "VP Finance/CFO",
          sdr: {
            attainmentPeriodLabel: "Q3",
            quotaMetric: "SQO",
            pipelineWindowLabel: "Annual",
            sqoOrMeetingAttainmentPct: 134,
            pipelineSourcedUsd: 4200000,
          },
        },
        bullets: [
          { framework: "XYZ", finalBullet: "Sourced $4.2M in qualified pipeline in one year by sequencing finance-trigger outreach with Outreach and Gong." },
          { framework: "CAR", finalBullet: "Raised meeting-to-SQO conversion by rewriting discovery handoffs so AEs started with the buyer's own numbers." },
        ],
      },
    ],
    education: [
      { id: "ed-1", institution: "San Francisco State University", degree: "B.A. Business Administration", graduationDate: "05/2019", honorsOrNotes: "" },
    ],
    skills: ["Salesforce", "Gong", "Clari", "MEDDPICC", "Outreach", "Gainsight"],
    certifications: [],
    templateSettings: { templateId: "ClassicExecutive", fontFamily: "Calibri", bodyFontSizePt: 10.5, marginInches: 0.65 },
  });
}

/**
 * TEST / SCRIPT HELPER — the fixture presented as a real, confirmed profile (non-reserved
 * contact domain, `profileSource: "user"`). The demo UI never uses this; it exists so exporter
 * tests can exercise real exports without tripping the demo gate.
 */
export function asUserProfile(resume: ResumeData): ResumeData {
  return {
    ...resume,
    profileSource: "user",
    contact: { ...resume.contact, email: "alex.morgan@candidate.test" },
  };
}

/**
 * TEST / SCRIPT HELPER — the same profile with the current AE role's first bullet rewritten to
 * a percentage, so it can be exported with "Mask Raw Dollar Quotas" on. (The original bullet,
 * "Closed $3.1M against a $2.45M quota (127%) …", is exactly what the preflight blocks.)
 */
export function withMaskSafeCurrentRoleBullets(resume: ResumeData): ResumeData {
  return {
    ...resume,
    workExperience: resume.workExperience.map((e) =>
      e.id === "exp-ae"
        ? {
            ...e,
            bullets: e.bullets.map((b, i) =>
              i === 0
                ? {
                    ...b,
                    finalBullet:
                      "Reached 127% of FY25 quota by running multi-threaded finance-and-IT evaluations.",
                  }
                : b
            ),
          }
        : e
    ),
  };
}
