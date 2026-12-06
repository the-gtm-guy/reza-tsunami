/** Smoke the BUILT server for Tab 6 (/api/star-interview-prep) and production hardening:
 * /api/health, site-wide security headers, Cache-Control: no-store + RateLimit headers on every
 * API response, a clean 429 from the sliding-window limiter, and interviewStarNotes isolation
 * across the export, tailoring, audit and LinkedIn routes over real HTTP. No credentials or
 * outside requests (no provider key is configured, so the deterministic path is exercised).
 *   npm run build && npx next start -p 3100 ; node scripts/e2e-interview-deploy-http.ts */
import assert from "node:assert/strict";
import { buildStarPrepRequestBody } from "../src/lib/interview/client.ts";
import { BRAG_BOOK_TITLE, type StarPrepOk, type StarPrepResult } from "../src/lib/interview/types.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import { TargetJobInputSchema } from "../src/lib/tailor/contract.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { docxText, norm, pdfText, userSample } from "../tests/helpers.ts";

const origin = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const url = (p: string) => new URL(p, origin);
const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  fetch(url(path), { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body });
let apiResponses = 0;
function apiHeaders(res: Response, label: string) {
  apiResponses++;
  assert.match(res.headers.get("cache-control") ?? "", /no-store/, `${label}: Cache-Control no-store`);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff", `${label}: nosniff`);
  assert.equal(res.headers.get("x-frame-options"), "DENY", `${label}: DENY`);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer", `${label}: no-referrer`);
  assert.ok(res.headers.get("permissions-policy")?.includes("camera=()"), `${label}: Permissions-Policy`);
}

const SENT = "STAR-PRIVATE-SENTINEL-HTTP";
const r = userSample();
r.contact = {
  fullName: "Production QA",
  email: "contact+interview@candidate.test",
  phone: "+1 415 555 0173",
  cityState: "Fremont, CA",
  linkedinUrl: "https://linkedin.com/in/interview-canary",
  portfolioUrl: "https://portfolio.test/interview",
};
const CONTACT = ["contact+interview@candidate.test", "+1 415 555 0173", "Fremont, CA", "interview-canary", "portfolio.test/interview"];
r.workExperience.forEach((e) => (e.interviewStarNotes = { situation: `${SENT} S`, task: "", action: `${SENT} A`, result: "", objectionOrFailureLesson: "" }));
r.workExperience.push({
  ...structuredClone(r.workExperience[2]),
  id: "exp-ops",
  company: "Brightline Logistics",
  roleTitle: "Operations Analyst",
  startDate: "01/2017",
  endDate: "05/2019",
  roleTrackOverride: "GENERAL",
  interviewStarNotes: undefined,
  scopeHeader: { ...structuredClone(r.workExperience[2].scopeHeader), segmentOrTerritory: "Operations", targetPersona: "", general: { kpis: [{ label: "Order cycle time", value: 18, unit: "%", period: "FY18" }] } },
  bullets: [{ framework: "XYZ", rawText: "", verifiedMetrics: [], finalBullet: "Cut order cycle time 18% in FY18 by standardizing intake checks across two warehouses." }],
});

// 1) Health + site-wide headers.
const health = await fetch(url("/api/health"));
assert.equal(health.status, 200);
apiHeaders(health, "health");
const hb = await health.json();
assert.equal(hb.status, "ok");
assert.equal(hb.service, "reza-tsunami");
assert.equal(health.headers.get("ratelimit-limit"), null, "health is exempt from rate limiting");
const page = await fetch(url("/preview"));
assert.equal(page.status, 200);
assert.equal(page.headers.get("x-frame-options"), "DENY");
assert.equal(page.headers.get("x-powered-by"), null);

// 2) Tab 6 JSON via the real browser request builder.
const profile = analyzeTargetCompany({
  jobDescriptionText: "Senior Account Executive\nRequired: Salesforce, MEDDPICC, Gong and Kubernetes.\nWin multi-stakeholder finance evaluations in mid-market payments.",
  companyMissionNotes: "Our mission is to make payments simple for finance teams.",
});
const body = buildStarPrepRequestBody(r, profile, { generatedOn: "2026-12-05" });
for (const c of CONTACT) assert.ok(!body.includes(c), `Tab 6 request carries ${c}`);
const res = await post("/api/star-interview-prep", body);
assert.equal(res.status, 200);
apiHeaders(res, "star-interview-prep");
assert.ok(Number(res.headers.get("ratelimit-limit")) > 0, "RateLimit headers on API responses");
const text = await res.text();
for (const c of CONTACT) assert.ok(!text.includes(c), `Tab 6 response carries ${c}`);
const ok = JSON.parse(text) as StarPrepOk;
assert.equal(ok.status, "ok");
assert.equal(ok.mode, "local");
assert.ok(ok.cards.length >= 6 && ok.cards.length <= 8, `cards ${ok.cards.length}`);
assert.deepEqual(new Set(ok.cards.map((c) => c.track)), new Set(["ACCOUNT_EXECUTIVE", "CUSTOMER_SUCCESS", "SDR_BDR", "GENERAL"]));
const recovery = ok.cards.find((c) => c.question.kind === "missed_target_recovery")!;
assert.match(recovery.script, /In FY23 I finished at 91% \(\$1\.6M closed on a \$1\.75M quota\)/);
assert.ok(ok.cards.some((c) => c.script.includes("112% NRR and 94% GRR")));
assert.ok(ok.cards.every((c) => c.prompts.length > 0 || c.timing !== "needs_context"));
assert.ok(ok.cards.some((c) => c.script.includes("[Add your real context:")));
assert.ok(ok.honestGaps.includes("Kubernetes"));

// 3) Private brag book downloads.
const md = await post("/api/star-interview-prep", buildStarPrepRequestBody(r, profile, { format: "md", generatedOn: "2026-12-05" }));
assert.equal(md.status, 200);
apiHeaders(md, "brag md");
assert.equal(md.headers.get("content-disposition"), 'attachment; filename="Production-QA-Private-Interview-Brag-Book.md"');
const mdText = await md.text();
assert.ok(mdText.startsWith(`# ${BRAG_BOOK_TITLE}`));
assert.ok(mdText.includes("| FY23 | 91% ($1.6M closed on a $1.75M quota) |"));
assert.equal(mdText, ok.bragBook.markdown, "download matches the previewed brag book");
const pdf = await post("/api/star-interview-prep", buildStarPrepRequestBody(r, profile, { format: "pdf", generatedOn: "2026-12-05" }));
assert.equal(pdf.status, 200);
apiHeaders(pdf, "brag pdf");
assert.equal(pdf.headers.get("content-type"), "application/pdf");
const pdfT = norm(await pdfText(new Uint8Array(await pdf.arrayBuffer())));
assert.ok(pdfT.includes(BRAG_BOOK_TITLE));
assert.ok(pdfT.includes("127% ($3.1M closed on a $2.45M quota)"));
for (const c of CONTACT) assert.ok(!pdfT.includes(c));

// 4) Gate + contract.
const demo = (await (await post("/api/star-interview-prep", buildStarPrepRequestBody(makeSampleResume(), null))).json()) as StarPrepResult;
assert.equal(demo.status, "blocked");
const bad = await post("/api/star-interview-prep", "{bad");
assert.equal(bad.status, 400);
apiHeaders(bad, "400");

// 5) interviewStarNotes isolation over real HTTP — the RAW resume (notes + contact) is sent on purpose.
const rawResume = JSON.stringify({ resume: r });
for (const kind of ["docx", "pdf"] as const) {
  const dl = await post(`/api/export-${kind}`, rawResume);
  assert.equal(dl.status, 200, kind);
  apiHeaders(dl, `export-${kind}`);
  const bytes = new Uint8Array(await dl.arrayBuffer());
  const t = kind === "docx" ? await docxText(bytes) : await pdfText(bytes);
  assert.ok(!t.includes(SENT), `export-${kind} leaks STAR notes`);
  assert.ok(t.includes("contact+interview@candidate.test"), `export-${kind} keeps the contact block`);
}
const audit = await post("/api/ats-audit", rawResume);
assert.equal(audit.status, 200);
apiHeaders(audit, "ats-audit");
assert.ok(!(await audit.text()).includes(SENT));
const li = await post("/api/linkedin-sync", rawResume);
assert.equal(li.status, 200);
apiHeaders(li, "linkedin-sync");
assert.ok(!(await li.text()).includes(SENT));
const target = TargetJobInputSchema.parse({ description: "Required: Salesforce, MEDDPICC and Gong for mid-market payments.", terms: [{ term: "Salesforce", acronym: "", tier: 1 }] });
const tailor = await post("/api/tailor-resume", JSON.stringify({ resume: r, target }));
assert.equal(tailor.status, 200);
apiHeaders(tailor, "tailor-resume");
assert.ok(!(await tailor.text()).includes(SENT));

// 6) Rate limiter: a dedicated client id so the other smokes' bucket is untouched.
const probe = { "X-Forwarded-For": `198.51.100.${Math.floor(Math.random() * 200) + 20}` };
const first = await post("/api/star-interview-prep", "{bad", probe);
const limit = Number(first.headers.get("ratelimit-limit"));
assert.ok(limit > 0 && limit <= 100_000);
let got429: Response | null = null;
let sent = 1;
for (; sent <= limit + 1 && !got429; sent++) {
  const x = await post("/api/star-interview-prep", "{bad", probe);
  if (x.status === 429) got429 = x;
  else assert.equal(x.status, 400);
}
assert.ok(got429, `no 429 after ${sent} requests (limit ${limit})`);
apiHeaders(got429!, "429");
assert.ok(Number(got429!.headers.get("retry-after")) >= 1);
assert.equal(got429!.headers.get("ratelimit-remaining"), "0");
const j429 = await got429!.json();
assert.equal(j429.error, "Too many requests");
assert.equal((await fetch(url("/api/health"), { headers: probe })).status, 200, "health stays exempt");
const other = await post("/api/star-interview-prep", "{bad", { "X-Forwarded-For": "192.0.2.77" });
assert.equal(other.status, 400, "other clients unaffected");

console.log(
  `interview+deploy smoke OK: health 200 + headers, ${ok.cards.length} STAR cards (4 tracks, recovery Q, paired NRR/GRR), .md + .pdf brag book, demo gate, notes isolated across 6 routes, ${apiResponses} API responses no-store, 429 after ${sent - 1} requests (limit ${limit})`,
);
