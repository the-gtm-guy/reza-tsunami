import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema } from "../src/lib/schema/resumeSchema.ts";
import { renderResumeDocx } from "../src/lib/export/docx.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { preflightForTailoring, preflightResume } from "../src/lib/export/preflight.ts";
import { stripNameCredentials } from "../src/lib/import/credentials.ts";
import {
  MAX_RESUME_UPLOAD_BYTES,
  extractResumeText,
  validateResumeFile,
} from "../src/lib/import/extractText.ts";
import { parseResumeTextHeuristic } from "../src/lib/import/resumeParser.ts";
import {
  maybeEnhanceWithProvider,
  redactContactForProvider,
} from "../src/lib/import/provider.ts";
import { handleParseResume } from "../src/lib/import/service.ts";

function sampleCandidateResume() {
  return ResumeDataSchema.parse({
    profileSource: "user",
    roleTrack: "ACCOUNT_EXECUTIVE",
    targetHeadline: "Enterprise Account Executive",
    executiveSummary: "Enterprise SaaS seller focused on complex multi-stakeholder revenue growth.",
    contact: {
      fullName: "Jordan Rivera",
      email: "jordan.rivera@realcandidate.test",
      phone: "+1 (415) 555-0194",
      cityState: "San Francisco, CA",
      linkedinUrl: "https://linkedin.com/in/jordan-rivera",
      portfolioUrl: "",
    },
    workExperience: [
      {
        id: "exp-1",
        company: "Acme Cloud Systems",
        roleTitle: "Senior Account Executive",
        location: "San Francisco, CA",
        startDate: "03/2023",
        endDate: "Present",
        isCurrentRole: true,
        datesConfirmed: true,
        scopeHeader: {
          segmentOrTerritory: "Enterprise West",
          targetPersona: "VP Engineering, CTO",
          ae: {
            multiYearAttainment: [
              { fiscalYear: "FY25", attainmentPct: 127, closedAmount: 3100000, quotaAmount: 2450000 },
              { fiscalYear: "FY24", attainmentPct: 96, closedAmount: 1920000, quotaAmount: 2000000 },
            ],
            acv: 145000,
            salesCycleLength: "6 months",
            winRate: 34,
            methodologies: ["MEDDPICC"],
            tools: ["Salesforce", "Gong"],
          },
        },
        bullets: [
          {
            id: "b-1",
            framework: "XYZ",
            finalBullet: "Achieved 127% FY25 quota ($3.1M closed against $2.45M) by running MEDDPICC discovery across 14 enterprise accounts.",
          },
          {
            id: "b-2",
            framework: "CAR",
            finalBullet: "Built a mutual action plan playbook that aligned security and procurement teams across six-figure renewals.",
          },
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        institution: "University of California, Berkeley",
        degree: "B.S. Business Administration",
        graduationDate: "05/2018",
        honorsOrNotes: "",
      },
    ],
    skills: ["Salesforce", "Gong", "MEDDPICC", "Forecasting"],
    certifications: ["MEDDPICC Master"],
  });
}

function makeUploadRequest(file: File): Request {
  const form = new FormData();
  form.append("file", file);
  return new Request("http://localhost/api/parse-resume", {
    method: "POST",
    body: form,
  });
}

test("credential stripping removes MBA, CPA, PMP, PhD, Dr., etc. from display name and routes to education vs certifications", () => {
  const c1 = stripNameCredentials("Dr. Priya Patel, Ph.D., MBA, CPA, PMP");
  assert.equal(c1.cleanedName, "Priya Patel");
  assert.deepEqual(c1.degrees, ["Ph.D.", "MBA"]);
  assert.deepEqual(c1.certifications, ["CPA", "PMP"]);

  const c2 = stripNameCredentials("Marcus Chen CPA CISSP");
  assert.equal(c2.cleanedName, "Marcus Chen");
  assert.deepEqual(c2.degrees, []);
  assert.deepEqual(c2.certifications, ["CPA", "CISSP"]);

  // Preserves middle initials, generational suffixes, and international Unicode names
  const c3 = stripNameCredentials("José A. García-López, Jr., LEED AP");
  assert.equal(c3.cleanedName, "José A. García-López, Jr.");
  assert.deepEqual(c3.degrees, []);
  assert.deepEqual(c3.certifications, ["LEED AP"]);
});

test("heuristic parser maps stripped credentials into education & certifications without duplicating existing education", () => {
  const txt = `
Elena Vance, MBA, PMP, CPA
elena.vance@candidate.test | (312) 555-0188 | Chicago, IL | linkedin.com/in/elena-vance

EXPERIENCE
Customer Success Manager | Northstar Data | Chicago, IL | Jan 2022 - Present
- Retained 94% GRR and 118% NRR across a $4.2M ARR enterprise book of 28 accounts using Gainsight health scoring.
- Built an executive QBR playbook adopted by 12 CSMs to standardize renewal readiness.

EDUCATION
M.B.A., Northwestern University, 05/2020

SKILLS
Gainsight, Salesforce, Renewal Management
`.trim();

  const parsed = parseResumeTextHeuristic(txt);
  assert.equal(parsed.schemaValid, true);
  assert.equal(parsed.resume.profileSource, "user");
  assert.equal(parsed.resume.contact.fullName, "Elena Vance");
  assert.equal(parsed.resume.contact.email, "elena.vance@candidate.test");
  assert.equal(parsed.resume.contact.linkedinUrl, "https://linkedin.com/in/elena-vance");

  // MBA already in Education -> not duplicated; PMP and CPA added to certifications
  assert.equal(parsed.resume.education.length, 1);
  assert.ok(parsed.resume.certifications.includes("PMP"));
  assert.ok(parsed.resume.certifications.includes("CPA"));

  // Explicit Month YYYY date normalized to MM/YYYY with datesConfirmed: true
  assert.equal(parsed.resume.workExperience.length, 1);
  assert.equal(parsed.resume.workExperience[0].startDate, "01/2022");
  assert.equal(parsed.resume.workExperience[0].endDate, "Present");
  assert.equal(parsed.resume.workExperience[0].isCurrentRole, true);
  assert.equal(parsed.resume.workExperience[0].datesConfirmed, true);

  // Verbatim metrics preserved in bullets, zero fabricated scorecard numbers
  const b1 = parsed.resume.workExperience[0].bullets[0];
  assert.ok(b1.finalBullet.includes("94% GRR"));
  assert.ok(b1.finalBullet.includes("118% NRR"));
  assert.ok(b1.finalBullet.includes("$4.2M ARR"));
  assert.equal(b1.framework, "XYZ");
  assert.equal(parsed.resume.workExperience[0].bullets[1].framework, "CAR");
  assert.equal(parsed.resume.workExperience[0].scopeHeader.cs.nrrPct, null);
  assert.equal(parsed.resume.workExperience[0].scopeHeader.cs.grrPct, null);
});

test("ambiguous / missing-month dates set datesConfirmed: false and block tailoring & export until confirmed", () => {
  const txt = `
Samir Rao
samir.rao@candidate.test | Austin, TX

WORK EXPERIENCE
Operations Manager | FreightCore | Austin, TX | 2022 - 2024
- Reduced order cycle time to 11 days across 1,400 weekly shipments.

Logistics Coordinator | HarborLine | Spring 2020 - Fall 2021
- Maintained 99.4% on-time dispatch SLA across 3 regional hubs.

SKILLS
Lean Operations, Excel, SQL
`.trim();

  const parsed = parseResumeTextHeuristic(txt);
  assert.equal(parsed.schemaValid, true);
  assert.equal(parsed.resume.workExperience.length, 2);

  // Role 1: year-only "2022 - 2024" -> normalized to 01/2022 - 01/2024 with datesConfirmed: false
  const r1 = parsed.resume.workExperience[0];
  assert.equal(r1.startDate, "01/2022");
  assert.equal(r1.endDate, "01/2024");
  assert.equal(r1.datesConfirmed, false);

  // Role 2: season dates "Spring 2020 - Fall 2021" -> datesConfirmed: false
  const r2 = parsed.resume.workExperience[1];
  assert.equal(r2.startDate, "03/2020");
  assert.equal(r2.endDate, "09/2021");
  assert.equal(r2.datesConfirmed, false);

  assert.equal(parsed.ambiguousDates.length, 2);

  // Preflight blocks BOTH tailoring and export until user confirms dates
  const tailorGate = preflightForTailoring(parsed.resume);
  assert.equal(tailorGate.ok, false);
  assert.ok(tailorGate.issues.some((i) => i.code === "DATES_UNCONFIRMED"));

  const exportGate = preflightResume(parsed.resume);
  assert.equal(exportGate.ok, false);
  assert.ok(exportGate.issues.some((i) => i.code === "DATES_UNCONFIRMED"));
});

test("real .docx and .pdf exports round-trip cleanly through /api/parse-resume in memory (including pooled Buffer byteOffset safety for PDF)", async () => {
  const source = sampleCandidateResume();
  const docxBytes = new Uint8Array(await renderResumeDocx(source));
  const pdfResult = await renderResumePdf(source);
  const pdfBytes = new Uint8Array(pdfResult.bytes);

  // Verify pooled-Buffer slice safety for pdf-parse 1.1.1 (non-zero byteOffset)
  const padded = new Uint8Array(pdfBytes.byteLength + 17);
  padded.set(pdfBytes, 17);
  const slicedView = padded.subarray(17);
  assert.equal(slicedView.byteOffset, 17);
  const rawPdfText = await extractResumeText("pdf", slicedView);
  assert.ok(rawPdfText.includes("Jordan Rivera"));
  assert.ok(rawPdfText.includes("127%"));
  assert.ok(rawPdfText.includes("$3.1M"));

  // Upload real .docx through /api/parse-resume
  const docxRes = await handleParseResume(
    makeUploadRequest(
      new File([docxBytes], "jordan-rivera.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    ),
    null,
  );
  assert.equal(docxRes.status, 200);
  assert.match(docxRes.headers.get("cache-control") ?? "", /no-store/);
  const docxParsed = await docxRes.json();
  assert.equal(docxParsed.mode, "heuristic");
  assert.equal(docxParsed.resume.profileSource, "user");
  assert.equal(docxParsed.resume.contact.fullName, "Jordan Rivera");
  assert.equal(docxParsed.resume.contact.email, "jordan.rivera@realcandidate.test");
  assert.ok(docxParsed.resume.workExperience.length >= 1);
  assert.equal(docxParsed.resume.workExperience[0].startDate, "03/2023");
  assert.equal(docxParsed.resume.workExperience[0].endDate, "Present");
  assert.equal(docxParsed.resume.workExperience[0].datesConfirmed, true);
  assert.ok(
    docxParsed.resume.workExperience[0].bullets.some(
      (b: { finalBullet: string }) =>
        b.finalBullet.includes("127%") && b.finalBullet.includes("$3.1M"),
    ),
  );

  // Upload real .pdf through /api/parse-resume
  const pdfRes = await handleParseResume(
    makeUploadRequest(
      new File([pdfBytes], "jordan-rivera.pdf", { type: "application/pdf" }),
    ),
    null,
  );
  assert.equal(pdfRes.status, 200);
  const pdfParsed = await pdfRes.json();
  assert.equal(pdfParsed.mode, "heuristic");
  assert.equal(pdfParsed.resume.profileSource, "user");
  assert.equal(pdfParsed.resume.contact.fullName, "Jordan Rivera");
  assert.equal(pdfParsed.resume.contact.email, "jordan.rivera@realcandidate.test");
  assert.ok(pdfParsed.resume.workExperience.length >= 1);
  assert.equal(pdfParsed.resume.workExperience[0].startDate, "03/2023");
  assert.equal(pdfParsed.resume.workExperience[0].datesConfirmed, true);
  assert.ok(
    pdfParsed.resume.workExperience[0].bullets.some(
      (b: { finalBullet: string }) =>
        b.finalBullet.includes("127%") && b.finalBullet.includes("$3.1M"),
    ),
  );
});

test("upload validation rejects unsupported types, bad signatures, empty files, and payloads over 5 MB", async () => {
  // Unsupported extension
  const exeRes = await handleParseResume(
    makeUploadRequest(new File(["hello"], "resume.exe", { type: "application/octet-stream" })),
    null,
  );
  assert.equal(exeRes.status, 415);

  // Fake PDF magic bytes
  const fakePdfRes = await handleParseResume(
    makeUploadRequest(new File(["not a real pdf body"], "fake.pdf", { type: "application/pdf" })),
    null,
  );
  assert.equal(fakePdfRes.status, 415);

  // Empty file
  const emptyRes = await handleParseResume(
    makeUploadRequest(new File([], "empty.txt", { type: "text/plain" })),
    null,
  );
  assert.equal(emptyRes.status, 400);

  // Over 5 MB size cap check
  const overCap = validateResumeFile(
    { name: "huge.txt", type: "text/plain", size: MAX_RESUME_UPLOAD_BYTES + 1 },
    new Uint8Array(16),
  );
  assert.equal(overCap.ok, false);
  if (!overCap.ok) {
    assert.equal(overCap.status, 413);
    assert.equal(overCap.code, "FILE_TOO_LARGE");
  }
});

test("optional provider extraction redacts ALL contact channels before transit and rejects fabricated metrics or skills", async () => {
  const rawText = `
Devon Brooks, MBA
devon.brooks@private-candidate.test | +1 415-555-0133 | Seattle, WA | https://linkedin.com/in/devon-brooks | https://devonbrooks.test/work

EXPERIENCE
Sales Development Representative | CloudPulse | Seattle, WA | 02/2023 - Present
- Sourced $1.8M in qualified pipeline at 114% quarterly SQO quota using Apollo and Outreach.

SKILLS
Apollo, Outreach, Salesforce
`.trim();

  const heuristic = parseResumeTextHeuristic(rawText);
  let capturedPrompt = "";

  const enhanced = await maybeEnhanceWithProvider(rawText, heuristic, async (redacted) => {
    capturedPrompt = redacted;
    return {
      workExperience: [
        {
          company: "CloudPulse",
          roleTitle: "Sales Development Representative",
          rawDateText: "02/2023 - Present",
          bullets: [
            "Sourced $1.8M in qualified pipeline at 114% quarterly SQO quota using Apollo and Outreach.",
            // Hallucinated metric NOT in rawText -> must be dropped!
            "Generated $9.9M pipeline at 250% quota using Clay.",
          ],
        },
        // Hallucinated employer NOT in rawText -> must be dropped!
        {
          company: "Invented Corp",
          roleTitle: "VP of Sales",
          rawDateText: "01/2020 - 01/2023",
          bullets: ["Closed $20M ARR."],
        },
      ],
      // Hallucinated skill "Snowflake" NOT in rawText -> must be dropped!
      skills: ["Apollo", "Outreach", "Snowflake"],
    };
  });

  // Verify ZERO contact channels leaked to outbound provider payload
  assert.doesNotMatch(
    capturedPrompt,
    /Devon Brooks|devon\.brooks@private-candidate\.test|415-555-0133|Seattle, WA|linkedin\.com\/in\/devon-brooks|devonbrooks\.test/i,
  );
  // Direct unit check on redactor
  const redactedDirect = redactContactForProvider(rawText, heuristic.resume.contact, "Devon Brooks, MBA");
  assert.doesNotMatch(redactedDirect, /devon\.brooks@private-candidate\.test|415-555-0133|devon-brooks/i);

  // Verify hallucinated employer, bullet, and skill were rejected while real contact survived locally
  assert.equal(enhanced.mode, "provider");
  assert.equal(enhanced.resume.contact.fullName, "Devon Brooks");
  assert.equal(enhanced.resume.contact.email, "devon.brooks@private-candidate.test");
  assert.equal(enhanced.resume.workExperience.length, 1);
  assert.equal(enhanced.resume.workExperience[0].bullets.length, 1);
  assert.ok(enhanced.resume.workExperience[0].bullets[0].finalBullet.includes("$1.8M"));
  assert.deepEqual(enhanced.resume.skills, ["Apollo", "Outreach"]);
});

test(".txt upload parses through /api/parse-resume with ambiguous dates flagged and zero disk-write or console-logging code in import/target modules", async () => {
  const txt = `
Alexia Novak, PhD, CPA
alexia.novak@candidate.test | Boston, MA

EXPERIENCE
Program Manager | BioCore | 2021 - 2023
- Cut clinical batch release time by 22% across 6 sites.

SKILLS
GMP, Lean Six Sigma
`.trim();

  const res = await handleParseResume(
    makeUploadRequest(new File([txt], "alexia.txt", { type: "text/plain" })),
    null,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.resume.contact.fullName, "Alexia Novak");
  assert.ok(body.resume.education.some((e: { degree: string }) => e.degree === "Ph.D."));
  assert.ok(body.resume.certifications.includes("CPA"));
  assert.equal(body.resume.workExperience[0].datesConfirmed, false);
  assert.equal(body.ambiguousDates.length, 1);

  // Static invariant: import & target runtime modules perform zero disk writes (no node:fs) and zero console PII logging
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  for (const dir of ["src/lib/import", "src/lib/target"]) {
    const entries = await fs.readdir(dir);
    for (const file of entries) {
      if (!file.endsWith(".ts")) continue;
      const src = await fs.readFile(path.join(dir, file), "utf8");
      assert.doesNotMatch(src, /from\s+["'](?:node:)?fs(?:\/promises)?["']/, `${dir}/${file} must not import fs`);
      assert.doesNotMatch(src, /\bconsole\.(?:log|info|warn|error|debug)\b/, `${dir}/${file} must not log PII`);
    }
  }
});
