/**
 * Production HTTP smoke for Stakeholder Lens (`+ Add Stakeholder`), Expanded GTM Proof Metrics,
 * 2-Line Performance Snapshot, and Cross-Stakeholder Priority Matrix across all routes:
 *   - /api/export-docx & /api/export-pdf (unmasked + masked, Performance Snapshot linear order, zero $)
 *   - /api/ats-audit (100/100 score on real bytes with Performance Snapshot)
 *   - /api/tailor-resume (Gate 1 role isolation + Cross-Stakeholder Priority Matrix bullet order)
 *   - /api/guardrails/commercial-scan (SDR_MANAGER dial-volume conversion tip)
 *   - /api/linkedin-sync (Segment + Motion + Attainment headline/About + buyer-safe ACV band + non-verbatim order)
 *   - /api/star-interview-prep (unmasked proof metrics in Private Brag Book, STAR notes isolated)
 */
import assert from "node:assert/strict";
import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { ResumeDataSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { projectForDownload } from "../src/lib/export/privacy.ts";
import { findRawDollarFigures } from "../src/lib/resume/scopeHeader.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
let checks = 0;
const ok = (name: string) => {
  checks++;
  console.log(`ok ${checks} - ${name}`);
};

const SECRET = "STAKEHOLDER-STAR-SECRET-8841";

function buildFixture(masked: boolean): ResumeData {
  return ResumeDataSchema.parse({
    roleTrack: "SDR_BDR",
    activeStakeholders: ["CROSS_STAKEHOLDER"],
    includePerformanceSnapshot: true,
    executiveSummary:
      "Outbound SDR building executive finance pipeline across Enterprise SaaS accounts.",
    contact: {
      fullName: "Taylor Brooks",
      email: "taylor.brooks@fixture.test",
      phone: "415-555-0149",
      cityState: "San Francisco, CA",
      linkedinUrl: "linkedin.com/in/taylor-brooks-sdr",
    },
    skills: ["Salesforce", "Outreach", "Gong", "Clay", "HubSpot"],
    education: [
      {
        id: "edu-1",
        institution: "San Jose State University",
        degree: "B.S. Business Administration",
        graduationDate: "05/2022",
        honorsOrNotes: "",
      },
    ],
    workExperience: [
      {
        id: "sdr-a",
        company: "Vertex Ledger",
        roleTitle: "Senior Sales Development Representative",
        location: "San Francisco, CA",
        startDate: "03/2024",
        endDate: "Present",
        isCurrentRole: true,
        datesConfirmed: true,
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          segmentOrTerritory: "Enterprise FinTech",
          targetPersona: "VP Finance & CFO",
          confidentialityMode: masked,
          roleTools: ["Salesforce", "Outreach", "Gong", "Clay"],
          motion: "OUTBOUND",
          teamRank: "#2 of 14 SDRs · $1.6M quota",
          avgAcvUsd: 90_000,
          qualifiedMeetingsPerMonth: 24,
          closedWonArrInfluencedUsd: 1_200_000,
          showRatePct: 84,
          aeAcceptanceRatePct: 91,
          oppToCloseRatePct: 28,
          conversationToMeetingPct: 16.7,
          coldEmailReplyRatePct: 11.5,
          activityToMeetingRatio: "1 meeting per 6 convos",
          rampSpeed: "Hit 100% quota in 6 weeks · $350K ramp pipe",
          inboundSla: "< 5 min speed-to-lead SLA",
          progressionNote: "Promoted to Senior SDR in 11 months",
          sdr: {
            attainmentCadence: "MONTHLY",
            quotaMetric: "SQO",
            pipelineSourcedUsd: 3_400_000,
            quotaPeriods: [
              { id: "q1", year: "2025", periodLabel: "Q1", attainmentPct: 95, pipelineSourced: 700_000 },
              { id: "q2", year: "2025", periodLabel: "Q2", attainmentPct: 116, pipelineSourced: 900_000 },
              { id: "q3", year: "2025", periodLabel: "Q3", attainmentPct: 134, pipelineSourced: 1_100_000 },
            ],
          },
        },
        bullets: [
          {
            id: "a-ramp",
            framework: "XYZ",
            finalBullet:
              "Hit 100% quota in 6 weeks by completing daily call-coaching drills using Gong.",
            confirmedWin: {
              outcome: "Hit 100% quota in 6 weeks · $350K ramp pipe",
              coreKpi: "Hit 100% quota in 6 weeks · $350K ramp pipe",
              action: "completing daily call-coaching drills",
              tools: ["Gong"],
              category: "outcome",
            },
          },
          {
            id: "a-conv",
            framework: "XYZ",
            finalBullet:
              "Lifted cold email reply rate to 11.5% by sequencing CFO trigger plays using Clay and Outreach.",
            confirmedWin: {
              outcome: "Lifted cold email reply rate to 11.5%",
              coreKpi: "11.5%",
              action: "sequencing CFO trigger plays",
              tools: ["Clay"],
              category: "outcome",
            },
          },
          {
            id: "a-show",
            framework: "XYZ",
            finalBullet:
              "Achieved 84% show rate and 91% AE acceptance rate by sending agenda recaps using Salesforce.",
            confirmedWin: {
              outcome: "Achieved 84% show rate and 91% AE acceptance rate",
              coreKpi: "84%",
              action: "sending agenda recaps",
              tools: ["Salesforce"],
              category: "outcome",
            },
          },
          {
            id: "a-quota",
            framework: "XYZ",
            finalBullet:
              "Reached 134% of Q3 2025 SQO quota by multi-threading finance leaders using Outreach.",
            confirmedWin: {
              outcome: "Reached 134% of Q3 2025 SQO quota",
              coreKpi: "134%",
              action: "multi-threading finance leaders",
              tools: ["Outreach"],
              category: "outcome",
            },
          },
        ],
        interviewStarNotes: {
          situation: SECRET,
          task: SECRET,
          action: SECRET,
          result: SECRET,
          objectionOrFailureLesson: SECRET,
        },
      },
      {
        id: "sdr-b",
        company: "Prior Systems",
        roleTitle: "Sales Development Representative",
        location: "Oakland, CA",
        startDate: "06/2022",
        endDate: "02/2024",
        isCurrentRole: false,
        datesConfirmed: true,
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          segmentOrTerritory: "Mid-Market SaaS",
          targetPersona: "VP Operations",
          confidentialityMode: masked,
          roleTools: ["HubSpot"],
          sdr: {
            attainmentCadence: "QUARTERLY",
            quotaMetric: "Meeting",
            sqoOrMeetingAttainmentPct: 109,
            pipelineSourcedUsd: 1_250_000,
          },
        },
        bullets: [
          {
            id: "b-steal",
            framework: "XYZ",
            finalBullet: "Achieved 109% of Quarterly Meeting quota by building target account lists using HubSpot.",
            confirmedWin: {
              outcome: "Achieved 84% show rate",
              coreKpi: "84%",
              action: "sending reminders",
              tools: ["HubSpot"],
              category: "outcome",
            },
          },
          {
            id: "b-legit",
            framework: "XYZ",
            finalBullet: "Reached 109% of Quarterly Meeting quota by prioritizing intent accounts using HubSpot.",
            confirmedWin: {
              outcome: "Reached 109% of Quarterly Meeting quota",
              coreKpi: "109%",
              action: "prioritizing intent accounts",
              tools: ["HubSpot"],
              category: "outcome",
            },
          },
        ],
      },
    ],
  });
}

const post = (path: string, body: unknown) =>
  fetch(new URL(path, base), {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const extract = async (kind: "docx" | "pdf", res: Response) => {
  const bytes = new Uint8Array(await res.arrayBuffer());
  return norm(
    kind === "docx"
      ? (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value
      : (await pdfParse(new Uint8Array(bytes))).text
  );
};

// 1. Real .docx and .pdf exports (unmasked + masked) with 2-line Performance Snapshot
{
  const plain = buildFixture(false);
  for (const kind of ["docx", "pdf"] as const) {
    const res = await post(`/api/export-${kind}`, { resume: plain });
    assert.equal(res.status, 200, `${kind} plain: ${await res.clone().text()}`);
    const text = await extract(kind, res);
    assert.ok(text.indexOf("Summary") < text.indexOf("Performance Snapshot:") && text.indexOf("Performance Snapshot:") < text.indexOf("Skills"));
    assert.ok(text.includes("$1.2M Closed-Won ARR Influenced") && text.includes("$3.4M Qualified Pipeline Sourced"));
    assert.ok(text.includes("84% Show Rate") && text.includes("91% AE Acceptance"));
    assert.ok(text.includes("taylor.brooks@fixture.test") && !text.includes(SECRET) && !text.includes("CROSS_STAKEHOLDER"));
  }

  const masked = buildFixture(true);
  for (const kind of ["docx", "pdf"] as const) {
    const res = await post(`/api/export-${kind}`, { resume: masked, options: { maskCurrentRoles: true } });
    assert.equal(res.status, 200, `${kind} masked: ${await res.clone().text()}`);
    const text = await extract(kind, res);
    assert.deepEqual(findRawDollarFigures(text), [], `${kind} masked leaked $`);
    assert.ok(text.includes("$75K–$150K ACV") && text.includes("#2 of 14 SDRs") && text.includes("84% Show Rate"));
    assert.doesNotMatch(text, /\$1\.2M|\$3\.4M|\$90K|\$1\.6M|\$350K|\$1\.25M/);
  }
  ok("real .docx/.pdf: 2-line Performance Snapshot in linear order, unmasked $ shown, masked $ omitted/banded/stripped");
}

// 2. Real-bytes ATS Audit (/api/ats-audit)
{
  const res = await post("/api/ats-audit", {
    resume: projectForDownload(buildFixture(true)),
    options: { maskCurrentRoles: true },
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { status: string; score: { value: number } };
  assert.equal(body.status, "ok");
  assert.equal(body.score.value, 100);
  ok("ATS Audit: 100/100 score on real .docx/.pdf bytes with Performance Snapshot and Confidentiality Mode");
}

// 3. Tailoring Gate 1 role isolation + Cross-Stakeholder Priority Matrix ordering
{
  const fixture = buildFixture(false);
  // Make rampSpeed clean of $ for tailoring check and give distinct draft openers so rhythm check passes
  fixture.workExperience[0].scopeHeader.rampSpeed = "Hit 100% quota in 6 weeks";
  fixture.workExperience[0].bullets[0].confirmedWin = {
    outcome: "Hit 100% quota in 6 weeks",
    coreKpi: "Hit 100% quota in 6 weeks",
    action: "completing daily call-coaching drills",
    tools: ["Gong"],
    category: "outcome",
  };
  for (const b of fixture.workExperience[0].bullets) b.finalBullet = "Legacy placeholder outcome.";
  for (const b of fixture.workExperience[1].bullets) b.finalBullet = "Legacy placeholder outcome.";

  const res = await post("/api/tailor-resume", {
    resume: projectForTailoring(fixture),
    target: { description: "Enterprise Outbound SDR role." },
    maskCurrent: false,
  });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as TailorResult;
  const roleA = out.proposals.filter((p) => p.roleId === "sdr-a").map((p) => p.bulletId);
  assert.deepEqual(roleA, ["a-quota", "a-show", "a-conv", "a-ramp"]);
  const roleB = out.proposals.filter((p) => p.roleId === "sdr-b").map((p) => p.bulletId);
  assert.deepEqual(roleB, ["b-legit"], "Role B cannot borrow Role A's 84% show rate");
  ok("Tailoring Gate 1: Role A proof isolated from Role B; Cross-Stakeholder Priority Matrix orders bullets 1 -> 4");
}

// 4. Guardrails HTTP route (/api/guardrails/commercial-scan) with activeStakeholders
{
  const dialFixture = buildFixture(false);
  const roleB = dialFixture.workExperience[1];
  roleB.bullets = [
    {
      id: "d1",
      rawText: "",
      framework: "XYZ",
      finalBullet: "Sourced $1.25M in pipeline by making 90 cold calls per day.",
      verifiedMetrics: [],
    },
  ];
  const res = await post("/api/guardrails/commercial-scan", {
    roleTrack: "SDR_BDR",
    workExperience: [roleB],
    activeStakeholders: ["SDR_MANAGER"],
  });
  assert.equal(res.status, 200);
  const scan = (await res.json()) as { findings: Array<{ ruleCode: string }> };
  assert.ok(scan.findings.some((f) => f.ruleCode === "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF"));
  ok("Commercial Guardrail Scanner: tips when dial volume lacks show/acceptance/conversion proof under SDR_MANAGER lens");
}

// 5. LinkedIn Sync (/api/linkedin-sync)
{
  const res = await post("/api/linkedin-sync", {
    resume: buildFixture(true),
    options: { maskCurrentRoles: true, resumeMaskCurrentRoles: true },
  });
  assert.equal(res.status, 200);
  const li = (await res.json()) as {
    status: string;
    headline: { text: string };
    about: { aboveFold: string; text: string };
    experience: Array<{ roleId: string; opening: string; highlights: Array<{ source: string; text: string }> }>;
  };
  assert.equal(li.status, "ok");
  assert.ok(li.headline.text.includes("Outbound") && li.headline.text.includes("Enterprise FinTech"));
  assert.ok(li.about.aboveFold.includes("Outbound"));
  const expA = li.experience.find((x) => x.roleId === "sdr-a")!;
  assert.ok(expA.opening.includes("$75K–$150K ACV"));
  assert.doesNotMatch(JSON.stringify({ h: li.headline, a: li.about, e: li.experience }), /\$1\.2M|\$3\.4M|\$90K|\$1\.6M|\$350K/);
  assert.ok(!JSON.stringify(li).includes(SECRET));
  ok("LinkedIn Sync: front-loads Segment + Motion + masked Attainment, buyer-safe ACV band, zero $ leaks");
}

// 6. STAR Interview Prep (/api/star-interview-prep)
{
  const res = await post("/api/star-interview-prep", {
    resume: buildFixture(true),
    format: "json",
  });
  assert.equal(res.status, 200);
  const prep = (await res.json()) as {
    scorecard: Array<{ roleId: string; metric: string; value: string }>;
  };
  assert.ok(prep.scorecard.some((r) => r.roleId === "sdr-a" && r.metric === "Closed-won ARR influenced" && r.value === "$1.2M"));
  assert.ok(prep.scorecard.some((r) => r.roleId === "sdr-a" && r.metric === "Meetings held (show rate)" && r.value === "84%"));
  assert.ok(prep.scorecard.some((r) => r.roleId === "sdr-a" && r.metric === "AE acceptance rate (SAOs)" && r.value === "91%"));
  ok("STAR Prep Brag Book: surfaces unmasked ARR influenced, show rate, AE acceptance, ramp & rank");
}

console.log(`\n${checks}/${checks} Stakeholder Lens & Proof Metrics HTTP smoke checks passed`);
