// 2026.2 expanded role tracks: schema backward compatibility, the four new Scope & Attainment
// formats (masked vs unmasked), the fail-closed clause filter, REAL .docx/.pdf round-trip
// extraction, and the role-authentic Commercial Guardrail Scanner.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE_TRACKS,
  ResumeDataSchema,
  ScopeHeaderSchema,
  WorkExperienceEntrySchema,
  createEmptyWorkExperience,
  type ResumeData,
  type RoleTrack,
} from "../src/lib/schema/resumeSchema.ts";
import { buildScopeHeader, findRawDollarFigures } from "../src/lib/resume/scopeHeader.ts";
import { findMaskLeakFigures, stripMoneyClauses } from "../src/lib/resume/moneyFigures.ts";
import { preflightResume } from "../src/lib/export/preflight.ts";
import { runCommercialGuardrailScan, scanWorkExperienceFastPass, sanitizeSubAgentFindings } from "../src/lib/guardrails/commercialScanner.ts";
import { bytesOf, docxText, norm, pdfText, postExport, userSample } from "./helpers.ts";

const NEW_TRACKS = ["SALES_DEVELOPMENT_MANAGER", "SALES_ENABLEMENT", "REVOPS", "SALES_OPS_MANAGEMENT"] as const;

const SCOPE = {
  segmentOrTerritory: "Enterprise NA",
  targetPersona: "VP Sales",
  sdm: {
    teamSize: 12,
    teamQuotaAttainmentPct: 112,
    teamPipelineSourced: 4_200_000,
    pctRepsAtQuota: 78,
    avgRampTime: "45 days",
    sqoConversionRate: 31,
    programsAndCoaching: ["Call Coaching", "Onboarding"],
    tools: ["Outreach", "Gong"],
  },
  enablement: {
    supportedOrgSize: "65 AEs & 25 SDRs",
    rampTimeReduction: "33%",
    adoptionOrCertificationPct: 92,
    winRateOrQuotaLift: "+6 pts win rate",
    programsBuilt: ["Onboarding", "SKO"],
    tools: ["Highspot", "Gong"],
  },
  revops: {
    orgOrRevenueScale: "$40M ARR · 120 GTM headcount",
    forecastAccuracyPct: 95,
    funnelConversionLift: "MQL-to-SQL conversion up 18%",
    cycleOrEfficiencyGain: "Sales cycle 21 days shorter",
    coreRemit: ["CRM Architecture", "Funnel Attribution"],
    tools: ["Salesforce", "LeanData"],
  },
  salesOps: {
    teamOrOrgSupported: "150-person sales org",
    forecastAccuracyPct: 94,
    dealDeskSlaTurnaround: "24 hours",
    territoryQuotaScope: "$120M quota across 14 territories",
    coreRemit: ["Deal Desk", "Comp Design"],
    tools: ["Salesforce", "CaptivateIQ"],
  },
};

const EXPECTED: Record<(typeof NEW_TRACKS)[number], { unmasked: string; masked: string }> = {
  SALES_DEVELOPMENT_MANAGER: {
    unmasked:
      "Scope: Enterprise NA (12 Reps Managed · VP Sales) | Attainment: 112% Team Quota Attainment · 78% of Reps at Quota · $4.2M Team Pipeline Sourced · Avg Ramp: 45 days · 31% SQO Conversion",
    masked:
      "Scope: Enterprise NA (12 Reps Managed · VP Sales) | Attainment: 112% Team Quota Attainment · 78% of Reps at Quota · Avg Ramp: 45 days · 31% SQO Conversion",
  },
  SALES_ENABLEMENT: {
    unmasked:
      "Scope: Enterprise NA (Supporting 65 AEs & 25 SDRs · VP Sales) | Metrics: Ramp Time Cut: 33% · 92% Adoption/Certification · +6 pts win rate",
    masked:
      "Scope: Enterprise NA (Supporting 65 AEs & 25 SDRs · VP Sales) | Metrics: Ramp Time Cut: 33% · 92% Adoption/Certification · +6 pts win rate",
  },
  REVOPS: {
    unmasked:
      "Scope: Enterprise NA ($40M ARR · 120 GTM headcount · VP Sales) | Metrics: 95% Forecast Accuracy · MQL-to-SQL conversion up 18% · Sales cycle 21 days shorter",
    masked:
      "Scope: Enterprise NA (120 GTM headcount · VP Sales) | Metrics: 95% Forecast Accuracy · MQL-to-SQL conversion up 18% · Sales cycle 21 days shorter",
  },
  SALES_OPS_MANAGEMENT: {
    unmasked:
      "Scope: Enterprise NA (150-person sales org · $120M quota across 14 territories · VP Sales) | Metrics: 94% Forecast Accuracy · Deal Desk SLA: 24 hours",
    masked:
      "Scope: Enterprise NA (150-person sales org · 14 territories · VP Sales) | Metrics: 94% Forecast Accuracy · Deal Desk SLA: 24 hours",
  },
};

// ---------------------------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------------------------

test("ET-1 RoleTrack has exactly the 8 tracks; the original four keep their order and spelling", () => {
  assert.deepEqual([...ROLE_TRACKS], [
    "SDR_BDR",
    "ACCOUNT_EXECUTIVE",
    "CUSTOMER_SUCCESS",
    "GENERAL",
    "SALES_DEVELOPMENT_MANAGER",
    "SALES_ENABLEMENT",
    "REVOPS",
    "SALES_OPS_MANAGEMENT",
  ]);
  for (const t of ROLE_TRACKS) {
    const r = ResumeDataSchema.parse({ roleTrack: t, contact: { fullName: "A B", email: "a@b.dev" } });
    assert.equal(r.roleTrack, t);
  }
  assert.equal(ResumeDataSchema.safeParse({ roleTrack: "SALES_MANAGER", contact: { fullName: "A B", email: "a@b.dev" } }).success, false);
});

test("ET-2 backward compatible: legacy drafts and fixtures parse to the identical object (no new keys appear)", () => {
  const legacy = userSample();
  const roundTrip = ResumeDataSchema.parse(JSON.parse(JSON.stringify(legacy)));
  assert.deepEqual(roundTrip, legacy);
  for (const e of roundTrip.workExperience) {
    for (const k of ["sdm", "enablement", "revops", "salesOps"]) assert.ok(!(k in e.scopeHeader), `${k} must stay absent`);
  }
  // Empty scope header keeps exactly the pre-2026.2 keys.
  assert.deepEqual(Object.keys(ScopeHeaderSchema.parse({})), [
    "segmentOrTerritory", "targetPersona", "dealSizeOrBookSummary", "confidentialityMode", "sdr", "ae", "cs", "general",
  ]);
  // The editor factory (used by localStorage drafts) is unchanged and still validates.
  const blank = createEmptyWorkExperience("r1");
  assert.ok(!("sdm" in blank.scopeHeader));
  assert.equal(WorkExperienceEntrySchema.safeParse({ ...blank, company: "C", roleTitle: "T" }).success, true);
});

test("ET-3 new sub-objects: every field optional/blank by default, typed, validated, never pre-filled", () => {
  const s = ScopeHeaderSchema.parse({ sdm: {}, enablement: {}, revops: {}, salesOps: {} });
  assert.deepEqual(s.sdm, {
    teamSize: null, teamQuotaAttainmentPct: null, teamPipelineSourced: null, pctRepsAtQuota: null,
    avgRampTime: "", sqoConversionRate: null, programsAndCoaching: [], tools: [],
  });
  assert.deepEqual(s.enablement, { supportedOrgSize: "", rampTimeReduction: "", adoptionOrCertificationPct: null, winRateOrQuotaLift: "", programsBuilt: [], tools: [] });
  assert.deepEqual(s.revops, { orgOrRevenueScale: "", forecastAccuracyPct: null, funnelConversionLift: "", cycleOrEfficiencyGain: "", coreRemit: [], tools: [] });
  assert.deepEqual(s.salesOps, { teamOrOrgSupported: "", forecastAccuracyPct: null, dealDeskSlaTurnaround: "", territoryQuotaScope: "", coreRemit: [], tools: [] });
  const full = ScopeHeaderSchema.parse(SCOPE);
  assert.equal(full.sdm?.teamSize, 12);
  assert.deepEqual(full.salesOps?.tools, ["Salesforce", "CaptivateIQ"]);
  for (const bad of [
    { sdm: { teamSize: 2.5 } },
    { sdm: { pctRepsAtQuota: 140 } },
    { sdm: { teamPipelineSourced: -1 } },
    { sdm: { tools: ["Highspot"] } },
    { enablement: { adoptionOrCertificationPct: 101 } },
    { enablement: { programsBuilt: ["Territory Design"] } },
    { revops: { forecastAccuracyPct: -3 } },
    { revops: { tools: ["CaptivateIQ"] } },
    { salesOps: { coreRemit: ["CRM Architecture"] } },
  ]) {
    assert.equal(ScopeHeaderSchema.safeParse(bad).success, false, JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------------------------------------
// buildScopeHeader + masking
// ---------------------------------------------------------------------------------------------

test("ET-4 buildScopeHeader renders one clean ATS line per new track; programs/tools stay out of the header", () => {
  const scope = ScopeHeaderSchema.parse(SCOPE);
  for (const t of NEW_TRACKS) {
    const b = buildScopeHeader(scope, t, { mask: false });
    assert.equal(b.text, EXPECTED[t].unmasked, t);
    assert.equal(b.lines.length, 1);
    assert.ok(!/[\n\t]/.test(b.text));
    assert.ok(b.text.length <= 240, `${t} header fits 1–2 lines`);
    for (const tag of ["Call Coaching", "Outreach", "Highspot", "SKO", "LeanData", "CRM Architecture", "CaptivateIQ", "Comp Design"]) {
      assert.ok(!b.text.includes(tag), `${t} header must not print role-level tag ${tag}`);
    }
  }
});

test("ET-5 masked mode: raw team pipeline / ARR / quota $ omitted; headcount, %, ramp, SLA and planning scope retained", () => {
  const scope = ScopeHeaderSchema.parse(SCOPE);
  for (const t of NEW_TRACKS) {
    const b = buildScopeHeader(scope, t, { mask: true });
    assert.equal(b.text, EXPECTED[t].masked, t);
    assert.deepEqual(findRawDollarFigures(b.text), [], `${t} masked header leaks ${findRawDollarFigures(b.text)}`);
    assert.deepEqual(findMaskLeakFigures(b.text), []);
  }
  const sdm = buildScopeHeader(scope, "SALES_DEVELOPMENT_MANAGER", { mask: true });
  assert.ok(sdm.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN" && /team pipeline/.test(w.message)));
  // The role's own toggle drives masking when no option is passed.
  const own = buildScopeHeader({ ...scope, confidentialityMode: true }, "REVOPS");
  assert.equal(own.masked, true);
  assert.ok(!own.text.includes("$40M"));
});

test("ET-6 empty / partial new-track scorecards drop fragments instead of inventing values", () => {
  for (const t of NEW_TRACKS) assert.equal(buildScopeHeader(ScopeHeaderSchema.parse({}), t).text, "", `${t} with no data`);
  const partial = ScopeHeaderSchema.parse({ sdm: { pctRepsAtQuota: 80 } });
  assert.equal(buildScopeHeader(partial, "SALES_DEVELOPMENT_MANAGER").text, "Attainment: 80% of Reps at Quota");
  const summaryOnly = ScopeHeaderSchema.parse({ dealSizeOrBookSummary: "Outbound team · North America" });
  assert.equal(buildScopeHeader(summaryOnly, "REVOPS").text, "Scope: Outbound team · North America");
  // A free-text field that already names the measure is printed as typed (no double label).
  const named = ScopeHeaderSchema.parse({ enablement: { rampTimeReduction: "Ramp cut from 6 to 4 months" } });
  assert.equal(buildScopeHeader(named, "SALES_ENABLEMENT").text, "Metrics: Ramp cut from 6 to 4 months");
  // New-track data never leaks into a legacy track's header and vice versa.
  const mixed = ScopeHeaderSchema.parse({ ...SCOPE, sdr: { sqoOrMeetingAttainmentPct: 140 } });
  assert.ok(!buildScopeHeader(mixed, "SDR_BDR").text.includes("Team Quota"));
  assert.ok(!buildScopeHeader(mixed, "SALES_DEVELOPMENT_MANAGER").text.includes("140%"));
});

test("ET-7 stripMoneyClauses is fail-closed: drops only money clauses, withholds unsplittable text", () => {
  assert.deepEqual(stripMoneyClauses("$40M ARR · 120 GTM headcount"), { kept: "120 GTM headcount", removed: ["$40M ARR"] });
  assert.deepEqual(stripMoneyClauses("$120M quota, 14 territories"), { kept: "14 territories", removed: ["$120M quota"] });
  assert.deepEqual(stripMoneyClauses("150-person sales org and $300M plan"), { kept: "150-person sales org", removed: ["$300M plan"] });
  assert.deepEqual(stripMoneyClauses("65 AEs & 25 SDRs"), { kept: "65 AEs & 25 SDRs", removed: [] });
  assert.deepEqual(stripMoneyClauses("$2,450,000 quota"), { kept: "", removed: ["$2,450,000 quota"] });
  assert.deepEqual(stripMoneyClauses("USD 40M"), { kept: "", removed: ["USD 40M"] });
  assert.deepEqual(stripMoneyClauses(""), { kept: "", removed: [] });
  // Spelled and grouped figures are caught by the fail-closed layer too.
  for (const t of ["3.1 mil quota for 14 territories", "quota of 2,450,000 across 14 territories"]) {
    const out = stripMoneyClauses(t);
    assert.deepEqual(findMaskLeakFigures(out.kept), [], t);
    assert.ok(out.kept.includes("14 territories"), t);
  }
});

// ---------------------------------------------------------------------------------------------
// Real .docx + .pdf exports (masked and unmasked)
// ---------------------------------------------------------------------------------------------

function newTrackResume(track: (typeof NEW_TRACKS)[number], masked: boolean): ResumeData {
  const r = userSample();
  r.roleTrack = track;
  r.workExperience = [
    {
      ...r.workExperience[0],
      id: `role-${track}`,
      roleTitle: "Revenue Leader",
      company: "Northwind Labs",
      roleTrackOverride: track,
      scopeHeader: ScopeHeaderSchema.parse({ ...SCOPE, confidentialityMode: masked }),
      bullets: [
        {
          id: "b1",
          rawText: "",
          framework: "CAR",
          finalBullet: "Rebuilt the onboarding and forecast review cadence with frontline managers across three regions.",
          verifiedMetrics: [],
        },
      ],
    },
  ];
  return ResumeDataSchema.parse(r);
}

test("ET-8 every new track round-trips through REAL .docx and .pdf bytes: header under the role, masked forms dollar-free", async () => {
  for (const track of NEW_TRACKS) {
    for (const masked of [false, true]) {
      const resume = newTrackResume(track, masked);
      assert.ok(preflightResume(resume).ok, `${track} masked=${masked}: ${JSON.stringify(preflightResume(resume).issues)}`);
      const header = masked ? EXPECTED[track].masked : EXPECTED[track].unmasked;
      for (const kind of ["docx", "pdf"] as const) {
        const res = await postExport(kind, { resume });
        assert.equal(res.status, 200, `${track} ${kind} masked=${masked}`);
        const bytes = await bytesOf(res);
        const text = norm(kind === "docx" ? await docxText(bytes) : await pdfText(bytes));
        assert.ok(text.includes(norm(header)), `${track} ${kind} masked=${masked} missing header:\n${header}\n---\n${text}`);
        const roleAt = text.indexOf("Revenue Leader");
        const headerAt = text.indexOf(norm(header).slice(0, 20));
        const bulletAt = text.indexOf("Rebuilt the onboarding");
        assert.ok(roleAt >= 0 && roleAt < headerAt && headerAt < bulletAt, `${track} ${kind}: role -> header -> bullet order`);
        if (masked) {
          for (const raw of ["$4.2M", "$40M", "$120M"]) assert.ok(!text.includes(raw), `${track} ${kind} masked leaks ${raw}`);
        }
      }
    }
  }
});

test("ET-9 global current-role mask applies to new-track roles too (additive), and a $ in segment text is blocked", async () => {
  const resume = newTrackResume("REVOPS", false);
  const res = await postExport("docx", { resume, options: { maskCurrentRoles: true } });
  assert.equal(res.status, 200);
  const text = norm(await docxText(await bytesOf(res)));
  assert.ok(!text.includes("$40M") && text.includes("120 GTM headcount"));
  const leaky = structuredClone(resume);
  leaky.workExperience[0].scopeHeader.segmentOrTerritory = "$40M ARR region";
  const blocked = await postExport("pdf", { resume: leaky, options: { maskCurrentRoles: true } });
  assert.equal(blocked.status, 422);
  const body = await blocked.json();
  assert.ok(body.preflight.some((i: { code: string }) => i.code === "MASK_DOLLAR_LEAK"));
});

// ---------------------------------------------------------------------------------------------
// Commercial Guardrail Scanner (role-authentic)
// ---------------------------------------------------------------------------------------------

function role(track: RoleTrack | undefined, bullets: string[], scopeHeader: Record<string, unknown> = {}) {
  return WorkExperienceEntrySchema.parse({
    id: `r-${track ?? "follow"}-${bullets.length}`,
    company: "Co",
    roleTitle: "Title",
    startDate: "01/2022",
    endDate: "12/2023",
    ...(track ? { roleTrackOverride: track } : {}),
    scopeHeader,
    bullets: bullets.map((finalBullet, i) => ({ id: `b${i}`, finalBullet })),
  });
}
const codes = (fs: { ruleCode: string }[]) => fs.map((f) => f.ruleCode);

test("ET-10 new-track vague claims are flagged only without proof for THAT role's own scorecard", () => {
  const cases: Array<[RoleTrack, string, string, string]> = [
    ["SALES_DEVELOPMENT_MANAGER", "Managed a team of 10 SDRs across two regions", "Led 10 SDRs to 112% of team quota in FY24 by rebuilding call coaching", "SDM_VAGUE_TEAM_CLAIM"],
    ["SALES_ENABLEMENT", "Created training decks for the sales team", "Cut ramp time from 6 to 4 months by launching onboarding certification", "ENABLEMENT_VAGUE_PROGRAM_CLAIM"],
    ["REVOPS", "Administered Salesforce for the GTM org", "Lifted MQL-to-SQL conversion 18% by rebuilding lead routing in Salesforce", "REVOPS_VAGUE_SYSTEMS_CLAIM"],
    ["SALES_OPS_MANAGEMENT", "Built weekly reports for sales leadership", "Held forecast accuracy at 94% by redesigning the weekly commit cadence", "SALES_OPS_VAGUE_REPORTING_CLAIM"],
  ];
  for (const [track, vague, proven, code] of cases) {
    const flagged = scanWorkExperienceFastPass(role(track, [vague]), "SDR_BDR");
    const f = flagged.find((x) => x.ruleCode === code);
    assert.ok(f, `${track}: "${vague}" should raise ${code}`);
    assert.equal(f!.severity, "WARNING");
    assert.ok(f!.anchorPromptScaffold && !/\d/.test(f!.anchorPromptScaffold), "scaffold has placeholders only, never numbers");
    assert.deepEqual(sanitizeSubAgentFindings(role(track, [vague]), [f!]), [f!], "scaffold survives the zero-fabrication sanitizer unchanged");
    const clean = scanWorkExperienceFastPass(role(track, [proven]), "SDR_BDR");
    assert.ok(!codes(clean).includes(code), `${track}: proven bullet must not raise ${code}: ${JSON.stringify(clean)}`);
    assert.ok(!codes(clean).includes("UNANCHORED_ACTIVITY_CLAIM"), `${track}: own-track proof anchors the bullet`);
  }
});

test("ET-11 new-track scorecards with context but no outcome get one credibility tip; any single outcome clears it", () => {
  const tips: Array<[RoleTrack, Record<string, unknown>, Record<string, unknown>, string]> = [
    ["SALES_DEVELOPMENT_MANAGER", { sdm: { teamSize: 9, tools: ["Outreach"] } }, { sdm: { teamSize: 9, avgRampTime: "60 days" } }, "SDM_MISSING_TEAM_SCORECARD"],
    ["SALES_ENABLEMENT", { enablement: { programsBuilt: ["SKO"] } }, { enablement: { programsBuilt: ["SKO"], adoptionOrCertificationPct: 88 } }, "ENABLEMENT_MISSING_IMPACT_SCORECARD"],
    ["REVOPS", { revops: { coreRemit: ["Data Hygiene"] } }, { revops: { coreRemit: ["Data Hygiene"], forecastAccuracyPct: 90 } }, "REVOPS_MISSING_IMPACT_SCORECARD"],
    ["SALES_OPS_MANAGEMENT", { salesOps: { territoryQuotaScope: "14 territories" } }, { salesOps: { dealDeskSlaTurnaround: "24 hours" } }, "SALES_OPS_MISSING_IMPACT_SCORECARD"],
  ];
  for (const [track, thin, ok, code] of tips) {
    const f = scanWorkExperienceFastPass(role(track, [], thin), "ACCOUNT_EXECUTIVE").find((x) => x.ruleCode === code);
    assert.ok(f, `${track} -> ${code}`);
    assert.equal(f!.severity, "CREDIBILITY_TIP");
    assert.ok(!codes(scanWorkExperienceFastPass(role(track, [], ok), "ACCOUNT_EXECUTIVE")).includes(code));
    // A blank scorecard (no context entered) is never nagged — optional fields stay optional.
    assert.ok(!codes(scanWorkExperienceFastPass(role(track, []), "ACCOUNT_EXECUTIVE")).includes(code));
  }
});

test("ET-12 role-authentic audit: target = SDR / BDR never demands individual SDR metrics on SDM or General roles", () => {
  const resume = {
    roleTrack: "SDR_BDR" as RoleTrack,
    workExperience: [
      role("SALES_DEVELOPMENT_MANAGER", ["Led 12 SDRs to 112% of team quota by rebuilding call coaching"], { sdm: { teamSize: 12, teamQuotaAttainmentPct: 112, tools: ["Outreach", "Clay"] } }),
      role("GENERAL", ["Cut store order cycle time 18% by redesigning the weekly replenishment process"], { general: { kpis: [{ label: "Order cycle time", value: 18, unit: "%" }] } }),
      role("SDR_BDR", ["Booked meetings with IT leaders"], { sdr: { outboundMotionTags: ["Outreach"] } }),
    ],
  };
  const scan = runCommercialGuardrailScan(resume);
  const [sdm, general, sdr] = resume.workExperience.map((e) => codes(scan.findingsByExperienceId[e.id]));
  assert.deepEqual(sdm, [], `SDM role audited as SDR: ${sdm}`);
  assert.deepEqual(general, [], `General role audited as SDR: ${general}`);
  // The actual SDR role still gets the SDR rule (outbound stack without SQO / pipeline outcome).
  assert.ok(sdr.includes("SDR_MISSING_OUTCOME_SCORECARD"));
  for (const f of scan.findings) assert.ok(!f.ruleCode.startsWith("SDR_") || f.experienceId === resume.workExperience[2].id);
});
