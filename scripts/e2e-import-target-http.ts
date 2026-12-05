/** Production HTTP smoke for /api/parse-resume, /api/analyze-target, and relevance-only tailoring wiring. */
import assert from "node:assert/strict";
import { ResumeDataSchema } from "../src/lib/schema/resumeSchema.ts";
import { renderResumeDocx } from "../src/lib/export/docx.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { toTargetJobInput } from "../src/lib/target/analyzer.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";
import type { TargetCompanyProfile } from "../src/lib/target/schema.ts";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";

const seed = ResumeDataSchema.parse({
  profileSource: "user",
  roleTrack: "ACCOUNT_EXECUTIVE",
  targetHeadline: "Enterprise Account Executive",
  contact: {
    fullName: "Morgan Hayes, MBA, PMP",
    email: "morgan.hayes@smoke.test",
    phone: "+1 415-555-0190",
    cityState: "San Francisco, CA",
    linkedinUrl: "https://linkedin.com/in/morgan-hayes",
  },
  workExperience: [
    {
      id: "r1",
      company: "CloudScale",
      roleTitle: "Enterprise Account Executive",
      startDate: "02/2023",
      endDate: "Present",
      isCurrentRole: true,
      datesConfirmed: true,
      scopeHeader: { segmentOrTerritory: "Enterprise West" },
      bullets: [
        {
          id: "b1",
          framework: "XYZ",
          finalBullet: "Achieved 124% FY25 quota ($2.8M closed) using Salesforce and MEDDPICC.",
        },
      ],
    },
  ],
  skills: ["Salesforce", "MEDDPICC"],
});

// 1. Upload real DOCX & PDF through /api/parse-resume
for (const kind of ["docx", "pdf"] as const) {
  const bytes =
    kind === "docx"
      ? new Uint8Array(await renderResumeDocx(seed))
      : new Uint8Array((await renderResumePdf(seed)).bytes);
  const form = new FormData();
  form.append(
    "file",
    new File([bytes], `morgan.${kind}`, {
      type:
        kind === "docx"
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : "application/pdf",
    }),
  );
  const res = await fetch(new URL("/api/parse-resume", base), {
    method: "POST",
    body: form,
  });
  assert.equal(res.status, 200, `parse-resume ${kind}`);
  assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  const parsed = await res.json();
  assert.equal(parsed.resume.contact.fullName, "Morgan Hayes");
  assert.ok(parsed.resume.certifications.includes("PMP"));
  assert.ok(parsed.resume.education.some((e: { degree: string }) => e.degree === "MBA"));
}

// 2. Reject SSRF URL at /api/analyze-target
const ssrfRes = await fetch(new URL("/api/analyze-target", base), {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    jobDescriptionText: "Enterprise AE",
    jobPostingUrl: "http://169.254.169.254/latest/meta-data/",
  }),
});
assert.equal(ssrfRes.status, 400);
assert.equal((await ssrfRes.json()).code, "SSRF_BLOCKED");

// 3. Analyze target JD + company mission notes at /api/analyze-target
const analyzeRes = await fetch(new URL("/api/analyze-target", base), {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    jobDescriptionText: `
Job Title: Enterprise Account Executive
Required: Salesforce, MEDDPICC, Snowflake, Customer Relationship Management (CRM)
Responsibilities:
- Expand enterprise FinTech pipeline and shorten sales cycles.
`,
    companyMissionNotes: `
Mission: Our mission is to accelerate secure B2B payments for global enterprises.
Values: Customer Obsession, Ownership
`,
  }),
});
assert.equal(analyzeRes.status, 200);
assert.match(analyzeRes.headers.get("cache-control") ?? "", /no-store/);
const profile = (await analyzeRes.json()) as TargetCompanyProfile;
assert.equal(profile.atsPlatform, "Unknown");
assert.equal(profile.recommendedFormat, "DOCX");
assert.equal(profile.targetJobTitle, "Enterprise Account Executive");
assert.ok(profile.tiers.tier1.some((k) => k.acronym === "CRM"));

// 4. Wire TargetCompanyProfile into /api/tailor-resume -> Snowflake stays in honestGaps
const tailorProfile = ResumeDataSchema.parse({
  ...seed,
  contact: { ...seed.contact, fullName: "Morgan Hayes" },
  workExperience: [
    {
      ...seed.workExperience[0],
      scopeHeader: {
        segmentOrTerritory: "Enterprise West",
        ae: {
          multiYearAttainment: [{ fiscalYear: "FY25", attainmentPct: 124, closedAmount: 2800000, quotaAmount: 2258065 }],
          methodologies: ["MEDDPICC"],
          tools: ["Salesforce"],
        },
      },
      bullets: [
        {
          id: "b1",
          framework: "XYZ",
          finalBullet: "Achieved 124% FY25 quota.",
          confirmedWin: {
            category: "outcome",
            outcome: "Achieved 124% quota attainment in FY25",
            coreKpi: "124% quota attainment in FY25",
            action: "running MEDDPICC discovery across enterprise accounts",
            tools: ["MEDDPICC"],
          },
        },
      ],
    },
  ],
});

const tailorRes = await fetch(new URL("/api/tailor-resume", base), {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    resume: projectForTailoring(tailorProfile),
    target: toTargetJobInput(profile, profile.extractedJobDescription),
    targetProfile: profile,
    maskCurrent: false,
  }),
});
assert.equal(tailorRes.status, 200);
const tailored = (await tailorRes.json()) as TailorResult;
assert.equal(tailored.proposals.length, 1);
assert.ok(tailored.honestGaps.includes("Snowflake"));
assert.doesNotMatch(tailored.proposals[0].text, /Snowflake/i);

console.log("PASS: production HTTP smoke for /api/parse-resume, /api/analyze-target, and relevance-only tailoring.");
