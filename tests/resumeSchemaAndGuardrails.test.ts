import test from "node:test";
import assert from "node:assert/strict";
import {
  ResumeBulletSchema,
  ResumeDataSchema,
  createEmptyWorkExperience,
  formatScopeHeaderLines,
  toAtsExportPayload,
} from "../src/lib/schema/resumeSchema.ts";
import {
  runCommercialGuardrailScan,
  sanitizeSubAgentFindings,
} from "../src/lib/guardrails/commercialScanner.ts";

test("1. ResumeBulletSchema permits XYZ and CAR, and strictly rejects STAR", () => {
  const validXyz = ResumeBulletSchema.safeParse({
    rawText: "Closed net-new revenue",
    framework: "XYZ",
    finalBullet:
      "Closed $842.4K in net-new ARR (162% of quota) by running multi-threaded MEDDPICC cycles across mid-market accounts.",
    verifiedMetrics: ["$842.4K", "162% of quota"],
  });
  assert.equal(validXyz.success, true);

  const validCar = ResumeBulletSchema.safeParse({
    rawText: "Built outbound trigger playbook",
    framework: "CAR",
    finalBullet:
      "Eliminated cold-list decay by engineering a Clay waterfall enrichment playbook, lifting connect-to-meeting conversion.",
    verifiedMetrics: [],
  });
  assert.equal(validCar.success, true);

  const rejectedStar = ResumeBulletSchema.safeParse({
    rawText: "Situation task action result",
    framework: "STAR",
    finalBullet: "Some bullet",
    verifiedMetrics: [],
  });
  assert.equal(rejectedStar.success, false);
  assert.match(
    rejectedStar.error.issues[0].message,
    /STAR formatting is strictly banned/
  );
});

test("2. Empty factory never pre-fills fake percentages or dollar amounts", () => {
  const blank = createEmptyWorkExperience("exp-1");
  assert.equal(blank.scopeHeader.sdr.sqoOrMeetingAttainmentPct, null);
  assert.equal(blank.scopeHeader.sdr.pipelineSourcedUsd, null);
  assert.equal(blank.scopeHeader.ae.multiYearAttainment.length, 0);
  assert.equal(blank.scopeHeader.ae.acv, null);
  assert.equal(blank.scopeHeader.ae.winRate, null);
  assert.equal(blank.scopeHeader.cs.bookSizeArr, null);
  assert.equal(blank.scopeHeader.cs.nrrPct, null);
  assert.equal(blank.scopeHeader.cs.grrPct, null);
  assert.equal(blank.scopeHeader.cs.expansionArr, null);
});

test("3. Scope header formatter renders compact 1-2 lines before bullets & honors confidentialityMode", () => {
  const exp = createEmptyWorkExperience("exp-ae");
  exp.company = "Acme Cloud";
  exp.roleTitle = "Senior Account Executive";
  exp.scopeHeader.segmentOrTerritory = "Mid-Market · West";
  exp.scopeHeader.targetPersona = "VP Operations, CFO";
  exp.scopeHeader.ae = {
    multiYearAttainment: [
      {
        fiscalYear: "FY24",
        attainmentPct: 94,
        closedAmount: 752000,
        quotaAmount: 800000,
      },
      {
        fiscalYear: "FY25",
        attainmentPct: 162,
        closedAmount: 842400,
        quotaAmount: 520000,
      },
    ],
    acv: 48000,
    salesCycleLength: "60 days",
    winRate: 31,
    rankOrClub: "President's Club FY25",
    methodologies: ["MEDDPICC", "Challenger"],
    tools: ["Salesforce", "Gong", "Clari"],
  };

  // 2026-12 contract: ONE labelled paragraph "Scope: … | Attainment: …" (wraps to 1–2 lines).
  const unmaskedLines = formatScopeHeaderLines(
    exp.scopeHeader,
    "ACCOUNT_EXECUTIVE"
  );
  assert.equal(unmaskedLines.length, 1);
  assert.match(unmaskedLines[0], /^Scope: Mid-Market · West \(VP Operations, CFO · \$48K ACV · 60 days cycle · 31% win rate\)/);
  assert.match(unmaskedLines[0], /\| Attainment: FY25: 162% \(\$842\.4K\/\$520K\) · FY24: 94% \(\$752K\/\$800K\) · President's Club FY25$/);

  // Mask Raw Dollar Quotas (confidentialityMode) -> % + deal-size band, no raw $
  exp.scopeHeader.confidentialityMode = true;
  const maskedLines = formatScopeHeaderLines(
    exp.scopeHeader,
    "ACCOUNT_EXECUTIVE"
  );
  assert.doesNotMatch(maskedLines.join(" "), /\$752K|\$800K|\$48K|\$842|\$520K/);
  assert.match(maskedLines[0], /\$25K–\$75K ACV/);
  assert.match(maskedLines[0], /FY25: 162% · FY24: 94%/);
});

test("4. Guardrail Scanner flags generic activity claims & fluff unless anchored to outcomes", () => {
  const exp = createEmptyWorkExperience("exp-sdr");
  exp.company = "Outbound Co";
  exp.roleTitle = "SDR";
  exp.bullets = [
    {
      rawText: "",
      framework: "XYZ",
      finalBullet: "Made 80 cold calls/day and sent 500 emails to prospects.",
      verifiedMetrics: [],
    },
    {
      rawText: "",
      framework: "CAR",
      finalBullet:
        "Trusted relationship builder who managed key accounts across North America.",
      verifiedMetrics: [],
    },
    {
      rawText: "",
      framework: "XYZ",
      finalBullet:
        "Sourced $90K/month in qualified pipeline (130% of meeting quota) via intent-triggered outbound sequences.",
      verifiedMetrics: ["$90K/month", "130%"],
    },
  ];

  const scan = runCommercialGuardrailScan({
    roleTrack: "SDR_BDR",
    workExperience: [exp],
  });

  const bullet0Findings = scan.findings.filter((f) => f.bulletIndex === 0);
  const bullet1Findings = scan.findings.filter((f) => f.bulletIndex === 1);
  const bullet2Findings = scan.findings.filter((f) => f.bulletIndex === 2);

  assert.ok(
    bullet0Findings.some((f) => f.ruleCode === "UNANCHORED_ACTIVITY_CLAIM"),
    "Should flag 'made 80 cold calls/day' and 'sent 500 emails'"
  );
  assert.ok(
    bullet1Findings.some((f) => f.ruleCode === "GENERIC_FLUFF_PHRASE"),
    "Should flag 'relationship builder' and 'managed key accounts'"
  );
  assert.equal(
    bullet2Findings.length,
    0,
    "Clean pipeline-anchored XYZ bullet should produce zero warnings"
  );

  // Verify scaffolds contain ZERO fabricated numbers
  for (const f of scan.findings) {
    if (f.anchorPromptScaffold) {
      assert.doesNotMatch(f.anchorPromptScaffold, /\d/);
    }
  }
});

test("5. Guardrail Scanner triggers exact AE multi-year Credibility Tip when only 1 peak year is entered", () => {
  const exp = createEmptyWorkExperience("exp-ae-1yr");
  exp.company = "SaaS Corp";
  exp.roleTitle = "Account Executive";
  exp.startDate = "01/2023";
  exp.endDate = "11/2025";
  exp.isCurrentRole = false;
  exp.scopeHeader.ae.multiYearAttainment = [
    {
      fiscalYear: "FY24",
      attainmentPct: 145,
      closedAmount: null,
      quotaAmount: null,
    },
  ];

  const scan = runCommercialGuardrailScan(
    { roleTrack: "ACCOUNT_EXECUTIVE", workExperience: [exp] },
    { month: 12, year: 2026 }
  );

  const aeTip = scan.findings.find(
    (f) => f.ruleCode === "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE"
  );
  assert.ok(aeTip, "Should trigger single-year AE credibility tip");
  assert.equal(
    aeTip.message,
    "Credibility Tip: Showing multi-year attainment—including a 90% year—builds more trust than cherry-picking a single peak year."
  );
});

test("6. Guardrail Scanner flags CS NRR entered without GRR & rejects GRR > 100% in Zod", () => {
  const exp = createEmptyWorkExperience("exp-cs");
  exp.company = "Retention AI";
  exp.roleTitle = "Senior CSM";
  exp.scopeHeader.cs.nrrPct = 118;
  exp.scopeHeader.cs.grrPct = null;

  const scan = runCommercialGuardrailScan({
    roleTrack: "CUSTOMER_SUCCESS",
    workExperience: [exp],
  });
  const csWarn = scan.findings.find(
    (f) => f.ruleCode === "CS_NRR_WITHOUT_GRR"
  );
  assert.ok(csWarn, "Should flag NRR entered without GRR");
  assert.equal(csWarn.severity, "WARNING");

  // Verify Zod blocks mathematically impossible GRR > 100%
  const invalidResume = ResumeDataSchema.safeParse({
    roleTrack: "CUSTOMER_SUCCESS",
    contact: {
      fullName: "Alex Rivera",
      email: "alex@example.com",
    },
    workExperience: [
      {
        ...exp,
        scopeHeader: {
          ...exp.scopeHeader,
          cs: { ...exp.scopeHeader.cs, grrPct: 108 },
        },
      },
    ],
  });
  assert.equal(invalidResume.success, false);
});

test("7. toAtsExportPayload strips interviewStarNotes and Sub-Agent sanitizer scrubs hallucinated numbers", () => {
  const exp = createEmptyWorkExperience("exp-clean");
  exp.company = "Cloud Inc";
  exp.roleTitle = "AE";
  exp.interviewStarNotes = {
    situation: "Inherited territory with 40% churn",
    task: "Rebuild executive sponsor cadence",
    action: "Ran multi-threaded QBRs",
    result: "Recovered renewal",
    objectionOrFailureLesson: "Engage CFO 90 days earlier",
  };

  const fullResume = ResumeDataSchema.parse({
    roleTrack: "ACCOUNT_EXECUTIVE",
    contact: { fullName: "Jordan Lee", email: "jordan@example.com" },
    workExperience: [exp],
  });

  const exported = toAtsExportPayload(fullResume);
  assert.equal(
    "interviewStarNotes" in exported.workExperience[0],
    false,
    "interviewStarNotes must never leak into ATS export payload"
  );

  // Verify Sub-Agent zero-hallucination scrubber strips invented $420K / 138%
  const scrubbed = sanitizeSubAgentFindings(exp, [
    {
      id: "sub-1",
      experienceId: exp.id,
      fieldTarget: "bullets.0.finalBullet",
      ruleCode: "UNANCHORED_ACTIVITY_CLAIM",
      severity: "WARNING",
      title: "Anchor activity",
      message: "Add pipeline outcome",
      anchorPromptScaffold:
        "Sourced $420K in pipeline (138% of quota) via outbound.",
      source: "SUB_AGENT",
    },
  ]);
  assert.doesNotMatch(scrubbed[0].anchorPromptScaffold!, /420|138/);
  assert.match(scrubbed[0].anchorPromptScaffold!, /\[YOUR VERIFIED METRIC\]/);
});
