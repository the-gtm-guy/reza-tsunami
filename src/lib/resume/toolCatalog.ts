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
 *                   an explicit product cue ("using outreach"). Unchanged from tailoring Gate 1.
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
  /** Words that, directly after a strict spelling, make it a product ("Slack channels"). */
  readonly nouns: readonly string[];
  /** Extremely ambiguous spellings (Make, Close): only the narrowest product cues count. */
  readonly veryAmbiguous: boolean;
}

interface Def {
  name: string;
  category: ToolCategoryId;
  mode?: ToolMatchMode;
  aliases?: string[];
  strictAliases?: string[];
  nouns?: string[];
  veryAmbiguous?: boolean;
}

const def = (d: Def): ToolEntry => ({
  name: d.name,
  category: d.category,
  mode: d.mode ?? "brand",
  aliases: d.aliases ?? [],
  strictAliases: d.strictAliases ?? [],
  nouns: d.nouns ?? [],
  veryAmbiguous: d.veryAmbiguous ?? false,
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
  def({ name: "LeanData", category: "crm-routing", aliases: ["Lean Data"] }),

  // 2. Prospecting & Data Enrichment
  def({ name: "ZoomInfo", category: "prospecting-data", aliases: ["Zoominfo"] }),
  def({ name: "Clay", category: "prospecting-data", mode: "capitalized", aliases: ["Clay.com"] }),
  def({ name: "Apollo", category: "prospecting-data", mode: "capitalized", aliases: ["Apollo.io"] }),
  def({
    name: "LinkedIn Sales Navigator",
    category: "prospecting-data",
    aliases: ["Sales Navigator", "Sales Nav", "LinkedIn Sales Nav"],
  }),
  def({ name: "6sense", category: "prospecting-data" }),
  def({ name: "Demandbase", category: "prospecting-data" }),

  // 3. Sales Engagement, Email & Video
  def({ name: "Outreach", category: "engagement-email-video", mode: "capitalized", aliases: ["Outreach.io"] }),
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

  // 5. Customer Success & RevOps Analytics
  def({ name: "Gainsight", category: "cs-revops-analytics" }),
  def({ name: "ChurnZero", category: "cs-revops-analytics", aliases: ["Churn Zero"] }),
  def({ name: "Totango", category: "cs-revops-analytics" }),
  def({ name: "Catalyst", category: "cs-revops-analytics", mode: "capitalized" }),
  def({ name: "CaptivateIQ", category: "cs-revops-analytics", aliases: ["Captivate IQ"] }),
  def({ name: "Spiff", category: "cs-revops-analytics", mode: "capitalized" }),
  def({ name: "Anaplan", category: "cs-revops-analytics" }),
  def({ name: "Marketo", category: "cs-revops-analytics", aliases: ["Adobe Marketo", "Marketo Engage"] }),
  def({ name: "Tableau", category: "cs-revops-analytics" }),
  def({ name: "Looker", category: "cs-revops-analytics", aliases: ["Looker Studio"] }),
  def({ name: "Power BI", category: "cs-revops-analytics", aliases: ["PowerBI", "Microsoft Power BI"] }),
  def({ name: "Excel/SQL", category: "cs-revops-analytics", aliases: ["Excel / SQL", "Excel & SQL", "Excel and SQL"] }),
  // Pre-existing RevOps preset (kept so every saved draft still resolves).
  def({ name: "SQL/BI", category: "cs-revops-analytics", aliases: ["SQL / BI"] }),

  // 6. AI, Automation & GTM Engineering
  def({
    name: "Anthropic (Claude)",
    category: "ai-automation",
    aliases: ["Anthropic", "Anthropic Claude", "Claude AI", "Claude (Anthropic)"],
    strictAliases: ["Claude"],
    nouns: ["api", "code", "opus", "sonnet", "haiku", "projects", "desktop", "skills"],
  }),
  def({
    name: "OpenAI (ChatGPT)",
    category: "ai-automation",
    aliases: ["OpenAI", "ChatGPT", "Chat GPT", "OpenAI ChatGPT"],
  }),
  def({ name: "Wispr Flow", category: "ai-automation", aliases: ["Wispr", "WisprFlow"] }),
  def({ name: "GitHub", category: "ai-automation", aliases: ["Github"] }),
  def({ name: "Zapier", category: "ai-automation" }),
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
];

export const TOOL_NAMES: readonly string[] = TOOL_CATALOG.map((t) => t.name);

// ---------------------------------------------------------------------------------------------
// Recommended quick-picks per role scorecard (8-10 each)
// ---------------------------------------------------------------------------------------------

export const RECOMMENDED_TOOLS: Record<RoleTrack, readonly string[]> = {
  SDR_BDR: ["Salesforce", "HubSpot", "Outreach", "Salesloft", "ZoomInfo", "Apollo", "Clay", "LinkedIn Sales Navigator", "Gong", "Lavender"],
  ACCOUNT_EXECUTIVE: ["Salesforce", "HubSpot", "Gong", "Clari", "LinkedIn Sales Navigator", "Outreach", "Salesloft", "ZoomInfo", "Chili Piper", "Loom"],
  CUSTOMER_SUCCESS: ["Salesforce", "Gainsight", "ChurnZero", "Totango", "Catalyst", "HubSpot", "Gong", "Slack", "Tableau", "Loom"],
  GENERAL: ["Slack", "Notion", "Jira", "Linear", "GitHub", "Excel/SQL", "Tableau", "Zapier", "Anthropic (Claude)", "OpenAI (ChatGPT)"],
  SALES_DEVELOPMENT_MANAGER: ["Salesforce", "HubSpot", "Outreach", "Salesloft", "Gong", "Clay", "Apollo", "ZoomInfo", "Clari", "Chili Piper"],
  SALES_ENABLEMENT: ["Highspot", "Seismic", "Mindtickle", "Showpad", "Gong", "Salesforce", "Clari", "Fireflies.ai", "Loom", "Notion"],
  REVOPS: ["Salesforce", "HubSpot", "Clari", "LeanData", "Clay", "Gong", "Marketo", "Tableau", "Looker", "Chili Piper"],
  SALES_OPS_MANAGEMENT: ["Salesforce", "Clari", "CaptivateIQ", "Spiff", "Anaplan", "Excel/SQL", "Gong", "Tableau", "Power BI", "Looker"],
};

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
    for (const a of [...t.aliases, ...t.strictAliases]) if (a !== t.name) out[a] = t.name;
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
    for (const a of [...t.aliases, ...t.strictAliases]) m.set(key(a), t);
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
    const names = [t.name, ...t.aliases, ...t.strictAliases].map(key);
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
        cued: new RegExp(`${START}(?:using|with|in|via)\\s+${src}${END}`, "giu"),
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

function cueBefore(text: string, index: number, narrow: boolean): boolean {
  return (narrow ? CUE_NARROW : CUE_WIDE).test(text.slice(Math.max(0, index - 40), index));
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
        const narrow = p.entry.veryAmbiguous;
        const confirmed = cueBefore(text, index, narrow) || nounAfter(text, end, p.entry.nouns);
        hits.push({ name: p.entry.name, entry: p.entry, index, end, confirmed, strictPattern: p });
      }
    }
  }
  hits.sort((a, b) => a.index - b.index || b.end - a.end);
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
