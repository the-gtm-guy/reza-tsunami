/**
 * Pure text helpers for LinkedIn sync: verified-tool detection, the verbatim-copy guard, the
 * deterministic bullet -> highlight adaptation and LinkedIn date formatting.
 */
import {
  AE_METHODOLOGIES,
  AE_TOOLS,
  CS_SCALABLE_SYSTEMS,
  CS_TOOLS,
  NEW_TRACK_TOOLS,
  SDR_STACK_TAGS,
} from "../schema/resumeSchema.ts";
import { containsTerm } from "../tailor/target.ts";
import { catalogMentionSpans, detectTools, findCatalogTool } from "../resume/toolCatalog.ts";

export const METHODOLOGIES: readonly string[] = AE_METHODOLOGIES;

/**
 * Product / methodology names recognised inside the candidate's own text that are NOT in the
 * shared tool catalog (methodologies, scalable systems and a few extra products). Matched
 * CASE-SENSITIVELY on word boundaries: "finance-trigger outreach" is not the product Outreach, "a
 * catalyst" is not Catalyst. Catalog tools (src/lib/resume/toolCatalog.ts) are detected separately
 * with the shared context-aware matcher, so common words such as "slack", "notion", "close" or
 * "make" are never read as products. Only names the candidate actually wrote count.
 */
export const PRODUCT_VOCABULARY: readonly string[] = [
  ...new Set([
    ...SDR_STACK_TAGS,
    ...AE_METHODOLOGIES,
    ...AE_TOOLS,
    ...CS_TOOLS,
    ...CS_SCALABLE_SYSTEMS,
    ...NEW_TRACK_TOOLS,
    "Excel",
    "Python",
    "dbt",
    "Pardot",
  ]),
].filter((name) => !findCatalogTool(name));

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Tools / methodologies the text names: catalog tools first (canonical spelling, alias-resolved,
 * context-guarded), then the remaining vocabulary. Whole-value strings such as a Skills entry
 * ("Notion") resolve through the alias map.
 */
export function toolsIn(text: string): string[] {
  const t = text ?? "";
  const spans = catalogMentionSpans(t);
  // A legacy name that only occurs as a component of a longer confirmed catalog tool ("Excel" in
  // "Excel/SQL") is part of that mention, never a second tool.
  const standalone = (name: string): boolean => {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(name)}(?![\\p{L}\\p{N}])`, "gu");
    return [...t.matchAll(re)].some((m) => {
      const i = m.index!, e = i + m[0].length;
      return !spans.some((s) => s.index <= i && e <= s.end && s.end - s.index > e - i);
    });
  };
  const legacy = PRODUCT_VOCABULARY.filter(standalone).filter((name, _i, all) => !all.some((o) => o !== name && o.includes(name) && new RegExp(esc(o)).test(t)));
  return [...detectTools(t), ...legacy];
}

/** Lower-case word sequence (letters/digits only) used by the verbatim guard. */
export function normWords(text: string): string {
  return (text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * True when `candidate` is (or contains) a resume bullet word-for-word, ignoring case,
 * punctuation and spacing. Very short bullets (< 5 words) are compared for equality only.
 */
export function isVerbatimCopy(candidate: string, bullets: string[]): boolean {
  const c = ` ${normWords(candidate)} `;
  return bullets.some((b) => {
    const n = normWords(b);
    if (!n) return false;
    if (n.split(" ").length < 5) return c.trim() === n;
    return c.includes(` ${n} `);
  });
}

/**
 * Connectors that separate a bullet's outcome from how it was achieved, and the word the
 * LinkedIn highlight uses instead. Swapping the connector (and dropping "by") is what keeps a
 * highlight from being the resume bullet verbatim WITHOUT changing a single fact, figure or tool.
 */
const CONNECTORS: Array<[RegExp, string]> = [
  [/\s+by\s+/i, ""],
  [/\s+through\s+/i, "via "],
  [/\s+using\s+/i, "with "],
  [/\s+leveraging\s+/i, "with "],
  [/\s+via\s+/i, "through "],
];

/**
 * Deterministic bullet -> LinkedIn highlight: "{outcome} — {approach}".
 *   "Closed $3.1M against a $2.45M quota (127%) in FY25 by running multi-threaded evaluations."
 *   -> "Closed $3.1M against a $2.45M quota (127%) in FY25 — running multi-threaded evaluations"
 * Returns null when the bullet has no outcome/approach connector after its first two words:
 * the caller then withholds it and asks for a LinkedIn-specific highlight (never pads, never
 * paraphrases facts).
 */
export function adaptBulletToHighlight(bullet: string): string | null {
  const text = (bullet ?? "").trim().replace(/\s+/g, " ").replace(/[.;]+$/, "");
  if (!text) return null;
  let best: { at: number; len: number; replacement: string } | null = null;
  for (const [re, replacement] of CONNECTORS) {
    const m = re.exec(text);
    if (!m || m.index === undefined) continue;
    // The outcome needs at least two words before the connector.
    if (text.slice(0, m.index).trim().split(" ").length < 2) continue;
    if (!best || m.index < best.at) best = { at: m.index, len: m[0].length, replacement };
  }
  if (!best) return null;
  const outcome = text.slice(0, best.at).trim().replace(/[,;:]+$/, "");
  const approach = text.slice(best.at + best.len).trim();
  if (!outcome || approach.split(" ").length < 2) return null;
  return `${outcome} — ${best.replacement}${approach}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "03/2023" -> "Mar 2023"; "Present" -> "Present". */
export function linkedinDate(mmYyyy: string): string {
  const m = /^(\d{2})\/(\d{4})$/.exec(mmYyyy ?? "");
  if (!m) return mmYyyy;
  return `${MONTHS[Number(m[1]) - 1]} ${m[2]}`;
}

export function dateRangeDisplay(start: string, end: string): string {
  return `${linkedinDate(start)} – ${end === "Present" ? "Present" : linkedinDate(end)}`;
}

/** "Jan" / "January" / "Sept." -> 1..12, else null. */
export function monthNumber(word: string): number | null {
  const w = word.toLowerCase().replace(/\.$/, "").slice(0, 3);
  const i = MONTHS.findIndex((m) => m.toLowerCase() === w);
  return i >= 0 ? i + 1 : null;
}

/** ["a"] -> "a"; ["a","b"] -> "a and b"; ["a","b","c"] -> "a, b and c". */
export function joinList(items: string[]): string {
  const list = items.filter(Boolean);
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** Case-insensitive de-duplication that keeps the first spelling. */
export function uniqueCi(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const s = (raw ?? "").trim();
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

/** Does `text` contain the term or its acronym as a whole phrase (case-insensitive)? */
export function mentions(text: string, term: string, acronym = ""): boolean {
  return [term, acronym].some((n) => !!n && containsTerm(text, n));
}

/** Trim to at most `max` chars at a word boundary (no ellipsis — callers flag the trim). */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max + 1);
  const at = slice.lastIndexOf(" ");
  return (at > 0 ? slice.slice(0, at) : text.slice(0, max)).replace(/[\s|·,;:–—-]+$/, "");
}
