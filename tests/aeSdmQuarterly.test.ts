// PR #10 follow-up: optional Quarter / Half reporting periods on the Account Executive scorecard
// (alongside FY rows) and optional team attainment `quotaPeriods` on the Sales Development Manager
// scorecard. Every layer reads the same atomic (year, period, attainment %, dollars) row:
// schema -> buildScopeHeader (single formatter) -> real .docx/.pdf bytes -> Gate 1 -> guardrails ->
// LinkedIn Sync -> STAR prep. Extraction checks re-read the produced files (mammoth + pdf-parse).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AE_PERIOD_LABELS,
  AeFiscalYearAttainmentSchema,
  ResumeDataSchema,
  SdmScopeFieldsSchema,
  type AeFiscalYearAttainment,
  type QuotaPeriod,
  type ResumeBullet,
  type ResumeData,
  type WorkExperienceEntry,
} from "../src/lib/schema/resumeSchema.ts";
import { asUserProfile, makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { aePeriodKey, aePeriodText, findDuplicateAePeriods, sortAeRows } from "../src/lib/resume/aePeriods.ts";
import { runCommercialGuardrailScan, scanWorkExperienceFastPass } from "../src/lib/guardrails/commercialScanner.ts";
import { choicesForWin, verifyClaim } from "../src/lib/tailor/evidence.ts";
import { honestGaps } from "../src/lib/tailor/gaps.ts";
import { runLinkedInSync } from "../src/lib/linkedin/service.ts";
import { runStarInterviewPrep } from "../src/lib/interview/service.ts";
import { buildScorecard } from "../src/lib/interview/scorecard.ts";
import { bytesOf, docxText, norm, pdfText, popplerText, postExport } from "./helpers.ts";

const AE = "exp-ae";
const SDM = "exp-sdr"; // the fixture's third role, re-scored as a Sales Development Manager
const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

type AeRow = Omit<AeFiscalYearAttainment, "closedAmount" | "quotaAmount"> & Partial<Pick<AeFiscalYearAttainment, "closedAmount" | "quotaAmount">>;
const ae = (fiscalYear: string, periodLabel: AeFiscalYearAttainment["periodLabel"] | undefined, attainmentPct: number | null, closedAmount: number | null = null, quotaAmount: number | null = null): AeFiscalYearAttainment =>
  (periodLabel === undefined ? { fiscalYear, attainmentPct, closedAmount, quotaAmount } : { fiscalYear, periodLabel, attainmentPct, closedAmount, quotaAmount }) as AeFiscalYearAttainment;
const sd = (id: string, periodLabel: string, year: string, attainmentPct: number | null, pipelineSourced: number | null = null): QuotaPeriod =>
  ({ id, periodLabel, year, attainmentPct, pipelineSourced });

/** Under-a-year AE: Q1–Q3 2026 with a below-quota Q1, each with its own closed/quota dollars. */
const QUARTERS = (): AeFiscalYearAttainment[] => [
  ae("2026", "Q1", 96, 240_000, 250_000),
  ae("2026", "Q3", 118, 295_000, 250_000),
  ae("2026", "Q2", 105, 262_500, 250_000),
];
const SDM_ROWS = (): QuotaPeriod[] => [
  sd("s-q1", "Q1", "2026", 96),
  sd("s-q3", "Q3", "2026", 118, 1_400_000),
  sd("s-q2", "Q2", "2026", 105),
];

const fixture = (): ResumeData => {
  const r = asUserProfile(makeSampleResume());
  for (const role of r.workExperience) role.bullets.forEach((b, i) => { b.id = `b${i}`; });
  return r;
};
const aeOf = (r: ResumeData): WorkExperienceEntry => r.workExperience.find((e) => e.id === AE)!;
const sdmOf = (r: ResumeData): WorkExperienceEntry => r.workExperience.find((e) => e.id === SDM)!;

/** AE role with quarterly rows (legacy FY rows replaced), masks off. */
const aeResume = (rows: AeFiscalYearAttainment[] = QUARTERS(), opts: { keepClub?: boolean } = {}): ResumeData => {
  const r = fixture();
  aeOf(r).scopeHeader.ae.multiYearAttainment = rows;
  if (!opts.keepClub) aeOf(r).scopeHeader.ae.rankOrClub = "";
  return ResumeDataSchema.parse(r);
};

/** The third role as a Sales Development Manager with quarterly team attainment (+ the overall figure). */
const sdmResume = (rows: QuotaPeriod[] = SDM_ROWS(), opts: { overall?: number | null } = {}): ResumeData => {
  const r = fixture();
  const role = sdmOf(r);
  role.roleTrackOverride = "SALES_DEVELOPMENT_MANAGER";
  role.roleTitle = "Sales Development Manager";
  role.scopeHeader.sdm = SdmScopeFieldsSchema.parse({
    teamSize: 8,
    teamQuotaAttainmentPct: opts.overall === undefined ? 112 : opts.overall,
    pctRepsAtQuota: 78,
    teamPipelineSourced: 4_200_000,
    quotaPeriods: rows,
  });
  return ResumeDataSchema.parse(r);
};

const header = (r: ResumeData, id: string, track: "ACCOUNT_EXECUTIVE" | "SALES_DEVELOPMENT_MANAGER", mask?: boolean) =>
  buildScopeHeader(r.workExperience.find((e) => e.id === id)!.scopeHeader, track, { mask });
const attainment = (h: ReturnType<typeof header>) => h.segments.find((s) => s.label === "Attainment")?.value ?? "";

/** The role's percentage-only line so a masked role passes the export preflight. */
const maskSafe = (r: ResumeData, id: string): ResumeData => {
  const c = structuredClone(r);
  c.workExperience.find((e) => e.id === id)!.bullets[0].finalBullet = "Reached 118% of quota by running multi-threaded finance-and-IT evaluations.";
  return c;
};

// ---------------------------------------------------------------------------------------------
// 1. Schema: optional, no default, legacy parses byte-identical
// ---------------------------------------------------------------------------------------------

test("AQ-1 AE periodLabel and SDM quotaPeriods are optional with NO default; legacy drafts parse byte-identical", () => {
  assert.deepEqual([...AE_PERIOD_LABELS], ["FY", "Q1", "Q2", "Q3", "Q4", "H1", "H2"]);
  const legacy = { fiscalYear: "FY25", attainmentPct: 127, closedAmount: 3_100_000, quotaAmount: 2_450_000 };
  const parsed = AeFiscalYearAttainmentSchema.parse(legacy);
  assert.deepEqual(parsed, legacy);
  assert.ok(!("periodLabel" in parsed), "no mutating default");
  assert.deepEqual(AeFiscalYearAttainmentSchema.parse({ fiscalYear: "FY25" }), { fiscalYear: "FY25", attainmentPct: null, closedAmount: null, quotaAmount: null });

  // The whole fixture round-trips with no new key anywhere.
  const sample = makeSampleResume();
  assert.ok(!JSON.stringify(sample).includes("periodLabel\":\"Q"), "no quarter appears in legacy data");
  for (const role of sample.workExperience) {
    for (const row of role.scopeHeader.ae.multiYearAttainment) assert.ok(!("periodLabel" in row));
    assert.ok(!role.scopeHeader.sdm, "sdm stays absent unless entered");
  }
  assert.ok(!("quotaPeriods" in SdmScopeFieldsSchema.parse({})), "SDM quotaPeriods has no default");
  assert.deepEqual(Object.keys(SdmScopeFieldsSchema.parse({})).sort(), ["avgRampTime", "pctRepsAtQuota", "programsAndCoaching", "sqoConversionRate", "teamPipelineSourced", "teamQuotaAttainmentPct", "teamSize", "tools"]);

  // Accepted values (case-insensitive), explicit FY, and rejections.
  for (const p of AE_PERIOD_LABELS) assert.equal(AeFiscalYearAttainmentSchema.parse({ fiscalYear: "2026", periodLabel: p }).periodLabel, p);
  assert.equal(AeFiscalYearAttainmentSchema.parse({ fiscalYear: "2026", periodLabel: "q3" }).periodLabel, "Q3");
  assert.equal(AeFiscalYearAttainmentSchema.parse({ fiscalYear: "2026", periodLabel: undefined }).periodLabel, undefined);
  assert.throws(() => AeFiscalYearAttainmentSchema.parse({ fiscalYear: "2026", periodLabel: "Q5" }));
  assert.throws(() => AeFiscalYearAttainmentSchema.parse({ fiscalYear: "2026", periodLabel: "Quarter 3" }));
  // A quarter is bound to its year: no digits, no row. A full-year label without digits stays legal (legacy).
  const noYear = AeFiscalYearAttainmentSchema.safeParse({ fiscalYear: "Current", periodLabel: "Q3" });
  assert.ok(!noYear.success && noYear.error.issues[0].path.join(".") === "fiscalYear" && /needs its year/.test(noYear.error.issues[0].message));
  assert.ok(AeFiscalYearAttainmentSchema.safeParse({ fiscalYear: "Current" }).success);
  assert.ok(AeFiscalYearAttainmentSchema.safeParse({ fiscalYear: "Current", periodLabel: "FY" }).success);
  assert.ok(AeFiscalYearAttainmentSchema.safeParse({ fiscalYear: "FY26", periodLabel: "Q2" }).success);

  // SDM rows share the SDR/BDR row validation.
  assert.ok(SdmScopeFieldsSchema.safeParse({ quotaPeriods: SDM_ROWS() }).success);
  assert.ok(!SdmScopeFieldsSchema.safeParse({ quotaPeriods: [sd("x", "Q1", "2036", 100)] }).success, "year 1990–2035 only");
  assert.ok(!SdmScopeFieldsSchema.safeParse({ quotaPeriods: [sd("x", "", "2026", 100)] }).success, "a period is required");
  assert.ok(!SdmScopeFieldsSchema.safeParse({ quotaPeriods: Array.from({ length: 49 }, (_, i) => sd(`r${i}`, "Q1", "2026", 100)) }).success, "capped at 48 rows");
  // The resume-level parse keeps the AE row refinement path.
  const bad = structuredClone(fixture());
  aeOf(bad).scopeHeader.ae.multiYearAttainment = [ae("Current", "Q3", 100)];
  const res = ResumeDataSchema.safeParse(bad);
  assert.ok(!res.success && res.error.issues.some((i) => i.path.join(".").endsWith("multiYearAttainment.0.fiscalYear")));
});

// ---------------------------------------------------------------------------------------------
// 2. buildScopeHeader: AE ordering, formatting, masking
// ---------------------------------------------------------------------------------------------

test("AQ-2 AE header: newest first by year then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1; quarters print as `Q3 2026: 118%`", () => {
  const r = aeResume();
  const text = attainment(header(r, AE, "ACCOUNT_EXECUTIVE", false));
  assert.equal(text, "Q3 2026: 118% ($295K/$250K) · Q2 2026: 105% ($262.5K/$250K) · Q1 2026: 96% ($240K/$250K)");
  // Masked: the same order with only period, year and %.
  assert.equal(attainment(header(r, AE, "ACCOUNT_EXECUTIVE", true)), "Q3 2026: 118% · Q2 2026: 105% · Q1 2026: 96%");

  // Mixed years and periods, entered in a scrambled order.
  const mixed = aeResume([
    ae("2026", "Q1", 96), ae("FY25", undefined, 127), ae("2025", "H2", 110), ae("2025", "Q4", 99),
    ae("2026", "Q3", 118), ae("2026", "Q2", 105), ae("2025", "H1", 101), ae("2025", "Q1", 90), ae("FY24", "FY", 104),
  ]);
  assert.equal(
    attainment(header(mixed, AE, "ACCOUNT_EXECUTIVE", true)),
    "Q3 2026: 118% · Q2 2026: 105% · Q1 2026: 96% · FY25: 127% · H2 2025: 110% · Q4 2025: 99% · H1 2025: 101% · Q1 2025: 90% · FY24: 104%"
  );
  // The shared sorter agrees (stable for equal keys).
  assert.deepEqual(sortAeRows(mixed.workExperience[0].scopeHeader.ae.multiYearAttainment).map(aePeriodText), ["Q3 2026", "Q2 2026", "Q1 2026", "FY25", "H2 2025", "Q4 2025", "H1 2025", "Q1 2025", "FY24"]);
  // A year box that already says "Q3 2026" is not prefixed twice; "Q1 FY26" and "Q1 2026" are the same period.
  assert.equal(aePeriodText(ae("Q3 2026", "Q3", 1)), "Q3 2026");
  assert.equal(aePeriodKey(ae("FY26", "Q1", 1)), aePeriodKey(ae("2026", "Q1", 1)));
  assert.notEqual(aePeriodKey(ae("2026", "Q1", 1)), aePeriodKey(ae("2026", "Q2", 1)));
  assert.notEqual(aePeriodKey(ae("2026", "Q1", 1)), aePeriodKey(ae("2026", undefined, 1)), "a quarter is not the full year");
});

test("AQ-3 AE masked header drops closed-won and quota $ on quarter rows and keeps period, year and % (sub-100% included)", () => {
  const r = aeResume();
  const h = header(r, AE, "ACCOUNT_EXECUTIVE", true);
  assert.ok(!/\$/.test(attainment(h)), attainment(h));
  assert.ok(attainment(h).includes("Q1 2026: 96%"), "below-quota quarter preserved, never rounded up or dropped");
  assert.ok(h.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN"));
  // Percent-only quarters (no dollars entered) stay as entered, with no hidden-dollar notice.
  const pctOnly = aeResume([ae("2026", "Q1", 96), ae("2026", "Q2", 105)]);
  const p = header(pctOnly, AE, "ACCOUNT_EXECUTIVE", true);
  assert.equal(attainment(p), "Q2 2026: 105% · Q1 2026: 96%");
  assert.ok(!p.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN" && /attainment|closed/i.test(w.message)));
  // % derived from the quarter's own dollars is surfaced, not silent.
  const derived = header(aeResume([ae("2026", "Q2", null, 262_500, 250_000)]), AE, "ACCOUNT_EXECUTIVE", false);
  assert.equal(attainment(derived), "Q2 2026: 105% ($262.5K/$250K)");
  assert.ok(derived.warnings.some((w) => w.code === "PCT_COMPUTED" && /Q2 2026 attainment 105%/.test(w.message)));
  const mismatch = header(aeResume([ae("2026", "Q2", 130, 262_500, 250_000)]), AE, "ACCOUNT_EXECUTIVE", false);
  assert.ok(mismatch.warnings.some((w) => w.code === "PCT_MISMATCH" && /Q2 2026/.test(w.message)));
});

test("AQ-4 duplicate (year, period) rows warn, and a quarter with no year is left out and flagged — never guessed", () => {
  const dup = aeResume([ae("2026", "Q1", 96), ae("FY26", "Q1", 99), ae("2026", "Q2", 105)]);
  const h = header(dup, AE, "ACCOUNT_EXECUTIVE", false);
  assert.ok(h.warnings.some((w) => w.code === "QUOTA_PERIOD_DUPLICATE" && /Q1 2026 is listed 2 times/.test(w.message)), JSON.stringify(h.warnings));
  assert.deepEqual(findDuplicateAePeriods(dup.workExperience[0].scopeHeader.ae.multiYearAttainment).map((d) => d.text), ["Q1 2026"]);
  // Duplicate legacy full-year labels (no period chosen anywhere) keep their historical silence.
  const legacyDup = aeResume([ae("FY25", undefined, 100), ae("FY25", undefined, 110)]);
  assert.ok(!header(legacyDup, AE, "ACCOUNT_EXECUTIVE", false).warnings.some((w) => w.code === "QUOTA_PERIOD_DUPLICATE"));
  // Editor state (not schema-valid): a quarter without a year.
  const yearless = structuredClone(aeResume([ae("2026", "Q2", 105)]));
  aeOf(yearless).scopeHeader.ae.multiYearAttainment.unshift({ fiscalYear: "Current", periodLabel: "Q3", attainmentPct: 118, closedAmount: null, quotaAmount: null });
  const y = header(yearless, AE, "ACCOUNT_EXECUTIVE", false);
  assert.equal(attainment(y), "Q2 2026: 105%");
  assert.ok(y.warnings.some((w) => w.code === "QUOTA_PERIOD_INCOMPLETE" && /no year/.test(w.message)));
});

test("AQ-5 legacy AE drafts are 100% backward compatible: same header, same order, with or without an explicit FY", () => {
  const r = fixture();
  const legacy = attainment(header(r, AE, "ACCOUNT_EXECUTIVE", false));
  assert.equal(legacy, "FY25: 127% ($3.1M/$2.45M) · FY24: 104% ($2.3M/$2.2M) · FY23: 91% ($1.6M/$1.75M) · President's Club");
  assert.equal(attainment(header(r, AE, "ACCOUNT_EXECUTIVE", true)), "FY25: 127% · FY24: 104% · FY23: 91% · President's Club");
  const explicit = structuredClone(r);
  for (const row of aeOf(explicit).scopeHeader.ae.multiYearAttainment) row.periodLabel = "FY";
  assert.equal(attainment(header(explicit, AE, "ACCOUNT_EXECUTIVE", false)), legacy, "explicit FY reads as a full year");
  // Entry order is kept when a legacy label has no parseable year.
  const odd = aeResume([ae("Ramp", undefined, 80), ae("FY25", undefined, 127)]);
  assert.equal(attainment(header(odd, AE, "ACCOUNT_EXECUTIVE", true)), "Ramp: 80% · FY25: 127%");
  // Every other track's header on the fixture is untouched.
  assert.ok(header(r, "exp-cs", "ACCOUNT_EXECUTIVE", false).text.length > 0);
});

// ---------------------------------------------------------------------------------------------
// 3. buildScopeHeader: SDM quarterly team attainment
// ---------------------------------------------------------------------------------------------

test("AQ-6 SDM header: team attainment periods newest first beside the overall figure; masked drops every per-period $", () => {
  const r = sdmResume();
  const plain = header(r, SDM, "SALES_DEVELOPMENT_MANAGER", false);
  assert.equal(
    attainment(plain),
    "Q3 2026: 118% ($1.4M team pipeline) · Q2 2026: 105% · Q1 2026: 96% (Team quota) · 112% Team Quota Attainment · 78% of Reps at Quota · $4.2M Team Pipeline Sourced"
  );
  const masked = header(r, SDM, "SALES_DEVELOPMENT_MANAGER", true);
  assert.equal(attainment(masked), "Q3 2026: 118% · Q2 2026: 105% · Q1 2026: 96% (Team quota) · 112% Team Quota Attainment · 78% of Reps at Quota");
  assert.ok(!/\$/.test(attainment(masked)), "no $ — per-period or role-level");
  assert.ok(masked.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN" && /per-period team pipeline/.test(w.message)));
  // "Instead of": periods alone, no overall figure.
  const only = sdmResume(SDM_ROWS(), { overall: null });
  assert.ok(attainment(header(only, SDM, "SALES_DEVELOPMENT_MANAGER", true)).startsWith("Q3 2026: 118% · Q2 2026: 105% · Q1 2026: 96% (Team quota)"));
  assert.ok(!attainment(header(only, SDM, "SALES_DEVELOPMENT_MANAGER", true)).includes("Team Quota Attainment"));
  // Scrambled input still prints chronologically; FY and H2 sort ahead of their quarters.
  const mixed = sdmResume([sd("a", "Q1", "2026", 96), sd("b", "FY", "2025", 110), sd("c", "H2", "2025", 108), sd("d", "Q2", "2026", 105)], { overall: null });
  assert.ok(attainment(header(mixed, SDM, "SALES_DEVELOPMENT_MANAGER", true)).startsWith("Q2 2026: 105% · Q1 2026: 96% · FY 2025: 110% · H2 2025: 108% (Team quota)"));
  // Duplicate and half-typed rows warn; nothing is dropped silently.
  const dup = sdmResume([sd("a", "Q1", "2026", 96), sd("b", "q1", "2026", 99)]);
  assert.ok(header(dup, SDM, "SALES_DEVELOPMENT_MANAGER", false).warnings.some((w) => w.code === "QUOTA_PERIOD_DUPLICATE" && /Q1 2026/.test(w.message)));
  const half = structuredClone(sdmResume([sd("b", "Q2", "2026", 105)]));
  sdmOf(half).scopeHeader.sdm!.quotaPeriods!.unshift(sd("a", "Q1", "", 130));
  const h = header(half, SDM, "SALES_DEVELOPMENT_MANAGER", false);
  assert.ok(h.warnings.some((w) => w.code === "QUOTA_PERIOD_INCOMPLETE") && !h.text.includes("130%"));
  // A custom period label that is really a $ figure fails closed under a mask.
  const hostile = structuredClone(sdmResume([sd("a", "Q1", "2026", 96)], { overall: null }));
  sdmOf(hostile).scopeHeader.sdm!.quotaPeriods!.push(sd("b", "$1.4M", "2026", 99)); // editor state, not schema-valid
  const hostileMasked = header(hostile, SDM, "SALES_DEVELOPMENT_MANAGER", true);
  assert.ok(!/\$/.test(hostileMasked.text) && hostileMasked.text.includes("Q1 2026: 96%"), hostileMasked.text);
});

test("AQ-7 legacy SDM drafts render exactly as before (no quotaPeriods, or an empty list)", () => {
  const legacy = sdmResume(undefined, {});
  const r = structuredClone(legacy);
  delete (sdmOf(r).scopeHeader.sdm as { quotaPeriods?: unknown }).quotaPeriods;
  assert.equal(attainment(header(r, SDM, "SALES_DEVELOPMENT_MANAGER", false)), "112% Team Quota Attainment · 78% of Reps at Quota · $4.2M Team Pipeline Sourced");
  assert.equal(attainment(header(r, SDM, "SALES_DEVELOPMENT_MANAGER", true)), "112% Team Quota Attainment · 78% of Reps at Quota");
  sdmOf(r).scopeHeader.sdm!.quotaPeriods = [];
  assert.equal(attainment(header(r, SDM, "SALES_DEVELOPMENT_MANAGER", false)), "112% Team Quota Attainment · 78% of Reps at Quota · $4.2M Team Pipeline Sourced");
  // Scope segment is untouched too.
  assert.ok(header(r, SDM, "SALES_DEVELOPMENT_MANAGER", false).text.startsWith("Scope: Enterprise FinTech (8 Reps Managed · VP Finance/CFO) | Attainment: 112%"));
});

// ---------------------------------------------------------------------------------------------
// 4. Real .docx / .pdf bytes
// ---------------------------------------------------------------------------------------------

async function exportTexts(resume: ResumeData, ctx: string): Promise<Array<[string, string]>> {
  const d = await postExport("docx", { resume });
  const p = await postExport("pdf", { resume });
  assert.equal(d.status, 200, `${ctx} docx ${await d.clone().text()}`);
  assert.equal(p.status, 200, `${ctx} pdf ${await p.clone().text()}`);
  const pBytes = await bytesOf(p);
  const texts: Array<[string, string]> = [["docx", norm(await docxText(await bytesOf(d)))], ["pdf-parse", norm(await pdfText(pBytes))]];
  const poppler = popplerText(pBytes);
  if (poppler) texts.push(["poppler", norm(poppler)]);
  return texts;
}
const inOrder = (text: string, frags: string[], ctx: string) => {
  let at = -1;
  for (const frag of frags) {
    const i = text.indexOf(frag, at + 1);
    assert.ok(i > at, `${ctx}: "${frag}" missing or out of order in: ${text.slice(0, 700)}`);
    at = i;
  }
};

test("AQ-8 real .docx and .pdf (all four templates): AE quarters newest first, $ only when unmasked, below-quota quarter kept", async () => {
  for (const templateId of ["ClassicExecutive", "ModernTech", "CorporateStandard", "HybridPivot"] as const) {
    const plain = aeResume();
    plain.templateSettings.templateId = templateId;
    const masked = maskSafe(aeResume(), AE);
    masked.templateSettings.templateId = templateId;
    aeOf(masked).scopeHeader.confidentialityMode = true;
    for (const [name, resume, isMasked] of [["plain", plain, false], ["masked", masked, true]] as const) {
      for (const [label, text] of await exportTexts(resume, `${templateId} ${name}`)) {
        const ctx = `${templateId} ${name} ${label}`;
        inOrder(text, ["Q3 2026: 118%", "Q2 2026: 105%", "Q1 2026: 96%"], ctx);
        assert.ok(text.includes("96%"), `${ctx}: sub-100% quarter kept`);
        if (isMasked) {
          const after = text.slice(text.indexOf("Q3 2026: 118%"), text.indexOf("Q1 2026: 96%") + 24);
          assert.ok(!/\$/.test(after), `${ctx}: masked AE quarters leak $: ${after}`);
        } else {
          assert.ok(text.includes("Q3 2026: 118% ($295K/$250K)") && text.includes("Q1 2026: 96% ($240K/$250K)"), `${ctx}: unmasked $ shown`);
        }
      }
    }
  }
});

test("AQ-9 real .docx and .pdf: SDM team attainment periods newest first, per-period $ only when unmasked", async () => {
  for (const templateId of ["ClassicExecutive", "ModernTech", "CorporateStandard", "HybridPivot"] as const) {
    const plain = sdmResume();
    plain.templateSettings.templateId = templateId;
    const masked = maskSafe(sdmResume(), SDM);
    masked.templateSettings.templateId = templateId;
    sdmOf(masked).scopeHeader.confidentialityMode = true;
    for (const [name, resume, isMasked] of [["plain", plain, false], ["masked", masked, true]] as const) {
      for (const [label, text] of await exportTexts(resume, `${templateId} SDM ${name}`)) {
        const ctx = `${templateId} SDM ${name} ${label}`;
        inOrder(text, ["Q3 2026: 118%", "Q2 2026: 105%", "Q1 2026: 96% (Team quota)", "112% Team Quota Attainment"], ctx);
        if (isMasked) {
          const seg = text.slice(text.indexOf("Sales Development Manager"));
          assert.ok(!seg.includes("1.4M") && !seg.includes("Team Pipeline Sourced") && !seg.includes("team pipeline"), `${ctx}: SDM period $ leaked`);
        } else {
          assert.ok(text.includes("Q3 2026: 118% ($1.4M team pipeline)") && text.includes("$4.2M Team Pipeline Sourced"), `${ctx}: unmasked $`);
        }
      }
    }
  }
});

test("AQ-10 legacy AE and SDM resumes still export through the real handler, byte-for-byte same header text", async () => {
  const legacyTexts = await exportTexts(fixture(), "legacy AE");
  for (const [label, text] of legacyTexts) {
    assert.ok(text.includes("FY25: 127% ($3.1M/$2.45M)") && text.includes("FY24: 104%") && text.includes("FY23: 91%"), `${label}: legacy FY rows intact`);
    assert.ok(!/\b(?:Q[1-4]|H[12]) 20\d\d: /.test(text.slice(0, text.indexOf("Customer Success") > 0 ? text.indexOf("Customer Success") : text.length)) || label === "none");
  }
  for (const [label, text] of await exportTexts(sdmResume([], { overall: 112 }), "legacy SDM")) {
    assert.ok(text.includes("112% Team Quota Attainment"), `${label}: single overall figure intact`);
    assert.ok(!text.includes("(Team quota)"), `${label}: no period list without rows`);
  }
});

// ---------------------------------------------------------------------------------------------
// 5. Gate 1: atomic (year, period, attainment, dollars) binding
// ---------------------------------------------------------------------------------------------

type Win = NonNullable<ResumeBullet["confirmedWin"]>;
const win = (outcome: string, coreKpi: string, extra: Partial<Win> = {}): Win => ({ outcome, coreKpi, action: "standardizing handoffs", tools: [], category: "outcome", ...extra });
const tryOn = (r: ResumeData, roleId: string, w: Win, mask = false) => {
  r.workExperience.find((e) => e.id === roleId)!.bullets[0].confirmedWin = w;
  return choicesForWin(r, roleId, "b0", mask);
};
const yesOn = (r: ResumeData, roleId: string, w: Win, mask = false) => {
  const cs = tryOn(r, roleId, w, mask);
  assert.ok(cs.length, `Withheld ${JSON.stringify(w)}`);
  for (const c of cs) assert.deepEqual(verifyClaim(r, roleId, "b0", mask, c.text, c.framework), c);
  return cs;
};
const noOn = (r: ResumeData, roleId: string, w: Win, mask = false) => assert.deepEqual(tryOn(r, roleId, w, mask), [], `Admitted ${JSON.stringify(w)}`);

test("AQ-11 Gate 1 (AE): each quarter row verifies only as itself — never as another quarter, FY, another year or period-less", () => {
  const r = aeResume();
  for (const [p, n] of [["Q1 2026", 96], ["Q2 2026", 105], ["Q3 2026", 118]] as const) {
    const c = yesOn(r, AE, win(`Reached ${n}% of quota in ${p}`, `${n}%`))[0];
    assert.ok(c.text.includes(`${n}% of quota in ${p}`), c.text);
  }
  // Dollars bind to the same row; the whole row verifies as one clause.
  yesOn(r, AE, win("Closed $295K in Q3 2026", "$295K"));
  yesOn(r, AE, win("Closed $295K against a $250K quota (118%) in Q3 2026", "118%"));
  for (const [outcome, kpi] of [
    ["Reached 118% of quota in Q1 2026", "118%"],
    ["Reached 118% of quota in Q2 2026", "118%"],
    ["Reached 118% of quota in Q3 2025", "118%"],
    ["Reached 118% of quota in Q3 2027", "118%"],
    ["Reached 118% of quota in FY26", "118%"],
    ["Reached 118% of quota in FY 2026", "118%"],
    ["Reached 118% of quota in 2026", "118%"],
    ["Reached 118% of quota in Q3", "118%"],
    ["Reached 118% of quota", "118%"],
    ["Reached 96% of quota in Q3 2026", "96%"],
    ["Reached 105% of quota in Q3 2026", "105%"],
    ["Reached 120% of quota in Q3 2026", "120%"],
    ["Reached 118% of quota in Q3 2026 and 96% in Q1 2026", "118%"],
    ["Reached 96% of quota in Q1 2026 and 118% of quota in Q3 2026", "96%"],
    ["Raised quota attainment from 96% in Q1 2026 to 118% in Q3 2026", "118%"],
    ["Closed $295K in Q1 2026", "$295K"],
    ["Closed $240K in Q3 2026", "$240K"],
    ["Closed $295K against a $250K quota (118%) in Q1 2026", "118%"],
  ] as const) noOn(r, AE, win(outcome, kpi));
  // The honest sub-100% quarter stays claimable as exactly what it was.
  yesOn(r, AE, win("Reached 96% of quota in Q1 2026", "96%"));
  // An edit after verification invalidates the claim (fresh checks required).
  const claim = yesOn(r, AE, win("Reached 118% of quota in Q3 2026", "118%"))[0];
  aeOf(r).scopeHeader.ae.multiYearAttainment.find((y) => y.periodLabel === "Q3")!.attainmentPct = 117;
  assert.equal(verifyClaim(r, AE, "b0", false, claim.text, claim.framework), null);
});

test("AQ-12 Gate 1 (AE): duplicate (year, period) rows verify nothing; a quarter without a year never verifies; masks block $ claims", () => {
  const dup = aeResume([ae("2026", "Q1", 96), ae("FY26", "Q1", 99), ae("2026", "Q2", 105)]);
  noOn(dup, AE, win("Reached 96% of quota in Q1 2026", "96%"));
  noOn(dup, AE, win("Reached 99% of quota in Q1 2026", "99%"));
  yesOn(dup, AE, win("Reached 105% of quota in Q2 2026", "105%"));
  // Legacy duplicate full-year labels behave exactly as before: neither verifies.
  const legacyDup = aeResume([ae("FY25", undefined, 100), ae("fy25", undefined, 110)]);
  noOn(legacyDup, AE, win("Reached 100% of quota in FY25", "100%"));
  // Editor state: a quarter without a year has no period to bind to.
  const yearless = structuredClone(aeResume([ae("2026", "Q2", 105)]));
  aeOf(yearless).scopeHeader.ae.multiYearAttainment.unshift({ fiscalYear: "Current", periodLabel: "Q3", attainmentPct: 118, closedAmount: null, quotaAmount: null });
  noOn(yearless, AE, win("Reached 118% of quota in Q3", "118%"));
  noOn(yearless, AE, win("Reached 118% of quota in Q3 Current", "118%"));
  yesOn(yearless, AE, win("Reached 105% of quota in Q2 2026", "105%"));
  // Masked role: $ claims never produce a choice; percentage claims still do.
  const masked = aeResume();
  aeOf(masked).scopeHeader.confidentialityMode = true;
  noOn(masked, AE, win("Closed $295K in Q3 2026", "$295K"), true);
  assert.ok(tryOn(masked, AE, win("Reached 118% of quota in Q3 2026", "118%"), true).length > 0);
  // The SDM's quarterly numbers can't be claimed on the AE role, nor the AE's on the SDM role.
  const both = sdmResume();
  aeOf(both).scopeHeader.ae.multiYearAttainment = QUARTERS();
  noOn(both, AE, win("Led the team to 118% of team quota in Q3 2026", "118%"));
  noOn(both, SDM, win("Reached 118% of quota in Q3 2026", "118%"));
});

test("AQ-13 Gate 1 (AE): legacy FY rows verify and fail exactly as before", () => {
  const r = fixture();
  yesOn(r, AE, win("Reached 127% of quota in FY25", "127%"));
  yesOn(r, AE, win("Reached 104% of quota in FY24", "104%"));
  noOn(r, AE, win("Reached 127% of quota in FY24", "127%"));
  noOn(r, AE, win("Reached 127% of quota in Q3 2025", "127%"));
  noOn(r, AE, win("Reached 127% of quota", "127%"));
  // Adding quarter rows next to a full-year row never changes the full-year binding.
  const both = aeResume([ae("FY25", undefined, 127, 3_100_000, 2_450_000), ae("2026", "Q1", 96)]);
  yesOn(both, AE, win("Reached 127% of quota in FY25", "127%"));
  yesOn(both, AE, win("Reached 96% of quota in Q1 2026", "96%"));
  noOn(both, AE, win("Reached 96% of quota in FY25", "96%"));
  noOn(both, AE, win("Reached 127% of quota in Q1 2026", "127%"));
});

test("AQ-14 Gate 1 (SDM): each team attainment period (and its team pipeline) binds as one atom", () => {
  const r = sdmResume();
  for (const [p, n] of [["Q1 2026", 96], ["Q2 2026", 105], ["Q3 2026", 118]] as const) {
    yesOn(r, SDM, win(`Reached ${n}% team quota attainment in ${p}`, `${n}%`));
    yesOn(r, SDM, win(`Led the team to ${n}% of team quota in ${p}`, `${n}%`));
  }
  yesOn(r, SDM, win("Sourced $1.4M in team pipeline in Q3 2026", "$1.4M"));
  // The overall figure keeps its own legacy binding.
  yesOn(r, SDM, win("Led the team to 112% of team quota", "112%"));
  for (const [outcome, kpi] of [
    ["Reached 118% team quota attainment in Q1 2026", "118%"],
    ["Reached 118% team quota attainment in Q2 2026", "118%"],
    ["Reached 118% team quota attainment in Q3 2025", "118%"],
    ["Reached 118% team quota attainment in FY26", "118%"],
    ["Reached 118% team quota attainment in 2026", "118%"],
    ["Reached 118% team quota attainment", "118%"],
    ["Led the team to 118% of team quota", "118%"],
    ["Led the team to 112% of team quota in Q3 2026", "112%"],
    ["Reached 96% team quota attainment in Q3 2026", "96%"],
    ["Reached 118% team quota attainment in Q3 2026 and 96% in Q1 2026", "118%"],
    ["Reached 96% team quota attainment in Q1 2026 and 118% team quota attainment in Q3 2026", "96%"],
    ["Raised team quota attainment from 96% in Q1 2026 to 118% in Q3 2026", "118%"],
    ["Sourced $1.4M in team pipeline in Q1 2026", "$1.4M"],
    ["Sourced $1.4M in team pipeline in Q3 2025", "$1.4M"],
    ["Sourced $1.4M in team pipeline", "$1.4M"],
    ["Sourced $4.2M in team pipeline in Q3 2026", "$4.2M"],
  ] as const) noOn(r, SDM, win(outcome, kpi));
  // Duplicates verify nothing; masking blocks the $ claim but not the %.
  const dup = sdmResume([sd("a", "Q1", "2026", 96), sd("b", "Q1", "2026", 99), sd("c", "Q2", "2026", 105)]);
  noOn(dup, SDM, win("Reached 96% team quota attainment in Q1 2026", "96%"));
  noOn(dup, SDM, win("Reached 99% team quota attainment in Q1 2026", "99%"));
  yesOn(dup, SDM, win("Reached 105% team quota attainment in Q2 2026", "105%"));
  sdmOf(r).scopeHeader.confidentialityMode = true;
  noOn(r, SDM, win("Sourced $1.4M in team pipeline in Q3 2026", "$1.4M"), true);
  assert.ok(tryOn(r, SDM, win("Reached 118% team quota attainment in Q3 2026", "118%"), true).length > 0);
  // Editing a row invalidates a previously valid claim.
  const claim = yesOn(r, SDM, win("Reached 118% team quota attainment in Q3 2026", "118%"))[0];
  sdmOf(r).scopeHeader.sdm!.quotaPeriods!.find((p) => p.id === "s-q3")!.attainmentPct = 117;
  assert.equal(verifyClaim(r, SDM, "b0", false, claim.text, claim.framework), null);
  // An SDR's individual SQO quota is never inferred for a manager.
  noOn(sdmResume(), SDM, win("Reached 134% of SQO quota in Q3 2026", "134%"));
});

test("AQ-15 honest gaps count AE quarter rows and SDM period rows as quota proof", () => {
  const jd = [{ term: "quota attainment", acronym: "", tier: 1 as const }, { term: "team quota attainment", acronym: "", tier: 1 as const }, { term: "team pipeline sourced", acronym: "", tier: 2 as const }];
  assert.deepEqual(honestGaps(aeResume([ae("2026", "Q1", 96)]), jd.slice(0, 1), [], []), []);
  const onlySdm = sdmResume(SDM_ROWS(), { overall: null });
  onlySdm.workExperience.find((e) => e.id === SDM)!.scopeHeader.sdm!.teamPipelineSourced = null;
  assert.deepEqual(honestGaps(onlySdm, jd.slice(1), [], []), [], "period rows prove team attainment and per-period team pipeline");
  const empty = sdmResume([sd("a", "Q1", "2026", null, null)], { overall: null });
  empty.workExperience.find((e) => e.id === SDM)!.scopeHeader.sdm!.teamPipelineSourced = null;
  assert.deepEqual(honestGaps(empty, jd.slice(1, 2), [], []), ["team quota attainment"], "an empty period row proves nothing");
});

// ---------------------------------------------------------------------------------------------
// 6. Commercial guardrail scanner
// ---------------------------------------------------------------------------------------------

const REF = { month: 12, year: 2026 };
const tips = (e: WorkExperienceEntry, track: "ACCOUNT_EXECUTIVE" | "SALES_DEVELOPMENT_MANAGER") => scanWorkExperienceFastPass(e, track, REF);
const aeTip = (e: WorkExperienceEntry) => tips(e, "ACCOUNT_EXECUTIVE").find((f) => f.ruleCode === "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE");

test("AQ-16 scanner (AE): quarters are honest attainment proof — a role under 12 months is never penalised for lacking 2+ fiscal years", () => {
  const r = aeResume();
  const role = aeOf(r);
  role.startDate = "04/2026";
  role.endDate = "Present"; // 9 months at the reference date
  assert.equal(aeTip(role), undefined, "several quarters on a short role: no tip");
  assert.ok(tips(role, "ACCOUNT_EXECUTIVE").every((f) => f.severity !== "WARNING" || f.ruleCode === "UNANCHORED_ACTIVITY_CLAIM" || f.ruleCode === "GENERIC_FLUFF_PHRASE"), "no scorecard penalty");
  // ...including a single quarter on a short role, and a quarter in a 12–17 month role.
  role.scopeHeader.ae.multiYearAttainment = [ae("2026", "Q3", 118)];
  assert.equal(aeTip(role), undefined, "one quarter on a short role is honest, not a cherry-pick");
  role.startDate = "01/2026";
  assert.equal(aeTip(role), undefined);
  role.startDate = "11/2025";
  assert.equal(aeTip(role), undefined, "14 months is not a multi-year role");
  role.startDate = "10/2025"; // 15 months across two calendar years counts as multi-year (existing rule)
  assert.ok(aeTip(role), "a lone quarter on a 15-month role is the cherry-pick the tip exists for");
  role.startDate = "11/2025";
  // Full scan: readiness is not reduced by missing FY rows.
  const scan = runCommercialGuardrailScan({ roleTrack: "ACCOUNT_EXECUTIVE", workExperience: [{ ...role, startDate: "04/2026", endDate: "Present", scopeHeader: { ...role.scopeHeader, ae: { ...role.scopeHeader.ae, multiYearAttainment: QUARTERS() } } }] }, REF);
  assert.ok(!scan.findings.some((f) => f.ruleCode === "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE" || f.ruleCode === "AE_DUPLICATE_ATTAINMENT_PERIOD"));
});

test("AQ-17 scanner (AE): a multi-year role that cherry-picks one isolated quarter, one year, or quarters from one year only is still flagged", () => {
  const long = (rows: AeFiscalYearAttainment[]) => {
    const role = aeOf(aeResume(rows));
    role.startDate = "06/2022";
    role.endDate = "07/2025";
    return role;
  };
  const lone = aeTip(long([ae("2025", "Q3", 118)]));
  assert.ok(lone && lone.severity === "CREDIBILITY_TIP" && lone.matchedSnippet === "Q3 2025" && /Single Quarter Listed for 38-Month/.test(lone.title), JSON.stringify(lone));
  assert.match(lone!.message, /isolated quarter/);
  const oneYear = aeTip(long([ae("2025", "Q1", 96), ae("2025", "Q2", 105), ae("FY25", "Q3", 118)]));
  assert.ok(oneYear && /Quarters From One Year Only for 38-Month/.test(oneYear.title), JSON.stringify(oneYear));
  // Quarters across two years are sustained attainment: no tip.
  assert.equal(aeTip(long([ae("2024", "Q4", 96), ae("2025", "Q1", 105)])), undefined);
  assert.equal(aeTip(long([ae("2023", undefined, 96), ae("2025", "Q1", 105)])), undefined);
  // Legacy: a lone FY row on a multi-year role keeps its exact tip text.
  const legacy = aeTip(long([ae("FY25", undefined, 127)]));
  assert.ok(legacy && legacy.title === "Single Quota Year Listed for 38-Month AE Tenure" && legacy.matchedSnippet === "FY25");
  assert.equal(legacy!.message, "Credibility Tip: Showing multi-year attainment—including a 90% year—builds more trust than cherry-picking a single peak year.");
  // Duplicate (year, period) rows warn; duplicate legacy FY labels keep their silence.
  const dupRole = long([ae("2025", "Q1", 96), ae("FY25", "Q1", 99), ae("2024", "Q2", 105)]);
  const f = tips(dupRole, "ACCOUNT_EXECUTIVE").find((x) => x.ruleCode === "AE_DUPLICATE_ATTAINMENT_PERIOD");
  assert.ok(f && f.severity === "WARNING" && f.matchedSnippet === "Q1 2025", JSON.stringify(f));
  assert.ok(!tips(long([ae("FY25", undefined, 100), ae("FY25", undefined, 110)]), "ACCOUNT_EXECUTIVE").some((x) => x.ruleCode === "AE_DUPLICATE_ATTAINMENT_PERIOD"));
});

test("AQ-18 scanner (SDM): period rows are valid team outcome proof; a repeated (year, period) warns", () => {
  const stackOnly = sdmResume([], { overall: null });
  const role = sdmOf(stackOnly);
  role.scopeHeader.sdm!.teamPipelineSourced = null;
  role.scopeHeader.sdm!.pctRepsAtQuota = null;
  role.scopeHeader.sdm!.quotaPeriods = undefined;
  assert.ok(tips(role, "SALES_DEVELOPMENT_MANAGER").some((f) => f.ruleCode === "SDM_MISSING_TEAM_SCORECARD"), "team listed with no outcome still tips");
  role.scopeHeader.sdm!.quotaPeriods = [sd("a", "Q1", "2026", 96)];
  assert.ok(!tips(role, "SALES_DEVELOPMENT_MANAGER").some((f) => f.ruleCode === "SDM_MISSING_TEAM_SCORECARD"), "a team attainment period is the outcome");
  role.scopeHeader.sdm!.quotaPeriods = [sd("a", "Q1", "2026", 96), sd("b", "Q1", "2026", 99)];
  const f = tips(role, "SALES_DEVELOPMENT_MANAGER").find((x) => x.ruleCode === "SDM_DUPLICATE_QUOTA_PERIOD");
  assert.ok(f && f.severity === "WARNING" && f.matchedSnippet === "Q1 2026" && f.fieldTarget === "scopeHeader.sdm.quotaPeriods", JSON.stringify(f));
  const full = runCommercialGuardrailScan({ roleTrack: "SALES_DEVELOPMENT_MANAGER", workExperience: [role] }, REF);
  assert.ok(full.findings.some((x) => x.ruleCode === "SDM_DUPLICATE_QUOTA_PERIOD"));
});

// ---------------------------------------------------------------------------------------------
// 7. LinkedIn Sync (Tab 5)
// ---------------------------------------------------------------------------------------------

/** No raw $ figure: the only $ allowed in masked copy is a deal-size band such as "$75K–$150K ACV". */
const noRawDollars = (text: string, ctx: string) => {
  const stripped = text.replace(/\$\d+(?:\.\d+)?[KMB]?\s?[–-]\s?\$\d+(?:\.\d+)?[KMB]?/g, "");
  assert.ok(!/\$/.test(stripped), `${ctx}: raw $ in "${text}"`);
};

const syncInput = (resume: ResumeData, maskCurrentRoles = false) => ({
  resume,
  target: null,
  maskCurrentRoles,
  resumeMaskCurrentRoles: false,
  existingLinkedinText: "",
  privateFieldsDiscarded: 0,
});

/** The AE role as the only (current) role, so it is the headline/About primary. */
const aeOnly = (rows: AeFiscalYearAttainment[] = QUARTERS(), keepClub = false): ResumeData => {
  const r = aeResume(rows, { keepClub });
  const role = aeOf(r);
  role.startDate = "04/2026";
  role.endDate = "Present";
  role.isCurrentRole = true;
  role.bullets[0].finalBullet = "Reached 118% of quota by running multi-threaded finance-and-IT evaluations.";
  r.workExperience = [role];
  r.roleTrack = "ACCOUNT_EXECUTIVE";
  return r;
};
const sdmOnly = (rows: QuotaPeriod[] = SDM_ROWS()): ResumeData => {
  const r = sdmResume(rows);
  const role = sdmOf(r);
  role.endDate = "Present";
  role.isCurrentRole = true;
  role.bullets[0].finalBullet = "Reached 118% of team quota by coaching reps through weekly call reviews.";
  r.workExperience = [role];
  r.roleTrack = "SALES_DEVELOPMENT_MANAGER";
  return r;
};

test("AQ-19 LinkedIn (AE): quarters in the buyer-safe highlight, headline states the whole logged range, no $ when masked", async () => {
  for (const mask of [false, true]) {
    const li = await runLinkedInSync(syncInput(aeOnly(), mask), null);
    assert.equal(li.status, "ok", JSON.stringify(li));
    if (li.status !== "ok") return;
    const score = li.experience[0].highlights.find((h) => h.source === "scorecard");
    assert.ok(score, "scorecard highlight present");
    for (const frag of ["Q1 2026: 96%", "Q2 2026: 105%", "Q3 2026: 118%"]) assert.ok(score!.text.includes(frag), `${mask ? "masked" : "plain"} highlight missing ${frag}: ${score!.text}`);
    assert.ok(score!.text.indexOf("Q3 2026") < score!.text.indexOf("Q1 2026"), "newest first");
    const headline = li.headline.text;
    assert.ok(headline.includes("Quota attainment 96%\u2013118% across 3 periods (Q1 2026\u2013Q3 2026)"), headline);
    assert.ok(headline.length <= 220);
    for (const single of ["Q3 2026: 118%", "118% Q3", "Q1 2026: 96%"]) assert.ok(!headline.includes(single), headline);
    if (mask) {
      noRawDollars(score!.text, "highlight");
      noRawDollars(headline, "headline");
      noRawDollars(li.about.text, "about");
      // The LinkedIn side only: the recruiter view deliberately prints the (unmasked) resume beside it.
      const publicCopy = JSON.stringify({ headline: li.headline, about: li.about, experience: li.experience, pinnedSkills: li.pinnedSkills });
      for (const raw of ["$295K", "$250K", "$240K", "262.5"]) assert.ok(!publicCopy.includes(raw), `masked copy leaks ${raw}`);
    }
    assert.ok(!li.parity.generated.checks.some((c) => c.id === "metric_consistency" && c.status === "fail"), JSON.stringify(li.parity.generated));
    assert.ok(!li.parity.generated.checks.some((c) => c.id === "confidentiality_leak" && c.status === "fail"), "no $ leak in generated copy");
  }
  // The headline anchor is $-free even when masking is off (it always uses the masked form).
  const open = await runLinkedInSync(syncInput(aeOnly(), false), null);
  if (open.status === "ok") noRawDollars(open.headline.text, "unmasked headline");
  // One logged quarter is the whole story: no "across N periods" range is invented.
  const one = await runLinkedInSync(syncInput(aeOnly([ae("2026", "Q3", 118)]), true), null);
  assert.equal(one.status, "ok");
  if (one.status === "ok") assert.ok(!/across \d+ periods/.test(one.headline.text), one.headline.text);
  // A club/rank the candidate entered keeps priority exactly as before; it is not a cherry-picked quarter.
  const club = await runLinkedInSync(syncInput(aeOnly(QUARTERS(), true), true), null);
  if (club.status === "ok") assert.ok(club.headline.text.includes("President's Club") && !/across \d+ periods/.test(club.headline.text), club.headline.text);
});

test("AQ-20 LinkedIn (AE): a full-year-only draft keeps its legacy headline anchor", async () => {
  const r = aeOnly([ae("FY25", undefined, 127, 3_100_000, 2_450_000), ae("FY24", undefined, 104)]);
  const li = await runLinkedInSync(syncInput(r, true), null);
  assert.equal(li.status, "ok");
  if (li.status === "ok") {
    assert.ok(!/across \d+ periods/.test(li.headline.text), li.headline.text);
    assert.ok(li.headline.text.includes("Attainment FY25: 127% · FY24: 104%"), li.headline.text);
  }
});

test("AQ-21 LinkedIn (SDM): team attainment periods in the highlight, whole-range headline, $-free when masked", async () => {
  for (const mask of [false, true]) {
    const li = await runLinkedInSync(syncInput(sdmOnly(), mask), null);
    assert.equal(li.status, "ok", JSON.stringify(li));
    if (li.status !== "ok") return;
    const score = li.experience[0].highlights.find((h) => h.source === "scorecard");
    assert.ok(score, "scorecard highlight present");
    for (const frag of ["Q3 2026: 118%", "Q2 2026: 105%", "Q1 2026: 96%", "(Team quota)"]) assert.ok(score!.text.includes(frag), `${mask ? "masked" : "plain"} highlight missing ${frag}: ${score!.text}`);
    const headline = li.headline.text;
    assert.ok(headline.includes("Team quota attainment 96%\u2013118% across 3 periods (Q1 2026\u2013Q3 2026)"), headline);
    assert.ok(!headline.includes("Q3 2026: 118%") && !/\$/.test(headline));
    if (mask) {
      assert.ok(!/\$/.test(score!.text) && !/\$/.test(li.about.text), "no $ in masked SDM copy");
    }
    assert.ok(!li.parity.generated.checks.some((c) => c.id === "confidentiality_leak" && c.status === "fail"));
  }
  const one = await runLinkedInSync(syncInput(sdmOnly([sd("a", "Q3", "2026", 118)]), true), null);
  if (one.status === "ok") assert.ok(!/across \d+ periods/.test(one.headline.text), one.headline.text);
});

// ---------------------------------------------------------------------------------------------
// 8. STAR prep (Tab 6) — private brag book
// ---------------------------------------------------------------------------------------------

const prep = (resume: ResumeData) => runStarInterviewPrep({ resume, target: null, generatedOn: "2026-12-06", privateFieldsDiscarded: 0 }, null);

test("AQ-22 brag book (AE): every logged quarter unmasked in the scorecard; any quarter <100% unlocks the missed-quarter question", async () => {
  const r = aeResume();
  const rows = buildScorecard(r).filter((x) => x.roleId === AE && x.metric === "Quota attainment");
  assert.deepEqual(rows.map((x) => `${x.period} ${x.value}`), ["Q3 2026 118% ($295K closed on a $250K quota)", "Q2 2026 105% ($262.5K closed on a $250K quota)", "Q1 2026 96% ($240K closed on a $250K quota)"]);

  for (const mask of [false, true]) {
    aeOf(r).scopeHeader.confidentialityMode = mask;
    const out = await prep(r);
    assert.equal(out.status, "ok", JSON.stringify(out));
    if (out.status !== "ok") return;
    assert.ok(out.scorecard.some((x) => x.period === "Q1 2026" && x.value.startsWith("96%")), "private book is unmasked, sub-100% quarter included");
    assert.ok(out.scorecard.some((x) => x.period === "Q3 2026" && x.value.includes("$295K")), "masked roles keep $ in the private book");
    const recovery = out.cards.filter((c) => c.question.kind === "missed_target_recovery");
    assert.equal(recovery.length, 1, "exactly one missed-quarter question");
    assert.match(recovery[0].question.text, /quarter when you missed your number/);
    const script = recovery[0].sections.map((s) => s.text).join(" ");
    assert.match(script, /In Q1 2026 I finished at 96% \(\$240K closed on a \$250K quota\), below my number/);
    assert.match(script, /from 96% in Q1 2026 to .*118% in Q3 2026/);
  }
  // No quarter under 100% and no sub-100% year -> no recovery question.
  const clean = await prep(aeResume([ae("2026", "Q2", 105), ae("2026", "Q3", 118)]));
  assert.equal(clean.status, "ok");
  if (clean.status === "ok") assert.ok(!clean.cards.some((c) => c.question.kind === "missed_target_recovery"));
  // A below-100% FULL YEAR keeps the original year wording (legacy fixture).
  const legacy = await prep(fixture());
  assert.equal(legacy.status, "ok");
  if (legacy.status === "ok") {
    const q = legacy.cards.find((c) => c.question.kind === "missed_target_recovery");
    assert.ok(q && /a year you missed your number/.test(q.question.text), JSON.stringify(q?.question));
    assert.match(q!.sections.map((s) => s.text).join(" "), /In FY23 I finished at 91%/);
  }
});

test("AQ-23 brag book (SDM): every team attainment period listed unmasked; a quarter <100% unlocks the team recovery question", async () => {
  const r = sdmResume();
  const rows = buildScorecard(r).filter((x) => x.roleId === SDM && /Team (?:quota attainment|pipeline sourced)/.test(x.metric));
  assert.deepEqual(
    rows.map((x) => `${x.metric}|${x.period}|${x.value}`),
    ["Team quota attainment||112%", "Team quota attainment|Q3 2026|118%", "Team pipeline sourced|Q3 2026|$1.4M", "Team quota attainment|Q2 2026|105%", "Team quota attainment|Q1 2026|96%", "Team pipeline sourced||$4.2M"]
  );
  for (const mask of [false, true]) {
    sdmOf(r).scopeHeader.confidentialityMode = mask;
    const out = await prep(r);
    assert.equal(out.status, "ok", JSON.stringify(out));
    if (out.status !== "ok") return;
    assert.ok(out.scorecard.some((x) => x.value === "$1.4M" && x.period === "Q3 2026"), "per-period team $ stays in the PRIVATE book");
    // The fixture's AE role also keeps a below-100% year (FY23), so scope to the SDM role.
    const recovery = out.cards.filter((c) => c.roleId === SDM && c.question.kind === "missed_target_recovery");
    assert.equal(recovery.length, 1, "exactly one recovery question on the SDM role");
    assert.match(recovery[0].question.text, /quarter when your team missed its number/);
    const script = recovery[0].sections.map((s) => s.text).join(" ");
    assert.match(script, /In Q1 2026 my team finished at 96% of its quota, below its number/);
    assert.match(script, /from 96% in Q1 2026 to .*118% in Q3 2026/);
  }
  const clean = await prep(sdmResume([sd("a", "Q1", "2026", 105), sd("b", "Q2", "2026", 118)]));
  assert.equal(clean.status, "ok");
  if (clean.status === "ok") assert.ok(!clean.cards.some((c) => c.roleId === SDM && c.question.kind === "missed_target_recovery"), "no sub-100% period, no recovery question");
});

test("AQ-24 interviewStarNotes stay private next to the new quarterly rows", async () => {
  const r = aeResume();
  aeOf(r).interviewStarNotes = { situation: "AQ-SECRET-9921", task: "AQ-SECRET", action: "AQ-SECRET", result: "AQ-SECRET", objectionOrFailureLesson: "AQ-SECRET" };
  for (const [label, text] of await exportTexts(r, "notes")) assert.ok(!text.includes("AQ-SECRET"), `${label} leaked STAR notes`);
  const li = await runLinkedInSync(syncInput(r, true), null);
  assert.ok(!JSON.stringify(li).includes("AQ-SECRET"));
});

// ---------------------------------------------------------------------------------------------
// 9. UI source pins (real-browser checks are reported separately in the PR)
// ---------------------------------------------------------------------------------------------

const classBefore = (src: string, marker: string): string => {
  const at = src.indexOf(marker);
  assert.ok(at > 0, `missing ${marker}`);
  const open = src.lastIndexOf("<button", at);
  return /className="([^"]*)"/.exec(src.slice(open, at))![1];
};

test("AQ-25 Tab 1 AE editor: Period select beside Year, `+ Add Year / Quarter`, hint, responsive grid, zero uppercase", () => {
  const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
  assert.ok(!tab1.includes("+ Add Fiscal Year"), "old label gone");
  const cls = classBefore(tab1, "+ Add Year / Quarter\n");
  assert.match(cls, /\bwhitespace-nowrap\b/);
  assert.match(cls, /\bshrink-0\b/);
  assert.ok(tab1.replace(/\s+/g, " ").includes("Under 1 year in this role? Log Q1–Q4 + Year instead of a full fiscal year."));
  // Period dropdown: Full Year (FY), Q1–Q4, H1, H2 — right after the Year input, before Attainment.
  const yearAt = tab1.indexOf("id={`ae-year-${exp.id}-${yrIdx}`}");
  const periodAt = tab1.indexOf("id={`ae-period-${exp.id}-${yrIdx}`}");
  const pctAt = tab1.indexOf('placeholder="Attainment %"');
  assert.ok(yearAt > 0 && periodAt > yearAt && pctAt > periodAt, "Year, Period, Attainment order");
  assert.ok(tab1.includes('<option value="">Full Year (FY)</option>') && tab1.includes("AE_PERIOD_LABELS.filter((p) => p !== \"FY\")"));
  assert.ok(tab1.includes('placeholder="YYYY or FY25"'));
  // Responsive: 2 columns on phones, 5 from sm; every control and the Remove row can shrink or span.
  assert.match(tab1, /data-testid=\{`ae-attainment-row-\$\{exp\.id\}-\$\{yrIdx\}`\}\s*className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-white p-2\.5 sm:grid-cols-5"/);
  const rowSrc = tab1.slice(tab1.indexOf("ae-attainment-row-"), tab1.indexOf("Remove\n", tab1.indexOf("ae-attainment-row-")));
  assert.equal((rowSrc.match(/<(?:input|select)\b/g) ?? []).length, 5, "year, period, attainment, closed, quota");
  assert.equal((rowSrc.match(/className="w-full min-w-0 rounded border border-slate-300 (?:bg-white )?px-2 py-1 text-xs"/g) ?? []).length, 5, "every control shrinks and fills its cell");
  assert.match(rowSrc, /sm:col-span-5/);
  const remove = tab1.slice(tab1.lastIndexOf("<button", tab1.indexOf("Remove\n", tab1.indexOf("ae-attainment-row-"))), tab1.indexOf("Remove\n", tab1.indexOf("ae-attainment-row-")));
  assert.match(remove, /whitespace-nowrap/);
  assert.ok(!/\buppercase\b|\bnormal-case\b/.test(tab1), "no uppercase chrome in Tab 1");
  // Full Year stores no period, so legacy rows stay byte-identical.
  assert.ok(tab1.includes("const { periodLabel: _unused, ...rest } = rows[yrIdx];"));
  // Prior invariants.
  for (const id of ["sdr-attainment-input-", "role-start-", "role-end-", "role-title-", "role-company-", "dates-confirm-"]) assert.ok(tab1.includes(id), `Jump-to-Fix id ${id}`);
  assert.ok(read("src/components/editor/CommercialGuardrailPanel.tsx").includes("+ Add Blank Year / Quarter Row"));
});

test("AQ-26 Tab 1 SDM editor: `+ Add Quota Period`, hint, five shrinkable columns, no uppercase", () => {
  const comp = read("src/components/editor/SdmQuotaPeriods.tsx");
  const fields = read("src/components/editor/NewTrackScorecardFields.tsx");
  assert.ok(fields.includes("<SdmQuotaPeriods") && fields.includes('track === "SALES_DEVELOPMENT_MANAGER"'));
  const cls = classBefore(comp, "+ Add Quota Period\n");
  assert.match(cls, /\bwhitespace-nowrap\b/);
  assert.match(cls, /\bshrink-0\b/);
  assert.match(comp, /className="grid grid-cols-2 items-end gap-2[^"]*sm:grid-cols-5"/);
  const grid = comp.slice(comp.indexOf("data-testid={`sdm-quota-period-row-"), comp.indexOf("Remove\n"));
  const children = grid.match(/<(?:label|div) className="[^"]*"/g) ?? [];
  assert.equal(children.length, 5, "period, year, attainment, pipeline, remove");
  for (const c of children) assert.match(c, /\bmin-w-0\b/, c);
  for (const label of ["Period Label", "Year", "Team Attainment (%)", "Team Pipeline ($)"]) assert.ok(comp.includes(label), label);
  assert.ok(comp.includes('placeholder="YYYY"') && comp.includes('<option value="">Select period</option>'), "nothing pre-selected");
  assert.ok(comp.replace(/\s+/g, " ").includes("Under 1 year in this role, or showing the team ramp quarter over quarter? Log Q1–Q4"));
  assert.ok(!/\buppercase\b|\bnormal-case\b/.test(comp + fields), "no uppercase chrome");
  assert.ok(comp.includes("emptySdmScope()"), "a new SDM scorecard starts from the all-null empty scope");
  assert.doesNotMatch(comp + read("src/lib/resume/aePeriods.ts"), /constructor\s*\(\s*(?:public|private|protected|readonly)\b/);
});

test("AQ-27 toolchain pins and single-source modules are untouched", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies.zod, /^\^3\./);
  assert.match(pkg.devDependencies.typescript, /^\^6\./);
  assert.equal(pkg.scripts.test, "node --test tests/*.test.ts");
  const schema = read("src/lib/schema/resumeSchema.ts");
  assert.ok(schema.includes("errorMap"), "zod v3 errorMap still used");
  assert.ok(schema.includes('"ClassicExecutive"') && schema.includes('"ModernTech"') && schema.includes('"CorporateStandard"') && schema.includes('"HybridPivot"'));
  for (const f of ["src/lib/export/resumeBlocks.ts", "src/components/templates/common.tsx"]) assert.ok(read(f).includes("buildScopeHeader"), f);
  // The header still lives in ONE formatter; the new AE helpers only order, key and label rows.
  assert.ok(!/Scope: |Attainment: /.test(read("src/lib/resume/aePeriods.ts")));
  assert.ok(read("src/lib/resume/scopeHeader.ts").includes('from "./aePeriods.ts"'));
  assert.ok(read("src/lib/export/preflight.ts").includes("export function preflightResume"));
  assert.ok(read("src/lib/resume/moneyFigures.ts").includes("export function findMaskLeakFigures"));
  // aePeriods reads schema TYPES only (the schema imports the header formatter).
  assert.match(read("src/lib/resume/aePeriods.ts"), /import type \{ AeFiscalYearAttainment \} from "\.\.\/schema\/resumeSchema";/);
});
