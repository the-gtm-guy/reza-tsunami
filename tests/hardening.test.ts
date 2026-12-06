/**
 * Regression tests for the adversarial QA review of this branch: detector coverage, fail-closed
 * masking, whitespace/placeholder edge cases, STAR false positives/negatives, GENERAL KPI
 * honesty, and UI/server agreement on mask semantics.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { ScopeHeaderSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { findMaskLeakFigures, findMoneyFigures } from "../src/lib/resume/moneyFigures.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../src/lib/resume/bulletChecks.ts";
import { buildScopeHeader, findRawDollarFigures, formatUsdCompact } from "../src/lib/resume/scopeHeader.ts";
import { preflightResume } from "../src/lib/export/preflight.ts";
import { buildResumeBlocks } from "../src/lib/export/resumeBlocks.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { applyEffectiveMasks } from "../src/lib/resume/mask.ts";
import { bytesOf, docxText, maskSafeSample, norm, pdfText, postExport, userSample } from "./helpers.ts";

const edit = (r: ResumeData, fn: (c: ResumeData) => void) => {
  const c = structuredClone(r);
  fn(c);
  return c;
};
const AE = 0;
const maskedAe = (fn: (c: ResumeData) => void) =>
  edit(maskSafeSample(), (c) => {
    c.workExperience[AE].scopeHeader.confidentialityMode = true;
    fn(c);
  });
const leakSnippets = (r: ResumeData) =>
  preflightResume(r).issues.filter((i) => i.code === "MASK_DOLLAR_LEAK").map((i) => i.snippet);

// ---------------------------------------------------------------------------
// B1 — the masked-text detector fails closed
// ---------------------------------------------------------------------------

const MUST_FLAG = [
  "Exceeded a 2.4M target and a quota of 2.45M by closing 3.1 mil in net-new business.",
  "AE who closed three million dollars against a quota: 2450000 in FY25",
  "Carried a 3,1 M€ number", "Booked 2.45M€ in FY25", "Owned a CAD 5M territory", "Closed 5M CAD", "CHF 2M pipeline", "AUD 1.5M",
  "Sold ₹25,00,000 of licences", "Closed ¥5M", "quota 2450000", "Quota (2,450,000)", "quota of 2.45M",
  "Hit a 2.4M target", "Beat the 2.45M plan", "Landed a 1.2M deal", "2.4M in new business", "3.1M in net-new ARR",
  "3,100,000 in new logos", "Revenue: 3,100,000", "ARR: 1,200,000", "Pipeline: 3.1 M", "A 2.45M-dollar quota",
  "Closed $3,100,000", "Closed $3.1MM", "Closed $85k deals", "Booked 1.2m ARR", "USD$3M", "Exceeded 750000 quota",
];
test("H1. Fail-closed detector flags every money format QA found in the wild", () => {
  for (const t of MUST_FLAG) {
    assert.ok(findMaskLeakFigures(t).length > 0, `missed: ${t}`);
  }
});

const MUST_FLAG_ROUND2 = [
  "Beat a quota of 2 450 000 by 27%.", "Beat a quota of 2.450.000 by 27%.", "Beat a quota of 2'450'000 by 27%.",
  "Beat a quota of 2\u202F450\u202F000 by 27%.", "Closed 3.1 mn in net-new ARR in FY25.", "Closed 3.1Mn against plan.",
  "Built 3.1 bln in pipeline.", "Verantwortete 3,1 Mrd. EUR Umsatz.", "Closed 850 Tsd. € in new business.",
  "Closed 25 lakhs in ARR.", "Closed 2 crores in new business.", "Closed 850 grand in Q4.",
  "Cerré 3.1 millones de dólares en ventas.", "Signé 3,1 millions d'euros de chiffre d'affaires.", "Closed 3.1MUSD in FY25.",
  "Hit 127% of a 2.45 quota (in millions).", "Closed 3.1 (USD, millions) against plan.", "Closed eight hundred thousand dollars in Q4.",
  "Closed a quarter million in ARR in Q4.", "Closed \uFF13.\uFF11M", "Closed 3.1\u041C", "Closed 3\u200B.1M", "Closed 3.1\u200BM", "Closed 3.1\u00ADM",
  "Closed about 3 million", "Closed ~$3M", "Closed 3-4M", "Closed 3 point 1 million", "Quota was 2,450 K.",
  "Budget owned: 2.450.000", "3,100,000 in new logos", "Closed 3.1M in new logos",
];
test("H1b. Second-round formats (grouping styles, multilingual magnitudes, look-alikes, scale statements) are flagged", () => {
  for (const t of MUST_FLAG_ROUND2) assert.ok(findMaskLeakFigures(t).length > 0, `missed: ${JSON.stringify(t)}`);
});

const MUST_NOT_FLAG_ROUND2 = [
  "Grew a book of 1,200 accounts by 18% YoY after the Salesforce CPQ 2 rollout.",
  "Grew quota of 1,500 meetings to 1,800 in 2025.", "Owned a pipeline of 1,200 opportunities across EMEA.",
  "Secured SOC 2 Type II and ISO 27001 sign-off in 6 weeks to unblock 14 enterprise deals.",
  "Enterprise AE | 8 Years | SOC 2 / ISO 27001 SaaS", "Ran 1,500+ discovery calls in 2025.", "Sent 10,000+ personalized emails per quarter.",
  "Enterprise (10,000+ employees), West", "Resolved 12,000 support tickets per year at 94% CSAT.", "Expanded seats from 2,500 to 12,000 across 3 business units.",
  "Mapped 100,000 SKUs into CPQ bundles.", "Opened a 20,000 sq ft fulfillment site.", "Grew the platform to 2.5M monthly active users.",
  "Automated reconciliation for 1.2M transactions per month.", "Rebuilt territory scoring on a 1M-row Snowflake dataset.",
  "PMP (PMI ID 2345678), 2023", "Landed a 15,000-employee healthcare system.", "Python 3.12 and Tableau 2023.3",
];
test("H2b. …and the common legitimate content QA listed is not blocked", () => {
  for (const t of MUST_NOT_FLAG_ROUND2) assert.deepEqual(findMaskLeakFigures(t), [], t);
});

test("H2c. Company and location are names: only unambiguous money is checked there ('3M' is a company)", () => {
  const r = maskedAe((c) => {
    c.workExperience[AE].company = "3M";
    c.workExperience[AE].location = "New York, NY 10001";
  });
  assert.deepEqual(leakSnippets(r), []);
  const bad = maskedAe((c) => (c.workExperience[AE].company = "Acme (quota 2,450,000)"));
  assert.ok(leakSnippets(bad).length > 0);
});

test("H5b. GENERAL KPIs with scale words in unit/label/period are hidden under mask; plain units still print", () => {
  const s = scope({
    segmentOrTerritory: "Operations",
    general: {
      kpis: [
        { label: "Won", value: 2.45, unit: "millions" },
        { label: "Closed", value: 3.1, unit: "mn" },
        { label: "Closed", value: 25, unit: "lakhs" },
        { label: "Closed", value: 850, unit: "grand" },
        { label: "Closed", value: 3.1, unit: "Mrd" },
        { label: "Closed", value: 3.1, unit: "", period: "millions USD" },
        { label: "Won (USD millions)", value: 2.45, unit: "" },
        { label: "SKUs launched", value: 12000, unit: "SKUs" },
        { label: "Patients served", value: 18000, unit: "patients" },
      ],
    },
  });
  const masked = buildScopeHeader(s, "GENERAL", { mask: true });
  assert.equal(masked.text, "Scope: Operations | Metrics: SKUs launched: 12,000 SKUs · Patients served: 18,000 patients");
  assert.deepEqual(leakSnippets(
    edit(maskSafeSample(), (c) => {
      c.workExperience[AE].roleTrackOverride = "GENERAL";
      c.workExperience[AE].scopeHeader = { ...c.workExperience[AE].scopeHeader, ...s, confidentialityMode: true };
    })
  ), [], "what the formatter judged non-money is not re-flagged by the preflight");
});

const MUST_NOT_FLAG = [
  "Reached 127% of quota in FY25", "Managed 45 accounts at 94% GRR", "Cut cycle time 18% in 2025",
  "Won 29% of qualified deals in a 4-mo cycle", "Ran 1,200 units/day through the line", "Served 2M requests per day",
  "Closed 12K tickets in Q3", "Onboarded 5M users", "Built a team of 12 reps", "Mid-Market | 03/2023 – Present",
  "Q3 SQO Quota 134%", "Raised NPS 23 points to 61", "FY25: 127% · FY24: 104%",
];
test("H2. …without blocking percentages, years, small counts or clearly non-money counts", () => {
  for (const t of MUST_NOT_FLAG) assert.deepEqual(findMaskLeakFigures(t), [], t);
});

test("H3. Masked exports are refused for the QA repro inputs (summary and bullet, docx and pdf)", async () => {
  const bullet = maskedAe((c) => (c.workExperience[AE].bullets[0].finalBullet = MUST_FLAG[0]));
  assert.ok(leakSnippets(bullet).length >= 2);
  const summary = edit(maskSafeSample(), (c) => (c.executiveSummary = MUST_FLAG[1]));
  for (const kind of ["docx", "pdf"] as const) {
    assert.equal((await postExport(kind, { resume: bullet })).status, 422, kind);
    assert.equal((await postExport(kind, { resume: summary, options: { maskCurrentRoles: true } })).status, 422, kind);
  }
});

test("H4. Document-level fields beyond summary are covered: institution, degree, cert, role title/company of unmasked roles", () => {
  const r = maskedAe((c) => {
    c.education[0].institution = "Acme Academy ($2.4M scholarship fund)";
    c.certifications = ["Closed 3.1 mil club"];
    c.workExperience[1].roleTitle = "CSM (3.1M book)";
  });
  const fields = preflightResume(r).issues.filter((i) => i.code === "MASK_DOLLAR_LEAK").map((i) => i.field);
  assert.ok(fields.includes("education[0].institution"));
  assert.ok(fields.includes("certifications[0]"));
  assert.ok(fields.includes("workExperience[1].roleTitle"));
});

// ---------------------------------------------------------------------------
// B2 / M2 — GENERAL KPIs: masked and honest
// ---------------------------------------------------------------------------

const scope = (o: unknown) => ScopeHeaderSchema.parse(o);

test("H5. Masked GENERAL role never prints a KPI that is or may be money (currency units, bare magnitudes, money labels)", () => {
  const s = scope({
    segmentOrTerritory: "Operations",
    general: {
      kpis: [
        { label: "Quota", value: 2450000, unit: "" },
        { label: "Revenue", value: 3100000, unit: "€" },
        { label: "Pipeline", value: 3.1, unit: "M" },
        { label: "Savings", value: 3100, unit: "k$" },
        { label: "Payout", value: 5, unit: "M CAD" },
        { label: "Order cycle time", value: 11, unit: "days" },
        { label: "Defects", value: 38, unit: "defects" },
      ],
    },
  });
  const masked = buildScopeHeader(s, "GENERAL", { mask: true });
  assert.equal(masked.text, "Scope: Operations | Metrics: Order cycle time: 11 days · Defects: 38 defects");
  assert.deepEqual(findMaskLeakFigures(masked.text), []);
  const r = edit(maskSafeSample(), (c) => {
    c.workExperience[AE].roleTrackOverride = "GENERAL";
    c.workExperience[AE].scopeHeader = { ...c.workExperience[AE].scopeHeader, ...s, confidentialityMode: true };
  });
  assert.deepEqual(leakSnippets(r), [], "nothing left for the preflight to find in the header");
  const scopeLines = buildResumeBlocks(applyEffectiveMasks(r)).blocks.flatMap((b) => (b.kind === "scope" ? [b.text] : []));
  assert.ok(scopeLines.length > 0);
  assert.doesNotMatch(scopeLines[0], /Quota|Revenue|Pipeline|Savings|Payout/);
});

test("H6. GENERAL KPI formatting never misstates the user's number", () => {
  const f = (kpi: object) => buildScopeHeader(scope({ general: { kpis: [{ label: "K", ...kpi }] } }), "GENERAL").text;
  assert.equal(f({ value: 3.1, unit: "$M" }), "Metrics: K: $3.1M");
  assert.equal(f({ value: 85, unit: "$K" }), "Metrics: K: $85K");
  assert.equal(f({ value: 2.5, unit: "USD" }), "Metrics: K: $2.5");
  assert.equal(f({ value: 0.75, unit: "USD" }), "Metrics: K: $0.75");
  assert.equal(f({ value: 999999, unit: "USD" }), "Metrics: K: $1M");
  assert.equal(f({ value: -2000000, unit: "USD" }), "Metrics: K: -$2M");
  assert.equal(f({ value: 99.99995, unit: "%" }), "Metrics: K: 99.99995%");
  assert.equal(f({ value: 1, unit: "days" }), "Metrics: K: 1 day");
  assert.equal(f({ value: 2, unit: "days" }), "Metrics: K: 2 days");
  assert.equal(formatUsdCompact(999_999), "$1M");
  assert.equal(formatUsdCompact(85_000), "$85K");
  assert.equal(f({ value: Infinity, unit: "days" }), "");
});

// ---------------------------------------------------------------------------
// M1 — bands: only the exact masked forms are whitelisted
// ---------------------------------------------------------------------------

test("H7. A custom or standard band can't launder raw figures", () => {
  const custom = { minUsd: 2_450_000, maxUsd: 3_100_000 };
  assert.deepEqual(findRawDollarFigures("Closed $2.45M–$3.1M in FY25", custom), [], "the role's own band pair is the masked form");
  for (const t of [
    "Under $3.1M quota last year",
    "$3.1M+ closed",
    "Grew average deal from $25K-$1M",
    "Closed $25K–$300K",
  ]) {
    assert.ok(findRawDollarFigures(t, custom).length > 0, t);
  }
  assert.deepEqual(findRawDollarFigures("Sold $75K–$150K ACV deals and Under $25K add-ons and $1M+ enterprise"), []);
  // The custom band is honored only on the AE scorecard.
  const cs = edit(userSample(), (c) => {
    c.workExperience[1].scopeHeader.confidentialityMode = true;
    c.workExperience[1].scopeHeader.ae.acvBand = { minUsd: 1_000_000, maxUsd: 6_000_000 };
    c.workExperience[1].bullets[0].finalBullet = "Managed a $1M–$6M book";
  });
  assert.ok(leakSnippets(cs).length > 0);
});

test("H8. Preview hint and server agree: a masked bullet showing only a band is fine everywhere", async () => {
  const r = maskedAe((c) => (c.workExperience[AE].bullets[1].finalBullet = "Won $75K–$150K ACV deals by pulling legal review ahead of pricing."));
  assert.equal(buildResumeBlocks(r).warnings.filter((w) => w.code === "MASK_BULLET_DOLLARS").length, 0);
  assert.equal(leakSnippets(r).length, 0);
  assert.equal((await postExport("docx", { resume: r })).status, 200);
});

// ---------------------------------------------------------------------------
// M3 — whitespace and brackets
// ---------------------------------------------------------------------------

test("H9. Newlines/tabs in text neither corrupt the PDF nor hide a scaffold", async () => {
  const r = edit(userSample(), (c) => {
    c.executiveSummary = "Para one.\nPara two.\tTabbed.\r\nThree.";
  });
  assert.deepEqual((await renderResumePdf(r)).substitutions, []);
  const pdf = await postExport("pdf", { resume: r });
  assert.equal(pdf.status, 200, "no 409 for a newline");
  assert.match(norm(await pdfText(await bytesOf(pdf))), /Para one\. Para two\. Tabbed\. Three\./);
  const docx = await postExport("docx", { resume: r });
  assert.match(norm(await docxText(await bytesOf(docx))), /Para one\. Para two\. Tabbed\. Three\./);

  for (const text of ["Grew pipeline to [YOUR\nPIPELINE $]", "Grew pipeline to [YOUR\tPIPELINE $]"]) {
    assert.deepEqual(findUnresolvedPlaceholders(text).length, 1, JSON.stringify(text));
  }
});

test("H10. Bracket variants and unclosed scaffolds are caught", () => {
  for (const t of ["Grew ARR by ［YOUR %］", "Grew ARR by 【X】", "Grew ARR by ⟦X⟧", "Grew ARR by [YOUR PIPELINE $", `Grew [${"A".repeat(200)}]`, "Closed ] stray"]) {
    assert.ok(findUnresolvedPlaceholders(t).length > 0, t);
  }
  assert.deepEqual(findUnresolvedPlaceholders("Grew ARR 31% by rebuilding outbound."), []);
});

test("H11. Scaffolds in rendered fields, including visible contact channels, block", () => {
  const r = edit(userSample(), (c) => {
    c.workExperience[0].roleTitle = "[TITLE]";
    c.workExperience[0].company = "[COMPANY NAME]";
    c.workExperience[0].location = "[CITY, ST]";
    c.education[0].institution = "[SCHOOL]";
    c.contact.fullName = "[NAME]";
    c.contact.phone = "[PHONE]";
    c.contact.linkedinUrl = "linkedin.com/in/[HANDLE]";
    c.contact.portfolioUrl = "[PORTFOLIO]";
  });
  const fields = preflightResume(r).issues.filter((i) => i.code === "UNRESOLVED_PLACEHOLDER").map((i) => i.field).sort();
  assert.deepEqual(fields, [
    "contact.fullName", "contact.phone", "contact.linkedinUrl", "contact.portfolioUrl", "education[0].institution",
    "workExperience[0].company", "workExperience[0].location", "workExperience[0].roleTitle",
  ].sort());
});

// ---------------------------------------------------------------------------
// M4 — STAR detector: more openers, fewer false positives
// ---------------------------------------------------------------------------

test("H12. STAR openers QA found are blocked", () => {
  for (const t of [
    "Tasked with rebuilding the territory plan, lifted win rate to 29%.",
    "Faced with 20% churn, rebuilt onboarding and lifted GRR to 94%.",
    "Facing a 20% churn rate, I rebuilt onboarding.",
    "When I joined, the team was missing quota; I rebuilt outbound.",
    "Our sales team was struggling with conversion, so I reworked discovery.",
    "I was responsible for renewals and reached 112% NRR.",
    "The goal was to cut churn, which I did by 12%.",
    "Charged with fixing onboarding, cut time-to-value 40%.",
    "Asked to fix pipeline, I built a trigger play.",
    "Given the goal of 120% attainment, I rebuilt territories.",
    "My assignment was to expand the book; I added $1.1M.",
    "When confronted by churn, I launched health scoring.",
    "In a situation in which quota was missed, I reset the plan.",
    "S: churn rising T: cut churn A: health score R: 94% GRR",
  ]) {
    assert.ok(findStarNarrative(t), t);
  }
});

test("H13. Legitimate outcome-first bullets that contain task / result / action / time words pass", () => {
  for (const t of [
    "Result-driven AE who reached 127% of quota by running multi-threaded evaluations.",
    "Action-oriented playbook cut ramp time 30% by standardizing discovery.",
    "Task-force lead for the CPQ rollout, cutting quote time 22%.",
    "Built Jira task: automation that cut triage time 31%.",
    "Closed the largest deal in company history at the time, the 2nd-largest since, at 130% of quota.",
    "Reduced task backlog 31% by automating triage in Salesforce.",
  ]) {
    assert.equal(findStarNarrative(t), null, t);
  }
});

// ---------------------------------------------------------------------------
// PDF header / mask UI semantics
// ---------------------------------------------------------------------------

test("H14. A lone surrogate accepted into a PDF cannot crash the response header", async () => {
  const r = edit(userSample(), (c) => (c.executiveSummary = "Broken \uD83D surrogate"));
  const res = await postExport("pdf", { resume: r, options: { acceptPdfCharacterSubstitution: true } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("x-export-substituted-list") ?? "", /^U\+[0-9A-F]{4}(,U\+[0-9A-F]{4})*$/);
});

test("H15. Preview page keeps the global mask additive: unchecking it can't clear a per-role flag", () => {
  // The mask state lives in the page; the download request (moved to Tab 4) must pass it through.
  const src =
    fs.readFileSync(new URL("../src/app/preview/page.tsx", import.meta.url), "utf8") +
    fs.readFileSync(new URL("../src/components/editor/Tab4AtsAuditExport.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("applyEffectiveMasks(resume, maskCurrent)"));
  assert.ok(src.includes("maskCurrentRoles: maskCurrent || undefined"));
  assert.ok(!src.includes("applyMaskToCurrentRoles"), "the destructive helper is no longer wired to the UI toggle");
  // And the pure behavior the page relies on:
  const perRole = edit(userSample(), (c) => (c.workExperience[AE].scopeHeader.confidentialityMode = true));
  assert.equal(applyEffectiveMasks(perRole, false).workExperience[AE].scopeHeader.confidentialityMode, true);
  assert.equal(applyEffectiveMasks(userSample(), true).workExperience[AE].scopeHeader.confidentialityMode, true);
  assert.equal(applyEffectiveMasks(userSample(), false).workExperience[AE].scopeHeader.confidentialityMode, false);
});

test("H16. Money detector table (base layer) still ignores header-style text", () => {
  assert.deepEqual(findMoneyFigures("Scope: Mid-Market FinTech (4-mo cycle · 29% win rate) | Attainment: FY25: 127% · FY24: 104%"), []);
});
