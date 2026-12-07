// Canonical tool catalog: categories, ATS alias normalization, context-guarded detection (common-word
// false positives), custom-tool validation, recommended quick-picks, and schema backward compatibility.
import test from "node:test";
import assert from "node:assert/strict";
import {
  AE_TOOLS,
  CS_TOOLS,
  ENABLEMENT_TOOLS,
  NEW_TRACK_TOOLS,
  ROLE_TRACKS,
  ResumeDataSchema,
  SALES_OPS_TOOLS,
  SDM_TOOLS,
  ScopeHeaderSchema,
  REVOPS_TOOLS,
  SDR_STACK_TAGS,
  WorkExperienceEntrySchema,
  createEmptyWorkExperience,
} from "../src/lib/schema/resumeSchema.ts";
import { NON_PRODUCT_STACK_TAGS, scorecardTagsFor } from "../src/lib/resume/roleTracks.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import {
  MAX_TOOL_NAME_LENGTH,
  RECOMMENDED_TOOLS,
  TOOL_ALIAS_MAP,
  TOOL_CATALOG,
  TOOL_CATEGORIES,
  TOOL_NAMES,
  addToolToList,
  companyOwnsTool,
  countToolMentions,
  dedupeToolsCi,
  detectTools,
  findCatalogTool,
  groupedCatalog,
  mentionsTool,
  normalizeToolName,
  recommendedToolsFor,
  sanitizeToolList,
  searchTools,
  validateToolName,
} from "../src/lib/resume/toolCatalog.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { toolsIn } from "../src/lib/linkedin/text.ts";

/** The 16 tools requested for this release, in canonical spelling. */
const REQUESTED = [
  "ZoomInfo",
  "Claude",
  "ChatGPT",
  "Slack",
  "Chili Piper",
  "Clay",
  "Close CRM",
  "LinkedIn Sales Navigator",
  "Fireflies.ai",
  "Loom",
  "Lavender",
  "Wispr Flow",
  "GitHub",
  "Obsidian",
  "Notion",
  "Superhuman",
] as const;

const CATEGORY_CONTENT: Record<string, string[]> = {
  "crm-routing": ["Salesforce", "HubSpot", "Close CRM", "Chili Piper", "LeanData"],
  "prospecting-data": ["ZoomInfo", "Clay", "Apollo", "LinkedIn Sales Navigator", "6sense", "Demandbase"],
  "engagement-email-video": ["Outreach", "Salesloft", "Lavender", "Loom", "Superhuman"],
  "conversation-enablement": ["Gong", "Fireflies.ai", "Highspot", "Seismic", "Mindtickle", "Showpad", "Clari"],
  "cs-revops-analytics": ["Gainsight", "ChurnZero", "Totango", "Catalyst", "CaptivateIQ", "Spiff", "Anaplan", "Marketo", "Tableau", "Looker", "Power BI", "Excel/SQL"],
  "ai-automation": ["Claude", "ChatGPT", "Wispr Flow", "GitHub", "Zapier", "Make", "n8n"],
  "knowledge-collab": ["Slack", "Notion", "Obsidian", "Linear", "Jira"],
};

test("TC-1 the catalog has the 7 requested categories with every requested preset", () => {
  assert.deepEqual(TOOL_CATEGORIES.map((c) => c.label), [
    "CRM & Inbound Routing",
    "Prospecting & Data Enrichment",
    "Sales Engagement, Email & Video",
    "Conversation Intelligence & Enablement",
    "Customer Success & RevOps Analytics",
    "AI, Automation & GTM Engineering",
    "Knowledge, Docs & Collaboration",
  ]);
  for (const [category, names] of Object.entries(CATEGORY_CONTENT)) {
    const inCategory = TOOL_CATALOG.filter((t) => t.category === category).map((t) => t.name);
    for (const n of names) assert.ok(inCategory.includes(n), `${n} missing from ${category}`);
  }
  // Names are unique, case-insensitively, and every entry has a category.
  assert.equal(new Set(TOOL_NAMES.map((n) => n.toLowerCase())).size, TOOL_NAMES.length);
  assert.equal(groupedCatalog().length, 7);
});

test("TC-2 every legacy typed tool (AE / CS / SDR stack / four 2026.2 tracks) still resolves in the catalog", () => {
  const legacy = [
    ...AE_TOOLS,
    ...CS_TOOLS,
    ...SDM_TOOLS,
    ...ENABLEMENT_TOOLS,
    ...REVOPS_TOOLS,
    ...SALES_OPS_TOOLS,
    ...NEW_TRACK_TOOLS,
    ...SDR_STACK_TAGS.filter((t) => !NON_PRODUCT_STACK_TAGS.includes(t)),
  ];
  for (const t of legacy) assert.equal(findCatalogTool(t)?.name, t, `${t} is not a catalog tool`);
});

test("TC-3 all 16 requested tools: canonical names resolve, detect cleanly in product context and alias-normalize", () => {
  for (const tool of REQUESTED) {
    assert.equal(normalizeToolName(tool), tool);
    assert.equal(findCatalogTool(tool.toUpperCase())?.name, tool, `${tool} any letter case`);
    assert.deepEqual(detectTools(tool), [tool], `${tool} as a whole value`);
    assert.deepEqual(detectTools(`Standardized the team stack in ${tool}.`), [tool], `${tool} after a product cue`);
    assert.equal(mentionsTool(`using ${tool}`, tool), true);
  }
  // Explicit mentions named in the brief.
  for (const [text, tool] of [
    ["We run pipeline reviews in Close CRM.", "Close CRM"],
    ["Documented playbooks in Notion.", "Notion"],
    ["Coordinated launches over Slack channels.", "Slack"],
    ["Recorded walkthroughs with Loom videos.", "Loom"],
    ["Coached subject lines with Lavender.", "Lavender"],
    ["Built waterfalls in Clay.", "Clay"],
    ["Dictated follow-ups with Wispr Flow.", "Wispr Flow"],
    ["Captured calls with Fireflies.ai.", "Fireflies.ai"],
  ] as const) assert.deepEqual(detectTools(text), [tool], text);
});

test("TC-4 ATS alias and normalization map resolves variants without duplicates", () => {
  const expected: Record<string, string> = {
    ChiliPiper: "Chili Piper",
    SLACK: "Slack",
    Close: "Close CRM",
    "Close.io": "Close CRM",
    "Sales Navigator": "LinkedIn Sales Navigator",
    "Sales Nav": "LinkedIn Sales Navigator",
    Fireflies: "Fireflies.ai",
    Anthropic: "Claude",
    "Anthropic (Claude)": "Claude",
    OpenAI: "ChatGPT",
    "OpenAI (ChatGPT)": "ChatGPT",
    Github: "GitHub",
  };
  for (const [alias, canonical] of Object.entries(expected)) {
    assert.equal(normalizeToolName(alias), canonical, alias);
    assert.equal(TOOL_ALIAS_MAP[alias], canonical, `alias map documents ${alias}`);
    assert.equal(normalizeToolName(alias.toLowerCase()), canonical, `${alias} lower-case`);
  }
  assert.deepEqual(dedupeToolsCi(["ChiliPiper", "Chili Piper", "chili piper", "SLACK", "Slack", "Close", "Close.io"]), ["Chili Piper", "Slack", "Close CRM"]);
  // A name that is not in the catalog is only cleaned, never renamed.
  assert.equal(normalizeToolName("  Pipedrive  "), "Pipedrive");
});

test("TC-5 common-word false positives: ordinary prose is NEVER a tool", () => {
  const prose = [
    "close deals",
    "Close deals faster than the quota plan",
    "We aim to close the gap by Friday",
    "the notion of value selling",
    "Notion of fairness drives the process",
    "pick up the slack",
    "slack in timeline",
    "There is slack in the timeline",
    "make progress on pipeline",
    "make changes to the forecast",
    "Make sure every call has a next step",
    "Make decisions with the data",
    "loom large over the quarter",
    "a lavender field",
    "a clay pigeon",
    "Linear regression on conversion data",
    "superhuman effort",
    "an obsidian blade",
    "a flow state",
    "Flow of work across teams",
    "Fireflies lit the yard",
    "Make-A-Wish Foundation volunteer",
    "Close to twenty deals per quarter",
    "personalizing outreach to finance buyers",
    "a catalyst for change",
    "Salesforce and Make progress weekly",
  ];
  // The only tool the last sentence legitimately names is Salesforce.
  for (const text of prose.slice(0, -1)) assert.deepEqual(detectTools(text), [], text);
  assert.deepEqual(detectTools(prose[prose.length - 1]), ["Salesforce"]);
  for (const [text, tool] of [
    ["close deals", "Close CRM"],
    ["slack in timeline", "Slack"],
    ["the notion of", "Notion"],
    ["make changes", "Make"],
    ["Make progress", "Make"],
    ["loom large", "Loom"],
    ["flow state", "Wispr Flow"],
  ] as const) assert.equal(mentionsTool(text, tool), false, `${text} -> ${tool}`);
});

test("TC-6 product context still matches: cues, product nouns and tool lists", () => {
  assert.deepEqual(detectTools("Salesforce, Slack, Notion and Loom"), ["Salesforce", "Loom", "Slack", "Notion"]);
  assert.deepEqual(detectTools("Required: Slack, Notion"), ["Slack", "Notion"]);
  assert.deepEqual(detectTools("tools like Loom"), ["Loom"]);
  assert.deepEqual(detectTools("Make scenarios"), ["Make"]);
  assert.deepEqual(detectTools("automated handoffs via Make"), ["Make"]);
  assert.deepEqual(detectTools("using Close for outbound"), ["Close CRM"]);
  assert.deepEqual(detectTools("built with Claude"), ["Claude"]);
  assert.deepEqual(detectTools("Claude API prompts"), ["Claude"]);
  assert.deepEqual(detectTools("Obsidian vault of call notes"), ["Obsidian"]);
  assert.deepEqual(detectTools("Superhuman inbox zero"), ["Superhuman"]);
  assert.deepEqual(detectTools("ChiliPiper routing"), ["Chili Piper"]);
  assert.deepEqual(detectTools("Sales Nav and Sales Navigator"), ["LinkedIn Sales Navigator"]);
  assert.deepEqual(detectTools("Github Actions"), ["GitHub"]);
  assert.equal(countToolMentions("Used Slack and Slack channels, Salesforce", "Slack"), 2);
  assert.equal(companyOwnsTool("Slack Technologies", "Slack"), true);
  assert.equal(companyOwnsTool("Northwind Payments", "Slack"), false);
  // Legacy names keep their original case-sensitive rule.
  assert.deepEqual(detectTools("personalizing outreach"), []);
  assert.deepEqual(detectTools("using outreach"), ["Outreach"]);
  assert.deepEqual(detectTools("Reviewed Gong calls"), ["Gong"]);
});

test("TC-7 custom tool validation: trim, normalize aliases, no duplicates, 40 chars, no $ amounts or [placeholders]", () => {
  assert.deepEqual(validateToolName("  Pipe   Drive "), { ok: true, name: "Pipe Drive" });
  assert.deepEqual(validateToolName("chilipiper"), { ok: true, name: "Chili Piper" });
  assert.equal(validateToolName("x".repeat(MAX_TOOL_NAME_LENGTH)).ok, true);
  assert.equal(validateToolName("x".repeat(MAX_TOOL_NAME_LENGTH + 1)).ok, false);
  for (const bad of ["", "   ", "$5M", "Tool $1,000", "[Tool name]", "{tool}", "<tool>", "$", "12345", "3M", "bad\u200bname", "a b c d e f"]) {
    assert.equal(validateToolName(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(validateToolName(42 as unknown as string).ok, false);

  const first = addToolToList([], "  Pipedrive ");
  assert.ok(first.ok && first.name === "Pipedrive");
  const dup = addToolToList(["Pipedrive", "Chili Piper"], "pipedrive");
  assert.ok(!dup.ok && dup.duplicate);
  const aliasDup = addToolToList(["Chili Piper"], "ChiliPiper");
  assert.ok(!aliasDup.ok && aliasDup.duplicate, "an alias of a selected preset is a duplicate");
  assert.deepEqual(sanitizeToolList(["ChiliPiper", "chili piper", "[x]", "$5", "SLACK", "Custom One", 7, "  "]), ["Chili Piper", "Slack", "Custom One"]);
  assert.deepEqual(sanitizeToolList("not an array"), []);
});

test("TC-8 recommended quick-picks: 8-10 real catalog tools for each of the 8 role tracks", () => {
  assert.deepEqual(Object.keys(RECOMMENDED_TOOLS).sort(), [...ROLE_TRACKS].sort());
  for (const track of ROLE_TRACKS) {
    const rec = recommendedToolsFor(track);
    assert.ok(rec.length >= 8 && rec.length <= 10, `${track}: ${rec.length}`);
    assert.equal(rec.length, RECOMMENDED_TOOLS[track].length, `${track}: a recommended name is not in the catalog`);
    assert.equal(new Set(rec.map((t) => t.name)).size, rec.length);
  }
  assert.ok(recommendedToolsFor("SALES_ENABLEMENT").some((t) => t.name === "Highspot"));
  assert.ok(recommendedToolsFor("CUSTOMER_SUCCESS").some((t) => t.name === "Gainsight"));
});

test("TC-9 instant search ranks exact and prefix matches first and spans aliases and categories", () => {
  assert.equal(searchTools("clay")[0].name, "Clay");
  assert.equal(searchTools("chilipiper")[0].name, "Chili Piper");
  assert.equal(searchTools("sales nav")[0].name, "LinkedIn Sales Navigator");
  assert.ok(searchTools("claude").some((t) => t.name === "Claude"));
  assert.ok(searchTools("sql").some((t) => t.name === "Excel/SQL"));
  assert.ok(searchTools("analytics").every((t) => t.category === "cs-revops-analytics"));
  assert.equal(searchTools("").length, TOOL_CATALOG.length);
  assert.equal(searchTools("zzzz-no-such-tool").length, 0);
});

test("TC-10 roleTools is optional, additive and sanitized: legacy drafts and fixtures parse to the identical object", () => {
  const legacy = ScopeHeaderSchema.parse({ segmentOrTerritory: "Enterprise", ae: { tools: ["Salesforce", "Gong"], methodologies: ["MEDDPICC"] } });
  assert.ok(!("roleTools" in legacy), "an absent roleTools stays absent");
  const empty = ScopeHeaderSchema.parse({});
  assert.ok(!("roleTools" in empty));
  const blank = { ...createEmptyWorkExperience("r1"), company: "Acme", roleTitle: "AE" };
  assert.ok(!("roleTools" in WorkExperienceEntrySchema.parse(blank).scopeHeader), "a new role starts without roleTools");
  const sample = makeSampleResume();
  assert.deepEqual(ResumeDataSchema.parse(JSON.parse(JSON.stringify(sample))), ResumeDataSchema.parse(sample));
  for (const e of ResumeDataSchema.parse(sample).workExperience) assert.ok(!("roleTools" in e.scopeHeader));

  const parsed = ScopeHeaderSchema.parse({ roleTools: ["ChiliPiper", "chili piper", "Pipedrive", "$5", "[x]", "SLACK"] });
  assert.deepEqual(parsed.roleTools, ["Chili Piper", "Pipedrive", "Slack"]);
});

test("TC-11 scorecardTagsFor returns the union of the legacy typed array and roleTools; header output never changes", () => {
  const base = ScopeHeaderSchema.parse({
    segmentOrTerritory: "Enterprise West",
    ae: { tools: ["Salesforce", "Gong"], methodologies: ["MEDDPICC"], acv: 145000, multiYearAttainment: [{ fiscalYear: "FY25", attainmentPct: 127, closedAmount: null, quotaAmount: null }] },
  });
  assert.deepEqual(scorecardTagsFor(base, "ACCOUNT_EXECUTIVE"), { methods: ["MEDDPICC"], tools: ["Salesforce", "Gong"] }, "identical when roleTools is absent");
  const withTools = { ...base, roleTools: ["Slack", "Salesforce", "Notion"] };
  assert.deepEqual(scorecardTagsFor(withTools, "ACCOUNT_EXECUTIVE").tools, ["Salesforce", "Gong", "Slack", "Notion"]);
  // roleTools work on every track, including GENERAL which has no typed tool array.
  for (const track of ROLE_TRACKS) assert.ok(scorecardTagsFor(withTools, track).tools.includes("Notion"), track);
  // The Scope & Attainment Header is byte-identical with or without role tools (Dec 5 rule).
  for (const track of ROLE_TRACKS) {
    for (const mask of [false, true]) {
      const a = buildScopeHeader(base, track, { mask });
      const b = buildScopeHeader(withTools, track, { mask });
      assert.deepEqual(b.lines, a.lines, `${track} mask=${mask}`);
      assert.equal(b.text, a.text);
      assert.doesNotMatch(b.text, /Slack|Notion|Salesforce|Gong/);
    }
  }
});

test("TC-12 lower-case 'outreach' in ordinary prose is not the Outreach product; only explicit 'using outreach' syntax and the exact-case name count", () => {
  for (const prose of [
    "Increased meeting conversion 34% by personalizing messaging in outreach to finance buyers",
    "Followed up via outreach to C-suite leaders",
    "Scaled our outreach with senior buyers",
    "Drove pipeline with outreach to churned accounts",
    "Built a cadence using outreach to executive sponsors",
    "personalizing outreach",
    "finance-trigger outreach",
    "in outreach",
    "via outreach.",
    "with outreach",
  ]) {
    assert.deepEqual(detectTools(prose), [], `prose read as the Outreach tool: ${prose}`);
    assert.deepEqual(toolsIn(prose), [], `LinkedIn matcher read prose as a tool: ${prose}`);
    assert.equal(mentionsTool(prose, "Outreach"), false, prose);
    assert.equal(countToolMentions(prose, "Outreach"), 0, prose);
  }
  // Explicit product syntax and the product's own spelling still match.
  for (const text of ["using outreach", "Ran sequences using outreach", "Built cadences using outreach, Gong and Clay", "Ran sequences using outreach and Gong"]) {
    assert.ok(detectTools(text).includes("Outreach"), text);
  }
  for (const text of ["Ran sequences in Outreach", "Outreach.io sequences", "Used Outreach daily", "OUTREACH"]) {
    assert.ok(detectTools(text).includes("Outreach"), text);
  }
  // The other original capitalized names keep their lower-case cued rule (tailoring Gate 1 deny check).
  assert.deepEqual(detectTools("running reviews using gong"), ["Gong"]);
  assert.deepEqual(detectTools("running reviews in gong"), ["Gong"]);
});

test("TC-13 LinkedIn needs product context: JD footers ('Follow us on LinkedIn') are not the tool; prospecting use and 'LinkedIn outreach' still are", () => {
  for (const footer of [
    "Follow us on LinkedIn",
    "Active on LinkedIn",
    "Find us on LinkedIn",
    "Connect with us on LinkedIn",
    "Message us on LinkedIn",
    "Join our team on LinkedIn",
    "Check us out on LinkedIn",
    "Visit our LinkedIn page",
    "Acme is hiring on LinkedIn today",
  ]) {
    assert.deepEqual(detectTools(footer), [], `footer read as the LinkedIn tool: ${footer}`);
    assert.deepEqual(toolsIn(footer), [], footer);
  }
  for (const use of [
    "Sourced enterprise prospects via LinkedIn",
    "Sourced prospects via LinkedIn",
    "LinkedIn outreach",
    "Prospecting on LinkedIn",
    "Messaging prospects on LinkedIn",
    "Sourcing candidates on LinkedIn",
    "using LinkedIn",
    "Tools: LinkedIn",
    "Salesforce, LinkedIn",
  ]) {
    assert.deepEqual(detectTools(use).includes("LinkedIn"), true, `LinkedIn use was dropped: ${use}`);
  }
  // The longer name still never double-counts.
  assert.deepEqual(detectTools("Sourcing via LinkedIn Sales Navigator"), ["LinkedIn Sales Navigator"]);
});
