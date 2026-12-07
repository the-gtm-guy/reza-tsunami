// Role-specific tool stacks: every one of the 8 role tracks shows its own two curated preset tiers
// ("Highly expected" and "Nice-to-have & modern stack", at least 10 tools each) on the Tab 1 role card.
// The expected lists below are an INDEPENDENT copy of the release brief, so a preset that is dropped,
// renamed or truncated in src/lib/resume/toolCatalog.ts fails here instead of passing against itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { ResumeDataSchema, ROLE_TRACKS, WorkExperienceEntrySchema, type ResumeBullet, type ResumeData, type RoleTrack } from "../src/lib/schema/resumeSchema.ts";
import { asUserProfile, makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { selectedToolsOf, setRoleTool, verifiedToolInventory } from "../src/lib/resume/roleTools.ts";
import { scorecardTagsFor } from "../src/lib/resume/roleTracks.ts";
import { buildToolSyncPlan, jdToolGaps } from "../src/lib/resume/toolSync.ts";
import { choicesForWin } from "../src/lib/tailor/evidence.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { TargetJobInputSchema } from "../src/lib/tailor/contract.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import { PRODUCT_VOCABULARY, toolsIn } from "../src/lib/linkedin/text.ts";
import { honestGaps } from "../src/lib/tailor/gaps.ts";
import {
  attestedToolNames,
  catalogMentionSpans,
  MIN_PRESET_TOOLS_PER_TIER,
  ROLE_TRACK_TOOL_PRESETS,
  TOOL_ALIAS_MAP,
  TOOL_CATALOG,
  TOOL_CATEGORIES,
  addToolToList,
  countToolMentions,
  dedupeToolsCi,
  detectTools,
  findCatalogTool,
  groupedCatalog,
  mentionsTool,
  normalizeToolName,
  presetToolsFor,
  sanitizeToolList,
  validateToolName,
} from "../src/lib/resume/toolCatalog.ts";

type Spec = { expected: string[]; niceToHave: string[] };

/** The release brief, verbatim. */
const BRIEF: Record<RoleTrack, Spec> = {
  SDR_BDR: {
    expected: ["Salesforce", "HubSpot", "ZoomInfo", "Apollo", "Outreach", "Salesloft", "LinkedIn Sales Navigator", "Gong", "Nooks", "Orum", "Clay", "Chili Piper", "Slack"],
    niceToHave: ["LinkedIn", "Claude", "ChatGPT", "n8n", "Loom", "Lavender", "Close CRM", "Fireflies.ai", "6sense", "Demandbase", "Wispr Flow", "Superhuman", "Notion"],
  },
  ACCOUNT_EXECUTIVE: {
    expected: ["Salesforce", "HubSpot", "Gong", "Clari", "ZoomInfo", "LinkedIn Sales Navigator", "Outreach", "Salesloft", "Chili Piper", "DocuSign", "PandaDoc", "Slack"],
    niceToHave: ["Apollo", "Clay", "Close CRM", "Loom", "Lavender", "Claude", "ChatGPT", "Fireflies.ai", "Fathom", "Chorus", "Calendly", "6sense", "Demandbase", "Trumpet", "Walnut", "Notion", "Superhuman", "Wispr Flow"],
  },
  CUSTOMER_SUCCESS: {
    expected: ["Gainsight", "ChurnZero", "Totango", "Catalyst", "Vitally", "Planhat", "Salesforce", "HubSpot", "Gong", "Slack", "Notion", "Loom"],
    niceToHave: ["Clari", "Fireflies.ai", "Zendesk", "Intercom", "Jira", "Linear", "DocuSign", "PandaDoc", "Claude", "ChatGPT", "n8n", "Zapier", "Looker", "Tableau", "Wispr Flow"],
  },
  SALES_DEVELOPMENT_MANAGER: {
    expected: ["Salesforce", "HubSpot", "Outreach", "Salesloft", "Gong", "Clari", "ZoomInfo", "Apollo", "Clay", "Nooks", "Orum", "LinkedIn Sales Navigator", "Chili Piper", "Slack"],
    niceToHave: ["LinkedIn", "Loom", "Lavender", "Claude", "ChatGPT", "n8n", "Fireflies.ai", "6sense", "Demandbase", "Close CRM", "Notion", "Looker", "Tableau", "Superhuman"],
  },
  SALES_ENABLEMENT: {
    expected: ["Highspot", "Seismic", "Mindtickle", "Showpad", "Gong", "Salesforce", "HubSpot", "Clari", "Notion", "Loom", "Slack"],
    niceToHave: ["Outreach", "Salesloft", "Nooks", "Orum", "Lavender", "Fireflies.ai", "Claude", "ChatGPT", "Walnut", "Storylane", "Trumpet", "n8n", "Obsidian", "Wispr Flow"],
  },
  REVOPS: {
    expected: ["Salesforce", "HubSpot", "Clari", "Gong", "LeanData", "Chili Piper", "Clay", "ZoomInfo", "Apollo", "Marketo", "SQL", "Looker", "Tableau", "Slack", "Notion"],
    niceToHave: ["n8n", "Zapier", "Make", "Workato", "GitHub", "Snowflake", "Power BI", "6sense", "Demandbase", "Outreach", "Salesloft", "CaptivateIQ", "Spiff", "Claude", "ChatGPT", "Openprise", "Close CRM"],
  },
  SALES_OPS_MANAGEMENT: {
    expected: ["Salesforce", "HubSpot", "Clari", "CaptivateIQ", "Spiff", "QuotaPath", "Anaplan", "LeanData", "Chili Piper", "Gong", "Excel/SQL", "Tableau", "Looker", "Slack"],
    niceToHave: ["Power BI", "ZoomInfo", "Clay", "Outreach", "Salesloft", "DealHub", "DocuSign", "Snowflake", "n8n", "Workato", "Zapier", "Notion", "Claude", "ChatGPT", "GitHub"],
  },
  GENERAL: {
    expected: ["Slack", "Notion", "Salesforce", "HubSpot", "Loom", "Claude", "ChatGPT", "Excel/SQL", "Jira", "Linear"],
    niceToHave: ["n8n", "Zapier", "Make", "GitHub", "Obsidian", "Superhuman", "Wispr Flow", "Fireflies.ai", "LinkedIn", "Tableau", "Looker", "Power BI", "Asana", "Monday.com"],
  },
};

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------------------------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------------------------

test("RP-1 every one of the 8 tracks has exactly the briefed Highly expected and Nice-to-have tools (>= 10 each, distinct, in the catalog)", () => {
  assert.deepEqual(Object.keys(ROLE_TRACK_TOOL_PRESETS).sort(), [...ROLE_TRACKS].sort());
  assert.equal(MIN_PRESET_TOOLS_PER_TIER, 10);
  for (const track of ROLE_TRACKS) {
    const want = BRIEF[track];
    const have = ROLE_TRACK_TOOL_PRESETS[track];
    assert.deepEqual([...have.expected], want.expected, `${track} expected`);
    assert.deepEqual([...have.niceToHave], want.niceToHave, `${track} niceToHave`);
    assert.ok(have.expected.length >= 10, `${track}: ${have.expected.length} expected tools`);
    assert.ok(have.niceToHave.length >= 10, `${track}: ${have.niceToHave.length} nice-to-have tools`);
    assert.equal(new Set(have.expected.map((t) => t.toLowerCase())).size, have.expected.length, `${track}: duplicate in expected`);
    assert.equal(new Set(have.niceToHave.map((t) => t.toLowerCase())).size, have.niceToHave.length, `${track}: duplicate in niceToHave`);
    const overlap = have.expected.filter((t) => have.niceToHave.includes(t));
    assert.deepEqual(overlap, [], `${track}: a tool sits in both tiers`);
    // What the Tab 1 card renders is exactly what the map says, as catalog entries in canonical spelling.
    const rendered = presetToolsFor(track);
    assert.deepEqual(rendered.expected.map((t) => t.name), want.expected, `${track}: rendered expected tier`);
    assert.deepEqual(rendered.niceToHave.map((t) => t.name), want.niceToHave, `${track}: rendered nice-to-have tier`);
    for (const name of [...want.expected, ...want.niceToHave]) assert.equal(findCatalogTool(name)?.name, name, `${track}: ${name} is not canonical`);
  }
});

test("RP-2 no truncated-track regression: AE and SDR render the full briefed stacks, never the legacy Salesforce / Gong / Clari trio", () => {
  const ae = presetToolsFor("ACCOUNT_EXECUTIVE");
  for (const t of ["Salesforce", "HubSpot", "Gong", "Clari", "ZoomInfo", "LinkedIn Sales Navigator", "Outreach", "Salesloft", "Chili Piper", "DocuSign", "PandaDoc", "Slack"]) {
    assert.ok(ae.expected.some((e) => e.name === t), `AE expected is missing ${t}`);
  }
  assert.ok(ae.expected.length > 3 && ae.niceToHave.length >= 10);
  const sdr = presetToolsFor("SDR_BDR");
  const sdrAll = [...sdr.expected, ...sdr.niceToHave].map((t) => t.name);
  assert.equal(sdrAll.length, 26, "13 + 13 SDR/BDR tools");
  for (const t of ["Nooks", "Clay", "Chili Piper", "Claude", "ChatGPT", "n8n", "LinkedIn", "LinkedIn Sales Navigator", "Orum", "Wispr Flow"]) {
    assert.ok(sdrAll.includes(t), `SDR is missing ${t}`);
  }
  for (const t of BRIEF.SDR_BDR.expected) assert.ok(sdr.expected.some((e) => e.name === t), `SDR expected is missing ${t}`);
  for (const t of BRIEF.SDR_BDR.niceToHave) assert.ok(sdr.niceToHave.some((e) => e.name === t), `SDR nice-to-have is missing ${t}`);
});

test("RP-3 the 7 categories are intact and every preset is also pickable from the catalog drawer (any tool on any track)", () => {
  assert.deepEqual(TOOL_CATEGORIES.map((c) => c.label), [
    "CRM & Inbound Routing",
    "Prospecting & Data Enrichment",
    "Sales Engagement, Email & Video",
    "Conversation Intelligence & Enablement",
    "Customer Success & RevOps Analytics",
    "AI, Automation & GTM Engineering",
    "Knowledge, Docs & Collaboration",
  ]);
  assert.equal(groupedCatalog().length, 7);
  const drawer = new Set(groupedCatalog().flatMap((g) => g.tools.map((t) => t.name)));
  for (const track of ROLE_TRACKS) for (const t of [...BRIEF[track].expected, ...BRIEF[track].niceToHave]) assert.ok(drawer.has(t), `${t} is not in the Browse all tools drawer`);
  // Any catalog tool can be selected on any track, on any role.
  const r = asUserProfile(makeSampleResume());
  for (const track of ROLE_TRACKS) {
    let entry = structuredClone(r.workExperience[0]);
    for (const t of ["Vitally", "QuotaPath", "Highspot", "Nooks", "Walnut", "Monday.com"]) entry = setRoleTool(entry, track, t, true);
    for (const t of ["Vitally", "QuotaPath", "Highspot", "Nooks", "Walnut", "Monday.com"]) assert.ok(selectedToolsOf(entry.scopeHeader, track).includes(t), `${track}: ${t} not selectable`);
  }
  const names = TOOL_CATALOG.map((t) => t.name.toLowerCase());
  assert.equal(new Set(names).size, names.length, "catalog names are unique");
});

// ---------------------------------------------------------------------------------------------
// Aliases and PR #9 backward compatibility
// ---------------------------------------------------------------------------------------------

test("RP-4 alias normalization: every briefed alias resolves to ONE canonical tool; PR #9 labels map to Claude / ChatGPT", () => {
  const want: Record<string, string> = {
    Hubspot: "HubSpot",
    ChiliPiper: "Chili Piper",
    SLACK: "Slack",
    Anthropic: "Claude",
    "Anthropic (Claude)": "Claude",
    OpenAI: "ChatGPT",
    "OpenAI (ChatGPT)": "ChatGPT",
    "Sales Nav": "LinkedIn Sales Navigator",
    Fireflies: "Fireflies.ai",
    "Close.io": "Close CRM",
    Github: "GitHub",
    Monday: "Monday.com",
    Docusign: "DocuSign",
  };
  for (const [alias, canonical] of Object.entries(want)) {
    assert.equal(normalizeToolName(alias), canonical, alias);
    assert.equal(normalizeToolName(alias.toLowerCase()), canonical, `${alias} lower-case`);
    assert.equal(validateToolName(alias).ok && (validateToolName(alias) as { name: string }).name, canonical, `${alias} in the custom-tool box`);
  }
  for (const alias of ["Anthropic (Claude)", "OpenAI (ChatGPT)", "ChiliPiper", "Sales Nav", "Fireflies", "Close.io", "Github", "Monday"]) {
    assert.equal(TOOL_ALIAS_MAP[alias], want[alias], `the ATS alias map documents ${alias}`);
  }
  assert.deepEqual(
    dedupeToolsCi(["Anthropic (Claude)", "Claude", "anthropic", "OpenAI (ChatGPT)", "ChatGPT", "OpenAI", "Hubspot", "HubSpot", "SLACK", "Slack", "Close.io", "Close CRM"]),
    ["Claude", "ChatGPT", "HubSpot", "Slack", "Close CRM"],
  );
  assert.deepEqual(addToolToList(["Claude"], "Anthropic (Claude)"), { ok: false, list: ["Claude"], reason: "Claude is already selected.", duplicate: true });
  assert.deepEqual(sanitizeToolList(["Anthropic (Claude)", "OpenAI (ChatGPT)", "Claude", "ChatGPT"]), ["Claude", "ChatGPT"]);
  // Custom-tool rules still hold.
  for (const bad of ["", "$5M", "[Tool name]", "x".repeat(41)]) assert.equal(validateToolName(bad).ok, false, bad);
  assert.deepEqual(validateToolName("  Pipe   Drive "), { ok: true, name: "Pipe Drive" });
});

test("RP-5 PR #9 saved drafts parse: legacy labels project onto the canonical names without data loss or duplicates", () => {
  const base = asUserProfile(makeSampleResume());
  const draft = structuredClone(base);
  const role = draft.workExperience[0];
  role.scopeHeader.roleTools = ["Anthropic (Claude)", "OpenAI (ChatGPT)", "Claude", "Slack", "Pipedrive", "Hubspot"];
  const parsed = ResumeDataSchema.parse(JSON.parse(JSON.stringify(draft)));
  assert.deepEqual(parsed.workExperience[0].scopeHeader.roleTools, ["Claude", "ChatGPT", "Slack", "Pipedrive", "HubSpot"]);
  // Idempotent: parsing the parsed draft changes nothing, and a draft without roleTools stays without them.
  assert.deepEqual(ResumeDataSchema.parse(JSON.parse(JSON.stringify(parsed))), parsed);
  assert.equal(ResumeDataSchema.parse(JSON.parse(JSON.stringify(base))).workExperience[0].scopeHeader.roleTools, base.workExperience[0].scopeHeader.roleTools);
  // The legacy typed arrays are untouched.
  const entry = WorkExperienceEntrySchema.parse(JSON.parse(JSON.stringify(draft.workExperience[0])));
  assert.deepEqual(entry.scopeHeader.ae, draft.workExperience[0].scopeHeader.ae);
});

// ---------------------------------------------------------------------------------------------
// Common-word false positives and LinkedIn disambiguation
// ---------------------------------------------------------------------------------------------

test("RP-6 common-word prose never reads as a tool (nooks, chorus, trumpet, walnut, catalyst, linear, slack, notion, loom, close, clay, make, monday, fathom, vitally, snowflake)", () => {
  const prose = [
    "nooks and crannies of the territory",
    "Explored every nook and cranny",
    "a chorus of objections",
    "The chorus of voices grew",
    "sounded a trumpet at the kickoff",
    "a walnut desk in the corner",
    "walnut and clay pots",
    "a catalyst for change",
    "the linear path to quota",
    "Linear regression on conversion data",
    "pick up the slack",
    "the notion of value selling",
    "loom large over the quarter",
    "close deals every quarter",
    "make progress on pipeline",
    "a clay pigeon",
    "Meetings every Monday morning",
    "Reported on Monday and Tuesday",
    "can't fathom the scale",
    "Fathom the depth of the problem",
    "vitally important to the renewal",
    "a snowflake on the window",
    "Fireflies lit the yard",
    "outreach to finance buyers",
    "LinkedIn profile and LinkedIn posts",
    "an orchestra with a chorus and a trumpet",
  ];
  for (const text of prose) {
    assert.deepEqual(detectTools(text), [], `prose read as a tool: ${text}`);
  }
  for (const [text, tool] of [
    ["nooks and crannies", "Nooks"],
    ["a chorus of", "Chorus"],
    ["sounded a trumpet", "Trumpet"],
    ["a walnut desk", "Walnut"],
    ["the linear path", "Linear"],
    ["Meetings every Monday", "Monday.com"],
    ["on Monday", "Monday.com"],
    ["can't fathom", "Fathom"],
    ["vitally important", "Vitally"],
    ["a snowflake", "Snowflake"],
    ["make progress", "Make"],
    ["close deals", "Close CRM"],
    ["pick up the slack", "Slack"],
    ["the notion of", "Notion"],
    ["loom large", "Loom"],
    ["a clay pigeon", "Clay"],
    ["a catalyst for change", "Catalyst"],
  ] as const) assert.equal(mentionsTool(text, tool), false, `${text} -> ${tool}`);
  assert.equal(mentionsTool("Meetings every Monday morning", "Monday"), false);
});

test("RP-7 product context still matches the new common-word tools (cues, product nouns, tool lists, whole values)", () => {
  const cases: Array<[string, string[]]> = [
    ["Parallel dialing in Nooks", ["Nooks"]],
    ["Nooks dialer sessions", ["Nooks"]],
    ["Reviewed Chorus call recordings", ["Chorus"]],
    ["Built deal rooms in Trumpet", ["Trumpet"]],
    ["Shipped interactive demos with Walnut", ["Walnut"]],
    ["Captured notes with Fathom", ["Fathom"]],
    ["Health scores in Vitally", ["Vitally"]],
    ["Modeled pipeline in Snowflake data warehouse", ["Snowflake"]],
    ["Tracked tasks in Monday.com", ["Monday.com"]],
    ["Sourced prospects via LinkedIn", ["LinkedIn"]],
    ["Used LinkedIn outreach and Salesforce", ["Salesforce", "LinkedIn"]],
    ["Routed leads in Chili Piper and Calendly", ["Calendly", "Chili Piper"]],
    ["Signed contracts in DocuSign and PandaDoc", ["PandaDoc", "DocuSign"]],
    ["Reported from SQL and Looker", ["Looker", "SQL"]],
    ["Required: Slack, Notion, Linear", ["Slack", "Notion", "Linear"]],
    ["Drafted prompts in Claude and ChatGPT", ["ChatGPT", "Claude"]],
  ];
  for (const [text, tools] of cases) assert.deepEqual([...detectTools(text)].sort(), [...tools].sort(), text);
  for (const t of ["Nooks", "Chorus", "Trumpet", "Walnut", "Fathom", "Vitally", "Snowflake", "Monday.com", "LinkedIn", "Linear"]) assert.deepEqual(detectTools(t), [t], `${t} as a whole value`);
});

test("RP-8 LinkedIn vs LinkedIn Sales Navigator: the longer name never double-counts, and Excel/SQL is not also SQL", () => {
  assert.deepEqual(detectTools("Prospected daily in LinkedIn Sales Navigator"), ["LinkedIn Sales Navigator"]);
  assert.deepEqual(detectTools("Used Sales Nav and LinkedIn Sales Navigator"), ["LinkedIn Sales Navigator"]);
  assert.deepEqual(detectTools("LinkedIn Sales Nav"), ["LinkedIn Sales Navigator"]);
  assert.equal(countToolMentions("Prospected in LinkedIn Sales Navigator and Sales Nav", "LinkedIn Sales Navigator"), 2);
  assert.equal(countToolMentions("Prospected in LinkedIn Sales Navigator", "LinkedIn"), 0, "LinkedIn is not counted inside the longer name");
  assert.deepEqual(detectTools("Used LinkedIn Sales Navigator and LinkedIn outreach"), ["LinkedIn Sales Navigator", "LinkedIn"]);
  assert.deepEqual(detectTools("Sourcing via LinkedIn, Sales Navigator"), ["LinkedIn Sales Navigator", "LinkedIn"]);
  assert.deepEqual(detectTools("Forecasting in Excel/SQL"), ["Excel/SQL"]);
  assert.deepEqual(detectTools("Wrote SQL for pipeline reports"), ["SQL"]);
  assert.notEqual(findCatalogTool("LinkedIn")?.name, findCatalogTool("LinkedIn Sales Navigator")?.name);
  // LinkedIn Sync and the target analyzer use the same matcher.
  assert.deepEqual(toolsIn("Prospected in LinkedIn Sales Navigator"), ["LinkedIn Sales Navigator"]);
  const keywords = analyzeTargetCompany({ jobDescriptionText: "Account Executive\nRequired: LinkedIn Sales Navigator, Nooks and Salesforce. Pick up the slack; nooks and crannies; a chorus of voices.", jobPostingUrl: "", companyMissionNotes: "" }).keywords.map((k) => k.term);
  assert.ok(keywords.includes("LinkedIn Sales Navigator") && keywords.includes("Nooks") && keywords.includes("Salesforce"));
  assert.ok(!keywords.includes("LinkedIn") && !keywords.includes("Slack") && !keywords.includes("Chorus"));
});

// ---------------------------------------------------------------------------------------------
// Header hygiene and Gate 1 role isolation
// ---------------------------------------------------------------------------------------------

test("RP-9 zero tools leak into buildScopeHeader on any track, masked or not, with every preset and every catalog tool selected", () => {
  const everyTool = TOOL_CATALOG.map((t) => t.name);
  for (const track of ROLE_TRACKS) {
    const role = asUserProfile(makeSampleResume()).workExperience[0];
    role.roleTrackOverride = track;
    const base = role.scopeHeader;
    const presets = [...BRIEF[track].expected, ...BRIEF[track].niceToHave];
    for (const roleTools of [presets, everyTool]) {
      const withTools = { ...base, roleTools: [...roleTools] };
      assert.ok(scorecardTagsFor(withTools, track).tools.length >= roleTools.length - 2, `${track}: tools were not selected`);
      for (const mask of [false, true]) {
        const a = buildScopeHeader(base, track, { mask });
        const b = buildScopeHeader(withTools, track, { mask });
        assert.deepEqual(b.lines, a.lines, `${track} mask=${mask}: selecting tools changed the header`);
        assert.equal(b.text, a.text);
        for (const t of roleTools) {
          if (!a.text.includes(t)) assert.ok(!b.text.includes(t), `${track}: ${t} leaked into the Scope & Attainment Header`);
        }
      }
    }
  }
});

const AE = "exp-ae";
const CS = "exp-cs";
type Win = NonNullable<ResumeBullet["confirmedWin"]>;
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
  const next = structuredClone(r);
  const i = next.workExperience.findIndex((e) => e.id === roleId);
  next.workExperience[i] = setRoleTool(next.workExperience[i], trackOf(r, roleId), tool, true);
  return next;
};
const win = (extra: Partial<Win> = {}): Win => ({ outcome: "Raised win rate to 29%", coreKpi: "29%", action: "reviewing deals without changing prices", tools: [], category: "outcome", ...extra });
const setWin = (r: ResumeData, roleId: string, w: Win) => {
  r.workExperience.find((e) => e.id === roleId)!.bullets[0].confirmedWin = w;
  return r;
};
const choices = (r: ResumeData, roleId: string) => choicesForWin(r, roleId, "b0", false);
const NEW_PRESETS = ["Nooks", "Orum", "Vitally", "Planhat", "DocuSign", "PandaDoc", "QuotaPath", "Fathom", "Chorus", "Trumpet", "Walnut", "Calendly", "LinkedIn", "n8n", "Claude", "ChatGPT", "Storylane", "Snowflake", "Workato", "Monday.com", "Asana", "DealHub", "Openprise", "Zendesk", "Intercom", "SQL"];

test("RP-10 Gate 1 stays role-scoped for the new presets: Role A attests, Role B cannot borrow, JD-only stays an honest gap", async () => {
  for (const tool of NEW_PRESETS) {
    const bare = setWin(fixture(), AE, win({ tools: [tool] }));
    assert.deepEqual(choices(bare, AE), [], `${tool}: an unselected preset must be blocked`);
    const own = setWin(withTool(fixture(), AE, tool), AE, win({ tools: [tool] }));
    assert.ok(choices(own, AE).some((c) => c.text.includes(`using ${tool}`)), `${tool}: Role A cannot attest its own tool`);
    // Role B (CS) never inherits Role A's selection, by declaration or in prose.
    const borrow = withTool(fixture(), AE, tool);
    setWin(borrow, CS, win({ outcome: "Sustained 112% NRR and 94% GRR across 45 accounts", coreKpi: "112% NRR", tools: [tool] }));
    assert.deepEqual(choices(borrow, CS), [], `${tool}: Role B borrowed Role A's tool`);
  }
  // Only Role B's own selection verifies on Role B.
  const both = withTool(withTool(fixture(), AE, "Nooks"), CS, "Vitally");
  assert.ok(!selectedToolsOf(both.workExperience.find((e) => e.id === CS)!.scopeHeader, trackOf(both, CS)).includes("Nooks"));
  assert.ok(!selectedToolsOf(both.workExperience.find((e) => e.id === AE)!.scopeHeader, trackOf(both, AE)).includes("Vitally"));
  // JD-only presets are honest gaps and never evidence, proposals or inventory.
  const r = withTool(fixture(), AE, "Slack");
  setWin(r, AE, win());
  const target = TargetJobInputSchema.parse({
    description: "Required: Nooks, Walnut, Trumpet and Slack.",
    mission: "", values: [], businessProblems: [], jobUrl: "",
    terms: ["Nooks", "Walnut", "Trumpet"].map((t) => ({ term: t, acronym: "", tier: 1 })),
  });
  const res = await handleTailor(new Request("http://localhost/api/tailor-resume", { method: "POST", body: JSON.stringify({ resume: r, target }) }), null);
  const out = (await res.json()) as { proposals: Array<{ text: string }>; honestGaps: string[] };
  for (const t of ["Nooks", "Walnut", "Trumpet"]) {
    assert.ok(out.honestGaps.includes(t), `${t}: a JD-only tool must be an honest gap`);
    assert.ok(!out.proposals.some((p) => p.text.includes(t)), `${t}: leaked into a tailored bullet`);
  }
  const inventory = verifiedToolInventory(r).map((v) => v.name);
  assert.ok(!inventory.includes("Nooks") && inventory.includes("Slack"));
});

test("RP-11 target-job sync recognizes every new preset: JD matches rank first and JD-only presets are never added", () => {
  let r = fixture();
  for (const t of ["Gong", "Slack", "Nooks", "Walnut", "Fathom", "Claude"]) r = withTool(r, AE, t);
  const jd = (txt: string) => analyzeTargetCompany({ jobDescriptionText: txt, jobPostingUrl: "", companyMissionNotes: "" });
  const target = jd("Account Executive\nRequired: Walnut, Fathom and Trumpet. Preferred: Salesforce.");
  const plan = buildToolSyncPlan(r, target);
  const names = plan.items.map((i) => i.tool);
  const rank = (n: string) => names.indexOf(n);
  assert.ok(rank("Walnut") < rank("Salesforce") || !names.includes("Salesforce"));
  for (const jdTool of ["Walnut", "Fathom"]) assert.equal(plan.items.find((i) => i.tool === jdTool)!.badge, "Matches Target JD", jdTool);
  assert.ok(!names.includes("Trumpet"), "a JD-only preset never joins the inventory");
  assert.ok(!plan.recommended.includes("Trumpet"));
  assert.ok(jdToolGaps(r, target).includes("Trumpet"));
  // Only the Highly expected tier is a "Matches Target Track" hit; Nice-to-have tools rank as other unless the JD names them.
  const noJd = buildToolSyncPlan(r, null);
  assert.equal(noJd.items.find((i) => i.tool === "Gong")!.badge, "Matches Target Track");
  assert.equal(noJd.items.find((i) => i.tool === "Claude")!.badge, "Other Verified Tool");
});

// ---------------------------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------------------------

test("RP-12 UI: both preset tiers are visible on the role card, no legacy 3-chip fallback remains, clean chip wrapping", () => {
  const picker = read("src/components/editor/RoleToolPicker.tsx");
  const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
  assert.ok(picker.includes("presetToolsFor(track)"));
  assert.match(picker, /Highly expected for \{ROLE_TRACK_META\[track\]\.shortLabel\}/);
  assert.ok(picker.includes("Nice-to-have &amp; modern stack"));
  assert.ok(picker.includes("presets.expected.map") && picker.includes("presets.niceToHave.map"));
  // Both groups render outside the drawer (the drawer is only for browsing the rest).
  const drawerAt = picker.indexOf("(browseOpen || searching) &&");
  assert.ok(picker.indexOf("presets.expected.map") < drawerAt && picker.indexOf("presets.niceToHave.map") < drawerAt, "preset groups sit above the drawer, not inside it");
  assert.ok(picker.includes("Browse all tools") && picker.includes("+ Add custom tool"));
  assert.ok(picker.indexOf("presets.niceToHave.map") < picker.indexOf("{browseOpen ?") && picker.indexOf("{browseOpen ?") < picker.lastIndexOf("+ Add custom tool"));
  assert.ok(picker.includes("flex min-w-0 flex-wrap gap-1.5"), "chips wrap");
  assert.match(picker, /const chipBase = "shrink-0 whitespace-nowrap/);
  // Every track mounts the picker (it is not inside a per-track conditional).
  assert.equal((tab1.match(/<RoleToolPicker/g) ?? []).length, 1);
  // No component hardcodes a legacy short tool list, and nothing renders the old AE / CS block headings.
  const dir = new URL("../src/components/editor/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x))) {
    const src = read(`src/components/editor/${f}`);
    assert.ok(!/["']Salesforce["']\s*,\s*["']Gong["']\s*,\s*["']Clari["']/.test(src), `${f}: legacy Salesforce / Gong / Clari chip list`);
    assert.ok(!/\b(?:AE_TOOLS|CS_TOOLS|SDM_TOOLS|ENABLEMENT_TOOLS|REVOPS_TOOLS|SALES_OPS_TOOLS|NEW_TRACK_TOOLS|SDR_STACK_TAGS)\b/.test(src), `${f}: renders a legacy typed tool array`);
    assert.ok(!/Revenue Intelligence/.test(src), `${f}: legacy "Revenue Intelligence & CRM" chip block`);
    assert.ok(!/\buppercase\b/.test(src), `${f}: uses uppercase`);
  }
});

// ---------------------------------------------------------------------------------------------
// SQL vs Excel/SQL compound disambiguation (analyzer, Skills sync, honest gaps, LinkedIn)
// ---------------------------------------------------------------------------------------------

/** One-role candidate whose only role runs on `track` with exactly `tools` selected. */
const oneRole = (track: RoleTrack, tools: string[], resumeTrack: RoleTrack = track): ResumeData => {
  const r = fixture();
  r.roleTrack = resumeTrack;
  r.workExperience = [r.workExperience[0]];
  let role = r.workExperience[0];
  role.roleTrackOverride = track;
  role.scopeHeader.roleTools = [];
  for (const t of tools) role = setRoleTool(role, track, t, true);
  r.workExperience = [role];
  return r;
};
const jdProfile = (txt: string) => analyzeTargetCompany({ jobDescriptionText: txt, jobPostingUrl: "", companyMissionNotes: "" });
const termsOf = (txt: string) => jdProfile(txt).keywords.map((k) => k.term);

test("RP-14 a JD that asks for Excel/SQL never yields standalone SQL, Structured Query Language or Excel; a SQL-only candidate is not a JD match; Excel/SQL holders have no gaps", () => {
  const jd = "Sales Operations Manager\nRequired: Excel/SQL and Salesforce.";
  const target = jdProfile(jd);
  const terms = target.keywords.map((k) => k.term);
  for (const t of ["Excel/SQL", "Salesforce"]) assert.ok(terms.includes(t), `${t}: ${terms.join(" | ")}`);
  for (const t of ["SQL", "Structured Query Language", "Excel"]) assert.ok(!terms.includes(t), `${t} leaked out of Excel/SQL`);
  assert.ok(!target.keywords.some((k) => k.acronym === "SQL"), "no keyword carries the SQL acronym");

  // Candidate A: REVOPS role with ONLY standalone SQL, target track SDR_BDR.
  const a = oneRole("REVOPS", ["SQL"], "SDR_BDR");
  const planA = buildToolSyncPlan(a, target);
  const sqlA = planA.items.find((i) => i.tool === "SQL")!;
  assert.equal(sqlA.relevance, "other");
  assert.equal(sqlA.tier, null);
  assert.equal(sqlA.badge, "Other Verified Tool");
  assert.ok(!planA.recommended.includes("SQL"), "SQL alone is not recommended for an Excel/SQL JD");
  assert.deepEqual(jdToolGaps(a, target), ["Excel/SQL", "Salesforce"], "standalone SQL does not satisfy Excel/SQL");

  // Candidate B: SALES_OPS_MANAGEMENT role with Excel/SQL + Salesforce.
  const b = oneRole("SALES_OPS_MANAGEMENT", ["Excel/SQL", "Salesforce"]);
  const planB = buildToolSyncPlan(b, target);
  for (const t of ["Excel/SQL", "Salesforce"]) assert.equal(planB.items.find((i) => i.tool === t)!.relevance, "jd-tier1", t);
  assert.deepEqual(jdToolGaps(b, target), []);
  const termsB = target.keywords.filter((k) => k.category !== "role_title").map((k) => ({ term: k.term, acronym: k.acronym, tier: k.tier }));
  assert.deepEqual(honestGaps(b, termsB, [], []), [], "verified Excel/SQL + Salesforce leaves no honest gap (no Structured Query Language / Excel)");
  // The same JD still reports the compound for the SQL-only candidate.
  assert.deepEqual(honestGaps(a, termsB, [], []).sort(), ["Excel/SQL", "Salesforce"]);
});

test("RP-14b compounds attest their components one way: Excel/SQL -> Excel + SQL, SQL/BI -> SQL; a component never attests the compound", () => {
  assert.deepEqual(attestedToolNames("Excel/SQL"), ["Excel/SQL", "Excel", "SQL"]);
  assert.deepEqual(attestedToolNames("Excel & SQL"), ["Excel/SQL", "Excel", "SQL"], "aliases resolve first");
  assert.deepEqual(attestedToolNames("SQL/BI"), ["SQL/BI", "SQL"]);
  assert.deepEqual(attestedToolNames("SQL"), ["SQL"]);
  assert.deepEqual(attestedToolNames("Slack"), ["Slack"]);
  const r = oneRole("REVOPS", ["Excel/SQL"]);
  const sqlTerm = [{ term: "Structured Query Language", acronym: "SQL", tier: 1 as const }];
  assert.deepEqual(honestGaps(r, sqlTerm, [], []), [], "Excel/SQL satisfies SQL");
  assert.deepEqual(honestGaps(r, [{ term: "Excel", acronym: "", tier: 1 }], [], []), [], "Excel/SQL satisfies Excel");
  assert.deepEqual(honestGaps(oneRole("REVOPS", ["SQL/BI"]), sqlTerm, [], []), [], "SQL/BI satisfies SQL");
  assert.deepEqual(honestGaps(oneRole("REVOPS", ["SQL"]), [{ term: "Excel/SQL", acronym: "", tier: 1 }], [], []), ["Excel/SQL"], "SQL never satisfies Excel/SQL");
  assert.deepEqual(honestGaps(oneRole("REVOPS", ["SQL/BI"]), [{ term: "Excel", acronym: "", tier: 1 }], [], []), ["Excel"], "SQL/BI does not attest Excel");
  // Ranking: a held compound answers a JD that names its component.
  const sqlJd = jdProfile("RevOps Manager\nRequired: SQL.");
  const held = buildToolSyncPlan(oneRole("REVOPS", ["Excel/SQL"]), sqlJd).items.find((i) => i.tool === "Excel/SQL")!;
  assert.equal(held.relevance, "jd-tier1");
  assert.deepEqual(jdToolGaps(oneRole("REVOPS", ["Excel/SQL"]), sqlJd), []);
});

test("RP-15 a JD that requires standalone SQL keeps SQL as an unverified gap (no merge with Structured Query Language drops it)", () => {
  const target = jdProfile("RevOps Manager\nRequired: SQL, Snowflake, Looker.");
  const empty = oneRole("REVOPS", []);
  assert.equal(verifiedToolInventory(empty).length, 0, "fixture selects no tool");
  assert.deepEqual(jdToolGaps(empty, target).sort(), ["Looker", "SQL", "Snowflake"]);
  assert.deepEqual(jdToolGaps(oneRole("REVOPS", ["SQL"]), target).sort(), ["Looker", "Snowflake"], "verified SQL clears only SQL");
  assert.deepEqual(jdToolGaps(oneRole("REVOPS", ["Snowflake", "Looker", "SQL"]), target), []);
  // "Structured Query Language (SQL)" spelled out is the same tool and the same gap.
  const spelled = jdProfile("RevOps Manager\nRequired: Structured Query Language (SQL) and Looker.");
  assert.deepEqual(jdToolGaps(empty, spelled).sort(), ["Looker", "SQL"]);
  // SQL/BI is its own tool: it names SQL only inside the longer mention.
  assert.ok(!termsOf("Sales Operations Manager\nRequired: SQL/BI.").includes("SQL"));
  assert.ok(termsOf("Sales Operations Manager\nRequired: SQL/BI.").includes("SQL/BI"));
});

test("RP-16 LinkedIn toolsIn: a legacy word inside a confirmed catalog tool is never a second tool", () => {
  assert.deepEqual(toolsIn("Built forecasting models in Excel/SQL and SQL/BI"), ["Excel/SQL", "SQL/BI"]);
  assert.deepEqual(toolsIn("Excel & SQL reporting"), ["Excel/SQL"]);
  // A genuinely separate Excel mention still counts.
  assert.deepEqual(toolsIn("Built Excel pivot tables and Excel/SQL models").sort(), ["Excel", "Excel/SQL"]);
  assert.deepEqual(toolsIn("Excel"), ["Excel"]);
  // Catalog-covered names are not duplicated in the legacy vocabulary.
  for (const name of PRODUCT_VOCABULARY) assert.equal(findCatalogTool(name), undefined, `${name} is a catalog tool, not legacy vocabulary`);
  for (const [name, text] of [["Snowflake", "Modeled pipeline data in Snowflake"], ["Zendesk", "Resolved tickets in Zendesk"], ["Asana", "Planned launches in Asana"]] as const) {
    assert.ok(!PRODUCT_VOCABULARY.includes(name), `${name} is owned by the catalog`);
    assert.deepEqual(toolsIn(text), [name], text);
  }
  assert.deepEqual(toolsIn("Reviewed Chorus call recordings"), ["Chorus"]);
  assert.deepEqual(toolsIn("a chorus of voices"), []);
  const spans = catalogMentionSpans("Built models in Excel/SQL");
  assert.deepEqual(spans.map((s) => s.name), ["Excel/SQL"], "span suppression removes SQL inside Excel/SQL");
});
