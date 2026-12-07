/**
 * Canonical, categorized GTM / AI / Ops / Productivity tool catalog (single source of truth).
 *
 * Consumed by: the Tab 1 role tool picker and Skills sync, the resume import parser,
 * `/api/analyze-target`, tailoring Gate 1 (`/api/tailor-resume`), LinkedIn Sync and STAR prep.
 *
 * Three jobs live here and nowhere else:
 *   1. The catalog itself (7 categories, recommended quick-picks per role track).
 *   2. The ATS alias / normalization map: "ChiliPiper" -> "Chili Piper", "SLACK" -> "Slack",
 *      "Close" / "Close.io" -> "Close CRM", ... so variants never create duplicates.
 *   3. Context-aware detection in free text. Several products share a spelling with everyday
 *      English (Slack, Notion, Loom, Close, Clay, Lavender, Make, Flow ...). Prose such as
 *      "close deals", "the notion of", "pick up the slack" or "make progress" must NEVER be read as
 *      a tool, while explicit mentions ("Close CRM", "Notion workspace", "Wispr Flow") must match.
 *
 * Detection contract (see `detectTools`):
 *   - "brand"       distinctive names (ZoomInfo, Salesforce, Chili Piper ...): case-insensitive, word-bounded.
 *   - "capitalized" the original SDR/AE names that are also English words (Outreach, Gong, Clay,
 *                   Catalyst, Apollo, Seismic, Spiff): exact-case anywhere, or lower-case after
 *                   an explicit product cue ("using outreach"). Unchanged from tailoring Gate 1,
 *                   except "Outreach": lower-case "outreach" is an ordinary noun ("in outreach to
 *                   finance leaders", "via outreach"), so only "using outreach" counts and only
 *                   when no lower-case word follows it ("using outreach to book meetings" is prose).
 *   - "strict"      the new common-word names: EXACT case (Slack / SLACK) AND product context —
 *                   a product cue before it ("using Slack", "in Notion", "tools like Loom"), a
 *                   product noun after it ("Slack channels", "Notion workspace", "Make scenarios"),
 *                   or a tool-list neighbour that is itself a confirmed tool ("Salesforce, Slack").
 *   Whole-value contexts (a selected tool, a Skills entry, a custom-tool box) use
 *   `normalizeToolName` / `findCatalogTool`, which resolve aliases without needing prose context.
 *
 * This file must not import values from the schema (the schema imports it); role-track types are
 * type-only imports.
 */
import type { RoleTrack } from "../schema/resumeSchema.ts";

// ---------------------------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------------------------

export const TOOL_CATEGORIES = [
  { id: "crm-routing", label: "CRM & Inbound Routing" },
  { id: "prospecting-data", label: "Prospecting & Data Enrichment" },
  { id: "engagement-email-video", label: "Sales Engagement, Email & Video" },
  { id: "conversation-enablement", label: "Conversation Intelligence & Enablement" },
  { id: "cs-revops-analytics", label: "Customer Success & RevOps Analytics" },
  { id: "ai-automation", label: "AI, Automation & GTM Engineering" },
  { id: "knowledge-collab", label: "Knowledge, Docs & Collaboration" },
] as const;

export type ToolCategoryId = (typeof TOOL_CATEGORIES)[number]["id"];
export const toolCategoryLabel = (id: ToolCategoryId): string =>
  TOOL_CATEGORIES.find((c) => c.id === id)?.label ?? id;

export type ToolMatchMode = "brand" | "capitalized" | "strict";

export interface ToolEntry {
  /** Canonical display name (what the resume, LinkedIn and tailoring show). */
  readonly name: string;
  readonly category: ToolCategoryId;
  /** How the canonical name itself is matched in free text. */
  readonly mode: ToolMatchMode;
  /** Extra spellings matched with the same `mode` as the canonical name. */
  readonly aliases: readonly string[];
  /** Extra spellings that are common English words: always matched with the strict rule. */
  readonly strictAliases: readonly string[];
  /**
   * Spellings that resolve ONLY when a whole value is a tool name (a selected chip, a Skills entry,
   * the custom-tool box): "Monday" -> Monday.com. They are never matched in prose, where "on Monday"
   * is a weekday.
   */
  readonly wholeOnlyAliases: readonly string[];
  /** Words that, directly after a strict spelling, make it a product ("Slack channels"). */
  readonly nouns: readonly string[];
  /** Extremely ambiguous spellings (Make, Close): only the narrowest product cues count. */
  readonly veryAmbiguous: boolean;
  /**
   * Which product cues may directly precede a strict spelling: "wide" (using/in/on/from ...),
   * "narrow" (using/via/in ..., the default for `veryAmbiguous`) or "prospecting" (LinkedIn: only
   * explicit tool syntax or a prospecting verb/noun before "on"; "Follow us on LinkedIn" is not use).
   */
  readonly cue: ToolCue;
  /**
   * Capitalized mode only: which cues make LOWER-CASE spellings a product. "all" keeps the original
   * "using|with|in|via <name>" rule; "using" accepts only "using <name>" and rejects it when a
   * lower-case word follows (the spelling is then an ordinary noun, e.g. "outreach").
   */
  readonly lowercaseCues: "all" | "using";
}

export type ToolCue = "wide" | "narrow" | "prospecting";

interface Def {
  name: string;
  category: ToolCategoryId;
  mode?: ToolMatchMode;
  aliases?: string[];
  strictAliases?: string[];
  wholeOnlyAliases?: string[];
  nouns?: string[];
  veryAmbiguous?: boolean;
  cue?: ToolCue;
  lowercaseCues?: "all" | "using";
}

const def = (d: Def): ToolEntry => ({
  name: d.name,
  category: d.category,
  mode: d.mode ?? "brand",
  aliases: d.aliases ?? [],
  strictAliases: d.strictAliases ?? [],
  wholeOnlyAliases: d.wholeOnlyAliases ?? [],
  nouns: d.nouns ?? [],
  veryAmbiguous: d.veryAmbiguous ?? false,
  cue: d.cue ?? (d.veryAmbiguous ? "narrow" : "wide"),
  lowercaseCues: d.lowercaseCues ?? "all",
});

export const TOOL_CATALOG: readonly ToolEntry[] = [
  // 1. CRM & Inbound Routing
  def({ name: "Salesforce", category: "crm-routing", aliases: ["Salesforce.com", "SFDC", "Salesforce CRM"] }),
  def({ name: "HubSpot", category: "crm-routing", aliases: ["Hub Spot"] }),
  def({
    name: "Close CRM",
    category: "crm-routing",
    aliases: ["Close.io", "Close.com", "Close CRM"],
    strictAliases: ["Close"],
    veryAmbiguous: true,
  }),
  def({ name: "Chili Piper", category: "crm-routing", aliases: ["ChiliPiper", "Chilipiper"] }),
  def({ name: "Calendly", category: "crm-routing" }),
  def({ name: "LeanData", category: "crm-routing", aliases: ["Lean Data"] }),
  def({ name: "Openprise", category: "crm-routing" }),

  // 2. Prospecting & Data Enrichment
  def({ name: "ZoomInfo", category: "prospecting-data", aliases: ["Zoominfo"] }),
  def({ name: "Clay", category: "prospecting-data", mode: "capitalized", aliases: ["Clay.com"] }),
  def({ name: "Apollo", category: "prospecting-data", mode: "capitalized", aliases: ["Apollo.io"] }),
  def({
    name: "LinkedIn Sales Navigator",
    category: "prospecting-data",
    aliases: ["Sales Navigator", "Sales Nav", "LinkedIn Sales Nav"],
  }),
  def({
    name: "LinkedIn",
    category: "prospecting-data",
    mode: "strict",
    cue: "prospecting",
    nouns: ["outreach", "message", "messages", "inmail", "inmails", "prospecting", "sourcing", "social selling", "automation", "ads", "lead gen", "recruiter", "connection requests"],
  }),
  def({ name: "6sense", category: "prospecting-data" }),
  def({ name: "Demandbase", category: "prospecting-data" }),

  // 3. Sales Engagement, Email & Video
  def({ name: "Outreach", category: "engagement-email-video", mode: "capitalized", aliases: ["Outreach.io"], lowercaseCues: "using" }),
  def({ name: "Salesloft", category: "engagement-email-video" }),
  def({
    name: "Lavender",
    category: "engagement-email-video",
    mode: "strict",
    nouns: ["email", "emails", "score", "coach", "coaching", "ai", "extension", "plugin"],
    aliases: ["Lavender.ai"],
  }),
  def({
    name: "Loom",
    category: "engagement-email-video",
    mode: "strict",
    nouns: ["video", "videos", "recording", "recordings", "walkthrough", "walkthroughs", "message", "messages"],
  }),
  def({
    name: "Superhuman",
    category: "engagement-email-video",
    mode: "strict",
    nouns: ["inbox", "email", "mail", "app", "ai"],
  }),
  def({
    name: "Nooks",
    category: "engagement-email-video",
    mode: "strict",
    aliases: ["Nooks.ai"],
    nouns: ["dialer", "ai", "calls", "call", "power dialer", "parallel dialer", "virtual salesfloor", "assistant"],
  }),
  def({ name: "Orum", category: "engagement-email-video", aliases: ["Orum.io"] }),

  // 4. Conversation Intelligence & Enablement
  def({ name: "Gong", category: "conversation-enablement", mode: "capitalized", aliases: ["Gong.io"] }),
  def({
    name: "Fireflies.ai",
    category: "conversation-enablement",
    strictAliases: ["Fireflies"],
    nouns: ["note", "notes", "notetaker", "recording", "recordings", "transcript", "transcripts", "meeting", "meetings", "ai", "bot"],
  }),
  def({ name: "Highspot", category: "conversation-enablement" }),
  def({ name: "Seismic", category: "conversation-enablement", mode: "capitalized" }),
  def({ name: "Mindtickle", category: "conversation-enablement" }),
  def({ name: "Showpad", category: "conversation-enablement" }),
  def({ name: "Clari", category: "conversation-enablement" }),
  def({
    name: "Chorus",
    category: "conversation-enablement",
    mode: "strict",
    aliases: ["Chorus.ai", "ZoomInfo Chorus"],
    nouns: ["call", "calls", "recording", "recordings", "transcript", "transcripts", "conversation", "conversations", "intelligence", "insights", "ai"],
  }),
  def({
    name: "Fathom",
    category: "conversation-enablement",
    mode: "strict",
    aliases: ["Fathom.video"],
    nouns: ["note", "notes", "notetaker", "recorder", "recording", "recordings", "summary", "summaries", "meeting", "meetings", "call", "calls", "ai", "video"],
  }),
  def({
    name: "Trumpet",
    category: "conversation-enablement",
    mode: "strict",
    nouns: ["mutual", "deal", "room", "rooms", "workspace", "dsr", "page", "pages", "ai", "digital"],
  }),
  def({
    name: "Walnut",
    category: "conversation-enablement",
    mode: "strict",
    aliases: ["Walnut.io"],
    nouns: ["demo", "demos", "platform", "ai", "playground", "replica", "replicas", "interactive"],
  }),
  def({ name: "Storylane", category: "conversation-enablement" }),

  // 5. Customer Success & RevOps Analytics
  def({ name: "Gainsight", category: "cs-revops-analytics" }),
  def({ name: "ChurnZero", category: "cs-revops-analytics", aliases: ["Churn Zero"] }),
  def({ name: "Totango", category: "cs-revops-analytics" }),
  def({
    name: "Vitally",
    category: "cs-revops-analytics",
    mode: "strict",
    aliases: ["Vitally.io"],
    nouns: ["health", "dashboard", "dashboards", "workspace", "playbook", "playbooks", "account", "accounts", "traits", "ai"],
  }),
  def({ name: "Planhat", category: "cs-revops-analytics" }),
  def({ name: "Zendesk", category: "cs-revops-analytics" }),
  def({ name: "Intercom", category: "cs-revops-analytics" }),
  def({ name: "Catalyst", category: "cs-revops-analytics", mode: "capitalized" }),
  def({ name: "CaptivateIQ", category: "cs-revops-analytics", aliases: ["Captivate IQ"] }),
  def({ name: "Spiff", category: "cs-revops-analytics", mode: "capitalized" }),
  def({ name: "QuotaPath", category: "cs-revops-analytics", aliases: ["Quota Path"] }),
  def({ name: "DealHub", category: "cs-revops-analytics", aliases: ["Deal Hub"] }),
  def({ name: "Anaplan", category: "cs-revops-analytics" }),
  def({ name: "Marketo", category: "cs-revops-analytics", aliases: ["Adobe Marketo", "Marketo Engage"] }),
  def({ name: "Tableau", category: "cs-revops-analytics" }),
  def({ name: "Looker", category: "cs-revops-analytics", aliases: ["Looker Studio"] }),
  def({ name: "Power BI", category: "cs-revops-analytics", aliases: ["PowerBI", "Microsoft Power BI"] }),
  def({ name: "Excel/SQL", category: "cs-revops-analytics", aliases: ["Excel / SQL", "Excel & SQL", "Excel and SQL"] }),
  def({ name: "SQL", category: "cs-revops-analytics" }),
  def({
    name: "Snowflake",
    category: "cs-revops-analytics",
    mode: "strict",
    nouns: ["data", "warehouse", "warehouses", "cortex", "schema", "tables", "account", "pipelines", "sql", "environment"],
  }),
  // Pre-existing RevOps preset (kept so every saved draft still resolves).
  def({ name: "SQL/BI", category: "cs-revops-analytics", aliases: ["SQL / BI"] }),

  // 6. AI, Automation & GTM Engineering
  // Canonical names are the short product names. The PR #9 labels "Anthropic (Claude)" and
  // "OpenAI (ChatGPT)" stay as aliases so saved drafts resolve to one entry and never duplicate.
  def({
    name: "Claude",
    category: "ai-automation",
    mode: "strict",
    aliases: ["Anthropic", "Anthropic (Claude)", "Anthropic Claude", "Claude AI", "Claude (Anthropic)"],
    nouns: ["api", "code", "opus", "sonnet", "haiku", "projects", "desktop", "skills"],
  }),
  def({
    name: "ChatGPT",
    category: "ai-automation",
    aliases: ["Chat GPT", "OpenAI", "OpenAI (ChatGPT)", "OpenAI ChatGPT"],
  }),
  def({ name: "Wispr Flow", category: "ai-automation", aliases: ["Wispr", "WisprFlow"] }),
  def({ name: "GitHub", category: "ai-automation", aliases: ["Github"] }),
  def({ name: "Zapier", category: "ai-automation" }),
  def({ name: "Workato", category: "ai-automation" }),
  def({
    name: "Make",
    category: "ai-automation",
    mode: "strict",
    veryAmbiguous: true,
    aliases: ["Make.com", "Integromat"],
    nouns: ["scenario", "scenarios", "automation", "automations", "workflow", "workflows", "blueprint", "blueprints"],
  }),
  def({ name: "n8n", category: "ai-automation" }),

  // 7. Knowledge, Docs & Collaboration
  def({
    name: "Slack",
    category: "knowledge-collab",
    mode: "strict",
    nouns: ["channel", "channels", "workspace", "workspaces", "bot", "bots", "integration", "integrations", "app", "apps", "huddle", "huddles", "thread", "threads", "workflow", "workflows"],
  }),
  def({
    name: "Notion",
    category: "knowledge-collab",
    mode: "strict",
    aliases: ["Notion.so"],
    nouns: ["workspace", "workspaces", "doc", "docs", "database", "databases", "page", "pages", "wiki", "template", "templates", "ai", "calendar"],
  }),
  def({
    name: "Obsidian",
    category: "knowledge-collab",
    mode: "strict",
    nouns: ["vault", "vaults", "note", "notes", "graph", "plugin", "plugins"],
  }),
  def({
    name: "Linear",
    category: "knowledge-collab",
    mode: "strict",
    nouns: ["issue", "issues", "ticket", "tickets", "project", "projects", "cycle", "cycles", "roadmap", "board", "boards", "workspace"],
  }),
  def({ name: "Jira", category: "knowledge-collab", aliases: ["Atlassian Jira"] }),
  def({ name: "Asana", category: "knowledge-collab" }),
  def({
    name: "Monday.com",
    category: "knowledge-collab",
    aliases: ["monday.com", "Monday CRM", "Monday Work Management"],
    wholeOnlyAliases: ["Monday"],
  }),
  def({ name: "DocuSign", category: "knowledge-collab", aliases: ["Docusign", "Docu Sign"] }),
  def({ name: "PandaDoc", category: "knowledge-collab", aliases: ["Panda Doc"] }),
];

export const TOOL_NAMES: readonly string[] = TOOL_CATALOG.map((t) => t.name);

// ---------------------------------------------------------------------------------------------
// Per-track presets: two tiers shown immediately on every Tab 1 role card
// ---------------------------------------------------------------------------------------------

export interface RoleTrackToolPreset {
  /** "Highly expected": the core stack hiring managers expect for this track. */
  readonly expected: readonly string[];
  /** "Nice-to-have & modern stack": AI, enrichment, video and workflow tools. */
  readonly niceToHave: readonly string[];
}

/**
 * The single canonical preset map. Every name must be a catalog tool in canonical spelling, the two
 * tiers of a track are disjoint, and each tier holds at least MIN_PRESET_TOOLS_PER_TIER tools.
 * Presets are only a starting point: any catalog tool can still be picked on any track, and custom
 * tools can be added.
 */
export const ROLE_TRACK_TOOL_PRESETS: Readonly<Record<RoleTrack, RoleTrackToolPreset>> = {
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

export const MIN_PRESET_TOOLS_PER_TIER = 10;

export interface RoleTrackToolPresetEntries {
  expected: ToolEntry[];
  niceToHave: ToolEntry[];
}

/** Both preset tiers of a track as catalog entries (the Tab 1 role card renders these directly). */
export function presetToolsFor(track: RoleTrack): RoleTrackToolPresetEntries {
  const preset = ROLE_TRACK_TOOL_PRESETS[track] ?? { expected: [], niceToHave: [] };
  const resolve = (names: readonly string[]) => names.map((n) => findCatalogTool(n)).filter((t): t is ToolEntry => !!t);
  return { expected: resolve(preset.expected), niceToHave: resolve(preset.niceToHave) };
}

/**
 * The "Highly expected" names of a track. Only this tier counts as "Matches Target Track" in the
 * Skills sync: nice-to-have / modern-stack tools (Claude, Superhuman, ...) rank as other verified
 * tools unless the job description itself names them.
 */
export function expectedToolNamesFor(track: RoleTrack): string[] {
  return [...(ROLE_TRACK_TOOL_PRESETS[track]?.expected ?? [])];
}

/**
 * Legacy compact quick-pick list (PR #9 API): the first ten "Highly expected" tools. Kept so older
 * callers and saved expectations still resolve; the picker itself renders both full tiers.
 */
export const RECOMMENDED_TOOLS: Record<RoleTrack, readonly string[]> = Object.fromEntries(
  (Object.keys(ROLE_TRACK_TOOL_PRESETS) as RoleTrack[]).map((t) => [t, ROLE_TRACK_TOOL_PRESETS[t].expected.slice(0, 10)]),
) as unknown as Record<RoleTrack, readonly string[]>;

export function recommendedToolsFor(track: RoleTrack): ToolEntry[] {
  return (RECOMMENDED_TOOLS[track] ?? []).map((n) => findCatalogTool(n)).filter((t): t is ToolEntry => !!t);
}

// ---------------------------------------------------------------------------------------------
// Alias / normalization map
// ---------------------------------------------------------------------------------------------

const clean = (s: string) => (s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
// Lookup keys ignore zero-width characters; validateToolName still REJECTS them (they are never stored).
const key = (s: string) => clean(s).replace(/[\u200B-\u200D\uFEFF]/g, "").toLowerCase();

/** Display alias -> canonical name for every non-canonical spelling (documented, test-pinned). */
export const TOOL_ALIAS_MAP: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = {};
  for (const t of TOOL_CATALOG) {
    for (const a of [...t.aliases, ...t.strictAliases, ...t.wholeOnlyAliases]) if (a !== t.name) out[a] = t.name;
  }
  // Variants that are the same spelling in another letter case, listed explicitly for the ATS map.
  out["SLACK"] = "Slack";
  out["GITHUB"] = "GitHub";
  return out;
})();

const BY_KEY: Map<string, ToolEntry> = (() => {
  const m = new Map<string, ToolEntry>();
  for (const t of TOOL_CATALOG) {
    m.set(key(t.name), t);
    for (const a of [...t.aliases, ...t.strictAliases, ...t.wholeOnlyAliases]) m.set(key(a), t);
  }
  return m;
})();

/** The catalog tool a whole value names (canonical or alias, any letter case), else undefined. */
export function findCatalogTool(raw: string): ToolEntry | undefined {
  return BY_KEY.get(key(raw));
}

export const isCatalogTool = (raw: string): boolean => !!findCatalogTool(raw);

/** Canonical name when the value is a known tool/alias, otherwise the cleaned value unchanged. */
export function normalizeToolName(raw: string): string {
  const c = clean(raw);
  return findCatalogTool(c)?.name ?? c;
}

/** Case-insensitive de-duplication that keeps the first spelling. */
export function dedupeToolsCi(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const n = normalizeToolName(raw);
    const k = n.toLowerCase();
    if (!n || seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Custom tool validation
// ---------------------------------------------------------------------------------------------

export const MAX_TOOL_NAME_LENGTH = 40;
export const MAX_ROLE_TOOLS = 40;

export type ToolNameCheck = { ok: true; name: string } | { ok: false; reason: string };

/**
 * Validates one tool name typed by the user (or imported). Trims and collapses whitespace,
 * resolves known aliases to the canonical spelling, and rejects raw dollar amounts, [placeholder]
 * scaffolds, hidden characters and anything over 40 characters. Case is preserved for custom names.
 */
export function validateToolName(raw: unknown): ToolNameCheck {
  if (typeof raw !== "string") return { ok: false, reason: "Enter a tool name." };
  const c = clean(raw);
  if (!c) return { ok: false, reason: "Enter a tool name." };
  if (c.length > MAX_TOOL_NAME_LENGTH) return { ok: false, reason: `Tool names can be at most ${MAX_TOOL_NAME_LENGTH} characters.` };
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(c)) return { ok: false, reason: "Tool names cannot contain hidden characters." };
  if (/[$£€]/.test(c) || /^\d[\d,.]*\s*(?:[kmb]|usd|dollars?)?$/i.test(c)) {
    return { ok: false, reason: "A tool name cannot be a dollar amount or a figure." };
  }
  if (/[[\]{}<>]/.test(c)) return { ok: false, reason: "Replace the [placeholder] with the real tool name." };
  const known = findCatalogTool(c);
  if (known) return { ok: true, name: known.name };
  if (!/\p{L}/u.test(c)) return { ok: false, reason: "A tool name needs at least one letter." };
  if (!/^[\p{L}\p{N}][\p{L}\p{N}+.#/&'’() :-]*$/u.test(c)) {
    return { ok: false, reason: "Use letters, numbers and simple punctuation only." };
  }
  if (c.split(" ").length > 5) return { ok: false, reason: "Use the product name only (five words at most)." };
  return { ok: true, name: c };
}

export type AddToolResult =
  | { ok: true; list: string[]; name: string }
  | { ok: false; list: string[]; reason: string; duplicate?: boolean };

/** Adds one tool to a list: validated, alias-normalized and never duplicated (case-insensitive). */
export function addToolToList(list: readonly string[], raw: string): AddToolResult {
  const current = [...list];
  const check = validateToolName(raw);
  if (!check.ok) return { ok: false, list: current, reason: check.reason };
  const dup = current.find((t) => normalizeToolName(t).toLowerCase() === check.name.toLowerCase());
  if (dup !== undefined) {
    return { ok: false, list: current, reason: `${normalizeToolName(dup)} is already selected.`, duplicate: true };
  }
  if (current.length >= MAX_ROLE_TOOLS) {
    return { ok: false, list: current, reason: `A role can list at most ${MAX_ROLE_TOOLS} tools.` };
  }
  return { ok: true, list: [...current, check.name], name: check.name };
}

/**
 * Defensive list sanitizer used by the schema: alias-normalizes, drops invalid entries, removes
 * case-insensitive duplicates and caps the length. Never invents a tool.
 */
export function sanitizeToolList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    const c = validateToolName(raw);
    if (!c.ok) continue;
    const k = c.name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c.name);
    if (out.length >= MAX_ROLE_TOOLS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Search (picker drawer)
// ---------------------------------------------------------------------------------------------

/** Instant search over names, aliases and category labels. Prefix matches rank first. */
export function searchTools(query: string, within: readonly ToolEntry[] = TOOL_CATALOG): ToolEntry[] {
  const q = key(query);
  if (!q) return [...within];
  const rank = (t: ToolEntry): number => {
    const names = [t.name, ...t.aliases, ...t.strictAliases, ...t.wholeOnlyAliases].map(key);
    if (names.some((n) => n === q)) return 0;
    if (names.some((n) => n.startsWith(q))) return 1;
    if (names.some((n) => n.includes(q))) return 2;
    if (key(toolCategoryLabel(t.category)).includes(q)) return 3;
    return 9;
  };
  return within
    .map((t, i) => ({ t, i, r: rank(t) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.t);
}

export function groupedCatalog(entries: readonly ToolEntry[] = TOOL_CATALOG): Array<{ id: ToolCategoryId; label: string; tools: ToolEntry[] }> {
  return TOOL_CATEGORIES.map((c) => ({ id: c.id, label: c.label, tools: entries.filter((t) => t.category === c.id) })).filter((g) => g.tools.length > 0);
}

// ---------------------------------------------------------------------------------------------
// Detection in free text
// ---------------------------------------------------------------------------------------------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phraseSource = (s: string) => clean(s).split(" ").map(escapeRe).join("\\s+");
const START = "(?<![\\p{L}\\p{N}])";
const END = "(?![\\p{L}\\p{N}])";
// "Make-A-Wish", "Slack-based" are not product mentions.
const STRICT_END = "(?![\\p{L}\\p{N}]|-[\\p{L}\\p{N}])";

/** Product cues that may directly precede a strict spelling. */
const CUE_WIDE =
  /(?:\b(?:using|use|used|via|with|in|on|within|inside|through|into|across|from|leveraging|leveraged|powered by|built in|built with|thanks to)\s+|(?:such as|including|e\.g\.?,?)\s+|\b(?:tools?|platforms?|software|stack|apps?|systems?|solutions?)\s+(?:like|such as|including)\s+|\b(?:tools?|stack|software|platforms?|tech|technologies|skills?|required|preferred|proficiency|experience|familiarity)\s*:\s*)$/i;
const CUE_NARROW = /(?:\b(?:using|via|powered by|built in|built with|built using|configured in|automated in|automations? in|scenarios? in|workflows? in)\s+|\bin\s+|\b(?:tools?|stack|software|platforms?|tech|technologies|skills?|required|preferred)\s*:\s*|\b(?:tools?|platforms?|software)\s+(?:like|such as|including)\s+|(?:such as|including)\s+)$/i;
// LinkedIn is named in almost every job-description footer ("Follow us on LinkedIn", "Active on
// LinkedIn"), so its product cues are explicit tool syntax or a prospecting verb/noun before "on".
const CUE_PROSPECTING =
  /(?:\b(?:using|use|used|via|through|leveraging|leveraged|powered by|built in|built with)\s+|(?:such as|including)\s+|\b(?:tools?|platforms?|software)\s+(?:like|such as|including)\s+|\b(?:tools?|stack|software|platforms?|tech|technologies|skills?|required|preferred)\s*:\s*|\b(?:prospect(?:s|ing|ed)?|sourc(?:e|es|ed|ing)|outbound|messag(?:ed|ing)|social\s+selling|lead\s+gen(?:eration)?|networking)\s+(?:[\p{L}\p{N}'-]+\s+){0,3}(?:on|in|through|across)\s+)$/iu;
const LIST_GAP = /^\s*(?:,|;|\/|&|\+|·|\||•|\band\b|\bor\b|,\s*(?:and|or)\b)\s*(?:(?:and|or)\s+)?$/i;

interface Pattern {
  entry: ToolEntry;
  mode: ToolMatchMode;
  text: string;
  /** Exact-case regex (strict / capitalized). */
  exact?: RegExp;
  /** Case-insensitive regex (brand). */
  loose?: RegExp;
  /** Lower-case after an explicit cue (capitalized mode only). */
  cued?: RegExp;
}

const PATTERNS: Pattern[] = (() => {
  const out: Pattern[] = [];
  const push = (entry: ToolEntry, text: string, mode: ToolMatchMode) => {
    const src = phraseSource(text);
    if (mode === "brand") {
      out.push({ entry, mode, text, loose: new RegExp(`${START}${src}${END}`, "giu") });
    } else if (mode === "capitalized") {
      out.push({
        entry,
        mode,
        text,
        exact: new RegExp(`${START}${src}${END}`, "gu"),
        cued: new RegExp(
          entry.lowercaseCues === "using"
            ? `${START}using\\s+${src}${END}(?!\\s+(?!and\\b|or\\b)\\p{Ll})`
            : `${START}(?:using|with|in|via)\\s+${src}${END}`,
          "giu",
        ),
      });
    } else {
      const upper = phraseSource(text.toUpperCase());
      const forms = upper === src ? src : `(?:${src}|${upper})`;
      out.push({ entry, mode, text, exact: new RegExp(`${START}${forms}${STRICT_END}`, "gu") });
    }
  };
  for (const t of TOOL_CATALOG) {
    push(t, t.name, t.mode);
    // Listed aliases are distinctive spellings (Apollo.io, Notion.so, ChiliPiper, SFDC): brand rule.
    for (const a of t.aliases) if (key(a) !== key(t.name)) push(t, a, "brand");
    for (const a of t.strictAliases) push(t, a, "strict");
  }
  return out;
})();

interface Hit {
  name: string;
  entry: ToolEntry;
  index: number;
  end: number;
  confirmed: boolean;
  strictPattern?: Pattern;
}

function nounAfter(text: string, end: number, nouns: readonly string[]): boolean {
  if (!nouns.length) return false;
  const rest = text.slice(end, end + 24);
  return new RegExp(`^\\s+(?:${nouns.map(escapeRe).join("|")})(?![\\p{L}\\p{N}])`, "iu").test(rest);
}

function cueBefore(text: string, index: number, cue: ToolCue): boolean {
  const re = cue === "narrow" ? CUE_NARROW : cue === "prospecting" ? CUE_PROSPECTING : CUE_WIDE;
  return re.test(text.slice(Math.max(0, index - 48), index));
}

function scan(text: string): Hit[] {
  const hits: Hit[] = [];
  for (const p of PATTERNS) {
    if (p.mode === "brand") {
      for (const m of text.matchAll(p.loose!)) {
        hits.push({ name: p.entry.name, entry: p.entry, index: m.index!, end: m.index! + m[0].length, confirmed: true });
      }
    } else if (p.mode === "capitalized") {
      for (const m of text.matchAll(p.exact!)) {
        hits.push({ name: p.entry.name, entry: p.entry, index: m.index!, end: m.index! + m[0].length, confirmed: true });
      }
      for (const m of text.matchAll(p.cued!)) {
        hits.push({ name: p.entry.name, entry: p.entry, index: m.index!, end: m.index! + m[0].length, confirmed: true });
      }
    } else {
      for (const m of text.matchAll(p.exact!)) {
        const index = m.index!;
        const end = index + m[0].length;
        const confirmed = cueBefore(text, index, p.entry.cue) || nounAfter(text, end, p.entry.nouns);
        hits.push({ name: p.entry.name, entry: p.entry, index, end, confirmed, strictPattern: p });
      }
    }
  }
  hits.sort((a, b) => a.index - b.index || b.end - a.end);
  // A shorter spelling inside a longer confirmed mention of a DIFFERENT tool is part of that mention:
  // "LinkedIn" in "LinkedIn Sales Navigator", "SQL" in "Excel/SQL" or "SQL/BI". Never double-counted.
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i];
    const inside = hits.some(
      (o) => o !== h && o.entry !== h.entry && o.confirmed && o.index <= h.index && h.end <= o.end && o.end - o.index > h.end - h.index,
    );
    if (inside) hits.splice(i, 1);
  }
  // Promote strict candidates that sit in a tool list next to a confirmed tool (or next to another
  // non-"very ambiguous" strict spelling, e.g. "Slack, Notion"). Iterate so a chain
  // ("Salesforce, Slack, Notion and Loom") confirms outward from the first distinctive name.
  const followsLower = (end: number) => /^\s+(?!and\b|or\b)\p{Ll}/u.test(text.slice(end, end + 20));
  const peerOk = (x: Hit) => !!x.strictPattern && !x.entry.veryAmbiguous && !followsLower(x.end);
  let changed = true;
  while (changed) {
    changed = false;
    for (const h of hits) {
      if (h.confirmed) continue;
      // A candidate directly followed by an ordinary lower-case word ("Make decisions",
      // "Linear regression") is prose, not a list item.
      if (followsLower(h.end)) continue;
      for (const o of hits) {
        if (o === h || o.entry === h.entry) continue;
        const usable = o.confirmed || (peerOk(o) && !h.entry.veryAmbiguous);
        if (!usable) continue;
        const gap = o.end <= h.index ? text.slice(o.end, h.index) : h.end <= o.index ? text.slice(h.end, o.index) : null;
        if (gap !== null && gap.length <= 12 && LIST_GAP.test(gap)) {
          h.confirmed = true;
          if (!o.confirmed) o.confirmed = true;
          changed = true;
          break;
        }
      }
    }
  }
  return hits;
}

/** Canonical names of every catalog tool a text names (catalog order). Context-guarded. */
export function detectTools(text: string): string[] {
  const t = typeof text === "string" ? text : "";
  if (!t) return [];
  const found = new Set(scan(t).filter((h) => h.confirmed).map((h) => h.name));
  // A text that is nothing but one tool name ("Notion", "SLACK.") is a whole-value mention.
  const whole = findCatalogTool(t.trim().replace(/[.,;:!]+$/, ""));
  if (whole) found.add(whole.name);
  return TOOL_CATALOG.filter((e) => found.has(e.name)).map((e) => e.name);
}

/** Does `text` name this catalog tool (canonical name or any alias) in product context? */
export function mentionsTool(text: string, nameOrAlias: string): boolean {
  const e = findCatalogTool(nameOrAlias);
  if (!e) return false;
  return detectTools(text).includes(e.name);
}

/** How many distinct confirmed mentions of one catalog tool a text contains. */
export function countToolMentions(text: string, nameOrAlias: string): number {
  const e = findCatalogTool(nameOrAlias);
  if (!e || !text) return 0;
  const spans = scan(text).filter((h) => h.confirmed && h.entry === e).sort((a, b) => a.index - b.index);
  let count = 0;
  let lastEnd = -1;
  for (const h of spans) {
    if (h.index < lastEnd) continue; // overlapping spellings of the same mention
    count++;
    lastEnd = h.end;
  }
  return count;
}

/**
 * Confirmed catalog mentions with their character spans (after contained-span suppression, so
 * "SQL" inside "Excel/SQL" is not listed). Lets callers with their own non-catalog vocabulary
 * ("Excel") avoid double-counting a word that is merely a component of a longer catalog tool.
 */
export function catalogMentionSpans(text: string): Array<{ name: string; index: number; end: number }> {
  if (!text) return [];
  return scan(text)
    .filter((h) => h.confirmed)
    .map((h) => ({ name: h.name, index: h.index, end: h.end }))
    .sort((a, b) => a.index - b.index || b.end - a.end);
}

/**
 * Compound catalog tools also attest their named components, one way only: "Excel/SQL" attests
 * Excel and SQL, "SQL/BI" attests SQL. A standalone "SQL" never attests "Excel/SQL" or "SQL/BI".
 */
const COMPOUND_TOOL_PARTS: Readonly<Record<string, readonly string[]>> = {
  "Excel/SQL": ["Excel", "SQL"],
  "SQL/BI": ["SQL"],
};

/** Canonical name of a held tool plus every component it attests (lower-case comparison is the caller's). */
export function attestedToolNames(held: string): string[] {
  const name = normalizeToolName(held);
  return [name, ...(COMPOUND_TOOL_PARTS[name] ?? [])];
}

/**
 * True when a company's own name contains the tool's name or one of its aliases, e.g. the employer
 * "Slack Technologies" or "Clay". A bullet may name its employer without that being tool usage.
 */
export function companyOwnsTool(company: string, toolName: string): boolean {
  const e = findCatalogTool(toolName);
  const c = ` ${key(company).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  if (!e || c.trim() === "") return false;
  return [e.name, ...e.aliases, ...e.strictAliases].some((n) => {
    const k = key(n).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return k.length > 0 && c.includes(` ${k} `);
  });
}
