// PR #10: Monthly quota cadence + multi-period SDR/BDR quota history + past-role "+ Add Role" default.
// Every layer reads the same atomic (year, periodLabel, attainmentPct, pipelineSourced) rows:
// schema -> buildScopeHeader (single formatter) -> real .docx/.pdf bytes -> Gate 1 -> guardrails ->
// LinkedIn Sync -> STAR prep. Extraction checks re-read the produced files (mammoth + pdf-parse).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  QUOTA_PERIOD_PRESETS,
  QuotaPeriodSchema,
  ResumeDataSchema,
  SdrScopeFieldsSchema,
  createEmptyWorkExperience,
  type QuotaPeriod,
  type ResumeBullet,
  type ResumeData,
} from "../src/lib/schema/resumeSchema.ts";
import { asUserProfile, makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { findMaskLeakFigures } from "../src/lib/resume/moneyFigures.ts";
import {
  belowQuotaPeriods,
  findDuplicateQuotaPeriods,
  periodOrder,
  quotaPeriodsOf,
  sortQuotaPeriods,
} from "../src/lib/resume/quotaPeriods.ts";
import { addRoleToResume, createAddedRole } from "../src/lib/resume/newRole.ts";
import { isCurrentRole } from "../src/lib/resume/mask.ts";
import { preflightResume } from "../src/lib/export/preflight.ts";
import { runCommercialGuardrailScan, scanWorkExperienceFastPass } from "../src/lib/guardrails/commercialScanner.ts";
import { choicesForWin, verifyClaim } from "../src/lib/tailor/evidence.ts";
import { honestGaps } from "../src/lib/tailor/gaps.ts";
import { projectForTailoring } from "../src/lib/tailor/contract.ts";
import { runLinkedInSync } from "../src/lib/linkedin/service.ts";
import { runStarInterviewPrep } from "../src/lib/interview/service.ts";
import { buildScorecard } from "../src/lib/interview/scorecard.ts";
import { bytesOf, docxText, norm, pdfText, popplerText, postExport } from "./helpers.ts";

const SDR = "exp-sdr";
const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const row = (id: string, periodLabel: string, year: string, attainmentPct: number | null, pipelineSourced: number | null = null): QuotaPeriod =>
  ({ id, periodLabel, year, attainmentPct, pipelineSourced });

/** Q1–Q4 2025 plus a below-quota Q1 2026, a $ per-period pipeline on Q3 2025, and a Monthly quota. */
const PERIODS = (): QuotaPeriod[] => [
  row("p-q1-25", "Q1", "2025", 105),
  row("p-q3-25", "Q3", "2025", 134, 1_400_000),
  row("p-q2-25", "Q2", "2025", 112),
  row("p-q4-25", "Q4", "2025", 128),
  row("p-q1-26", "Q1", "2026", 97),
];

const fixture = (): ResumeData => {
  const r = asUserProfile(makeSampleResume());
  for (const role of r.workExperience) role.bullets.forEach((b, i) => { b.id = `b${i}`; });
  return r;
};

/** SDR role: Monthly quota + multi-period rows, legacy single-period fields cleared, masks off. */
const periodResume = (opts: { periods?: QuotaPeriod[]; cadence?: "MONTHLY" | "QUARTERLY" | "ANNUAL"; keepLegacy?: boolean } = {}): ResumeData => {
  const r = fixture();
  const sdr = r.workExperience.find((e) => e.id === SDR)!.scopeHeader.sdr;
  sdr.attainmentCadence = opts.cadence ?? "MONTHLY";
  sdr.quotaPeriods = opts.periods ?? PERIODS();
  if (!opts.keepLegacy) {
    sdr.sqoOrMeetingAttainmentPct = null;
    sdr.attainmentPeriodLabel = "";
  }
  return ResumeDataSchema.parse(r);
};
const sdrOf = (r: ResumeData) => r.workExperience.find((e) => e.id === SDR)!;
const header = (r: ResumeData, mask?: boolean) => buildScopeHeader(sdrOf(r).scopeHeader, "SDR_BDR", { mask });

// ---------------------------------------------------------------------------------------------
// 1. Schema: Monthly cadence, optional quotaPeriods, validation, legacy compatibility
// ---------------------------------------------------------------------------------------------

test("MP-1 Monthly joins Quarterly/Annual; quotaPeriods is optional with NO default; legacy drafts parse byte-identical", () => {
  assert.equal(SdrScopeFieldsSchema.parse({ attainmentCadence: "MONTHLY" }).attainmentCadence, "MONTHLY");
  for (const c of ["QUARTERLY", "ANNUAL"]) assert.equal(SdrScopeFieldsSchema.parse({ attainmentCadence: c }).attainmentCadence, c);
  assert.equal(SdrScopeFieldsSchema.safeParse({ attainmentCadence: "WEEKLY" }).success, false);
  assert.equal(SdrScopeFieldsSchema.parse({}).attainmentCadence, "QUARTERLY", "default cadence is not mutated");

  // Absent stays absent: legacy single-period drafts and the blank factory never gain a field.
  const legacyDraft = { attainmentCadence: "QUARTERLY", attainmentPeriodLabel: "Q3", quotaMetric: "SQO", pipelineWindowLabel: "Annual", sqoOrMeetingAttainmentPct: 134, pipelineSourcedUsd: 4200000, outboundMotionTags: [] };
  const parsed = SdrScopeFieldsSchema.parse(legacyDraft);
  assert.deepEqual(parsed, legacyDraft);
  assert.equal("quotaPeriods" in parsed, false);
  assert.equal("quotaPeriods" in createEmptyWorkExperience("x").scopeHeader.sdr, false);
  const sample = ResumeDataSchema.parse(fixture());
  for (const e of sample.workExperience) assert.equal("quotaPeriods" in e.scopeHeader.sdr, false, e.id);
  // Round trip through JSON (a saved localStorage draft) is identical.
  assert.deepEqual(ResumeDataSchema.parse(JSON.parse(JSON.stringify(sample))), sample);
});

test("MP-2 QuotaPeriod validation: year 1990–2035, preset or custom label <= 12 chars, optional numbers", () => {
  const ok = QuotaPeriodSchema.parse({ id: "a", year: 2025, periodLabel: "q3" });
  assert.deepEqual(ok, { id: "a", year: "2025", periodLabel: "Q3", attainmentPct: null, pipelineSourced: null }, "number year -> string, label canonicalised, numbers default null");
  for (const label of QUOTA_PERIOD_PRESETS) assert.equal(QuotaPeriodSchema.safeParse({ id: "a", year: "2025", periodLabel: label }).success, true, label);
  assert.equal(QUOTA_PERIOD_PRESETS.length, 19);
  assert.equal(QuotaPeriodSchema.parse({ id: "a", year: "1990", periodLabel: "Ramp" }).year, "1990");
  assert.equal(QuotaPeriodSchema.parse({ id: "a", year: "2035", periodLabel: "Ramp" }).year, "2035");
  for (const year of ["1989", "2036", "25", "20255", "FY25", "", "2025.5"]) assert.equal(QuotaPeriodSchema.safeParse({ id: "a", year, periodLabel: "Q1" }).success, false, `year ${year}`);
  assert.equal(QuotaPeriodSchema.parse({ id: "a", year: "2025", periodLabel: "Ramp Q1-Q2" }).periodLabel, "Ramp Q1-Q2");
  for (const periodLabel of ["", "   ", "A very long custom label", "$1.4M", "<b>Q1</b>", "2025"]) assert.equal(QuotaPeriodSchema.safeParse({ id: "a", year: "2025", periodLabel }).success, false, `label ${periodLabel}`);
  assert.equal(QuotaPeriodSchema.safeParse({ id: "", year: "2025", periodLabel: "Q1" }).success, false);
  assert.equal(QuotaPeriodSchema.safeParse({ id: "a", year: "2025", periodLabel: "Q1", attainmentPct: -1 }).success, false);
  assert.equal(QuotaPeriodSchema.safeParse({ id: "a", year: "2025", periodLabel: "Q1", pipelineSourced: -5 }).success, false);
});

test("MP-3 chronological sort: year desc, then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1 and Dec -> Jan; custom last", () => {
  const sorted = sortQuotaPeriods(PERIODS()).map((p) => `${p.periodLabel} ${p.year}`);
  assert.deepEqual(sorted, ["Q1 2026", "Q4 2025", "Q3 2025", "Q2 2025", "Q1 2025"], "Q1 2026 ahead of Q4 2025");

  const labels = ["Q1", "Q2", "H1", "Q3", "Q4", "H2", "FY"].map((l, i) => row(`r${i}`, l, "2025", 100));
  assert.deepEqual(sortQuotaPeriods(labels).map((p) => p.periodLabel), ["FY", "H2", "Q4", "Q3", "H1", "Q2", "Q1"]);
  const months = [...QUOTA_PERIOD_PRESETS.filter((l) => !/^(?:Q[1-4]|H[12]|FY)$/.test(l))].reverse().map((l, i) => row(`m${i}`, l, "2025", 100));
  assert.deepEqual(
    sortQuotaPeriods(months).map((p) => p.periodLabel),
    ["Dec", "Nov", "Oct", "Sep", "Aug", "Jul", "Jun", "May", "Apr", "Mar", "Feb", "Jan"]
  );
  const mixed = sortQuotaPeriods([row("a", "Ramp", "2025", 90), row("b", "Jan", "2025", 90), row("c", "Dec", "2024", 90), row("d", "Q1", "2025", 90)]);
  assert.deepEqual(mixed.map((p) => `${p.periodLabel} ${p.year}`), ["Q1 2025", "Jan 2025", "Ramp 2025", "Dec 2024"]);
  assert.ok(periodOrder("FY") > periodOrder("H2") && periodOrder("H2") > periodOrder("Q4") && periodOrder("Q4") > periodOrder("Q3"));
  assert.ok(periodOrder("Q3") > periodOrder("H1") && periodOrder("H1") > periodOrder("Q2") && periodOrder("Q2") > periodOrder("Q1"));
  assert.equal(periodOrder("Ramp"), -1);
  // The input array is never mutated.
  const input = PERIODS();
  sortQuotaPeriods(input);
  assert.deepEqual(input.map((p) => p.id), PERIODS().map((p) => p.id));
});

// ---------------------------------------------------------------------------------------------
// 2. buildScopeHeader: the single formatter
// ---------------------------------------------------------------------------------------------

test("MP-4 header (unmasked): newest first, Monthly quota cadence kept separate from period labels, per-period $ inline", () => {
  const h = header(periodResume());
  assert.equal(
    h.text,
    "Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: Q1 2026: 97% · Q4 2025: 128% · Q3 2025: 134% ($1.4M pipeline) · Q2 2025: 112% · Q1 2025: 105% (Monthly quota, SQO) · $4.2M Annual Qualified Pipeline Sourced"
  );
  assert.deepEqual(h.segments.map((s) => s.label), ["Scope", "Attainment"]);
  assert.equal(h.lines.length, 1);
  assert.ok(h.text.includes("Monthly quota"));
  // Cadence != label: a Quarterly and an Annual quota report the same Q1–Q4 labels.
  for (const [cadence, word] of [["QUARTERLY", "Quarterly quota"], ["ANNUAL", "Annual quota"]] as const) {
    const t = header(periodResume({ cadence })).text;
    assert.ok(t.includes(word) && !t.includes("Monthly"), t);
    assert.ok(t.includes("Q3 2025: 134%"));
  }
  // Half-year, full-year and month labels with a year all work under a Monthly cadence.
  const mixed = periodResume({ periods: [row("a", "FY", "2025", 118), row("b", "H2", "2025", 121), row("c", "Dec", "2025", 140), row("d", "Jan", "2025", 99)] });
  assert.ok(header(mixed).text.includes("FY 2025: 118% · H2 2025: 121% · Dec 2025: 140% · Jan 2025: 99% (Monthly quota, SQO)"));
  // Header stays one plain paragraph: no icons, boxes or tables.
  assert.doesNotMatch(h.text, /[\u2022\u25a0\u2605|]{2}|<|\t|\n/);
});

test("MP-5 legacy single-period header is unchanged, and Monthly works on the legacy fields", () => {
  const r = fixture();
  assert.equal(
    buildScopeHeader(sdrOf(r).scopeHeader, "SDR_BDR").text,
    "Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: 134% Q3 SQO Quota · $4.2M Annual Qualified Pipeline Sourced"
  );
  sdrOf(r).scopeHeader.sdr.attainmentPeriodLabel = "";
  sdrOf(r).scopeHeader.sdr.attainmentCadence = "MONTHLY";
  assert.ok(buildScopeHeader(sdrOf(r).scopeHeader, "SDR_BDR").text.includes("134% Monthly SQO Quota"));
  sdrOf(r).scopeHeader.sdr.attainmentCadence = "ANNUAL";
  assert.ok(buildScopeHeader(sdrOf(r).scopeHeader, "SDR_BDR").text.includes("134% Annual SQO Quota"));
  // quotaPeriods: [] behaves exactly like absent.
  sdrOf(r).scopeHeader.sdr.quotaPeriods = [];
  assert.ok(buildScopeHeader(sdrOf(r).scopeHeader, "SDR_BDR").text.includes("134% Annual SQO Quota"));
  const history = quotaPeriodsOf(sdrOf(r).scopeHeader.sdr);
  assert.equal(history.source, "legacy");
  assert.equal(history.legacy?.attainmentPct, 134);
});

test("MP-6 masked header: ZERO per-period or role-level $, cadence, years, labels, % and sub-100% all kept", () => {
  const r = periodResume();
  const h = header(r, true);
  assert.equal(
    h.text,
    "Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: Q1 2026: 97% · Q4 2025: 128% · Q3 2025: 134% · Q2 2025: 112% · Q1 2025: 105% (Monthly quota, SQO)"
  );
  assert.deepEqual(findMaskLeakFigures(h.text), []);
  assert.doesNotMatch(h.text, /\$|1\.4M|4\.2M|1,400,000|4,200,000|Pipeline/);
  for (const keep of ["Monthly quota", "2025", "2026", "Q1", "Q2", "Q3", "Q4", "97%", "105%", "112%", "128%", "134%"]) assert.ok(h.text.includes(keep), keep);
  assert.ok(h.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN" && /per-period pipeline/.test(w.message)));
  assert.ok(h.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN" && /pipeline sourced \(\$\)/.test(w.message)));
  // Per-role flag drives the same result through confidentialityMode.
  sdrOf(r).scopeHeader.confidentialityMode = true;
  assert.equal(buildScopeHeader(sdrOf(r).scopeHeader, "SDR_BDR").text, h.text);

  // A period that only carries a $ has nothing to show when masked.
  const only = periodResume({ periods: [row("a", "Q1", "2025", null, 900_000), row("b", "Q2", "2025", 101)] });
  const t = header(only, true).text;
  assert.ok(!t.includes("Q1 2025") && t.includes("Q2 2025: 101%"), t);
  // Fail closed on a custom label that smuggles a figure (cannot pass the schema, can be hand-built).
  const sneaky = structuredClone(r);
  sdrOf(sneaky).scopeHeader.sdr.quotaPeriods = [row("a", "$1.4M", "2025", 120), row("b", "Q2", "2025", 110)];
  const sh = buildScopeHeader(sdrOf(sneaky).scopeHeader, "SDR_BDR", { mask: true });
  assert.doesNotMatch(sh.text, /\$1\.4M/);
  assert.ok(sh.text.includes("Q2 2025: 110%"));
});

test("MP-7 duplicates, half-typed rows and a shadowed legacy figure each raise a clear warning; nothing is dropped silently", () => {
  const dupes = periodResume({ periods: [row("a", "Q1", "2025", 105), row("b", "q1", "2025", 111), row("c", "Q1", "2026", 99)] });
  const h = header(dupes);
  const w = h.warnings.find((x) => x.code === "QUOTA_PERIOD_DUPLICATE");
  assert.ok(w && w.severity === "warn" && /Q1 2025 is listed 2 times/.test(w.message), JSON.stringify(h.warnings));
  assert.equal(findDuplicateQuotaPeriods(sdrOf(dupes).scopeHeader.sdr.quotaPeriods!).length, 1);
  // Same label, different year (or different label, same year) is NOT a duplicate.
  assert.equal(findDuplicateQuotaPeriods([row("a", "Q1", "2025", 1), row("b", "Q1", "2026", 1), row("c", "Q2", "2025", 1)]).length, 0);
  assert.ok(h.text.includes("Q1 2025: 105%") && h.text.includes("Q1 2025: 111%"), "both rows are still shown, never silently merged");

  const incomplete = structuredClone(periodResume());
  sdrOf(incomplete).scopeHeader.sdr.quotaPeriods!.push(row("half", "", "20", 150));
  const ih = header(incomplete);
  assert.ok(ih.warnings.some((x) => x.code === "QUOTA_PERIOD_INCOMPLETE"));
  assert.ok(!ih.text.includes("150%"), "a row with no valid year/period never reaches the header");
  assert.equal(quotaPeriodsOf(sdrOf(incomplete).scopeHeader.sdr).incomplete.length, 1);

  const shadow = periodResume({ keepLegacy: true });
  const sh = header(shadow);
  assert.ok(sh.warnings.some((x) => x.code === "QUOTA_LEGACY_NOT_SHOWN"));
  assert.equal(sdrOf(shadow).scopeHeader.sdr.sqoOrMeetingAttainmentPct, 134, "the legacy figure is preserved in the data");
});

test("MP-8 sub-100% periods are preserved honestly: never dropped, rounded up or masked into a bigger claim", () => {
  const r = periodResume({ periods: [row("a", "Q1", "2025", 97.4), row("b", "Q2", "2025", 0), row("c", "Q3", "2025", 99.9)] });
  for (const mask of [false, true]) {
    const t = header(r, mask).text;
    assert.ok(t.includes("Q1 2025: 97.4%") && t.includes("Q2 2025: 0%") && t.includes("Q3 2025: 99.9%"), t);
  }
  assert.deepEqual(belowQuotaPeriods(sdrOf(r).scopeHeader.sdr).map((p) => p.periodLabel), ["Q3", "Q2", "Q1"].filter(Boolean));
});

// ---------------------------------------------------------------------------------------------
// 3. Real .docx / .pdf bytes
// ---------------------------------------------------------------------------------------------

const maskSafe = (r: ResumeData): ResumeData => {
  const c = structuredClone(r);
  // The sample SDR bullet shows a raw $ amount; a masked role needs a percentage-only line.
  sdrOf(c).bullets[0].finalBullet = "Reached 134% of SQO quota by sequencing finance-trigger outreach with Outreach and Gong.";
  return c;
};

test("MP-9 real .docx and .pdf (all four templates): Monthly quota + every period, in order, $ only when unmasked", async () => {
  for (const templateId of ["ClassicExecutive", "ModernTech", "CorporateStandard", "HybridPivot"] as const) {
    const plain = periodResume();
    plain.templateSettings.templateId = templateId;
    const masked = maskSafe(periodResume());
    masked.templateSettings.templateId = templateId;
    sdrOf(masked).scopeHeader.confidentialityMode = true;

    for (const [name, resume, isMasked] of [["plain", plain, false], ["masked", masked, true]] as const) {
      const d = await postExport("docx", { resume });
      const p = await postExport("pdf", { resume });
      assert.equal(d.status, 200, `${templateId} ${name} docx ${await d.clone().text()}`);
      assert.equal(p.status, 200, `${templateId} ${name} pdf`);
      const dBytes = await bytesOf(d);
      const pBytes = await bytesOf(p);
      const texts: Array<[string, string]> = [["docx", norm(await docxText(dBytes))], ["pdf-parse", norm(await pdfText(pBytes))]];
      const poppler = popplerText(pBytes);
      if (poppler) texts.push(["poppler", norm(poppler)]);
      for (const [label, text] of texts) {
        const ctx = `${templateId} ${name} ${label}`;
        // newest first, in this order
        const order = ["Q1 2026: 97%", "Q4 2025: 128%", "Q3 2025: 134%", "Q2 2025: 112%", "Q1 2025: 105%", "(Monthly quota"];
        let at = -1;
        for (const frag of order) {
          const i = text.indexOf(frag, at + 1);
          assert.ok(i > at, `${ctx}: "${frag}" missing or out of order in: ${text.slice(0, 600)}`);
          at = i;
        }
        assert.ok(text.includes("97%"), `${ctx}: sub-100% kept`);
        if (isMasked) {
          assert.ok(!text.includes("$1.4M") && !text.includes("1.4M pipeline") && !text.includes("Qualified Pipeline Sourced"), `${ctx}: masked SDR role leaks $`);
          assert.ok(!/\$4\.2M/.test(text.slice(text.indexOf("Ledgerline"))), `${ctx}: role-level pipeline $ leaked`);
        } else {
          assert.ok(text.includes("Q3 2025: 134% ($1.4M pipeline)"), `${ctx}: per-period $ shown when unmasked`);
          assert.ok(text.includes("$4.2M Annual Qualified Pipeline Sourced"), ctx);
        }
      }
    }
  }
});

test("MP-10 Monthly legacy draft still exports through the real handler (no quotaPeriods anywhere)", async () => {
  const r = fixture();
  sdrOf(r).scopeHeader.sdr.attainmentCadence = "MONTHLY";
  sdrOf(r).scopeHeader.sdr.attainmentPeriodLabel = "";
  const res = await postExport("docx", { resume: r });
  assert.equal(res.status, 200);
  assert.ok(norm(await docxText(await bytesOf(res))).includes("134% Monthly SQO Quota"));
});

// ---------------------------------------------------------------------------------------------
// 4. Gate 1: atomic period binding
// ---------------------------------------------------------------------------------------------

type Win = NonNullable<ResumeBullet["confirmedWin"]>;
const win = (outcome: string, coreKpi: string, extra: Partial<Win> = {}): Win => ({ outcome, coreKpi, action: "standardizing handoffs", tools: [], category: "outcome", ...extra });
const tryWin = (r: ResumeData, w: Win, mask = false) => {
  sdrOf(r).bullets[0].confirmedWin = w;
  return choicesForWin(r, SDR, "b0", mask);
};
const yes = (r: ResumeData, w: Win, mask = false) => {
  const cs = tryWin(r, w, mask);
  assert.ok(cs.length, `Withheld ${JSON.stringify(w)}`);
  for (const c of cs) assert.deepEqual(verifyClaim(r, SDR, "b0", mask, c.text, c.framework), c);
  return cs;
};
const no = (r: ResumeData, w: Win, mask = false) => assert.deepEqual(tryWin(r, w, mask), [], `Admitted ${JSON.stringify(w)}`);

test("MP-11 Gate 1 binds each (year, period, attainment, pipeline) as one atom: Q3 2025's 134% can never be Q1 2025, 2024 or period-less", () => {
  const r = periodResume();
  // Each row verifies only with its own period and year.
  for (const [p, n] of [["Q1 2025", 105], ["Q2 2025", 112], ["Q3 2025", 134], ["Q4 2025", 128], ["Q1 2026", 97]] as const) {
    const c = yes(r, win(`Reached ${n}% of SQO quota in ${p}`, `${n}%`))[0];
    assert.ok(c.text.includes(`${n}% of SQO quota in ${p}`), c.text);
  }
  // Swaps: wrong period, wrong year, wrong employer-style number, no period.
  for (const [outcome, kpi] of [
    ["Reached 134% of SQO quota in Q1 2025", "134%"],
    ["Reached 134% of SQO quota in Q4 2025", "134%"],
    ["Reached 134% of SQO quota in Q3 2024", "134%"],
    ["Reached 134% of SQO quota in Q3 2026", "134%"],
    ["Reached 105% of SQO quota in Q3 2025", "105%"],
    ["Reached 128% of SQO quota in Q1 2026", "128%"],
    ["Reached 97% of SQO quota in Q1 2025", "97%"],
    ["Reached 134% of SQO quota in 2025", "134%"],
    ["Reached 134% of SQO quota in Q3", "134%"],
    ["Reached 134% of SQO quota", "134%"],
    ["Reached 134% of SQO quota in FY25", "134%"],
    ["Reached 134% of SQO quota in Q3 2025 and 105% in Q1 2025", "134%"],
    ["Reached 105% of SQO quota in Q1 2025 and 134% of SQO quota in Q3 2025", "105%"],
    ["Raised SQO quota attainment from 105% in Q1 2025 to 134% in Q3 2025", "134%"],
    ["Reached 120% of SQO quota in Q3 2025", "120%"],
    ["Reached 134% of Meeting quota in Q3 2025", "134%"],
  ] as const) no(r, win(outcome, kpi));
  // A multi-year role that went from 128% (2025) to 97% (2026) is stated honestly, per period.
  yes(r, win("Reached 97% of SQO quota in Q1 2026", "97%"));
});

test("MP-12 Gate 1: per-period pipeline binds to its own period, blocks under a mask, and a masked claim of a $ period is withheld", () => {
  const r = periodResume();
  yes(r, win("Sourced $1.4M in qualified pipeline in Q3 2025", "$1.4M"));
  yes(r, win("Reached 134% of SQO quota in Q3 2025", "134%"));
  for (const [outcome, kpi] of [
    ["Sourced $1.4M in qualified pipeline in Q1 2025", "$1.4M"],
    ["Sourced $1.4M in qualified pipeline in Q3 2024", "$1.4M"],
    ["Sourced $1.4M in qualified pipeline", "$1.4M"],
    ["Sourced $1,400,000 in qualified pipeline in Q4 2025", "$1,400,000"],
    ["Sourced $4.2M in qualified pipeline in Q3 2025", "$4.2M"],
    ["Sourced $1.4M in qualified pipeline in Q3 2025 and reached 105% of SQO quota in Q1 2025", "$1.4M"],
  ] as const) no(r, win(outcome, kpi));
  // Masked (per-role flag): dollar claims never produce a choice; percentage claims still do.
  sdrOf(r).scopeHeader.confidentialityMode = true;
  no(r, win("Sourced $1.4M in qualified pipeline in Q3 2025", "$1.4M"), true);
  assert.ok(tryWin(r, win("Reached 134% of SQO quota in Q3 2025", "134%"), true).length > 0);
  sdrOf(r).scopeHeader.confidentialityMode = false;
  // Editing a row after verification invalidates a previously valid claim (fresh checks required).
  const claim = yes(r, win("Reached 134% of SQO quota in Q3 2025", "134%"))[0];
  sdrOf(r).scopeHeader.sdr.quotaPeriods!.find((p) => p.id === "p-q3-25")!.attainmentPct = 132;
  assert.equal(verifyClaim(r, SDR, "b0", false, claim.text, claim.framework), null);
});

test("MP-13 Gate 1: Monthly cadence is not a period label — 'monthly quota' only when Monthly, 'quarterly quota' never under Monthly", () => {
  const monthly = periodResume();
  yes(monthly, win("Reached 134% of monthly quota in Q3 2025", "134%"));
  no(monthly, win("Reached 134% of quarterly quota in Q3 2025", "134%"));
  no(monthly, win("Reached 134% of annual quota in Q3 2025", "134%"));
  const quarterly = periodResume({ cadence: "QUARTERLY" });
  no(quarterly, win("Reached 134% of monthly quota in Q3 2025", "134%"));
  yes(quarterly, win("Reached 134% of SQO quota in Q3 2025", "134%"));
  // The period label stays free of the cadence: a month label under a Monthly quota verifies as written.
  const months = periodResume({ periods: [row("a", "Dec", "2025", 142), row("b", "H2", "2025", 120)] });
  yes(months, win("Reached 142% of monthly quota in Dec 2025", "142%"));
  no(months, win("Reached 142% of monthly quota in Q4 2025", "142%"));
  yes(months, win("Reached 120% of SQO quota in H2 2025", "120%"));
});

test("MP-14 Gate 1: duplicate (year, period) rows, half-typed rows and other roles' figures never verify", () => {
  const dup = periodResume({ periods: [row("a", "Q1", "2025", 105), row("b", "Q1", "2025", 111), row("c", "Q2", "2025", 112)] });
  no(dup, win("Reached 105% of SQO quota in Q1 2025", "105%"));
  no(dup, win("Reached 111% of SQO quota in Q1 2025", "111%"));
  yes(dup, win("Reached 112% of SQO quota in Q2 2025", "112%"));
  const half = periodResume({ periods: [row("b", "Q2", "2025", 112)] });
  sdrOf(half).scopeHeader.sdr.quotaPeriods!.unshift(row("a", "Q1", "", 130)); // half-typed editor state (not schema-valid)
  no(half, win("Reached 130% of SQO quota in Q1", "130%"));
  no(half, win("Reached 130% of SQO quota in Q1 2025", "130%"));
  // Cross-role: the AE role's FY25 127% and the CS role's NRR cannot be claimed on the SDR role.
  const r = periodResume();
  no(r, win("Reached 127% of FY25 quota", "127%"));
  no(r, win("Sustained 112% NRR and 94% GRR across 45 accounts", "112% NRR"));
  // ...and an SDR period number cannot be claimed on the AE role.
  r.workExperience[0].bullets[0].confirmedWin = win("Reached 134% of SQO quota in Q3 2025", "134%");
  assert.deepEqual(choicesForWin(r, "exp-ae", "b0", false), []);
});

test("MP-15 legacy single-period Gate 1 behaviour is unchanged when quotaPeriods is absent", () => {
  const r = fixture();
  yes(r, win("Reached 134% of Q3 SQO quota", "134% of Q3 SQO quota"));
  no(r, win("Reached 134% of Q2 SQO quota", "134%"));
  no(r, win("Reached 134% of SQO quota in Q3 2025", "134%"));
  // Even with period rows added, the legacy atom stays exactly as bound (Q3, not "Q3 2025").
  const both = periodResume({ keepLegacy: true });
  yes(both, win("Reached 134% of Q3 SQO quota", "134% of Q3 SQO quota"));
  yes(both, win("Reached 134% of SQO quota in Q3 2025", "134%"));
});

test("MP-16 honest gaps see logged periods as quota proof; Gate 1 never writes a period into another bullet", () => {
  const r = periodResume();
  const jd = [{ term: "SQO", acronym: "", tier: 1 as const }, { term: "quota attainment", acronym: "", tier: 1 as const }, { term: "qualified pipeline sourced", acronym: "", tier: 2 as const }];
  assert.deepEqual(honestGaps(r, jd, [], []), [], "period rows prove SQO quota attainment and sourced pipeline");
  const noPeriods = periodResume({ periods: [row("a", "Q1", "2025", null, null)] });
  sdrOf(noPeriods).scopeHeader.sdr.pipelineSourcedUsd = null;
  sdrOf(noPeriods).scopeHeader.sdr.sqoOrMeetingAttainmentPct = null;
  assert.deepEqual(honestGaps(noPeriods, jd, [], []).sort(), ["SQO", "qualified pipeline sourced"].sort(), "an empty SDR row proves nothing (the AE role's own quota attainment still counts resume-wide)");
});

// ---------------------------------------------------------------------------------------------
// 5. Commercial guardrail scanner
// ---------------------------------------------------------------------------------------------

test("MP-17 scanner: period rows are valid attainment proof; a lone period on a multi-year role gets a gentle tip; duplicates warn", () => {
  const one = periodResume({ periods: [row("a", "Q3", "2025", 134)] });
  const sdrRole = sdrOf(one);
  sdrRole.startDate = "06/2022";
  sdrRole.endDate = "07/2025";
  const tips = scanWorkExperienceFastPass(sdrRole, "SDR_BDR", { month: 12, year: 2026 });
  const tip = tips.find((f) => f.ruleCode === "SDR_SINGLE_QUOTA_PERIOD_ON_MULTI_YEAR_ROLE");
  assert.ok(tip && tip.severity === "CREDIBILITY_TIP" && tip.matchedSnippet === "Q3 2025", JSON.stringify(tips));
  assert.match(tip!.message, /Keep Cadence on Monthly and log Q1–Q4/);

  const many = periodResume();
  sdrOf(many).startDate = "06/2022";
  sdrOf(many).endDate = "07/2025";
  assert.ok(!scanWorkExperienceFastPass(sdrOf(many), "SDR_BDR", { month: 12, year: 2026 }).some((f) => f.ruleCode === "SDR_SINGLE_QUOTA_PERIOD_ON_MULTI_YEAR_ROLE"));
  // A short role never gets the tip.
  const short = structuredClone(one);
  sdrOf(short).startDate = "01/2025";
  sdrOf(short).endDate = "07/2025";
  assert.ok(!scanWorkExperienceFastPass(sdrOf(short), "SDR_BDR", { month: 12, year: 2026 }).some((f) => f.ruleCode === "SDR_SINGLE_QUOTA_PERIOD_ON_MULTI_YEAR_ROLE"));

  // "Stack listed without an outcome" is satisfied by period rows, and still fires with nothing.
  const stackOnly = fixture();
  const sd = sdrOf(stackOnly);
  sd.scopeHeader.sdr.outboundMotionTags = ["Outreach"];
  sd.scopeHeader.sdr.sqoOrMeetingAttainmentPct = null;
  sd.scopeHeader.sdr.pipelineSourcedUsd = null;
  assert.ok(scanWorkExperienceFastPass(sd, "SDR_BDR").some((f) => f.ruleCode === "SDR_MISSING_OUTCOME_SCORECARD"));
  sd.scopeHeader.sdr.quotaPeriods = [row("a", "Q1", "2025", 101)];
  assert.ok(!scanWorkExperienceFastPass(sd, "SDR_BDR").some((f) => f.ruleCode === "SDR_MISSING_OUTCOME_SCORECARD"));

  const dupes = periodResume({ periods: [row("a", "Q1", "2025", 105), row("b", "Q1", "2025", 106)] });
  const f = scanWorkExperienceFastPass(sdrOf(dupes), "SDR_BDR").find((x) => x.ruleCode === "SDR_DUPLICATE_QUOTA_PERIOD");
  assert.ok(f && f.severity === "WARNING" && f.matchedSnippet === "Q1 2025");
  const full = runCommercialGuardrailScan({ roleTrack: dupes.roleTrack, workExperience: dupes.workExperience });
  assert.ok(full.findings.some((x) => x.ruleCode === "SDR_DUPLICATE_QUOTA_PERIOD"));
});

// ---------------------------------------------------------------------------------------------
// 6. LinkedIn Sync (Tab 5)
// ---------------------------------------------------------------------------------------------

const syncInput = (resume: ResumeData, maskCurrentRoles = false) => ({
  resume,
  target: null,
  maskCurrentRoles,
  resumeMaskCurrentRoles: false,
  existingLinkedinText: "",
  privateFieldsDiscarded: 0,
});

/** The SDR role as the only (current) role, so it is the headline/About primary. */
const sdrOnly = (periods: QuotaPeriod[] = PERIODS()): ResumeData => {
  const r = periodResume({ periods });
  const sdr = sdrOf(r);
  sdr.endDate = "Present";
  sdr.isCurrentRole = true;
  sdr.bullets[0].finalBullet = "Reached 134% of SQO quota by sequencing finance-trigger outreach with Outreach and Gong.";
  r.workExperience = [sdr];
  r.roleTrack = "SDR_BDR";
  return r;
};

test("MP-18 LinkedIn: every period in the buyer-safe highlight, no $ when masked, headline never cherry-picks one quarter", async () => {
  for (const mask of [false, true]) {
    const li = await runLinkedInSync(syncInput(sdrOnly(), mask), null);
    assert.equal(li.status, "ok", JSON.stringify(li));
    if (li.status !== "ok") return;
    const entry = li.experience[0];
    const score = entry.highlights.find((h) => h.source === "scorecard");
    assert.ok(score, "scorecard highlight present");
    for (const frag of ["Q1 2026: 97%", "Q4 2025: 128%", "Q3 2025: 134%", "Q2 2025: 112%", "Q1 2025: 105%", "Monthly quota"]) {
      assert.ok(score!.text.includes(frag), `${mask ? "masked" : "plain"} highlight missing ${frag}: ${score!.text}`);
    }
    if (mask) {
      assert.ok(!/\$/.test(score!.text), score!.text);
      assert.ok(!/\$/.test(li.headline.text) && !/\$/.test(li.about.text), "no $ in headline or About when masked");
    }
    // Headline: whole logged range with both extremes (sub-100% included), never one quarter's %.
    const headline = li.headline.text;
    assert.ok(headline.includes("Quota attainment 97%\u2013134% across 5 periods (Q1 2025\u2013Q1 2026)"), headline);
    assert.ok(headline.length <= 220);
    for (const single of ["Q3 2025: 134%", "134% Q3", "Q4 2025: 128%"]) assert.ok(!headline.includes(single), headline);
    // Pasted-back resume headline is consistent with the parity audit: no inflated figure.
    assert.ok(!li.parity.generated.checks.some((c) => c.id === "metric_consistency" && c.status === "fail"), JSON.stringify(li.parity.generated));
    assert.ok(!li.parity.generated.checks.some((c) => c.id === "confidentiality_leak" && c.status === "fail"), "no $ leak in generated copy");
  }
  // One logged period is the whole story, so the single-period anchor is not a cherry-pick.
  const one = await runLinkedInSync(syncInput(sdrOnly([row("a", "Q3", "2025", 134)]), true), null);
  assert.equal(one.status, "ok");
  if (one.status === "ok") {
    const headline = one.headline.text;
    assert.ok(!/across \d+ periods/.test(headline), headline);
  }
});

// ---------------------------------------------------------------------------------------------
// 7. STAR prep (Tab 6) — private brag book
// ---------------------------------------------------------------------------------------------

test("MP-19 brag book: all logged periods unmasked in the scorecard; any <100% period unlocks the missed-quarter question; notes stay private", async () => {
  const r = sdrOnly();
  sdrOf(r).interviewStarNotes = {
    situation: "SECRET-SITUATION-9921",
    task: "SECRET-TASK",
    action: "SECRET-ACTION",
    result: "SECRET-RESULT",
    objectionOrFailureLesson: "SECRET-LESSON",
  };
  const rows = buildScorecard(r).filter((x) => x.roleId === SDR);
  const quota = rows.filter((x) => /quota attainment/.test(x.metric));
  assert.deepEqual(quota.map((x) => `${x.period} ${x.value}`), ["Q1 2026 97%", "Q4 2025 128%", "Q3 2025 134%", "Q2 2025 112%", "Q1 2025 105%"]);
  assert.ok(rows.some((x) => x.metric === "Qualified pipeline sourced" && x.period === "Q3 2025" && x.value === "$1.4M"), "per-period $ stays in the PRIVATE book");
  assert.ok(rows.some((x) => x.metric === "Quota cadence" && x.value === "Monthly"));

  for (const mask of [false, true]) {
    r.workExperience[0].scopeHeader.confidentialityMode = mask;
    const prep = await runStarInterviewPrep({ resume: r, target: null, generatedOn: "2026-12-06", privateFieldsDiscarded: 0 }, null);
    assert.equal(prep.status, "ok", JSON.stringify(prep));
    if (prep.status !== "ok") return;
    // Private book is unmasked even for a masked role.
    assert.ok(prep.scorecard.some((x) => x.value === "$1.4M"), "masked roles keep $ in the private book");
    assert.ok(prep.scorecard.some((x) => x.value === "97%" && x.period === "Q1 2026"));
    const recovery = prep.cards.filter((c) => c.question.kind === "missed_target_recovery");
    assert.equal(recovery.length, 1, "exactly one missed-quarter question");
    assert.match(recovery[0].question.text, /quarter \(or month\) when you missed your quota/);
    const script = recovery[0].sections.map((s) => s.text).join(" ");
    assert.match(script, /Q1 2026 I finished at 97% of my quota, below my number/);
    assert.match(script, /from 105% in Q1 2025 to .*97% in Q1 2026/);
  }
  // No sub-100% period -> no recovery question.
  const clean = sdrOnly([row("a", "Q1", "2025", 105), row("b", "Q2", "2025", 112)]);
  const prep = await runStarInterviewPrep({ resume: clean, target: null, generatedOn: "2026-12-06", privateFieldsDiscarded: 0 }, null);
  assert.equal(prep.status, "ok");
  if (prep.status === "ok") assert.ok(!prep.cards.some((c) => c.question.kind === "missed_target_recovery"));
});

test("MP-20 interviewStarNotes never reach the resume files, LinkedIn payload or the tailoring projection", async () => {
  const r = sdrOnly();
  sdrOf(r).interviewStarNotes = { situation: "SECRET-SITUATION-9921", task: "SECRET-TASK-9921", action: "SECRET-ACTION-9921", result: "SECRET-RESULT-9921", objectionOrFailureLesson: "SECRET-LESSON-9921" };
  const li = await runLinkedInSync(syncInput(r, true), null);
  assert.doesNotMatch(JSON.stringify(li), /SECRET-\w+-9921/);
  const d = await postExport("docx", { resume: r });
  assert.equal(d.status, 200);
  const dBytes = await bytesOf(d);
  assert.doesNotMatch(await docxText(dBytes), /SECRET-\w+-9921/);
  const p = await postExport("pdf", { resume: r });
  assert.doesNotMatch(await pdfText(await bytesOf(p)), /SECRET-\w+-9921/);
  // Tailoring model projection: periods travel (they are evidence), contact and STAR notes do not.
  const projected = projectForTailoring(r);
  const json = JSON.stringify(projected);
  assert.ok(json.includes("quotaPeriods") && json.includes("p-q3-25"));
  assert.doesNotMatch(json, /SECRET-\w+-9921|alex\.morgan@candidate\.test|interviewStarNotes/);
  assert.equal(projected.contact.email, "withheld@privacy.invalid");
});

test("MP-21 contact channels stay visible in the preview blocks and real downloads next to the period header", async () => {
  const r = periodResume();
  const d = await postExport("docx", { resume: r });
  const text = norm(await docxText(await bytesOf(d)));
  assert.ok(text.includes("alex.morgan@candidate.test"), "email visible in .docx");
  assert.ok(text.indexOf("alex.morgan@candidate.test") < text.indexOf("Q1 2026: 97%"), "contact block precedes the header");
});

// ---------------------------------------------------------------------------------------------
// 8. Preflight + backward compatibility of the whole resume
// ---------------------------------------------------------------------------------------------

test("MP-22 export preflight stays green for a clean multi-period resume and fails closed on a $ bullet in a masked SDR role", () => {
  assert.equal(preflightResume(periodResume()).ok, true);
  const masked = periodResume();
  sdrOf(masked).scopeHeader.confidentialityMode = true; // bullet 0 still shows $4.2M
  const pf = preflightResume(masked);
  assert.equal(pf.ok, false);
  assert.ok(pf.issues.some((i) => i.code === "MASK_DOLLAR_LEAK" && i.roleId === SDR), JSON.stringify(pf.issues));
  assert.equal(preflightResume(maskSafe(masked)).ok, true);
});

// ---------------------------------------------------------------------------------------------
// 9. "+ Add Role": past-role default
// ---------------------------------------------------------------------------------------------

test("MP-23 + Add Role: Role #1 stays current; Role #2+ is a past role with an unlocked empty end date and unconfirmed dates", () => {
  const first = createAddedRole("exp-1", 0, "SDR_BDR");
  assert.equal(first.isCurrentRole, true);
  assert.equal(first.endDate, "Present");
  assert.equal(first.roleTrackOverride, "SDR_BDR");

  const second = createAddedRole("exp-2", 1, "ACCOUNT_EXECUTIVE");
  assert.equal(second.isCurrentRole, false);
  assert.equal(second.endDate, "");
  assert.equal(second.datesConfirmed, false);
  assert.equal(second.roleTrackOverride, "ACCOUNT_EXECUTIVE", "explicit scorecard type kept");
  assert.equal(isCurrentRole(second), false);

  // Through the editor's pure helper, starting from a blank one-role resume and growing it.
  let r = fixture();
  r.workExperience = [r.workExperience[0]];
  r = addRoleToResume(r, "exp-new-2");
  r = addRoleToResume(r, "exp-new-3");
  assert.equal(r.workExperience.length, 3);
  for (const e of r.workExperience.slice(1)) {
    assert.equal(e.isCurrentRole, false);
    assert.equal(e.endDate, "");
    assert.equal(e.datesConfirmed, false);
  }
  assert.equal(r.workExperience[0].isCurrentRole, true, "existing roles are untouched");
  assert.deepEqual(r.workExperience.map((e) => e.id), ["exp-ae", "exp-new-2", "exp-new-3"]);
  // Blank resume (0 roles): the first role added is current.
  const blank = addRoleToResume({ ...r, workExperience: [] }, "exp-first");
  assert.equal(blank.workExperience[0].isCurrentRole, true);
  assert.equal(blank.workExperience[0].endDate, "Present");
  // Dates are never auto-confirmed, so export/tailoring stay blocked until the user confirms.
  const pf = preflightResume({ ...r, workExperience: [...r.workExperience.slice(0, 1), { ...r.workExperience[1], company: "Acme", roleTitle: "AE" }] });
  assert.ok(pf.issues.some((i) => i.code === "DATES_UNCONFIRMED"));
});

// ---------------------------------------------------------------------------------------------
// 10. UI source pins (real-browser checks are reported separately in the PR)
// ---------------------------------------------------------------------------------------------

test("MP-24 Tab 1 UI: cadence order, + Add Quota Period button/hint, row grid, no uppercase, Jump-to-Fix ids intact", () => {
  const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
  const comp = read("src/components/editor/SdrQuotaPeriods.tsx");
  const cadence = tab1.slice(tab1.indexOf('<option value="MONTHLY">'), tab1.indexOf('<option value="ANNUAL">') + 40);
  assert.ok(cadence.indexOf("Monthly") < cadence.indexOf("Quarterly") && cadence.indexOf("Quarterly") < cadence.indexOf("Annual"), cadence);
  assert.ok(tab1.includes("<SdrQuotaPeriods"));

  // + Add Quota Period: single-line button, shrinks never, helper hint verbatim.
  const at = comp.indexOf("+ Add Quota Period\n");
  assert.ok(at > 0);
  const open = comp.lastIndexOf("<button", at);
  const cls = /className="([^"]*)"/.exec(comp.slice(open, at))![1];
  assert.match(cls, /\bwhitespace-nowrap\b/);
  assert.match(cls, /\bshrink-0\b/);
  assert.ok(comp.replace(/\s+/g, " ").includes("Carried a monthly quota? Keep Cadence on Monthly and log Q1–Q4 + Year (or individual months) to show sustained attainment."));
  // Row grid per spec; every child shrinks; Remove is single-line.
  const rowGrid = /className="grid grid-cols-2 items-end gap-2[^"]*sm:grid-cols-5"/;
  assert.match(comp, rowGrid);
  const grid = comp.slice(comp.indexOf('data-testid={`quota-period-row-'), comp.indexOf("Remove\n"));
  const children = grid.match(/<(?:label|div) className="[^"]*"/g) ?? [];
  assert.equal(children.length, 5, "five direct children: period, year, attainment, pipeline, remove");
  for (const c of children) assert.match(c, /\bmin-w-0\b/, c);
  const remove = comp.slice(comp.lastIndexOf("<button", comp.indexOf("Remove\n")), comp.indexOf("Remove\n"));
  assert.match(remove, /whitespace-nowrap/);
  for (const label of ["Period Label", "Year", "Attainment (%)", "Pipeline Sourced ($)"]) assert.ok(comp.includes(label), label);
  assert.ok(comp.includes('placeholder="YYYY"'));
  assert.ok(comp.includes("<option value=\"\">Select period</option>"), "no period is pre-selected");
  // Typography + prior invariants.
  assert.ok(!/\buppercase\b|\bnormal-case\b/.test(comp), "no uppercase chrome");
  for (const id of ["sdr-attainment-input-", "role-start-", "role-end-", "role-title-", "role-company-", "dates-confirm-"]) assert.ok(tab1.includes(id), `Jump-to-Fix id ${id}`);
  assert.ok(tab1.includes("onChange(addRoleToResume(value, `exp-${Date.now()}`))"));
  assert.ok(!tab1.includes("createEmptyWorkExperience(nextId)"), "Add Role goes through the shared past-role default");
});

test("MP-25 toolchain pins and single-source modules are untouched", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies.zod, /^\^3\./);
  assert.match(pkg.devDependencies.typescript, /^\^6\./);
  assert.equal(pkg.scripts.test, "node --test tests/*.test.ts");
  assert.ok(read("src/lib/schema/resumeSchema.ts").includes("errorMap"), "zod v3 errorMap still used");
  const schema = read("src/lib/schema/resumeSchema.ts");
  assert.ok(schema.includes('"ClassicExecutive"') && schema.includes('"ModernTech"') && schema.includes('"CorporateStandard"') && schema.includes('"HybridPivot"'));
  // No second header formatter: templates, exporters and preview read buildScopeHeader only.
  for (const f of ["src/lib/export/resumeBlocks.ts", "src/components/templates/common.tsx"]) assert.ok(read(f).includes("buildScopeHeader"), f);
  // New modules use no TS parameter properties (Node type stripping rejects them).
  for (const f of ["src/lib/resume/quotaPeriods.ts", "src/lib/resume/newRole.ts"]) assert.doesNotMatch(read(f), /constructor\s*\(\s*(?:public|private|protected|readonly)\b/);
});
