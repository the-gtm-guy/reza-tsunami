/** Smoke the BUILT server's /api/ats-audit with the real browser-side request builder.
 * No credentials or outside requests. Use BASE_URL to select the local server. */
import assert from "node:assert/strict";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";
import { buildAuditRequestBody } from "../src/lib/audit/client.ts";
import { buildExportRequestBody } from "../src/lib/export/client.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import type { AuditResult, AuditOk } from "../src/lib/audit/types.ts";
import { docxText, maskSafeSample, norm, pdfText } from "../tests/helpers.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";

const origin = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const post = (path: string, body: string) =>
  fetch(new URL(path, origin), { method: "POST", headers: { "Content-Type": "application/json" }, body });

const profile = analyzeTargetCompany({
  jobDescriptionText:
    "Senior Account Executive\nYou will run full-cycle mid-market sales using Salesforce, Gong and MEDDPICC. Experience with payments and finance buyers required. Revenue Operations (RevOps) partnership.",
  jobPostingUrl: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/AE",
  companyMissionNotes: "Our mission is to make payments simple for finance teams.",
});

const r = maskSafeSample();
r.contact = {
  fullName: "Production QA",
  email: "contact+check@candidate.test",
  phone: "+1 415 555 0172",
  cityState: "Fremont, CA",
  linkedinUrl: "https://linkedin.com/in/test-candidate",
  portfolioUrl: "https://portfolio.test/projects?one=1&two=2",
};
r.targetHeadline = "Service Operations Lead";

let audits = 0;
for (const id of TEMPLATE_IDS) {
  for (const maskCurrentRoles of [false, true]) {
    r.templateSettings.templateId = id;
    const body = buildAuditRequestBody(r, profile, { maskCurrentRoles });
    assert.doesNotMatch(body, /STAR-SECRET|interviewStarNotes|"rawText":"[^"]|confirmedWin|extractedJobDescription/, "request carries no private/JD text");
    const res = await post("/api/ats-audit", body);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const out = (await res.json()) as AuditResult;
    assert.equal(out.status, "ok");
    const ok = out as AuditOk;
    assert.equal(ok.checks.length, 8);
    for (const c of ok.checks) assert.notEqual(c.status, "fail", `${id} mask=${maskCurrentRoles} ${c.id}: ${JSON.stringify(c.findings)}`);
    assert.equal(ok.checks.find((c) => c.id === "docx_xml_hygiene")!.status, "pass");
    assert.equal(ok.keywords.present, true);
    assert.equal(ok.recommendation.format, "DOCX");
    assert.equal(ok.recommendation.atsPlatform, "Workday");
    assert.equal(ok.masked, maskCurrentRoles);
    assert.equal(ok.extracted.docx.text.includes("$2.45M"), !maskCurrentRoles);
    assert.equal(ok.extracted.pdf.text.includes("$2.45M"), !maskCurrentRoles);

    // The audit read the same bytes a download delivers, under the clean ATS file name.
    const options = { maskCurrentRoles, filenameStyle: "ats" as const, targetRole: profile.targetJobTitle };
    for (const kind of ["docx", "pdf"] as const) {
      const dl = await post(`/api/export-${kind}`, buildExportRequestBody(r, options));
      assert.equal(dl.status, 200);
      assert.match(dl.headers.get("content-disposition") ?? "", new RegExp(`filename="${ok.extracted[kind].filename.replace(/[.]/g, "\\.")}"`));
      const bytes = new Uint8Array(await dl.arrayBuffer());
      const text = kind === "docx" ? await docxText(bytes) : await pdfText(bytes);
      assert.equal(norm(text), norm(ok.extracted[kind].text), `${kind} text parity`);
    }
    audits++;
    console.log(`PASS ${id} · mask ${maskCurrentRoles ? "on" : "off"} · score ${ok.score.value} · ${ok.extracted.docx.filename}`);
  }
}

// Non-WinAnsi candidate name: PDF encoding fails, .docx recommended, the PDF route asks first.
const intl = maskSafeSample();
intl.contact.fullName = "Błażej Śliwiński";
const iAudit = (await (await post("/api/ats-audit", buildAuditRequestBody(intl, profile))).json()) as AuditOk;
assert.equal(iAudit.status, "ok");
assert.equal(iAudit.checks.find((c) => c.id === "pdf_encoding")!.status, "fail");
assert.equal(iAudit.recommendation.format, "DOCX");
assert.ok(iAudit.recommendation.pdfSubstitutionCount > 0);
assert.equal((await post("/api/export-pdf", buildExportRequestBody(intl))).status, 409);
assert.equal((await post("/api/export-docx", buildExportRequestBody(intl))).status, 200);
console.log("PASS non-WinAnsi name · pdf_encoding fail · .docx recommended · PDF route 409");

// Preflight-blocked and error paths.
const demo = (await (await post("/api/ats-audit", JSON.stringify({ resume: makeSampleResume() }))).json()) as AuditResult;
assert.equal(demo.status, "blocked");
assert.equal((await post("/api/ats-audit", "{oops")).status, 400);
assert.equal((await post("/api/ats-audit", JSON.stringify({ resume: { contact: {} } }))).status, 422);
console.log(`PASS: ${audits} real-file audits (4 templates × masked/unmasked × .docx + .pdf), blocked + error paths`);
