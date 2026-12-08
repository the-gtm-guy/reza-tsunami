import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import JSZip from "jszip";
import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";

import {
  ResumeDataSchema,
  ScopeHeaderSchema,
  SdmScopeFieldsSchema,
  SdrScopeFieldsSchema,
  STAKEHOLDER_LENSES as SCHEMA_LENSES,
  TEMPLATE_IDS,
  createEmptyWorkExperience,
  type ResumeData,
} from "../src/lib/schema/resumeSchema.ts";
import {
  CROSS_STAKEHOLDER_PLACEMENT_MATRIX,
  INDIVIDUAL_STAKEHOLDER_LENSES,
  STAKEHOLDER_LENSES,
  STAKEHOLDER_META,
  addStakeholderLens,
  evaluateStakeholderCoverage,
  focusDomIdForField,
  getStakeholderFieldHighlights,
  isCrossStakeholderActive,
  removeStakeholderLens,
  type StakeholderFieldKey,
} from "../src/lib/resume/stakeholders.ts";
import { buildScopeHeader, findRawDollarFigures } from "../src/lib/resume/scopeHeader.ts";
import { buildPerformanceSnapshot } from "../src/lib/resume/performanceSnapshot.ts";
import { applyEffectiveMasks } from "../src/lib/resume/mask.ts";
import { buildResumeBlocks } from "../src/lib/export/resumeBlocks.ts";
import { projectForDownload } from "../src/lib/export/privacy.ts";
import { prepareExport } from "../src/lib/export/prepare.ts";
import { runAtsAudit } from "../src/lib/audit/service.ts";
import { choicesForWin, verifyClaim } from "../src/lib/tailor/evidence.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";
import { runCommercialGuardrailScan } from "../src/lib/guardrails/commercialScanner.ts";
import { runLinkedInSync } from "../src/lib/linkedin/service.ts";
import { projectForLinkedIn } from "../src/lib/linkedin/privacy.ts";
import { runStarInterviewPrep } from "../src/lib/interview/service.ts";
import { projectForInterview } from "../src/lib/interview/privacy.ts";
import { buildBragBookMarkdown } from "../src/lib/interview/bragBook.ts";
import { bytesOf, maskSafeSample, norm, postExport, userSample } from "./helpers.ts";

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const standalone = (b: Uint8Array) => new Uint8Array(b);

async function extractDocxText(bytes: Uint8Array): Promise<string> {
  return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  return (await pdfParse(standalone(bytes))).text;
}

function sdrProofResume(opts: { masked?: boolean; includeSnapshot?: boolean } = {}): ResumeData {
  const masked = opts.masked ?? false;
  return ResumeDataSchema.parse({
    profileSource: "user",
    roleTrack: "SDR_BDR",
    targetHeadline: "Senior Sales Development Representative | Enterprise SaaS",
    executiveSummary:
      "Outbound Sales Development Representative building executive pipeline across Mid-Market and Enterprise FinTech accounts.",
    ...(opts.includeSnapshot !== undefined
      ? { includePerformanceSnapshot: opts.includeSnapshot }
      : {}),
    activeStakeholders: ["CROSS_STAKEHOLDER"],
    contact: {
      fullName: "Jordan Rivera",
      email: "jordan.rivera@candidate.test",
      phone: "415-555-0192",
      cityState: "San Francisco, CA",
      linkedinUrl: "linkedin.com/in/jordan-rivera-gtm",
      portfolioUrl: "jordanrivera.test",
    },
    workExperience: [
      {
        id: "role-a",
        company: "Aether Cloud",
        roleTitle: "Senior Sales Development Representative",
        location: "San Francisco, CA",
        startDate: "02/2024",
        endDate: "Present",
        isCurrentRole: true,
        datesConfirmed: true,
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          segmentOrTerritory: "Enterprise FinTech",
          targetPersona: "VP Finance & CFO",
          confidentialityMode: masked,
          roleTools: ["Salesforce", "Outreach", "Gong", "Clay", "LinkedIn Sales Navigator"],
          motion: "OUTBOUND",
          teamRank: "#2 of 14 SDRs",
          avgAcvUsd: 95_000,
          qualifiedMeetingsPerMonth: 24,
          closedWonArrInfluencedUsd: 1_200_000,
          showRatePct: 84,
          aeAcceptanceRatePct: 91,
          oppToCloseRatePct: 28,
          conversationToMeetingPct: 16.7,
          coldEmailReplyRatePct: 11.5,
          activityToMeetingRatio: "1 meeting per 6 conversations",
          rampSpeed: "Hit 100% quota in 6 weeks vs 3-mo benchmark",
          inboundSla: "< 5 min speed-to-lead SLA",
          progressionNote: "Promoted to Senior SDR in 11 months",
          sdr: {
            attainmentCadence: "MONTHLY",
            quotaMetric: "SQO",
            pipelineSourcedUsd: 3_600_000,
            outboundMotionTags: ["Intent Triggers", "Waterfall Enrichment"],
            quotaPeriods: [
              { id: "p1", year: "2025", periodLabel: "Q1", attainmentPct: 96, pipelineSourced: 780_000 },
              { id: "p2", year: "2025", periodLabel: "Q2", attainmentPct: 118, pipelineSourced: 920_000 },
              { id: "p3", year: "2025", periodLabel: "Q3", attainmentPct: 134, pipelineSourced: 1_100_000 },
            ],
          },
        },
        bullets: [
          {
            id: "b-ramp",
            framework: "CAR",
            finalBullet:
              "Shortened new-hire ramp by documenting trigger-based outbound playbooks in Notion and Gong.",
          },
          {
            id: "b-conv",
            framework: "XYZ",
            finalBullet:
              "Lifted cold email reply rate to 11.5% by sequencing CFO trigger signals using Clay and Outreach.",
          },
          {
            id: "b-show",
            framework: "XYZ",
            finalBullet:
              "Sustained 84% show rate and 91% AE acceptance rate by sending agenda recaps via Gong.",
          },
          {
            id: "b-quota",
            framework: "XYZ",
            finalBullet:
              "Reached 134% of Q3 2025 SQO quota by multi-threading finance leaders with Salesforce and LinkedIn Sales Navigator.",
          },
        ],
        interviewStarNotes: {
          situation: "STAR-VAULT-PRIVATE-9912 enterprise Q3 2025 SQO quota territory reset",
          task: "STAR-VAULT-PRIVATE-TASK",
          action: "STAR-VAULT-PRIVATE-ACTION",
          result: "STAR-VAULT-PRIVATE-RESULT",
          objectionOrFailureLesson: "STAR-VAULT-PRIVATE-LESSON",
        },
      },
      {
        id: "role-b",
        company: "Beacon Ops",
        roleTitle: "Sales Development Representative",
        location: "Oakland, CA",
        startDate: "05/2022",
        endDate: "01/2024",
        isCurrentRole: false,
        datesConfirmed: true,
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          segmentOrTerritory: "Mid-Market SaaS",
          targetPersona: "Director of Operations",
          confidentialityMode: false,
          roleTools: ["HubSpot", "Apollo"],
          sdr: {
            attainmentCadence: "QUARTERLY",
            quotaMetric: "Meeting",
            sqoOrMeetingAttainmentPct: 108,
            pipelineSourcedUsd: 1_400_000,
          },
        },
        bullets: [
          {
            id: "b2-1",
            framework: "XYZ",
            finalBullet:
              "Achieved 108% of Quarterly Meeting quota by building vertical account lists in HubSpot and Apollo.",
          },
        ],
      },
    ],
    education: [
      {
        id: "edu-1",
        institution: "University of California, Davis",
        degree: "B.A. Economics",
        graduationDate: "05/2022",
        honorsOrNotes: "",
      },
    ],
    skills: ["Salesforce", "Outreach", "Gong", "Clay", "HubSpot"],
    certifications: [],
  });
}

// ---------------------------------------------------------------------------
// 1. Canonical Stakeholder Registry & Signal Ordering (#1 -> #5)
// ---------------------------------------------------------------------------

test("SL-1 all 4 stakeholder lenses define exact #1 -> #5 ordered signals and the Cross-Stakeholder Placement Matrix", () => {
  assert.deepEqual(STAKEHOLDER_LENSES, [
    "RECRUITER",
    "SALES_LEADER",
    "SDR_MANAGER",
    "CROSS_STAKEHOLDER",
  ]);
  assert.deepEqual(SCHEMA_LENSES, STAKEHOLDER_LENSES);

  for (const lens of STAKEHOLDER_LENSES) {
    const meta = STAKEHOLDER_META[lens];
    assert.ok(meta.label && meta.goal && meta.chipLabel, lens);
    assert.deepEqual(
      meta.signals.map((s) => s.rank),
      [1, 2, 3, 4, 5],
      `${lens} signals must be strictly ordered #1 -> #5`
    );
  }

  // Exact #1 signals per stakeholder
  assert.match(STAKEHOLDER_META.RECRUITER.signals[0].title, /Quota Attainment.*Team Ranking/);
  assert.match(STAKEHOLDER_META.SALES_LEADER.signals[0].title, /Sourced Pipeline.*Closed-Won ARR Influenced/);
  assert.match(STAKEHOLDER_META.SDR_MANAGER.signals[0].title, /Show Rate.*AE Acceptance Rate/);

  // Placement Matrix maps both Resume and LinkedIn channels + bullet slots 1..4
  assert.ok(CROSS_STAKEHOLDER_PLACEMENT_MATRIX.length >= 6);
  for (const row of CROSS_STAKEHOLDER_PLACEMENT_MATRIX) {
    assert.ok(row.resumePlacement.length > 0 && row.linkedinPlacement.length > 0, row.id);
    assert.ok(row.maskingRule.length > 0, row.id);
  }
  assert.deepEqual(
    [...new Set(CROSS_STAKEHOLDER_PLACEMENT_MATRIX.map((r) => r.recommendedBulletSlot).filter((x) => x !== null))].sort(),
    [1, 2, 3, 4]
  );
});

test("SL-2 getStakeholderFieldHighlights: #1-first badge ordering and simultaneous #1 signals in CROSS_STAKEHOLDER", () => {
  assert.deepEqual(getStakeholderFieldHighlights([]), {});
  assert.deepEqual(getStakeholderFieldHighlights(undefined), {});

  // Single stakeholder lenses highlight their own #1 signal at rank 1
  const rec = getStakeholderFieldHighlights(["RECRUITER"]);
  assert.equal(rec.quotaAttainment?.highestRank, 1);
  assert.equal(rec.teamRank?.highestRank, 1);
  assert.match(rec.quotaAttainment?.primaryBadgeLabel ?? "", /^#1 Signal · Recruiter$/);
  assert.equal(rec.segmentOrTerritory?.highestRank, 2);
  assert.equal(rec.pipelineSourced?.highestRank, 3);
  assert.equal(rec.roleTools?.highestRank, 4);
  assert.equal(rec.progressionNote?.highestRank, 5);
  assert.equal(rec.showRatePct, undefined, "Recruiter alone does not highlight SDR floor showRatePct");

  const leader = getStakeholderFieldHighlights(["SALES_LEADER"]);
  assert.equal(leader.pipelineSourced?.highestRank, 1);
  assert.equal(leader.closedWonArrInfluencedUsd?.highestRank, 1);
  assert.match(leader.closedWonArrInfluencedUsd?.primaryBadgeLabel ?? "", /^#1 Signal · Sales Leader$/);
  assert.equal(leader.quotaAttainment?.highestRank, 2);
  assert.equal(leader.aeAcceptanceRatePct?.highestRank, 3);

  const mgr = getStakeholderFieldHighlights(["SDR_MANAGER"]);
  assert.equal(mgr.showRatePct?.highestRank, 1);
  assert.equal(mgr.aeAcceptanceRatePct?.highestRank, 1);
  assert.match(mgr.showRatePct?.primaryBadgeLabel ?? "", /^#1 Signal · SDR Manager$/);
  assert.equal(mgr.conversationToMeetingPct?.highestRank, 2);
  assert.equal(mgr.rampSpeed?.highestRank, 4);

  // CROSS_STAKEHOLDER simultaneously highlights EVERY stakeholder's #1 signal at rank 1
  for (const mode of [
    ["CROSS_STAKEHOLDER"] as const,
    ["RECRUITER", "SALES_LEADER", "SDR_MANAGER"] as const,
  ]) {
    assert.equal(isCrossStakeholderActive(mode), true);
    const cross = getStakeholderFieldHighlights(mode);
    const mustBeRank1: StakeholderFieldKey[] = [
      "quotaAttainment",
      "teamRank",
      "pipelineSourced",
      "closedWonArrInfluencedUsd",
      "showRatePct",
      "aeAcceptanceRatePct",
      "qualifiedMeetingsPerMonth",
    ];
    for (const k of mustBeRank1) {
      assert.equal(cross[k]?.highestRank, 1, `${mode.join("+")} must highlight ${k} at #1`);
      assert.equal(cross[k]?.badges[0].rank, 1, `${k} first badge is rank 1`);
    }
    assert.equal(cross.teamRank?.primaryBadgeLabel, "#1 Signal · Recruiter");
    assert.equal(cross.closedWonArrInfluencedUsd?.primaryBadgeLabel, "#1 Signal · Sales Leader");
    assert.equal(cross.showRatePct?.primaryBadgeLabel, "#1 Signal · SDR Manager");
    assert.equal(cross.quotaAttainment?.primaryBadgeLabel, "#1 Signal · Recruiter");
    // Secondary Cross-Stakeholder tiers follow in order (#2 -> #5)
    assert.equal(cross.segmentOrTerritory?.highestRank, 2);
    assert.equal(cross.avgAcvUsd?.highestRank, 2);
    assert.equal(cross.motion?.highestRank, 2);
    assert.equal(cross.targetPersona?.highestRank, 2);
    assert.equal(cross.conversationToMeetingPct?.highestRank, 3);
    assert.equal(cross.coldEmailReplyRatePct?.highestRank, 3);
    assert.equal(cross.rampSpeed?.highestRank, 4);
    assert.equal(cross.inboundSla?.highestRank, 4);
    assert.equal(cross.roleTools?.highestRank, 5);
  }

  // Add / remove chip transitions
  let lenses = addStakeholderLens([], "RECRUITER");
  lenses = addStakeholderLens(lenses, "SALES_LEADER");
  assert.deepEqual(lenses, ["RECRUITER", "SALES_LEADER"]);
  assert.deepEqual(addStakeholderLens(lenses, "CROSS_STAKEHOLDER"), ["CROSS_STAKEHOLDER"]);
  assert.deepEqual(removeStakeholderLens(["RECRUITER", "SALES_LEADER"], "RECRUITER"), ["SALES_LEADER"]);
});

test("SL-3 evaluateStakeholderCoverage orders signals #1 -> #5 and returns exact DOM focus IDs", () => {
  const full = sdrProofResume();
  const fullReport = evaluateStakeholderCoverage(full, "role-a", ["CROSS_STAKEHOLDER"]);
  assert.equal(fullReport.crossStakeholder, true);
  assert.equal(fullReport.missingCount, 0);
  assert.equal(fullReport.filledCount, fullReport.totalCount);
  // First 3 items in Cross-Stakeholder mode are the 3 individual #1 signals, then #2, #3, #4, #5
  assert.deepEqual(
    fullReport.items.map((i) => i.rank),
    [1, 1, 1, 2, 3, 4, 5]
  );
  assert.deepEqual(
    fullReport.items.slice(0, 3).map((i) => i.audienceBadge),
    ["Recruiter #1", "Sales Leader #1", "SDR Manager #1"]
  );

  // Sparse role reports missing signals with exact Tab 1 DOM focus IDs
  const sparse = structuredClone(full);
  const roleB = sparse.workExperience[1];
  roleB.scopeHeader = ScopeHeaderSchema.parse({});
  roleB.bullets = [];
  sparse.skills = [];
  const missingReport = evaluateStakeholderCoverage(sparse, "role-b", ["SDR_MANAGER"]);
  assert.deepEqual(missingReport.items.map((i) => i.rank), [1, 2, 3, 4, 5]);
  assert.equal(missingReport.items[0].status, "missing");
  assert.equal(missingReport.items[0].focusId, "proof-show-rate-role-b");
  assert.equal(missingReport.items[1].focusId, "proof-conv-to-meeting-role-b");
  assert.equal(missingReport.items[3].focusId, "proof-ramp-speed-role-b");
  assert.equal(missingReport.items[4].focusId, "role-tool-search-role-b");
});

// ---------------------------------------------------------------------------
// 2. Backward Compatibility & Schema Bounds
// ---------------------------------------------------------------------------

test("SL-4 backward compatibility: legacy drafts parse and export identically with zero added keys", async () => {
  const legacy = userSample();
  const parsed = ResumeDataSchema.parse(JSON.parse(JSON.stringify(legacy)));
  assert.deepEqual(parsed, legacy);
  assert.equal("activeStakeholders" in parsed, false);
  assert.equal("includePerformanceSnapshot" in parsed, false);

  assert.deepEqual(Object.keys(ScopeHeaderSchema.parse({})), [
    "segmentOrTerritory",
    "targetPersona",
    "dealSizeOrBookSummary",
    "confidentialityMode",
    "sdr",
    "ae",
    "cs",
    "general",
  ]);
  assert.deepEqual(Object.keys(SdmScopeFieldsSchema.parse({})).sort(), [
    "avgRampTime",
    "pctRepsAtQuota",
    "programsAndCoaching",
    "sqoConversionRate",
    "teamPipelineSourced",
    "teamQuotaAttainmentPct",
    "teamSize",
    "tools",
  ]);
  const legacySdr = {
    attainmentCadence: "QUARTERLY",
    attainmentPeriodLabel: "Q3",
    quotaMetric: "SQO",
    pipelineWindowLabel: "Annual",
    sqoOrMeetingAttainmentPct: 134,
    pipelineSourcedUsd: 4_200_000,
    outboundMotionTags: [],
  };
  assert.deepEqual(SdrScopeFieldsSchema.parse(legacySdr), legacySdr);
  assert.equal("motion" in createEmptyWorkExperience("x").scopeHeader, false);
  assert.deepEqual(buildPerformanceSnapshot(legacy), []);
  assert.ok(!buildResumeBlocks(legacy).blocks.some((b) => b.kind === "snapshot"));
});

test("SL-5 schema validation enforces bounds on all new GTM proof fields", () => {
  const valid = ScopeHeaderSchema.parse({
    motion: "HYBRID",
    teamRank: "#1 of 18 SDRs",
    avgAcvUsd: 75_000,
    acvBand: { minUsd: 50_000, maxUsd: 120_000 },
    qualifiedMeetingsPerMonth: 22,
    closedWonArrInfluencedUsd: 950_000,
    showRatePct: 86,
    aeAcceptanceRatePct: 92,
    oppToCloseRatePct: 31,
    conversationToMeetingPct: 14.5,
    coldEmailReplyRatePct: 9.8,
    activityToMeetingRatio: "1 meeting per 7 convos",
    rampSpeed: "Reached full quota in 45 days",
    inboundSla: "< 5 min speed-to-lead SLA",
    progressionNote: "Promoted to Enterprise SDR in 10 months",
  });
  assert.equal(valid.motion, "HYBRID");
  assert.equal(valid.showRatePct, 86);

  const invalidCases: Array<[string, unknown]> = [
    ["invalid motion", { motion: "FIELD_SALES" }],
    ["teamRank > 48 chars", { teamRank: "x".repeat(49) }],
    ["negative avgAcvUsd", { avgAcvUsd: -1 }],
    ["inverted acvBand", { acvBand: { minUsd: 100_000, maxUsd: 50_000 } }],
    ["negative closedWonArrInfluencedUsd", { closedWonArrInfluencedUsd: -10 }],
    ["showRatePct > 100", { showRatePct: 101 }],
    ["aeAcceptanceRatePct < 0", { aeAcceptanceRatePct: -1 }],
    ["oppToCloseRatePct > 100", { oppToCloseRatePct: 120 }],
    ["conversationToMeetingPct > 100", { conversationToMeetingPct: 105 }],
    ["coldEmailReplyRatePct < 0", { coldEmailReplyRatePct: -0.1 }],
    ["activityToMeetingRatio > 32 chars", { activityToMeetingRatio: "a".repeat(33) }],
    ["rampSpeed > 80 chars", { rampSpeed: "r".repeat(81) }],
    ["inboundSla > 48 chars", { inboundSla: "s".repeat(49) }],
    ["progressionNote > 80 chars", { progressionNote: "p".repeat(81) }],
  ];
  for (const [label, bad] of invalidCases) {
    assert.equal(ScopeHeaderSchema.safeParse(bad).success, false, `must reject ${label}`);
  }
  assert.equal(
    ResumeDataSchema.safeParse({ ...userSample(), activeStakeholders: ["CEO"] }).success,
    false
  );
});

// ---------------------------------------------------------------------------
// 3. Fail-Closed Masking (Header, Performance Snapshot, Real .docx/.pdf Bytes)
// ---------------------------------------------------------------------------

test("SL-6 fail-closed masking: omits pipeline/ARR $, converts avgAcvUsd to band, strips user-typed $ in free text, honors additive rule, never prints tools", () => {
  const r = sdrProofResume({ masked: false, includeSnapshot: true });
  const role = r.workExperience[0];
  // Inject user-typed $ clauses alongside safe proof clauses in every new free-text field
  role.scopeHeader.teamRank = "#2 of 14 SDRs · $1.8M quota";
  role.scopeHeader.rampSpeed = "Hit 100% quota in 6 weeks · $450K ramp pipeline";
  role.scopeHeader.inboundSla = "< 5 min speed-to-lead SLA · $300K inbound pipe";
  role.scopeHeader.progressionNote = "Promoted to Senior SDR in 11 months · $95K OTE";
  role.scopeHeader.activityToMeetingRatio = "1 meeting per 6 convos · $15K";

  // Unmasked header shows raw dollars + ACV, never tools
  const unmasked = buildScopeHeader(role.scopeHeader, "SDR_BDR", { mask: false });
  assert.ok(unmasked.text.includes("$95K ACV"), unmasked.text);
  assert.ok(unmasked.text.includes("$3.6M Qualified Pipeline Sourced"), unmasked.text);
  assert.ok(unmasked.text.includes("$1.2M Closed-Won ARR Influenced"), unmasked.text);
  for (const tool of ["Salesforce", "Outreach", "Gong", "Clay"]) {
    assert.ok(!unmasked.text.includes(tool), `tool ${tool} must never appear in buildScopeHeader`);
  }

  // Masked header: ZERO raw $, ACV converted to $75K–$150K band, safe clauses/rates/ranks kept
  const masked = buildScopeHeader(role.scopeHeader, "SDR_BDR", { mask: true });
  assert.deepEqual(findRawDollarFigures(masked.text), [], `masked header leaked $: ${masked.text}`);
  assert.ok(masked.text.includes("$75K–$150K ACV"), masked.text);
  assert.ok(masked.text.includes("Outbound"), masked.text);
  assert.ok(masked.text.includes("#2 of 14 SDRs"), masked.text);
  assert.ok(masked.text.includes("84% Show Rate"), masked.text);
  assert.ok(masked.text.includes("91% AE Acceptance"), masked.text);
  assert.ok(masked.text.includes("24 Qualified Meetings/Mo"), masked.text);
  assert.ok(masked.text.includes("Hit 100% quota in 6 weeks"), masked.text);
  assert.ok(masked.text.includes("< 5 min speed-to-lead SLA"), masked.text);
  assert.ok(masked.text.includes("Promoted to Senior SDR in 11 months"), masked.text);
  for (const forbidden of ["$3.6M", "$1.2M", "$95K", "$1.8M", "$450K", "$300K", "$15K", "$1.1M", "$780K"]) {
    assert.ok(!masked.text.includes(forbidden), `masked header leaked ${forbidden}`);
  }

  // Additive mask rule: per-role confidentialityMode=true stays masked even when global maskCurrentRoles=false
  role.scopeHeader.confidentialityMode = true;
  const effective = applyEffectiveMasks(r, false);
  assert.equal(effective.workExperience[0].scopeHeader.confidentialityMode, true);
  const snapMasked = buildPerformanceSnapshot(effective, { maskCurrentRoles: false });
  assert.equal(snapMasked.length, 2);
  for (const line of snapMasked) {
    assert.deepEqual(findRawDollarFigures(line.text), [], `snapshot leaked $: ${line.text}`);
    for (const tool of ["Salesforce", "Outreach", "Gong", "Clay"]) {
      assert.ok(!line.text.includes(tool), `snapshot must not list tool ${tool}`);
    }
  }
  assert.ok(snapMasked[0].text.includes("96%–134% Quota Attainment"), snapMasked[0].text);
  assert.ok(snapMasked[0].text.includes("#2 of 14 SDRs"), snapMasked[0].text);
  assert.ok(snapMasked[1].text.includes("84% Show Rate") && snapMasked[1].text.includes("91% AE Acceptance"), snapMasked[1].text);
  assert.ok(snapMasked[1].text.includes("$75K–$150K ACV"), snapMasked[1].text);
});

test("SL-7 real .docx and .pdf bytes across all 4 templates: Performance Snapshot linear order, zero tables/boxes, zero masked $ leaks", async () => {
  for (const templateId of TEMPLATE_IDS) {
    for (const masked of [false, true]) {
      const r = sdrProofResume({ masked, includeSnapshot: true });
      r.templateSettings.templateId = templateId;
      // Inject $ in free-text proof fields to prove end-to-end byte-level stripping when masked
      r.workExperience[0].scopeHeader.teamRank = "#2 of 14 SDRs · $1.8M plan";
      r.workExperience[0].scopeHeader.rampSpeed = "Hit 100% quota in 6 weeks · $400K pipe";
      // When masked, also mask Role B so the entire document can be asserted $0-free
      if (masked) {
        r.workExperience[1].scopeHeader.confidentialityMode = true;
      }

      const dRes = await postExport("docx", { resume: r, options: { maskCurrentRoles: masked } });
      const pRes = await postExport("pdf", { resume: r, options: { maskCurrentRoles: masked } });
      assert.equal(dRes.status, 200, `${templateId} docx mask=${masked}`);
      assert.equal(pRes.status, 200, `${templateId} pdf mask=${masked}`);

      const dBytes = await bytesOf(dRes);
      const pBytes = await bytesOf(pRes);
      const dText = norm(await extractDocxText(dBytes));
      const pText = norm(await extractPdfText(pBytes));

      // OpenXML hygiene: zero tables, zero textboxes, zero headers/footers
      const zip = await JSZip.loadAsync(dBytes);
      const xml = await zip.file("word/document.xml")!.async("string");
      assert.doesNotMatch(xml, /<w:tbl[\s>/]|<w:txbxContent|<w:drawing|<w:pict/);
      assert.ok(!Object.keys(zip.files).some((n) => /word\/(?:header|footer)/i.test(n)));

      const nextSection =
        templateId === "ModernTech" || templateId === "HybridPivot" ? "Skills" : "Work Experience";

      for (const [fmt, text] of [["docx", dText], ["pdf", pText]] as const) {
        // Contact channels visible; STAR vault and stakeholder enum metadata never rendered
        assert.ok(text.includes("jordan.rivera@candidate.test") && text.includes("415-555-0192"), `${fmt} contact`);
        assert.doesNotMatch(text, /STAR-VAULT-PRIVATE|CROSS_STAKEHOLDER|activeStakeholders|includePerformanceSnapshot/);

        // Strict linear reading order: Summary -> Performance Snapshot -> Execution & Scope -> Skills/Work Experience
        const sumIdx = text.indexOf("Summary");
        const snap1Idx = text.indexOf("Performance Snapshot:");
        const snap2Idx = text.indexOf("Execution & Scope:");
        const nextIdx = text.indexOf(nextSection);
        assert.ok(sumIdx >= 0 && snap1Idx > sumIdx && snap2Idx > snap1Idx && nextIdx > snap2Idx, `${templateId} ${fmt} order`);

        // Safe rates & rank intact in both modes
        assert.ok(text.includes("84% Show Rate") && text.includes("91% AE Acceptance"), `${fmt} rates`);
        assert.ok(text.includes("#2 of 14 SDRs"), `${fmt} rank`);

        if (masked) {
          assert.deepEqual(findRawDollarFigures(text), [], `${templateId} ${fmt} leaked raw $`);
          assert.ok(text.includes("$75K–$150K ACV"), `${fmt} derived ACV band`);
          assert.doesNotMatch(text, /\$1\.2M|\$3\.6M|\$95K|\$1\.8M|\$400K|\$1\.4M/);
        } else {
          assert.ok(text.includes("$1.2M Closed-Won ARR Influenced"), `${fmt} unmasked ARR influenced`);
          assert.ok(text.includes("$3.6M Qualified Pipeline Sourced"), `${fmt} unmasked pipeline`);
        }
      }
    }
  }
});

test("SL-8 Tab 4 Real-Bytes ATS Audit passes all checks with Performance Snapshot in unmasked and masked modes", async () => {
  for (const masked of [false, true]) {
    const r = sdrProofResume({ masked, includeSnapshot: true });
    if (masked) r.workExperience[1].scopeHeader.confidentialityMode = true;
    const res = await runAtsAudit({
      resume: projectForDownload(r),
      options: { maskCurrentRoles: masked },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
    if (res.body.status !== "ok") return;
    for (const check of res.body.checks) {
      assert.ok(
        check.status === "pass" || check.status === "na",
        `check ${check.id} failed/warned (mask=${masked}): ${JSON.stringify(check.findings)}`
      );
    }
    assert.equal(res.body.score.value, 100);
  }
});

// ---------------------------------------------------------------------------
// 4. Gate 1 Isolation, Priority Matrix Bullet Ordering & Downstream Channels
// ---------------------------------------------------------------------------

test("SL-9 Gate 1 role isolation & Priority Matrix ordering: Role A proof metrics never attest on Role B, and CROSS_STAKEHOLDER orders bullets 1 -> 4", async () => {
  const r = sdrProofResume({ masked: false });
  // Equip Role A with 4 confirmed wins (intentionally placed in reverse order in Tab 1: Ramp, Conv, Show, Quota)
  r.workExperience[0].bullets = [
    {
      id: "w-ramp",
      framework: "XYZ",
      finalBullet: "Draft ramp line.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Hit 100% quota in 6 weeks vs 3-mo benchmark",
        coreKpi: "Hit 100% quota in 6 weeks vs 3-mo benchmark",
        action: "completing daily call-coaching drills",
        tools: ["Gong"],
        category: "outcome",
      },
    },
    {
      id: "w-conv",
      framework: "XYZ",
      finalBullet: "Draft conversion line.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Lifted cold email reply rate to 11.5% and conversation-to-meeting rate to 16.7%",
        coreKpi: "11.5%",
        action: "sequencing CFO trigger signals",
        tools: ["Clay"],
        category: "outcome",
      },
    },
    {
      id: "w-show",
      framework: "XYZ",
      finalBullet: "Draft show rate line.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Achieved 84% show rate and 91% AE acceptance rate",
        coreKpi: "84%",
        action: "sending executive agenda recaps",
        tools: ["Salesforce"],
        category: "outcome",
      },
    },
    {
      id: "w-quota",
      framework: "XYZ",
      finalBullet: "Draft quota line.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Reached 134% of Q3 2025 SQO quota and influenced $1.2M in closed-won ARR",
        coreKpi: "134%",
        action: "multi-threading finance committees",
        tools: ["LinkedIn Sales Navigator"],
        category: "outcome",
      },
    },
  ];

  // Try to borrow Role A's metrics (84% show rate, 91% AE acceptance, $1.2M ARR influenced, #2 of 14 SDRs) onto Role B!
  r.workExperience[1].bullets = [
    {
      id: "steal-show",
      framework: "XYZ",
      finalBullet: "Draft.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Achieved 84% show rate",
        coreKpi: "84%",
        action: "sending calendar reminders",
        tools: ["HubSpot"],
        category: "outcome",
      },
    },
    {
      id: "steal-arr",
      framework: "XYZ",
      finalBullet: "Draft.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Influenced $1.2M in closed-won ARR",
        coreKpi: "$1.2M",
        action: "prospecting operations directors",
        tools: ["Apollo"],
        category: "outcome",
      },
    },
    {
      id: "steal-rank",
      framework: "XYZ",
      finalBullet: "Draft.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Ranked #2 of 14 SDRs",
        coreKpi: "#2 of 14 SDRs",
        action: "running outbound cadences",
        tools: ["HubSpot"],
        category: "outcome",
      },
    },
    {
      id: "legit-b",
      framework: "XYZ",
      finalBullet: "Draft.",
      verifiedMetrics: [],
      confirmedWin: {
        outcome: "Achieved 108% of Quarterly Meeting quota",
        coreKpi: "108%",
        action: "building vertical account lists",
        tools: ["HubSpot"],
        category: "outcome",
      },
    },
  ];

  // Direct Gate 1 checks: Role A verifies all 4; Role B rejects all 3 stolen claims and verifies only its own
  assert.ok(choicesForWin(r, "role-a", "w-quota", false).length > 0);
  assert.ok(choicesForWin(r, "role-a", "w-show", false).length > 0);
  assert.ok(choicesForWin(r, "role-a", "w-conv", false).length > 0);
  assert.ok(choicesForWin(r, "role-a", "w-ramp", false).length > 0);
  // Masked Role A rejects $1.2M closed-won ARR influenced claim, while keeping percentage show-rate claim!
  assert.equal(choicesForWin(r, "role-a", "w-quota", true).length, 0, "masked role rejects $1.2M ARR claim");
  assert.ok(choicesForWin(r, "role-a", "w-show", true).length > 0, "masked role keeps 84%/91% claim");

  assert.equal(choicesForWin(r, "role-b", "steal-show", false).length, 0);
  assert.equal(choicesForWin(r, "role-b", "steal-arr", false).length, 0);
  assert.equal(choicesForWin(r, "role-b", "steal-rank", false).length, 0);
  assert.equal(
    verifyClaim(
      r,
      "role-b",
      "steal-show",
      false,
      "Achieved 84% show rate by sending calendar reminders using HubSpot.",
      "XYZ"
    ),
    null
  );
  assert.ok(choicesForWin(r, "role-b", "legit-b", false).length > 0);

  // Full /api/tailor-resume call with CROSS_STAKEHOLDER active: Role A's proposals must rank w-quota -> w-show -> w-conv -> w-ramp!
  const res = await handleTailor(
    new Request("http://localhost/api/tailor-resume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        resume: projectForTailoring(r),
        target: { description: "Enterprise SDR role focused on outbound pipeline generation." },
        maskCurrent: false,
      }),
    }),
    null
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as TailorResult;
  const roleAProposals = body.proposals.filter((p) => p.roleId === "role-a");
  assert.deepEqual(
    roleAProposals.map((p) => p.bulletId),
    ["w-quota", "w-show", "w-conv", "w-ramp"],
    "Priority Matrix orders Bullet 1 (Quota+ARR) -> Bullet 2 (Show+Acceptance) -> Bullet 3 (Conversion) -> Bullet 4 (Ramp)"
  );
  const roleBProposals = body.proposals.filter((p) => p.roleId === "role-b");
  assert.deepEqual(roleBProposals.map((p) => p.bulletId), ["legit-b"]);
});

test("SL-10 Commercial Guardrail Scanner recognizes proof metrics and tips on raw dial volume when SDR_MANAGER / CROSS_STAKEHOLDER is active", () => {
  const r = maskSafeSample();
  const sdr = r.workExperience[2];
  sdr.scopeHeader.sdr.sqoOrMeetingAttainmentPct = null;
  sdr.scopeHeader.sdr.pipelineSourcedUsd = null;
  sdr.scopeHeader.roleTools = ["Outreach", "Gong"];
  // Without any proof metric -> SDR_MISSING_OUTCOME_SCORECARD fires
  assert.ok(
    runCommercialGuardrailScan({ roleTrack: "SDR_BDR", workExperience: [sdr] }).findings.some(
      (f) => f.ruleCode === "SDR_MISSING_OUTCOME_SCORECARD"
    )
  );
  // Adding showRatePct satisfies outcome proof
  sdr.scopeHeader.showRatePct = 85;
  assert.ok(
    !runCommercialGuardrailScan({ roleTrack: "SDR_BDR", workExperience: [sdr] }).findings.some(
      (f) => f.ruleCode === "SDR_MISSING_OUTCOME_SCORECARD"
    )
  );

  // Raw dial volume anchored to pipeline: silent without SDR_MANAGER lens, tips when SDR_MANAGER or CROSS_STAKEHOLDER is active and conversion/show rates are absent
  sdr.scopeHeader.showRatePct = undefined;
  sdr.bullets = [
    {
      id: "dial-1",
      rawText: "",
      framework: "XYZ",
      finalBullet: "Sourced $1.2M in pipeline by making 85 cold calls per day across target accounts.",
      verifiedMetrics: [],
    },
  ];
  assert.ok(
    !runCommercialGuardrailScan({ roleTrack: "SDR_BDR", workExperience: [sdr] }).findings.some(
      (f) => f.ruleCode === "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF"
    )
  );
  const withLens = runCommercialGuardrailScan({
    roleTrack: "SDR_BDR",
    workExperience: [sdr],
    activeStakeholders: ["SDR_MANAGER"],
  });
  assert.ok(
    withLens.findings.some((f) => f.ruleCode === "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF")
  );
  // Once showRatePct is entered, the tip clears
  sdr.scopeHeader.showRatePct = 84;
  assert.ok(
    !runCommercialGuardrailScan({
      roleTrack: "SDR_BDR",
      workExperience: [sdr],
      activeStakeholders: ["SDR_MANAGER"],
    }).findings.some((f) => f.ruleCode === "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF")
  );
});

test("SL-11 Tab 5 LinkedIn Sync: front-loads Segment + Motion + masked Attainment, includes ACV band in Role Intro, orders highlights per Priority Matrix, zero $ leaks", async () => {
  const r = sdrProofResume({ masked: true });
  r.workExperience[0].scopeHeader.teamRank = "#2 of 14 SDRs · $1.8M plan";
  r.workExperience[1].scopeHeader.confidentialityMode = true;

  const li = await runLinkedInSync(
    {
      resume: ResumeDataSchema.parse(projectForLinkedIn(r)),
      target: null,
      maskCurrentRoles: true,
      resumeMaskCurrentRoles: true,
      existingLinkedinText: "",
      privateFieldsDiscarded: 0,
    },
    null
  );
  assert.equal(li.status, "ok");
  if (li.status !== "ok") return;

  // Headline front-loads verified title, Segment, Motion, and whole-range attainment
  assert.ok(li.headline.text.includes("Enterprise FinTech"), li.headline.text);
  assert.ok(li.headline.text.includes("Outbound"), li.headline.text);
  assert.ok(li.headline.text.includes("Quota attainment 96%–134% across 3 periods"), li.headline.text);
  assert.ok(li.about.aboveFold.includes("Outbound"), li.about.aboveFold);
  assert.ok(li.about.aboveFold.includes("Enterprise FinTech"), li.about.aboveFold);

  // Role intro has buyer-safe Outbound motion + derived $75K–$150K ACV band
  const expA = li.experience.find((e) => e.roleId === "role-a")!;
  assert.match(expA.opening, /outbound conversations/i);
  assert.ok(expA.opening.includes("$75K–$150K ACV"), expA.opening);

  // Adapted bullet highlights are ordered per Cross-Stakeholder Priority Matrix (Quota -> Show/AE Acceptance -> Conversion -> Ramp) and non-verbatim
  const bulletTexts = expA.highlights.filter((h) => h.source === "bullet").map((h) => h.text);
  assert.equal(bulletTexts.length, 4);
  assert.match(bulletTexts[0], /134% of Q3 2025 SQO quota/);
  assert.match(bulletTexts[1], /84% show rate and 91% AE acceptance rate/);
  assert.match(bulletTexts[2], /11\.5%/);
  assert.match(bulletTexts[3], /new-hire ramp/);

  // Zero raw $ anywhere in public LinkedIn copy; all parity checks pass
  const publicJson = JSON.stringify({
    headline: li.headline,
    about: li.about,
    experience: li.experience,
    pinnedSkills: li.pinnedSkills,
  });
  assert.doesNotMatch(publicJson, /\$1\.2M|\$3\.6M|\$95K|\$1\.8M|\$1\.1M|\$780K|\$1\.4M|STAR-VAULT-PRIVATE/);
  assert.ok(!li.parity.generated.checks.some((c) => c.status === "fail"), JSON.stringify(li.parity.generated));
});

test("SL-12 Tab 6 STAR Interview Prep surfaces unmasked proof metrics in the Private Brag Book while isolating STAR notes and stripping contact channels", async () => {
  const raw = sdrProofResume({ masked: true });
  const projected = projectForInterview(raw);
  assert.equal(projected.contact.email, "withheld@privacy.invalid");
  assert.equal(projected.contact.phone, "");
  assert.equal(projected.contact.linkedinUrl, "");

  const out = await runStarInterviewPrep(
    {
      resume: projected,
      target: null,
      generatedOn: "2026-12-07",
      privateFieldsDiscarded: 0,
    },
    null
  );
  assert.equal(out.status, "ok");
  if (out.status !== "ok") return;

  const roleARows = out.scorecard.filter((s) => s.roleId === "role-a");
  const byMetric = new Map(roleARows.map((s) => [s.metric, s.value]));
  assert.equal(byMetric.get("Sales motion"), "Outbound");
  assert.equal(byMetric.get("Team rank"), "#2 of 14 SDRs");
  assert.equal(byMetric.get("Average ACV"), "$95K");
  assert.equal(byMetric.get("Closed-won ARR influenced"), "$1.2M", "unmasked in private brag book");
  assert.equal(byMetric.get("Meetings held (show rate)"), "84%");
  assert.equal(byMetric.get("AE acceptance rate (SAOs)"), "91%");
  assert.equal(byMetric.get("Ramp speed"), "Hit 100% quota in 6 weeks vs 3-mo benchmark");

  const md = buildBragBookMarkdown({
    fullName: raw.contact.fullName,
    generatedOn: "2026-12-07",
    result: out,
  });
  assert.ok(md.includes("PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN)"));
  assert.ok(md.includes("Closed-won ARR influenced | — | $1.2M"));
  assert.ok(md.includes("Meetings held (show rate) | — | 84%"));
  assert.ok(md.includes("AE acceptance rate (SAOs) | — | 91%"));
  assert.ok(md.includes("STAR-VAULT-PRIVATE-9912"), "private brag book is the ONLY consumer of STAR notes");
});

// ---------------------------------------------------------------------------
// 5. UI Source & Focus-ID Integrity
// ---------------------------------------------------------------------------

test("SL-13 UI invariants: + Add Stakeholder nowrap buttons, zero uppercase, zero TS parameter properties, and every focusDomIdForField target exists in Tab 1", () => {
  const editorDir = new URL("../src/components/editor/", import.meta.url);
  for (const f of readdirSync(editorDir).filter((x) => /\.tsx?$/.test(x))) {
    const src = read(`src/components/editor/${f}`);
    assert.ok(!/\buppercase\b|\bnormal-case\b/.test(src), `${f} must not use uppercase/normal-case`);
    assert.doesNotMatch(src, /constructor\s*\(\s*(?:public|private|protected|readonly)\b/);
  }
  for (const f of ["src/lib/resume/stakeholders.ts", "src/lib/resume/performanceSnapshot.ts"]) {
    const src = read(f);
    assert.doesNotMatch(src, /constructor\s*\(\s*(?:public|private|protected|readonly)\b/);
  }

  const controls = read("src/components/editor/StakeholderLensControls.tsx");
  const proofUi = read("src/components/editor/StakeholderProofFields.tsx");
  const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
  const newTracks = read("src/components/editor/NewTrackScorecardFields.tsx");
  const picker = read("src/components/editor/RoleToolPicker.tsx");

  // Every <button> in StakeholderLensControls.tsx has shrink-0 and whitespace-nowrap
  for (const tag of [...controls.matchAll(/<button\b(?:=>|[^>])*>/g)].map((m) => m[0])) {
    assert.match(tag, /\bwhitespace-nowrap\b/, tag);
    assert.match(tag, /\bshrink-0\b/, tag);
  }
  assert.ok(controls.includes("+ Add Stakeholder"));
  assert.ok(controls.includes("Resume vs. LinkedIn Placement Guide"));
  assert.ok(proofUi.includes("Commercial Proof &amp; Conversion Metrics"));

  // Every DOM focus target prefix returned by focusDomIdForField exists in Tab 1 editor sources
  const combinedUi = [tab1, proofUi, newTracks, picker].join("\n");
  const r = sdrProofResume();
  const allKeys: StakeholderFieldKey[] = [
    "quotaAttainment",
    "teamRank",
    "pipelineSourced",
    "closedWonArrInfluencedUsd",
    "showRatePct",
    "aeAcceptanceRatePct",
    "oppToCloseRatePct",
    "qualifiedMeetingsPerMonth",
    "segmentOrTerritory",
    "avgAcvUsd",
    "motion",
    "targetPersona",
    "conversationToMeetingPct",
    "coldEmailReplyRatePct",
    "activityToMeetingRatio",
    "rampSpeed",
    "inboundSla",
    "progressionNote",
    "dates",
    "roleTools",
    "methodologies",
    "outboundMotionTags",
    "skills",
    "bullets",
  ];
  for (const key of allKeys) {
    const domId = focusDomIdForField(r, r.workExperience[0], key);
    const prefix = domId.replace(/role-a.*$/, "");
    assert.ok(combinedUi.includes(prefix), `DOM id prefix "${prefix}" (for ${key}) must exist in Tab 1 UI`);
  }
});
