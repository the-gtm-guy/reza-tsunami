// Mixed work history + Transferable Pivot Mode, end to end across Tab 1 (scorecards, guardrails),
// Tab 2 (tailoring rank + Gate 1), Tab 3 (HybridPivot hint), Tab 5 (LinkedIn parity) and
// Tab 6 (career-transition question). Zero fabrication is asserted at every step.
import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema, type ResumeData, type RoleTrack } from "../src/lib/schema/resumeSchema.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { runCommercialGuardrailScan } from "../src/lib/guardrails/commercialScanner.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { choicesForWin } from "../src/lib/tailor/evidence.ts";
import type { TailorProposal, TailorResult } from "../src/lib/tailor/contract.ts";
import { detectPivot, mostRecentRole, verifiedTransferableThemes } from "../src/lib/resume/pivot.ts";
import { retargetResume } from "../src/lib/resume/roleTracks.ts";
import { runLinkedInSync } from "../src/lib/linkedin/service.ts";
import { LinkedInTargetSchema, type LinkedInSyncOk } from "../src/lib/linkedin/types.ts";
import { runStarInterviewPrep } from "../src/lib/interview/service.ts";
import type { StarPrepOk } from "../src/lib/interview/types.ts";
import { bytesOf, docxText, norm, postExport } from "./helpers.ts";

const win = (id: string, finalBullet: string, outcome: string, coreKpi: string, action: string, tools: string[] = []) => ({
  id,
  finalBullet,
  framework: "XYZ" as const,
  confirmedWin: { outcome, coreKpi, action, tools, category: "outcome" as const },
});

/** Most recent role: Sales Development Manager (real SDM scorecard). Past role: GENERAL. */
function sdmHistory(target: RoleTrack): ResumeData {
  return ResumeDataSchema.parse({
    roleTrack: target,
    contact: { fullName: "Riley Chen", email: "riley.chen@mailbox.dev", phone: "415-555-0100", cityState: "Oakland, CA" },
    executiveSummary: "Sales development leader who builds outbound playbooks and ramps new reps.",
    skills: ["Outbound Playbooks", "Call Coaching", "Salesforce"],
    workExperience: [
      {
        id: "sdm",
        company: "Brightline Software",
        roleTitle: "Sales Development Manager",
        startDate: "03/2022",
        endDate: "Present",
        isCurrentRole: true,
        roleTrackOverride: "SALES_DEVELOPMENT_MANAGER",
        scopeHeader: {
          segmentOrTerritory: "Mid-Market NA",
          targetPersona: "VP Sales",
          sdm: {
            teamSize: 12,
            teamQuotaAttainmentPct: 112,
            teamPipelineSourced: 4_200_000,
            pctRepsAtQuota: 78,
            avgRampTime: "45 days",
            programsAndCoaching: ["Outbound Playbooks", "Call Coaching", "Onboarding"],
            tools: ["Outreach", "Salesforce", "Gong"],
          },
        },
        bullets: [
          win(
            "playbook",
            "Grew team quota attainment to 112% by rolling out a signal-based outbound playbook in Outreach.",
            "Reached 112% team quota attainment",
            "112% team quota attainment",
            "rolling out a signal-based outbound playbook",
            ["Outreach"],
          ),
          win(
            "ramp",
            "Shortened new-rep ramp to 45 days by launching a two-week onboarding bootcamp with call coaching.",
            "Cut average ramp time to 45 days",
            "45 days",
            // Gate 1 treats number words ("two-week") in an action as an unverified quantity.
            "launching an onboarding bootcamp with call coaching",
          ),
          win(
            "pipe",
            "Built $4.2M in team pipeline by rebuilding lead routing in Salesforce with marketing ops.",
            "Sourced $4.2M in team pipeline",
            "$4.2M",
            // Gate 2 pairs a verified tool directly with its action verb.
            "configuring Salesforce lead routing",
            ["Salesforce"],
          ),
        ],
      },
      {
        id: "ops",
        company: "Harbor Retail",
        roleTitle: "Store Manager",
        startDate: "01/2018",
        endDate: "02/2022",
        roleTrackOverride: "GENERAL",
        scopeHeader: {
          segmentOrTerritory: "Retail Operations",
          general: { kpis: [{ label: "Order cycle time", value: 11, unit: "days" }] },
        },
        bullets: [
          win(
            "cycle",
            "Lowered order cycle time to 11 days by redesigning weekly replenishment with vendors.",
            "Cut order cycle time to 11 days",
            "11 days",
            "redesigning the weekly replenishment process",
          ),
        ],
      },
    ],
  });
}

async function tailor(resume: ResumeData, description: string, edit?: Record<string, unknown>): Promise<TailorResult> {
  const res = await handleTailor(
    new Request("http://local/api/tailor-resume", { method: "POST", body: JSON.stringify({ resume, target: { description }, maskCurrent: false, edit }) }),
    null,
  );
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()) as TailorResult;
}
const editOf = (p: TailorProposal, text: string) => ({
  roleId: p.roleId, bulletId: p.bulletId, sourceVersionHash: p.sourceVersionHash, text, framework: p.framework,
});

async function linkedin(resume: ResumeData, targetJobTitle: string, tier1: string[]): Promise<LinkedInSyncOk> {
  const target = LinkedInTargetSchema.parse({ targetJobTitle, tiers: { tier1: tier1.map((term) => ({ term, tier: 1 })) } });
  const out = await runLinkedInSync(
    { resume, target, maskCurrentRoles: false, resumeMaskCurrentRoles: false, existingLinkedinText: "", privateFieldsDiscarded: 0 },
    null,
  );
  assert.equal(out.status, "ok", JSON.stringify(out));
  return out as LinkedInSyncOk;
}

async function starPrep(resume: ResumeData): Promise<StarPrepOk> {
  const out = await runStarInterviewPrep({ resume, target: null, generatedOn: "2026-12-06", privateFieldsDiscarded: 0 }, null);
  assert.equal(out.status, "ok", JSON.stringify(out));
  return out as StarPrepOk;
}

// ---------------------------------------------------------------------------------------------
// Scenario 1: Target = SDR / BDR · Role #1 = Sales Development Manager · Role #2 = General
// ---------------------------------------------------------------------------------------------

test("PV-1 target SDR / BDR with SDM + General history: each role keeps and renders its OWN scorecard (preview + .docx)", async () => {
  const r = sdmHistory("SDR_BDR");
  const sdmHeader = buildScopeHeader(r.workExperience[0].scopeHeader, "SALES_DEVELOPMENT_MANAGER").text;
  assert.equal(
    sdmHeader,
    "Scope: Mid-Market NA (12 Reps Managed · VP Sales) | Attainment: 112% Team Quota Attainment · 78% of Reps at Quota · $4.2M Team Pipeline Sourced · Avg Ramp: 45 days",
  );
  const res = await postExport("docx", { resume: r });
  assert.equal(res.status, 200);
  const text = norm(await docxText(await bytesOf(res)));
  assert.ok(text.includes(norm(sdmHeader)), "SDM header in the real .docx");
  assert.ok(text.includes("Scope: Retail Operations | Metrics: Order cycle time: 11 days"), "General header in the real .docx");
  for (const sdrOnly of ["SQO/Meeting Quota", "Qualified Pipeline Sourced", "Quarterly SQO"]) assert.ok(!text.includes(sdrOnly), `no SDR scorecard invented: ${sdrOnly}`);
  // Titles are exactly what the candidate entered.
  assert.ok(text.includes("Sales Development Manager") && text.includes("Store Manager"));
});

test("PV-2 guardrails audit each role against its own scorecard — no individual SDR metrics demanded on SDM / General roles", () => {
  const r = sdmHistory("SDR_BDR");
  const scan = runCommercialGuardrailScan(r);
  for (const f of scan.findings) {
    assert.ok(!f.ruleCode.startsWith("SDR_"), `SDR rule fired on a non-SDR role: ${JSON.stringify(f)}`);
    assert.ok(!/SQO\/meeting quota attainment/i.test(f.message), f.message);
  }
  assert.deepEqual(scan.findings.map((f) => f.ruleCode), []);
  assert.equal(scan.scorecardReadinessPct, 100);
});

test("PV-3 tailoring ranks transferable outbound/playbook wins first on the SDM role and never fabricates SDR quota", async () => {
  const r = sdmHistory("SDR_BDR");
  const before = structuredClone(r);
  const jd = "SDR / BDR. Required: Outreach, Clay, Salesforce. Build qualified pipeline with signal-based outbound sequences.";
  const out = await tailor(r, jd);
  assert.deepEqual(r, before, "request body (private source) is never mutated");

  // Pivot summary: most recent role is SDM, target is SDR / BDR.
  assert.ok(out.pivot, JSON.stringify(out));
  assert.equal(out.pivot!.targetTrack, "SDR_BDR");
  assert.equal(out.pivot!.mostRecentTrack, "SALES_DEVELOPMENT_MANAGER");
  assert.equal(out.pivot!.recommendedTemplate, "HybridPivot");
  assert.deepEqual(out.pivot!.bridges.map((b) => b.label), [
    "Transferable Bridge: Sales Development Manager → SDR / BDR",
    "Transferable Bridge: General / Cross-Functional → SDR / BDR",
  ]);
  const themeIds = out.pivot!.verifiedThemes.map((t) => t.id);
  assert.ok(themeIds.includes("outbound_playbooks") && themeIds.includes("signal_enrichment") && themeIds.includes("pipeline_conversion"), themeIds.join());

  const sdm = out.proposals.filter((p) => p.roleId === "sdm");
  assert.equal(sdm.length, 3, JSON.stringify(out));
  assert.equal(sdm[0].bulletId, "playbook", `outbound playbook win should rank first: ${sdm.map((p) => p.text).join(" | ")}`);
  assert.ok(sdm[0].transferable?.includes("Hands-on outbound playbooks"));
  assert.ok(sdm[0].transferable?.includes("Signal-based enrichment"));
  const ramp = sdm.find((p) => p.bulletId === "ramp")!;
  assert.equal(ramp.transferable, undefined, "a ramp win shows no SDR-track capability, so it is not labelled transferable");

  // Every proposal is exactly a Gate-1 verified form: no SDR quota, SQO % or title was invented.
  for (const p of out.proposals) {
    assert.doesNotMatch(p.text, /SQO|meeting quota|SDR \/ BDR|\bSDR\b/i, p.text);
    assert.doesNotMatch(p.text, /Clay/, "unverified target-track tool never appears in wording");
  }
  assert.ok(out.honestGaps.includes("Clay"), `unverified target-track tool stays in honestGaps: ${out.honestGaps}`);
  assert.ok(!out.honestGaps.includes("Outreach") && !out.honestGaps.includes("Salesforce"));

  // Gate 1 rejects an edit that turns team attainment into an individual SDR quota.
  const fabricated = await tailor(r, jd, editOf(sdm[0], sdm[0].text.replace("112% team quota attainment", "112% of Q3 SQO quota")));
  assert.deepEqual(fabricated.proposals, []);
  assert.ok(fabricated.evidenceRequests.length > 0);
});

test("PV-4 Gate 1: a target-track tool or a role-level program the role never selected cannot be attested in a win", () => {
  const r = sdmHistory("SDR_BDR");
  const b = r.workExperience[0].bullets[0];
  // Clay is a valid SDR / SDM tool, but THIS role's scorecard did not select it.
  b.confirmedWin = { ...b.confirmedWin!, tools: ["Clay"], action: "rolling out a signal-based outbound playbook in Clay" };
  assert.deepEqual(choicesForWin(r, "sdm", "playbook", false), []);
  // Highspot belongs to Sales Enablement; it can never be attributed to an SDM win.
  b.confirmedWin = { ...b.confirmedWin!, tools: ["Highspot"], action: "rolling out a signal-based outbound playbook" };
  assert.deepEqual(choicesForWin(r, "sdm", "playbook", false), []);
  // Naming an unattested known product in the prose fails closed as well.
  b.confirmedWin = { ...b.confirmedWin!, tools: [], action: "rolling out a signal-based outbound playbook in Seismic" };
  assert.deepEqual(choicesForWin(r, "sdm", "playbook", false), []);
  // A program the role DID select may be attested; one it did not select may not.
  b.confirmedWin = { ...b.confirmedWin!, tools: ["Call Coaching"], action: "rolling out a signal-based outbound playbook" };
  assert.ok(choicesForWin(r, "sdm", "playbook", false).length > 0);
  b.confirmedWin = { ...b.confirmedWin!, tools: ["Territory Design"], action: "rolling out a signal-based outbound playbook" };
  assert.deepEqual(choicesForWin(r, "sdm", "playbook", false), []);
});

test("PV-5 Tab 6: one career-transition question anchored to a verified SDM line; no other card is forced", async () => {
  const out = await starPrep(sdmHistory("SDR_BDR"));
  const transition = out.cards.filter((c) => c.question.kind === "career_transition");
  assert.equal(transition.length, 1, out.cards.map((c) => c.question.kind).join());
  const card = transition[0];
  assert.equal(card.roleId, "sdm");
  assert.match(card.question.text, /Sales Development Manager work, and this is a SDR \/ BDR role/);
  assert.equal(card.resumeHeadline.text, sdmHistory("SDR_BDR").workExperience[0].bullets[card.resumeHeadline.bulletIndex].finalBullet);
  assert.ok(out.notices.some((n) => n.code === "CAREER_TRANSITION_QUESTION"));
  // The script never claims the target title or an SDR quota.
  assert.doesNotMatch(card.script, /\bas an? SDR\b|SQO quota/i);
  assert.ok(card.script.includes("[Add your real context:"), "missing detail stays an explicit blank");
});

// ---------------------------------------------------------------------------------------------
// Scenario 2: Target = Sales Enablement / RevOps / Sales Ops Management with ZERO prior roles there
// ---------------------------------------------------------------------------------------------

const PIVOT_TARGETS: Array<{
  target: RoleTrack;
  label: string;
  jobTitle: string;
  jd: string;
  gapTools: string[];
  firstBullet: string;
  theme: string;
}> = [
  {
    target: "SALES_ENABLEMENT",
    label: "Sales Enablement",
    jobTitle: "Sales Enablement Manager",
    jd: "Sales Enablement Manager. Required: Highspot, Seismic, Gong. Own onboarding, ramp time and call coaching.",
    gapTools: ["Highspot", "Seismic"],
    firstBullet: "ramp",
    theme: "Onboarding ramp-time cuts",
  },
  {
    target: "REVOPS",
    label: "RevOps / Revenue Operations",
    jobTitle: "Revenue Operations Manager",
    jd: "Revenue Operations Manager. Required: Salesforce, LeanData, Clari. Own lead routing, CRM workflows and forecasting.",
    gapTools: ["LeanData", "Clari"],
    firstBullet: "pipe",
    theme: "CRM workflows & automation",
  },
  {
    target: "SALES_OPS_MANAGEMENT",
    label: "Sales Operations Management",
    jobTitle: "Sales Operations Manager",
    jd: "Sales Operations Manager. Required: Salesforce, Anaplan, CaptivateIQ. Own territory planning, comp and deal desk.",
    gapTools: ["Anaplan", "CaptivateIQ"],
    firstBullet: "pipe",
    theme: "CRM workflows & automation",
  },
];

test("PV-6 zero prior roles in the target track: pivot detected and HybridPivot recommended (Tabs 2 & 3)", () => {
  for (const t of PIVOT_TARGETS) {
    const r = sdmHistory(t.target);
    const p = detectPivot(r);
    assert.equal(p.isPivot, true, t.target);
    assert.equal(p.noPriorRoleInTarget, true, t.target);
    assert.equal(p.recommendedTemplate, "HybridPivot");
    assert.equal(p.mostRecentRoleId, "sdm");
    assert.equal(p.targetLabel, t.label);
    assert.equal(p.bridges.length, 2);
    // Default template is already HybridPivot; a different template is flagged as such.
    assert.equal(p.templateAlreadyHybrid, true);
    r.templateSettings.templateId = "ClassicExecutive";
    assert.equal(detectPivot(r).templateAlreadyHybrid, false);
  }
  // No pivot when the target matches the most recent role's own scorecard.
  const same = detectPivot(sdmHistory("SALES_DEVELOPMENT_MANAGER"));
  assert.equal(same.isPivot, false);
  assert.equal(same.recommendedTemplate, null);
  assert.equal(same.noPriorRoleInTarget, false);
});

test("PV-7 zero prior roles: tailoring frames verified transferable wins first, target-track tools stay honest gaps", async () => {
  for (const t of PIVOT_TARGETS) {
    const r = sdmHistory(t.target);
    const out = await tailor(r, t.jd);
    assert.ok(out.pivot?.noPriorRoleInTarget, t.target);
    const sdm = out.proposals.filter((p) => p.roleId === "sdm");
    assert.equal(sdm[0]?.bulletId, t.firstBullet, `${t.target}: ${sdm.map((p) => `${p.bulletId}:${p.transferable}`).join(" | ")}`);
    assert.ok(sdm[0].transferable?.includes(t.theme), `${t.target}: ${sdm[0].transferable}`);
    for (const tool of t.gapTools) {
      assert.ok(out.honestGaps.includes(tool), `${t.target}: ${tool} must be an honest gap (${out.honestGaps})`);
      for (const p of out.proposals) assert.ok(!p.text.includes(tool), `${t.target}: ${tool} must not appear in wording`);
    }
    // No target-track title or metric is fabricated on a past job.
    for (const p of out.proposals) {
      assert.doesNotMatch(p.text, /Enablement Manager|Revenue Operations Manager|Sales Operations Manager|forecast accuracy|certification/i, p.text);
    }
  }
});

test("PV-8 Gate 1 blocks a fabricated target-track metric on the SDM role (edit path)", async () => {
  const r = sdmHistory("SALES_ENABLEMENT");
  const out = await tailor(r, PIVOT_TARGETS[0].jd);
  const ramp = out.proposals.find((p) => p.bulletId === "ramp")!;
  for (const fake of [
    ramp.text.replace("45 days", "30 days"),
    ramp.text.replace("Cut average ramp time to 45 days", "Reached 92% certification"),
    `${ramp.text.replace(/\.$/, "")} using Highspot.`,
  ]) {
    const res = await tailor(r, PIVOT_TARGETS[0].jd, editOf(ramp, fake));
    assert.deepEqual(res.proposals, [], `fabrication admitted: ${fake}`);
  }
});

test("PV-9 LinkedIn: pivot-framed headline/About from verified capabilities; titles identical to the resume; gaps never public", async () => {
  for (const t of PIVOT_TARGETS) {
    const r = sdmHistory(t.target);
    const ok = await linkedin(r, t.jobTitle, t.gapTools);
    assert.ok(ok.pivot, t.target);
    assert.equal(ok.pivot!.targetLabel, t.label);
    assert.ok(ok.pivot!.themes.length > 0);
    // Headline: verified title first and unchanged, then the target-track focus cue.
    assert.ok(ok.headline.text.startsWith("Sales Development Manager | "), ok.headline.text);
    assert.ok(ok.headline.text.includes(`${t.label} focus: `), ok.headline.text);
    assert.ok(ok.headline.text.length <= 220);
    assert.ok(!ok.headline.text.includes(t.jobTitle), "target title never used as if held");
    assert.ok(ok.notices.some((n) => n.code === "TARGET_TITLE_NOT_HELD"));
    // About hook (above the fold) carries the pivot sentence.
    assert.match(ok.about.text, new RegExp(`Now focused on ${t.label.replace(/[/]/g, "\\/")} roles, bringing `));
    // Title / date parity with the resume.
    assert.deepEqual(ok.experience.map((e) => [e.roleTitle, e.company, e.startDate, e.endDate]), r.workExperience.map((e) => [e.roleTitle, e.company, e.startDate, e.endDate]));
    const title = ok.parity.generated.checks.find((c) => c.id === "title_parity")!;
    assert.equal(title.status, "pass", JSON.stringify(title));
    const gap = ok.parity.generated.checks.find((c) => c.id === "honest_gap")!;
    assert.notEqual(gap.status, "fail", JSON.stringify(gap));
    for (const tool of t.gapTools) {
      assert.ok(ok.honestGaps.includes(tool), `${tool} in honestGaps`);
      assert.ok(!ok.headline.text.includes(tool) && !ok.about.text.includes(tool), `${tool} leaked into public copy`);
      assert.ok(!ok.pinnedSkills.some((s) => s.skill === tool), `${tool} pinned`);
    }
  }
  // No pivot -> no pivot framing at all (legacy output unchanged).
  const same = await linkedin(sdmHistory("SALES_DEVELOPMENT_MANAGER"), "Sales Development Manager", []);
  assert.equal(same.pivot, undefined);
  assert.ok(!same.headline.text.includes("focus:") && !same.about.text.includes("Now focused on"));
});

test("PV-10 Tab 6: each zero-prior pivot target gets exactly one career-transition question naming both tracks", async () => {
  for (const t of PIVOT_TARGETS) {
    const out = await starPrep(sdmHistory(t.target));
    const q = out.cards.filter((c) => c.question.kind === "career_transition");
    assert.equal(q.length, 1, `${t.target}: ${out.cards.map((c) => c.question.kind)}`);
    assert.ok(q[0].question.text.includes(`this is a ${t.label} role`), q[0].question.text);
    assert.ok(q[0].question.why.includes("Sales Development Manager"));
    assert.equal(q[0].roleId, "sdm", "anchored to the most recent role's verified line");
  }
  // No pivot -> no career-transition question.
  const same = await starPrep(sdmHistory("SALES_DEVELOPMENT_MANAGER"));
  assert.ok(!same.cards.some((c) => c.question.kind === "career_transition"));
  assert.ok(!same.notices.some((n) => n.code === "CAREER_TRANSITION_QUESTION"));
  assert.ok(same.cards.some((c) => ["team_ramp", "rep_coaching", "team_number_recovery", "team_playbook_rollout", "sdm_proudest_team_result"].includes(c.question.kind)), "SDM question bank used");
});

test("PV-11 the career-transition question never displaces the AE missed-target question", async () => {
  const r = sdmHistory("SALES_ENABLEMENT");
  r.workExperience[1] = ResumeDataSchema.parse({
    contact: r.contact,
    workExperience: [{
      id: "ae", company: "Quota Co", roleTitle: "Account Executive", startDate: "01/2019", endDate: "02/2022", roleTrackOverride: "ACCOUNT_EXECUTIVE",
      scopeHeader: { ae: { multiYearAttainment: [{ fiscalYear: "FY21", attainmentPct: 108 }, { fiscalYear: "FY20", attainmentPct: 86 }] } },
      bullets: [{ id: "q", finalBullet: "Closed 108% of FY21 quota by multi-threading finance and IT stakeholders." }],
    }],
  }).workExperience[0];
  const out = await starPrep(r);
  const kinds = out.cards.map((c) => c.question.kind);
  assert.equal(kinds.filter((k) => k === "missed_target_recovery").length, 1, kinds.join());
  assert.equal(kinds.filter((k) => k === "career_transition").length, 1, kinds.join());
  const missed = out.cards.find((c) => c.question.kind === "missed_target_recovery")!;
  const moved = out.cards.find((c) => c.question.kind === "career_transition")!;
  assert.notEqual(missed.id, moved.id);
});

// ---------------------------------------------------------------------------------------------
// Decoupling: changing the Target Role Track never changes a past job's scorecard
// ---------------------------------------------------------------------------------------------

test("PV-12 retargetResume pins legacy roles (no override) to the track they were measured on", () => {
  const legacy = ResumeDataSchema.parse({
    roleTrack: "ACCOUNT_EXECUTIVE",
    contact: { fullName: "A B", email: "a@b.dev" },
    workExperience: [
      { id: "a", company: "C", roleTitle: "AE", startDate: "01/2022", endDate: "Present", isCurrentRole: true, scopeHeader: { ae: { winRate: 31 } } },
      { id: "s", company: "D", roleTitle: "SDR", startDate: "01/2020", endDate: "12/2021", roleTrackOverride: "SDR_BDR" },
    ],
  });
  const headerBefore = buildScopeHeader(legacy.workExperience[0].scopeHeader, "ACCOUNT_EXECUTIVE").text;
  const next = retargetResume(legacy, "SALES_ENABLEMENT");
  assert.equal(next.roleTrack, "SALES_ENABLEMENT");
  assert.equal(next.workExperience[0].roleTrackOverride, "ACCOUNT_EXECUTIVE", "implicit AE scorecard pinned");
  assert.equal(next.workExperience[1].roleTrackOverride, "SDR_BDR", "explicit scorecard untouched");
  assert.equal(buildScopeHeader(next.workExperience[0].scopeHeader, next.workExperience[0].roleTrackOverride!).text, headerBefore);
  assert.deepEqual(next.workExperience[0].scopeHeader, legacy.workExperience[0].scopeHeader, "no metric or text field touched");
  assert.equal(legacy.roleTrack, "ACCOUNT_EXECUTIVE", "pure: input not mutated");
  assert.equal(legacy.workExperience[0].roleTrackOverride, undefined);
  assert.equal(retargetResume(legacy, "ACCOUNT_EXECUTIVE"), legacy, "same target is a no-op");
  // The pinned resume is now a pivot with an AE bridge.
  assert.equal(detectPivot(next).mostRecentTrack, "ACCOUNT_EXECUTIVE");
  assert.equal(ResumeDataSchema.safeParse(next).success, true);
});

test("PV-13 verified themes come only from the candidate's own lines, tags and fields — never the JD or global skills", () => {
  const r = sdmHistory("SALES_ENABLEMENT");
  const ids = verifiedTransferableThemes(r).map((t) => t.id);
  assert.ok(ids.includes("onboarding_ramp") && ids.includes("call_coaching"), ids.join());
  // Strip every bullet, tag and field: global skills alone ("Call Coaching") prove nothing.
  const bare = structuredClone(r);
  for (const e of bare.workExperience) {
    e.bullets = [];
    e.scopeHeader = { ...e.scopeHeader, sdm: undefined, general: { kpis: [] } };
  }
  assert.deepEqual(verifiedTransferableThemes(bare), []);
  // Unfinished scaffolds and STAR prose are not evidence either.
  const drafty = structuredClone(bare);
  drafty.workExperience[0].bullets = [
    { id: "x", rawText: "", framework: "XYZ", finalBullet: "Cut ramp time to [YOUR DAYS] by coaching reps", verifiedMetrics: [] },
    { id: "y", rawText: "", framework: "CAR", finalBullet: "Situation: onboarding was slow, so I coached new reps", verifiedMetrics: [] },
  ];
  assert.deepEqual(verifiedTransferableThemes(drafty), []);
  assert.equal(mostRecentRole(r)?.id, "sdm");
});
