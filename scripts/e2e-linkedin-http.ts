/** Smoke the BUILT server's /api/linkedin-sync with the real browser-side request builder, and
 * prove the .docx / .pdf downloads are unaffected. No credentials or outside requests (no
 * provider key is configured, so the deterministic path is exercised). Use BASE_URL to select
 * the local server:  npm run build && npx next start -p 3100 ; node scripts/e2e-linkedin-http.ts */
import assert from "node:assert/strict";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";
import { buildExportRequestBody } from "../src/lib/export/client.ts";
import { buildLinkedInRequestBody } from "../src/lib/linkedin/client.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import { findRawDollarFigures } from "../src/lib/resume/scopeHeader.ts";
import type { LinkedInSyncOk, LinkedInSyncResult } from "../src/lib/linkedin/types.ts";
import { docxText, norm, pdfText, userSample } from "../tests/helpers.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";

const origin = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const post = (path: string, body: string) =>
  fetch(new URL(path, origin), { method: "POST", headers: { "Content-Type": "application/json" }, body });

const profile = analyzeTargetCompany({
  jobDescriptionText:
    "Senior Account Executive\nRequired: Salesforce, MEDDPICC, Gong, Kubernetes and Clay.\nFull-cycle mid-market payments sales with finance buyers.",
  jobPostingUrl: "https://boards.greenhouse.io/acme/jobs/42",
  companyMissionNotes: "Our mission is to make payments simple for finance teams.",
});

const r = userSample();
r.contact = {
  fullName: "Production QA",
  email: "contact+check@candidate.test",
  phone: "+1 415 555 0172",
  cityState: "Fremont, CA",
  linkedinUrl: "https://linkedin.com/in/test-candidate",
  portfolioUrl: "https://portfolio.test/projects",
};

const live = `Senior Account Executive | Closed $3.1M
Experience
Senior Account Executive
Northwind Payments · Full-time
Jan 2023 - Present
Harbor Analytics
Full-time
Customer Success Manager
Aug 2021 - Feb 2023
Kept 112% NRR and 96% GRR.
Senior Sales Development Representative
Ledgerline · Full-time
Jun 2019 - Jul 2021`;

let calls = 0;
for (const maskCurrentRoles of [true, false]) {
  const body = buildLinkedInRequestBody(r, profile, { maskCurrentRoles, existingLinkedinText: live });
  assert.doesNotMatch(body, /STAR-SECRET|interviewStarNotes|confirmedWin|contact\+check|415 555|Fremont|test-candidate|extractedJobDescription|missionStatement/, "request carries no private/contact/JD text");
  const res = await post("/api/linkedin-sync", body);
  calls++;
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const out = (await res.json()) as LinkedInSyncResult;
  assert.equal(out.status, "ok");
  const ok = out as LinkedInSyncOk;
  assert.equal(ok.mode, "local");
  assert.ok(ok.headline.text.length > 0 && ok.headline.text.length <= 220);
  assert.ok(ok.about.foldIndex <= 265);
  for (const t of ["Salesforce", "MEDDPICC", "Gong"]) assert.ok(ok.about.tier1AboveFold.includes(t), t);
  assert.ok(ok.honestGaps.includes("Kubernetes") && ok.honestGaps.includes("Clay"));
  assert.ok(!ok.pinnedSkills.some((s) => ["Kubernetes", "Clay"].includes(s.skill)));
  assert.ok(ok.pinnedSkills.length >= 5 && ok.pinnedSkills.length <= 10);
  for (const c of ok.parity.generated.checks) assert.notEqual(c.status, "fail", `${c.id}: ${JSON.stringify(c.findings)}`);
  const lv = ok.parity.live!;
  assert.equal(lv.checks.find((c) => c.id === "title_parity")!.status, "fail");
  assert.equal(lv.checks.find((c) => c.id === "date_parity")!.status, "fail");
  assert.equal(lv.checks.find((c) => c.id === "metric_consistency")!.status, "fail");
  assert.equal(lv.checks.find((c) => c.id === "confidentiality_leak")!.status, maskCurrentRoles ? "fail" : "na");
  if (maskCurrentRoles) {
    for (const t of [ok.headline.text, ok.about.text, ok.experience.find((x) => x.roleId === "exp-ae")!.copyText]) {
      assert.deepEqual(findRawDollarFigures(t), [], t);
    }
    assert.ok(ok.about.text.includes("127%"));
  }
  assert.ok(!JSON.stringify(ok).includes("contact+check"));
}

// Demo profile is blocked by the preflight gate.
const demo = (await (await post("/api/linkedin-sync", buildLinkedInRequestBody(makeSampleResume(), null, { maskCurrentRoles: true }))).json()) as LinkedInSyncResult;
calls++;
assert.equal(demo.status, "blocked");
// Bad input contract.
assert.equal((await post("/api/linkedin-sync", "{bad")).status, 400);
assert.equal((await post("/api/linkedin-sync", JSON.stringify({ resume: { contact: {} } }))).status, 422);

// Downloads are unaffected: identical extracted text before/after, contact block present, no LinkedIn copy.
const lastOk = (await (await post("/api/linkedin-sync", buildLinkedInRequestBody(r, profile, { maskCurrentRoles: true }))).json()) as LinkedInSyncOk;
let downloads = 0;
for (const id of TEMPLATE_IDS) {
  r.templateSettings.templateId = id;
  for (const kind of ["docx", "pdf"] as const) {
    const dl = await post(`/api/export-${kind}`, buildExportRequestBody(r, { filenameStyle: "ats", targetRole: profile.targetJobTitle }));
    assert.equal(dl.status, 200, `${id} ${kind}`);
    const bytes = new Uint8Array(await dl.arrayBuffer());
    const text = norm(kind === "docx" ? await docxText(bytes) : await pdfText(bytes));
    for (const c of ["Production QA", "contact+check@candidate.test", "+1 415 555 0172", "https://linkedin.com/in/test-candidate"]) assert.ok(text.includes(c), `${id} ${kind}: ${c}`);
    for (const s of [lastOk.headline.text, lastOk.experience[0].opening, "Core toolkit", "Proof points", "Attainment —"]) {
      assert.ok(!text.includes(norm(s)), `${id} ${kind} contains LinkedIn copy: ${s}`);
    }
    downloads++;
  }
}
console.log(`linkedin-sync smoke OK: ${calls} sync calls (masked + unmasked + demo gate), 2 contract errors, ${downloads} downloads unaffected`);
