import test from "node:test";
import assert from "node:assert/strict";

import { ResumeDataSchema, ScopeHeaderSchema, TEMPLATE_IDS, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { buildResumeBlocks, roleTrackFor } from "../src/lib/export/resumeBlocks.ts";
import { runCommercialGuardrailScan } from "../src/lib/guardrails/commercialScanner.ts";
import { bytesOf, docxText, firstMissingInOrder, expectedSequence, norm, pdfText, postExport, userSample } from "./helpers.ts";

const scope = (o: unknown) => ScopeHeaderSchema.parse(o);

test("3a. GENERAL keeps the segment AND the supplied KPI summary (no collapse to 'Scope: Operations')", () => {
  const h = buildScopeHeader(
    scope({ segmentOrTerritory: "Operations", dealSizeOrBookSummary: "Order cycle time down 18%" }),
    "GENERAL"
  );
  assert.equal(h.text, "Scope: Operations | Metrics: Order cycle time down 18%");
  assert.deepEqual(h.segments.map((s) => s.label), ["Scope", "Metrics"]);
});

test("3b. GENERAL: stakeholders ride in the scope parens; KPI summary alone still renders", () => {
  assert.equal(
    buildScopeHeader(
      scope({ segmentOrTerritory: "Supply Chain", targetPersona: "Plant managers", dealSizeOrBookSummary: "Cut stockouts 12%" }),
      "GENERAL"
    ).text,
    "Scope: Supply Chain (Plant managers) | Metrics: Cut stockouts 12%"
  );
  assert.equal(buildScopeHeader(scope({ dealSizeOrBookSummary: "Cut stockouts 12%" }), "GENERAL").text, "Metrics: Cut stockouts 12%");
});

test("3c. Typed domain KPIs support non-sales units exactly as supplied", () => {
  const h = buildScopeHeader(
    scope({
      segmentOrTerritory: "Platform Engineering",
      general: {
        kpis: [
          { label: "Order cycle time", value: 11, unit: "days" },
          { label: "Escaped defects", value: 38, unit: "defects" },
          { label: "SLA met", value: 99.9, unit: "%" },
          { label: "Throughput", value: 1200, unit: "units/day" },
          { label: "API latency p95", value: 240, unit: "ms" },
          { label: "Support backlog", value: 4.5, unit: "hours", period: "Q3" },
          { label: "Deploy frequency", value: 3, unit: "x" },
        ],
      },
    }),
    "GENERAL"
  );
  assert.equal(
    h.text,
    "Scope: Platform Engineering | Metrics: Order cycle time: 11 days · Escaped defects: 38 defects · SLA met: 99.9% · Throughput: 1,200 units/day · API latency p95: 240 ms · Support backlog: 4.5 hours (Q3) · Deploy frequency: 3x"
  );
});

test("3d. Honesty: incomplete KPIs are skipped with a notice, nothing is invented", () => {
  const h = buildScopeHeader(
    scope({ general: { kpis: [{ label: "Backlog", value: null }, { label: "", value: 5, unit: "days" }] } }),
    "GENERAL"
  );
  assert.equal(h.text, "");
  assert.equal(h.warnings.filter((w) => w.code === "GENERAL_KPI_INCOMPLETE").length, 2);
});

test("3e. GENERAL never substitutes sales quotas or leaks inactive-track data as evidence", () => {
  const leftovers = scope({
    segmentOrTerritory: "Operations",
    ae: {
      acv: 85000,
      winRate: 29,
      rankOrClub: "President's Club",
      multiYearAttainment: [{ fiscalYear: "FY25", attainmentPct: 127, closedAmount: 3100000, quotaAmount: 2450000 }],
      methodologies: ["MEDDPICC"],
      tools: ["Gong"],
    },
    sdr: { sqoOrMeetingAttainmentPct: 134, pipelineSourcedUsd: 4200000, outboundMotionTags: ["Outreach", "Clay"] },
    cs: { nrrPct: 112, grrPct: 94, bookSizeArr: 6000000, accountCount: 45, scalableSystems: ["Health Scoring"], tools: ["Gainsight"] },
    general: { kpis: [{ label: "Order cycle time", value: 11, unit: "days" }] },
  });
  const h = buildScopeHeader(leftovers, "GENERAL");
  assert.equal(h.text, "Scope: Operations | Metrics: Order cycle time: 11 days");
  assert.doesNotMatch(h.text, /127|134|112|94|85K|MEDDPICC|Gong|Outreach|Gainsight|President/);
  // The same data DOES render for the sales tracks that own it.
  assert.match(buildScopeHeader(leftovers, "ACCOUNT_EXECUTIVE").text, /127%/);
});

test("3f. roleTrackOverride GENERAL on a sales resume uses the GENERAL formatter (roleTrackOverride ?? roleTrack)", () => {
  const r: ResumeData = structuredClone(userSample());
  r.workExperience[0].roleTrackOverride = "GENERAL";
  r.workExperience[0].scopeHeader.dealSizeOrBookSummary = "Order cycle time down 18%";
  assert.equal(roleTrackFor(r, r.workExperience[0]), "GENERAL");
  const scopeBlock = buildResumeBlocks(r).blocks.find((b) => b.kind === "scope");
  assert.equal(scopeBlock?.kind === "scope" && scopeBlock.text, "Scope: Mid-Market FinTech | Metrics: Order cycle time down 18%");
});

test("3g. Masking: dollar-unit KPIs and $ free text are hidden, non-dollar KPIs stay", () => {
  const s = scope({
    segmentOrTerritory: "Operations",
    dealSizeOrBookSummary: "Saved $1.2M in freight",
    general: {
      kpis: [
        { label: "Freight savings", value: 1200000, unit: "USD" },
        { label: "Order cycle time", value: 11, unit: "days" },
      ],
    },
  });
  const open = buildScopeHeader(s, "GENERAL").text;
  assert.match(open, /Saved \$1\.2M in freight/);
  assert.match(open, /Freight savings: \$1\.2M/);
  const masked = buildScopeHeader(s, "GENERAL", { mask: true });
  assert.equal(masked.text, "Scope: Operations | Metrics: Order cycle time: 11 days");
  assert.ok(masked.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN"));
});

test("3h. Backward compatible: saved data without `general` parses to an empty KPI list", () => {
  const legacy = structuredClone(userSample()) as unknown as { workExperience: Array<{ scopeHeader: Record<string, unknown> }> };
  for (const e of legacy.workExperience) delete e.scopeHeader.general;
  const parsed = ResumeDataSchema.parse(legacy);
  assert.deepEqual(parsed.workExperience[0].scopeHeader.general, { kpis: [] });
});

test("3i. Scanner: domain outcomes anchor volume claims on GENERAL roles only", () => {
  const base = structuredClone(userSample());
  base.workExperience = [base.workExperience[0]];
  base.workExperience[0].bullets = [
    { framework: "XYZ", rawText: "", verifiedMetrics: [], finalBullet: "Ran discovery calls that cut order cycle time 18% by rerouting approvals." },
  ];
  const general = runCommercialGuardrailScan({ ...base, roleTrack: "GENERAL" });
  assert.ok(!general.findings.some((f) => f.ruleCode === "UNANCHORED_ACTIVITY_CLAIM"));
  const sdr = runCommercialGuardrailScan({ ...base, roleTrack: "SDR_BDR" });
  assert.ok(sdr.findings.some((f) => f.ruleCode === "UNANCHORED_ACTIVITY_CLAIM"));
});

test("3j. A GENERAL role exports with its Metrics line in every template, both formats, in canonical order", async () => {
  const r: ResumeData = structuredClone(userSample());
  r.workExperience[1] = {
    ...r.workExperience[1],
    roleTrackOverride: "GENERAL",
    scopeHeader: scope({
      segmentOrTerritory: "Operations",
      dealSizeOrBookSummary: "Order cycle time down 18%",
      general: { kpis: [{ label: "Defects", value: 38, unit: "defects" }] },
    }),
  };
  const expected = "Scope: Operations | Metrics: Order cycle time down 18% · Defects: 38 defects";
  for (const id of TEMPLATE_IDS) {
    const resume = structuredClone(r);
    resume.templateSettings.templateId = id;
    // The privacy projection omits contact channels from both downloads, not the display name.
    const seq = expectedSequence(buildResumeBlocks(resume).blocks.filter(b => b.kind !== "contact"));
    assert.ok(seq.includes(expected));
    for (const kind of ["docx", "pdf"] as const) {
      const res = await postExport(kind, { resume });
      assert.equal(res.status, 200, `${id} ${kind}`);
      const bytes = await bytesOf(res);
      const text = kind === "docx" ? await docxText(bytes) : await pdfText(bytes);
      assert.ok(!text.includes(resume.contact.email), `${id} ${kind}: private contact omitted`);
      assert.equal(firstMissingInOrder(text, seq), null, `${id} ${kind}`);
      assert.ok(norm(text).includes(expected), `${id} ${kind}`);
    }
  }
});
