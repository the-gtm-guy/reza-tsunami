// Expanded tool catalog wired end to end: tailoring Gate 1 (per-role verification, cross-employer and
// JD-only blocking, common-word safety), target analyzer, import parser, LinkedIn Sync, STAR prep,
// and the job-targeted Skills sync.
import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema, type ResumeBullet, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { asUserProfile, makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { addCustomRoleTool, selectedToolsOf, setRoleTool, toggleRoleTool, verifiedToolInventory } from "../src/lib/resume/roleTools.ts";
import {
  DEFAULT_MAX_SYNCED_TOOLS,
  addSkillEntry,
  applyJobRelevantTools,
  buildToolSyncPlan,
  jdToolGaps,
  removeSkillEntry,
  setSkillTool,
} from "../src/lib/resume/toolSync.ts";
import { choicesForWin, verifyClaim } from "../src/lib/tailor/evidence.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { TargetJobInputSchema } from "../src/lib/tailor/contract.ts";
import { honestGaps } from "../src/lib/tailor/gaps.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import { parseResumeTextHeuristic } from "../src/lib/import/resumeParser.ts";
import { runLinkedInSync } from "../src/lib/linkedin/service.ts";
import { runStarInterviewPrep } from "../src/lib/interview/service.ts";
import { buildScorecard } from "../src/lib/interview/scorecard.ts";
import { toolsIn } from "../src/lib/linkedin/text.ts";

type Win = NonNullable<ResumeBullet["confirmedWin"]>;

const REQUESTED = [
  "ZoomInfo", "Claude", "ChatGPT", "Slack", "Chili Piper", "Clay", "Close CRM",
  "LinkedIn Sales Navigator", "Fireflies.ai", "Loom", "Lavender", "Wispr Flow", "GitHub", "Obsidian", "Notion", "Superhuman",
] as const;

const AE = "exp-ae";
const CS = "exp-cs";
const SDR = "exp-sdr";
const CS_OUTCOME = "Sustained 112% NRR and 94% GRR across 45 accounts";

const fixture = (): ResumeData => {
  const r = asUserProfile(makeSampleResume());
  for (const role of r.workExperience) role.bullets.forEach((b, i) => { b.id = `b${i}`; });
  return r;
};
const trackOf = (r: ResumeData, id: string) => {
  const e = r.workExperience.find((x) => x.id === id)!;
  return e.roleTrackOverride ?? r.roleTrack;
};
const withTool = (r: ResumeData, roleId: string, tool: string): ResumeData => {
  const i = r.workExperience.findIndex((e) => e.id === roleId);
  const next = structuredClone(r);
  next.workExperience[i] = setRoleTool(next.workExperience[i], trackOf(r, roleId), tool, true);
  return next;
};
const win = (extra: Partial<Win> = {}): Win => ({
  outcome: "Raised win rate to 29%",
  coreKpi: "29%",
  action: "reviewing deals without changing prices",
  tools: [],
  category: "outcome",
  ...extra,
});
const csWin = (extra: Partial<Win> = {}): Win => win({ outcome: CS_OUTCOME, coreKpi: "112% NRR", ...extra });
const setWin = (r: ResumeData, roleId: string, w: Win) => {
  r.workExperience.find((e) => e.id === roleId)!.bullets[0].confirmedWin = w;
  return r;
};
const choices = (r: ResumeData, roleId: string) => choicesForWin(r, roleId, "b0", false);
const tailor = async (body: unknown) => {
  const res = await handleTailor(new Request("http://localhost/api/tailor-resume", { method: "POST", body: JSON.stringify(body) }), null);
  return { status: res.status, out: (await res.json()) as { proposals: Array<{ text: string; roleId: string }>; honestGaps: string[] } };
};
const jdTarget = (description: string, terms: string[] = []) =>
  TargetJobInputSchema.parse({ description, mission: "", values: [], businessProblems: [], jobUrl: "", terms: terms.map((t) => ({ term: t, acronym: "", tier: 1 })) });
const syncInput = (resume: ResumeData) => ({ resume, target: null, maskCurrentRoles: false, resumeMaskCurrentRoles: false, existingLinkedinText: "", privateFieldsDiscarded: 0 });

// ---------------------------------------------------------------------------------------------
// Gate 1 / tailoring
// ---------------------------------------------------------------------------------------------

test("TG-1 all 16 requested tools verify on the role that selected them and fail closed everywhere else (Gate 1 + /api/tailor-resume)", async () => {
  for (const tool of REQUESTED) {
    // Not selected on the role: a win naming the tool is rejected.
    const bare = setWin(fixture(), AE, win({ tools: [tool] }));
    assert.deepEqual(choices(bare, AE), [], `${tool}: unselected tool must be blocked`);

    // Selected on the role: verified, and the claim round-trips through verifyClaim.
    const r = setWin(withTool(fixture(), AE, tool), AE, win({ tools: [tool] }));
    const cs = choices(r, AE);
    assert.ok(cs.length > 0, `${tool}: withheld`);
    assert.ok(cs.some((c) => c.text.includes(`using ${tool}`) && c.tools.includes(tool)), `${tool}: tool is named next to its action verb`);
    for (const c of cs) assert.deepEqual(verifyClaim(r, AE, "b0", false, c.text, c.framework), c);

    // The real endpoint (both gates: evidence + rhythm/length/tool pairing) shows it, with no honest gap.
    const { status, out } = await tailor({ resume: r, target: jdTarget(`Required: ${tool}.`, [tool]) });
    assert.equal(status, 200);
    assert.ok(out.proposals.some((p) => p.text.includes(tool)), `${tool}: no proposal reached the diff`);
    assert.ok(!out.honestGaps.includes(tool), `${tool}: a verified tool is not a gap`);
  }
});

test("TG-2 aliases resolve to the canonical tool; an undeclared alias in prose is blocked", () => {
  const r = setWin(withTool(fixture(), AE, "Claude"), AE, win({ tools: ["Claude"] }));
  const cs = choices(r, AE);
  assert.ok(cs.some((c) => c.text.includes("using Claude")), "the win's alias is shown as the canonical tool");
  const aliasProse = setWin(withTool(fixture(), AE, "Claude"), AE, win({ action: "drafting call recaps using Claude", tools: [] }));
  assert.deepEqual(choices(aliasProse, AE), [], "naming a catalog product without declaring it fails closed");
  const sfdc = setWin(fixture(), AE, win({ action: "cleaning pipeline data in SFDC", tools: [] }));
  assert.deepEqual(choices(sfdc, AE), [], "an alias of an unselected tool is still that tool");
  const chili = setWin(withTool(fixture(), AE, "Chili Piper"), AE, win({ tools: ["ChiliPiper"] }));
  assert.ok(choices(chili, AE).length > 0, "ChiliPiper resolves to the selected Chili Piper");
});

test("TG-3 ordinary words never block or fake a tool: close, slack, notion, make", () => {
  const phrases = [
    "helping reps close deals without changing prices",
    "reviewing deals to close the gap without changing prices",
    "reviewing deals with no slack in the timeline",
    "reviewing deals to make progress without changing prices",
    "reviewing deals and the notion of value without changing prices",
    "reviewing deals so reps make changes without changing prices",
  ];
  for (const action of phrases) {
    const r = setWin(fixture(), AE, win({ action }));
    assert.ok(choices(r, AE).length > 0, `ordinary prose was treated as a tool: ${action}`);
  }
  // The same words as explicit products ARE products and must be declared and selected.
  for (const [action, tool] of [
    ["reviewing deals in Notion workspaces without changing prices", "Notion"],
    ["reviewing deals over Slack channels without changing prices", "Slack"],
    ["reviewing deals with Make scenarios without changing prices", "Make"],
    ["reviewing deals in Close CRM without changing prices", "Close CRM"],
  ] as const) {
    assert.deepEqual(choices(setWin(fixture(), AE, win({ action })), AE), [], `${tool} named but undeclared`);
    const declared = setWin(withTool(fixture(), AE, tool), AE, win({ action, tools: [tool] }));
    assert.ok(choices(declared, AE).length > 0, `${tool} declared and selected`);
  }
});

test("TG-4 a custom tool works on its own role (tailoring, Skills sync, LinkedIn) and is blocked on another employer", async () => {
  let r = fixture();
  const added = addCustomRoleTool(r.workExperience.find((e) => e.id === AE)!, trackOf(r, AE), "  Pipedrive ");
  assert.ok(added.ok);
  r.workExperience = r.workExperience.map((e) => (e.id === AE && added.ok ? added.entry : e));
  setWin(r, AE, win({ tools: ["Pipedrive"] }));

  // Role #1: verified.
  const cs = choices(r, AE);
  assert.ok(cs.some((c) => c.text.includes("using Pipedrive")), "custom tool verified on the role that selected it");
  const t1 = await tailor({ resume: r, target: jdTarget("Required: Pipedrive.", ["Pipedrive"]) });
  assert.ok(t1.out.proposals.some((p) => p.roleId === AE && p.text.includes("Pipedrive")));

  // Role #2 (a different employer, non-GENERAL scorecard): declaring it is blocked...
  setWin(r, CS, csWin({ tools: ["Pipedrive"] }));
  assert.deepEqual(choices(r, CS), [], "cross-employer custom tool must be blocked");
  // ...and so is naming it in that win's prose without declaring it.
  setWin(r, CS, csWin({ action: "reviewing renewals in Pipedrive", tools: [] }));
  assert.deepEqual(choices(r, CS), [], "another employer's tool in prose must be blocked");
  r = setWin(r, CS, csWin({ tools: [] }));
  assert.ok(choices(r, CS).length > 0, "the CS win itself is fine without the foreign tool");

  // Skills sync: the custom tool is part of the verified inventory and can be synced.
  assert.ok(verifiedToolInventory(r).some((v) => v.name === "Pipedrive" && v.roles.length === 1));
  assert.ok(setSkillTool(r, "Pipedrive", true).skills.includes("Pipedrive"));

  // LinkedIn: pinned skill and the role's tools line.
  const li = await runLinkedInSync(syncInput(r), null);
  assert.equal(li.status, "ok");
  if (li.status !== "ok") return;
  assert.ok(li.pinnedSkills.some((s) => s.skill === "Pipedrive" && s.kind === "tool"), "custom tool is a pinned skill");
  assert.match(li.experience.find((e) => e.roleId === AE)!.toolsLine, /Pipedrive/);
  assert.doesNotMatch(li.experience.find((e) => e.roleId === CS)!.toolsLine, /Pipedrive/, "never moves to another employer");
});

test("TG-5 a preset selected on Role #1 cannot leak to Role #2, and JD-only tools stay honest gaps", async () => {
  const r = withTool(fixture(), AE, "Slack");
  setWin(r, CS, csWin({ tools: ["Slack"] }));
  assert.deepEqual(choices(r, CS), [], "Slack was not selected on the CS role");
  setWin(r, CS, csWin({ action: "coordinating renewals over Slack channels", tools: [] }));
  assert.deepEqual(choices(r, CS), [], "undeclared Slack in another role's prose is blocked");

  // JD-only: the job wants Clay, the candidate never selected it on any role.
  setWin(r, AE, win());
  const { out } = await tailor({ resume: r, target: jdTarget("Required: Clay and Salesforce.", ["Clay"]) });
  assert.ok(out.honestGaps.includes("Clay"), "JD-only tool is an honest gap");
  assert.ok(!out.proposals.some((p) => /Clay/.test(p.text)), "JD-only tool never appears in a proposal");
  const direct = setWin(fixture(), AE, win({ tools: ["Clay"] }));
  assert.deepEqual(choices(direct, AE), [], "a JD-only tool cannot be attested into a win");
  assert.ok(honestGaps(r, [{ term: "Slack", acronym: "", tier: 1 }, { term: "Notion", acronym: "", tier: 1 }], [], []).includes("Notion"));
  assert.ok(!honestGaps(r, [{ term: "Slack", acronym: "", tier: 1 }], [], []).includes("Slack"), "verified Slack is not a gap");
});

test("TG-6 an employer that shares a product's name may still be named as the employer", () => {
  const r = fixture();
  r.workExperience.find((e) => e.id === AE)!.company = "OpenAI";
  setWin(r, AE, win({ action: "selling OpenAI enterprise plans without changing prices" }));
  assert.ok(choices(r, AE).length > 0, "the employer name is not tool usage");
  const other = setWin(fixture(), AE, win({ action: "selling OpenAI enterprise plans without changing prices" }));
  assert.deepEqual(choices(other, AE), [], "a non-employer mention of the product still fails closed");
});

test("TG-7 GENERAL keeps its per-win attestation for names outside the original catalogue; picker selections also verify", () => {
  const r = fixture();
  const role = r.workExperience.find((e) => e.id === AE)!;
  role.roleTrackOverride = "GENERAL";
  role.scopeHeader.general.kpis = [{ label: "order cycle time", value: 11, unit: "days", period: "H2 2025" }];
  const w = win({ outcome: "Reduced order cycle time to 11 days in H2 2025", coreKpi: "11 days", action: "standardizing handoffs", tools: ["Jira"] });
  assert.ok(choices(setWin(structuredClone(r), AE, w), AE).length > 0, "unchanged GENERAL attestation (Jira)");
  const picked = withTool(r, AE, "Linear");
  assert.ok(choices(setWin(picked, AE, { ...w, tools: ["Linear"] }), AE).length > 0, "a picker selection verifies on GENERAL too");
});

// ---------------------------------------------------------------------------------------------
// Target analyzer, import parser, LinkedIn text, STAR prep
// ---------------------------------------------------------------------------------------------

const profile = (jd: string) => analyzeTargetCompany({ jobDescriptionText: jd, jobPostingUrl: "", companyMissionNotes: "" });
const keywordTerms = (jd: string) => profile(jd).keywords.map((k) => k.term);

test("TG-8 /api/analyze-target recognizes the expanded catalog, resolves list aliases and ignores ordinary prose", () => {
  const jd = [
    "Senior Account Executive",
    "Required: ZoomInfo, ChiliPiper, SLACK, Sales Nav, Close, Fireflies, Claude and Github.",
    "Preferred: Clay, Loom, Lavender, Wispr Flow, Obsidian, Notion, Superhuman, ChatGPT.",
    "Legacy labels: Anthropic (Claude) and OpenAI (ChatGPT).",
  ].join("\n");
  const terms = keywordTerms(jd);
  for (const t of REQUESTED) assert.ok(terms.includes(t), `${t} missing from ${terms.join(" | ")}`);
  for (const alias of ["ChiliPiper", "SLACK", "Sales Nav", "Close", "Fireflies", "Github", "Anthropic (Claude)", "OpenAI (ChatGPT)"]) {
    assert.ok(!terms.includes(alias), `alias ${alias} produced a duplicate keyword`);
  }
  assert.equal(new Set(terms.map((t) => t.toLowerCase())).size, terms.length);

  const prose = keywordTerms(
    "Account Executive\nYou will close deals, pick up the slack when the team is out, understand the notion of value, make progress every week and keep a good flow of pipeline. A lavender-scented office; no loom weaving.",
  );
  for (const t of ["Close CRM", "Slack", "Notion", "Make", "Wispr Flow", "Lavender", "Loom"]) assert.ok(!prose.includes(t), `${t} read from ordinary prose`);

  const sentence = keywordTerms("Account Executive\nExperience with tools like Slack, Notion and Jira is a plus.");
  for (const t of ["Slack", "Notion", "Jira"]) assert.ok(sentence.includes(t), t);
});

test("TG-9 /api/parse-resume: aliases in Skills dedupe to canonical tools; tools in a role's own bullets become that role's tools only", () => {
  const text = [
    "Priya Ramanathan",
    "priya.parse@candidate.test | 415-555-0199 | Fremont, CA",
    "",
    "EXPERIENCE",
    "Account Executive | Northwind Payments | Remote | 03/2023 - Present",
    "- Raised win rate to 29% by running pipeline reviews in Close CRM and Slack channels.",
    "- Helped reps close deals and make progress on stalled opportunities.",
    "Customer Success Manager | Brightwave | Remote | 01/2021 - 02/2023",
    "- Sustained 112% NRR across 45 accounts by running QBRs.",
    "",
    "SKILLS",
    "ChiliPiper, Chili Piper, SLACK, Sales Nav, Github, Pipedrive",
  ].join("\n");
  const { resume, warnings } = parseResumeTextHeuristic(text);
  assert.deepEqual(resume.skills, ["Chili Piper", "Slack", "LinkedIn Sales Navigator", "GitHub", "Pipedrive"]);
  const [ae, cs] = resume.workExperience;
  assert.deepEqual(ae.scopeHeader.roleTools, ["Close CRM", "Slack"]);
  assert.ok(!cs.scopeHeader.roleTools, "a role that names no tool selects none");
  assert.ok(warnings.some((w) => /Close CRM, Slack/.test(w) && /this role only/.test(w)));
});

test("TG-10 LinkedIn text detection uses the catalog: aliases resolve, common words are ignored", () => {
  assert.deepEqual(toolsIn("Notion"), ["Notion"]);
  assert.deepEqual(toolsIn("Used Slack and Salesforce daily").sort(), ["Salesforce", "Slack"]);
  assert.deepEqual(toolsIn("Closed deals and made progress; slack in the timeline; the notion of value"), []);
  assert.deepEqual(toolsIn("MEDDPICC discovery in Gong").sort(), ["Gong", "MEDDPICC"]);
});

test("TG-11 LinkedIn pinned skills and role tools lines carry every preset tool selected on a role", async () => {
  let r = fixture();
  for (const t of ["Slack", "Notion", "Wispr Flow", "Lavender"]) r = withTool(r, AE, t);
  const li = await runLinkedInSync(syncInput(r), null);
  assert.equal(li.status, "ok");
  if (li.status !== "ok") return;
  const skills = li.pinnedSkills.map((s) => s.skill);
  for (const t of ["Slack", "Notion", "Wispr Flow", "Lavender"]) assert.ok(skills.includes(t), `${t} not pinned`);
  const line = li.experience.find((e) => e.roleId === AE)!.toolsLine;
  for (const t of ["Slack", "Notion", "Wispr Flow", "Lavender"]) assert.ok(line.includes(t));
  assert.ok(!li.experience.find((e) => e.roleId === SDR)!.toolsLine.includes("Notion"));
});

test("TG-12 STAR prep sees role tools on every track", async () => {
  let r = fixture();
  r = withTool(r, CS, "Fireflies.ai");
  r = withTool(r, SDR, "Pipedrive");
  const rows = buildScorecard(r).filter((x) => /^Tools|^Outbound stack/.test(x.metric));
  assert.ok(rows.some((x) => x.roleId === CS && /Fireflies\.ai/.test(x.value)), "CS role tools row");
  assert.ok(rows.some((x) => x.roleId === SDR && /Pipedrive/.test(x.value)), "SDR stack row includes picker tools");
  const prep = await runStarInterviewPrep({ resume: r, target: null, generatedOn: "2026-12-06", privateFieldsDiscarded: 0 }, null);
  assert.equal(prep.status, "ok");
});

// ---------------------------------------------------------------------------------------------
// Job-targeted Skills sync
// ---------------------------------------------------------------------------------------------

function syncFixture() {
  let r = fixture();
  r.skills = ["Forecasting", "MEDDPICC"];
  for (const t of ["Salesforce", "Gong", "Slack", "Obsidian", "Superhuman", "GitHub", "Claude"]) r = withTool(r, AE, t);
  r = withTool(r, CS, "Gainsight");
  return r;
}

test("TG-13 job-targeted sync: JD matches rank first, then target-track matches; unverified JD tools are never added", () => {
  const r = syncFixture();
  const target = profile("Account Executive\nRequired: Gong, Clay and ZoomInfo.\nPreferred: Slack.");
  const plan = buildToolSyncPlan(r, target);
  const names = plan.items.map((i) => i.tool);
  // Verified universe only: Clay and ZoomInfo are JD-only.
  assert.ok(!names.includes("Clay") && !names.includes("ZoomInfo"));
  assert.ok(!plan.recommended.includes("Clay") && !plan.recommended.includes("ZoomInfo"));
  const gaps = jdToolGaps(r, target);
  assert.ok(gaps.includes("Clay") && gaps.includes("ZoomInfo"));
  // Ranking: Gong (Tier 1 JD) and Slack (Tier 3 JD) before track-only Salesforce, before everything else.
  const rank = (n: string) => names.indexOf(n);
  assert.ok(rank("Gong") < rank("Slack"));
  assert.ok(rank("Slack") < rank("Salesforce"));
  assert.ok(rank("Salesforce") < rank("Obsidian"));
  assert.equal(plan.items.find((i) => i.tool === "Gong")!.badge, "Matches Target JD");
  assert.equal(plan.items.find((i) => i.tool === "Salesforce")!.badge, "Matches Target Track");
  assert.equal(plan.items.find((i) => i.tool === "Obsidian")!.badge, "Other Verified Tool");
  assert.ok(!plan.recommended.includes("Obsidian") && !plan.recommended.includes("Superhuman"));
});

test("TG-14 apply writes only verified, job-relevant tools to Skills, keeps other skills, and manual toggles work", () => {
  const r = syncFixture();
  r.skills = ["Forecasting", "Obsidian", "MEDDPICC", "Pipedrive"];
  const jd = "Account Executive\nRequired: Gong and Slack.";
  const plan = buildToolSyncPlan(r, profile(jd));
  const next = applyJobRelevantTools(r, plan);
  assert.deepEqual(next.skills.slice(0, 3), ["Forecasting", "MEDDPICC", "Pipedrive"], "non-tool skills (and unverified entries) are untouched and keep their order");
  assert.ok(next.skills.includes("Gong") && next.skills.includes("Slack") && next.skills.includes("Salesforce"));
  assert.ok(!next.skills.includes("Obsidian"), "a verified but not job-relevant tool leaves an enterprise AE resume");
  assert.deepEqual(plan.wouldRemove, ["Obsidian"]);
  assert.equal(new Set(next.skills.map((s) => s.toLowerCase())).size, next.skills.length);
  assert.ok(next.skills.length - 3 <= DEFAULT_MAX_SYNCED_TOOLS);
  assert.deepEqual(applyJobRelevantTools(next, buildToolSyncPlan(next, profile(jd))).skills, next.skills, "idempotent");

  // Manual toggles: Obsidian stays off; GitHub and Claude can be turned ON.
  const manual = setSkillTool(setSkillTool(next, "GitHub", true), "Claude", true);
  assert.ok(manual.skills.includes("GitHub") && manual.skills.includes("Claude"));
  assert.ok(!setSkillTool(manual, "GitHub", false).skills.includes("GitHub"));
  // Only verified tools can be toggled: "Clay" and "Notion" are not selected on any role.
  assert.deepEqual(setSkillTool(next, "Clay", true).skills, next.skills);
  assert.deepEqual(setSkillTool(next, "Notion", true).skills, next.skills);
  // An alias of a verified tool resolves ("claude" -> Claude).
  assert.ok(setSkillTool(next, "claude", true).skills.includes("Claude"));
});

test("TG-15 GTM-engineering target ranks AI and GitHub tools in; an enterprise AE target leaves them out", () => {
  const r = syncFixture();
  const gtmEng = buildToolSyncPlan(r, profile("GTM Engineer\nRequired: GitHub, Claude and Slack."));
  assert.deepEqual(gtmEng.recommended.slice(0, 3).sort(), ["Claude", "GitHub", "Slack"].sort());
  const enterprise = buildToolSyncPlan(r, profile("Enterprise Account Executive\nRequired: Salesforce and Gong."));
  assert.ok(!enterprise.recommended.includes("GitHub") && !enterprise.recommended.includes("Claude"));
  assert.ok(enterprise.recommended.includes("Salesforce") && enterprise.recommended.includes("Gong"));
});

test("TG-16 with no target loaded the sync falls back to the Target Role Track; skills editing is validated", () => {
  const r = syncFixture();
  const plan = buildToolSyncPlan(r, null);
  assert.equal(plan.targetLoaded, false);
  assert.ok(plan.items.every((i) => i.tier === null && i.badge !== "Matches Target JD"));
  assert.ok(plan.recommended.includes("Salesforce") && plan.recommended.includes("Gong"));
  assert.ok(!plan.recommended.includes("Obsidian"));

  const ok = addSkillEntry(r, "  Sales  Nav ");
  assert.ok(ok.ok && ok.resume.skills.includes("LinkedIn Sales Navigator"));
  for (const bad of ["", "$5M pipeline", "[skill]", "x".repeat(61)]) assert.equal(addSkillEntry(r, bad).ok, false, bad);
  assert.equal(addSkillEntry(ok.ok ? ok.resume : r, "sales nav").ok, false, "alias duplicate");
  assert.deepEqual(removeSkillEntry(r, "Forecasting").skills, ["MEDDPICC"]);
});

test("TG-17 tools never reach the Scope & Attainment Header, bullets or role data when selected or synced", () => {
  const before = fixture();
  let after = structuredClone(before);
  for (const t of REQUESTED) after = withTool(after, AE, t);
  after = applyJobRelevantTools(after, buildToolSyncPlan(after, null));
  for (const role of after.workExperience) {
    const track = role.roleTrackOverride ?? after.roleTrack;
    const b = before.workExperience.find((e) => e.id === role.id)!;
    for (const mask of [false, true]) {
      assert.deepEqual(buildScopeHeader(role.scopeHeader, track, { mask }), buildScopeHeader(b.scopeHeader, track, { mask }));
    }
    assert.deepEqual(role.bullets, b.bullets, "bullets untouched");
    assert.equal(role.roleTitle, b.roleTitle);
  }
  assert.equal(selectedToolsOf(after.workExperience.find((e) => e.id === AE)!.scopeHeader, trackOf(after, AE)).length, REQUESTED.length);
  // Removing every selection leaves the role with no tools.
  let cleared = after.workExperience.find((e) => e.id === AE)!;
  for (const t of REQUESTED) cleared = toggleRoleTool(cleared, trackOf(after, AE), t);
  assert.deepEqual(selectedToolsOf(cleared.scopeHeader, trackOf(after, AE)), []);
  assert.equal(ResumeDataSchema.parse(after).workExperience.find((e) => e.id === AE)!.scopeHeader.roleTools?.length, REQUESTED.length);
});

test("TG-18 deselecting a legacy typed tool removes it everywhere the role stores it", () => {
  const r = fixture();
  const ae = r.workExperience.find((e) => e.id === AE)!;
  ae.scopeHeader.ae.tools = ["Salesforce", "Gong"];
  const track = trackOf(r, AE);
  const picked = setRoleTool(ae, track, "Slack", true);
  assert.deepEqual(selectedToolsOf(picked.scopeHeader, track), ["Salesforce", "Gong", "Slack"]);
  const off = setRoleTool(picked, track, "gong", false);
  assert.deepEqual(selectedToolsOf(off.scopeHeader, track), ["Salesforce", "Slack"]);
  assert.deepEqual(off.scopeHeader.ae.tools, ["Salesforce"]);
  // SDR motion tags are not tools: they never show in the tool list and are never removed by a tool toggle.
  const sdr = r.workExperience.find((e) => e.id === SDR)!;
  sdr.scopeHeader.sdr.outboundMotionTags = ["Intent Triggers", "Outreach"];
  assert.deepEqual(selectedToolsOf(sdr.scopeHeader, "SDR_BDR"), ["Outreach"]);
  const sdrOff = setRoleTool(sdr, "SDR_BDR", "Outreach", false);
  assert.deepEqual(sdrOff.scopeHeader.sdr.outboundMotionTags, ["Intent Triggers"]);
});

test("TG-19 a tool another role merely SELECTED (no win attests it) is still denied in this role's prose", () => {
  let r = fixture();
  const added = addCustomRoleTool(r.workExperience.find((e) => e.id === AE)!, trackOf(r, AE), "Pipedrive");
  assert.ok(added.ok);
  r.workExperience = r.workExperience.map((e) => (e.id === AE && added.ok ? added.entry : e));
  r = withTool(r, AE, "Salesloft");
  // No confirmedWin anywhere names these tools; only the AE role's picker selection does.
  setWin(r, CS, csWin({ action: "reviewing renewals in Pipedrive", tools: [] }));
  assert.deepEqual(choices(r, CS), [], "custom tool selected on another employer's role");
  setWin(r, CS, csWin({ action: "sequencing renewals with Salesloft", tools: [] }));
  assert.deepEqual(choices(r, CS), [], "preset selected on another employer's role");
  setWin(r, CS, csWin());
  assert.ok(choices(r, CS).length > 0);
});

test("TG-20 lower-case 'outreach' prose is not the Outreach tool in any matcher: parse-resume, tailoring Gate 1, target analysis and LinkedIn", () => {
  const PROSE_A = "Increased meeting conversion 34% by personalizing messaging in outreach to finance buyers";
  const PROSE_B = "Followed up via outreach to C-suite leaders";
  // /api/parse-resume: prose never auto-selects the tool on the role.
  const text = [
    "Priya Ramanathan",
    "priya.parse@candidate.test | 415-555-0199 | Fremont, CA",
    "",
    "EXPERIENCE",
    "Account Executive | Northwind Payments | Remote | 03/2023 - Present",
    `- ${PROSE_A}.`,
    `- ${PROSE_B}.`,
    "",
    "SKILLS",
    "Forecasting",
  ].join("\n");
  const { resume: parsed } = parseResumeTextHeuristic(text);
  assert.ok(!parsed.workExperience[0].scopeHeader.roleTools?.length, "no tool selected from lower-case outreach prose");
  const named = parseResumeTextHeuristic(text.replace(PROSE_B, "Ran sequences in Outreach and Slack channels")).resume;
  assert.ok(named.workExperience[0].scopeHeader.roleTools?.includes("Outreach"), "the real product name is still selected");

  // Gate 1: the win is verified (Outreach is not selected on the role, and prose does not name it).
  const r = fixture();
  assert.ok(r.skills.includes("Outreach"), "the fixture lists Outreach in Skills (the global-skill instrumental rule must not read prose as the product)");
  assert.ok(!selectedToolsOf(r.workExperience.find((e) => e.id === AE)!.scopeHeader, trackOf(r, AE)).includes("Outreach"));
  for (const action of ["personalizing messaging in outreach to finance buyers", "following up via outreach to C-suite leaders"]) {
    setWin(r, AE, win({ action }));
    const out = choices(r, AE);
    assert.ok(out.length > 0, `Gate 1 withheld a win over lower-case outreach prose: ${action}`);
    for (const c of out) assert.deepEqual(verifyClaim(r, AE, "b0", false, c.text, c.framework), c);
  }
  // ...while explicit product syntax on an unselected tool still fails closed.
  setWin(r, AE, win({ action: "running sequences using outreach" }));
  assert.deepEqual(choices(r, AE), [], "'using outreach' names the product and is not attested on this role");
  setWin(r, AE, win({ action: "running sequences in Outreach" }));
  assert.deepEqual(choices(r, AE), []);

  // /api/analyze-target: the JD noun never becomes an Outreach keyword or a JD gap.
  const jd = profile(`Account Executive\nYou will own outreach to finance buyers and book meetings via outreach to C-suite leaders.\nRequired: Salesforce.`);
  assert.ok(!jd.keywords.some((k) => k.term === "Outreach"), jd.keywords.map((k) => k.term).join(" | "));
  assert.ok(!jdToolGaps(r, jd).includes("Outreach"));
  assert.ok(profile("Account Executive\nRequired: Outreach, Gong and Salesforce.").keywords.some((k) => k.term === "Outreach"), "a real Outreach requirement still extracts");

  // LinkedIn Sync text matcher.
  assert.deepEqual(toolsIn(PROSE_A), []);
  assert.deepEqual(toolsIn(PROSE_B), []);
});

test("TG-21 'Follow us on LinkedIn' footers never become a LinkedIn requirement or gap; 'Sourced enterprise prospects via LinkedIn' still does", () => {
  const r = fixture();
  const footer = profile("Account Executive\nRequired: Salesforce.\nFollow us on LinkedIn. We are active on LinkedIn.");
  assert.ok(!footer.keywords.some((k) => k.term === "LinkedIn"), footer.keywords.map((k) => k.term).join(" | "));
  assert.ok(!jdToolGaps(r, footer).includes("LinkedIn"));
  assert.ok(!honestGaps(r, footer.keywords.filter((k) => k.category !== "role_title").map((k) => ({ term: k.term, acronym: k.acronym, tier: k.tier })), [], []).includes("LinkedIn"));
  assert.deepEqual(toolsIn("Follow us on LinkedIn"), []);

  const use = profile("Account Executive\nYou will source enterprise prospects. Sourced enterprise prospects via LinkedIn is a plus.\nRequired: Salesforce.");
  assert.ok(use.keywords.some((k) => k.term === "LinkedIn"), use.keywords.map((k) => k.term).join(" | "));
  assert.deepEqual(toolsIn("Sourced enterprise prospects via LinkedIn"), ["LinkedIn"]);
  assert.ok(profile("Account Executive\nRequired: LinkedIn outreach and Salesforce.").keywords.some((k) => k.term === "LinkedIn"));
  // Sales Navigator in a footer-style sentence does not smuggle LinkedIn in either.
  assert.ok(!profile("Account Executive\nRequired: LinkedIn Sales Navigator.").keywords.some((k) => k.term === "LinkedIn"));
});
