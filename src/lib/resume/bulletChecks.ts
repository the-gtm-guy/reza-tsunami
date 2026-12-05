/**
 * Text checks for resume text that must hold for FINAL output (not just advisory tips).
 *  - unresolved bracket scaffolds such as "[YOUR PIPELINE $]"
 *  - STAR Situation/Task narrative, even when the bullet is tagged XYZ or CAR
 *
 * The framework enum can only reject a literal `STAR` tag; these checks look at the prose.
 * Shared by the commercial scanner (advisory tip) and the export preflight (hard block).
 */

const OPEN = "\\[［【⟦〔";
const CLOSE = "\\]］】⟧〕";
const PLACEHOLDER_RE = new RegExp(`[${OPEN}][^${OPEN}${CLOSE}]{1,300}[${CLOSE}]`, "g");
const STRAY_BRACKET_RE = new RegExp(`[${OPEN}${CLOSE}]`);

/** Collapses newlines/tabs so a scaffold split across lines is still one span. */
const flat = (t: string) => (t ?? "").replace(/\s+/g, " ");

/**
 * "[YOUR PIPELINE $]", "[SPECIFIC SALES MOTION]", "【X】", "［X］", a scaffold split over a line
 * break, and an unclosed "[YOUR PIPELINE $" (reported as the leftover fragment).
 */
export function findUnresolvedPlaceholders(text: string): string[] {
  const t = flat(text);
  const spans = [...t.matchAll(PLACEHOLDER_RE)].map((m) => m[0]);
  const rest = t.replace(PLACEHOLDER_RE, " ");
  const stray = STRAY_BRACKET_RE.exec(rest);
  if (stray) {
    const from = stray.index;
    spans.push(rest.slice(from, from + 40).trim());
  }
  return spans;
}

/**
 * Spoken-story openers that belong in Step 9 interview notes, never on a resume.
 * Phrase-based (no single common words) so "Reduced task backlog 30%", "Task-force lead",
 * "Result-driven" and "Built Jira task: automation" stay clean.
 */
const STAR_NARRATIVE_PATTERNS: RegExp[] = [
  // Explicit STAR labels at the start of the bullet or of a sentence: "Situation: …", "Task – …".
  /(?:^|[.;!?|]\s*)(?:situation|task|action|result)\s*(?::|\s[-\u2013\u2014]\s)/i,
  // One-letter labels: "S: … T: … A: … R: …"
  /(?:^|\s)S\s*[:\-]\s.+\sT\s*[:\-]\s/,
  // Situation openers
  /\b(?:when|while)\s+(?:faced|confronted)\s+(?:with|by)\b/i,
  /(?:^|[.;!?]\s+)(?:faced|facing|confronted)\s+(?:with|by)\s/i,
  /(?:^|[.;!?]\s+)facing\s+(?:a|an|the|\d)/i,
  /\bin\s+a\s+situation\s+(?:where|in\s+which)\b/i,
  /\bthe\s+(?:situation|challenge|problem|goal)\s+(?:was|were)\b/i,
  /\b(?:our|the|my)\s+(?:\w+\s+)?team\s+(?:was|were)\s+(?:struggling|facing|dealing|failing|missing)\b/i,
  /\bwhen\s+i\s+(?:joined|started|arrived|took\s+over|inherited)\b/i,
  /\bat\s+the\s+time,?\s+(?:i|we)\s+(?:was|were|had)\b/i,
  /\bgiven\s+the\s+(?:situation|challenge|goal|task)\b/i,
  // Task openers
  /\bmy\s+(?:task|job|goal|assignment|responsibility|role)\s+(?:was|were)\b/i,
  /\bour\s+(?:task|goal)\s+(?:was|were)\s+to\b/i,
  /\b(?:i|we)\s+(?:was|were)\s+(?:tasked|asked|assigned|charged|responsible|in\s+charge)\b/i,
  /(?:^|[.;!?]\s+)(?:tasked|charged|asked|assigned)\s+(?:with|to)\s/i,
  /\bwas\s+tasked\s+with\b/i,
  // Result wrap-ups
  /\bas\s+a\s+result\s+of\s+these\s+efforts\b/i,
];

export function findStarNarrative(text: string): string | null {
  const t = flat(text);
  for (const re of STAR_NARRATIVE_PATTERNS) {
    const m = re.exec(t);
    if (m) return m[0].replace(/^[.;!?|]\s*/, "").trim();
  }
  return null;
}
