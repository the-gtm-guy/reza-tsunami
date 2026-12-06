/** Small, pure text helpers for spoken STAR scripts. Safe in the browser and on the server. */
import { CONTEXT_PROMPT_RE, SCRIPT_MAX_WORDS, SCRIPT_MIN_WORDS, WORDS_PER_MINUTE, type TimingStatus } from "./types.ts";

export const squash = (s: string) => (s ?? "").replace(/\s+/g, " ").trim();

/** Trimmed, single-spaced, first letter capitalised, ending in . ! or ? */
export function sentence(s: string): string {
  let t = squash(s);
  if (!t) return "";
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?…]["')\]]?$/.test(t) ? t : `${t}.`;
}

/** Lower-cases a leading capitalised word ("Closed" -> "closed") but keeps acronyms/brands ("SQO", "HubSpot"). */
export function lowerFirstWord(s: string): string {
  const t = squash(s);
  const m = /^([A-Z][a-z]+)(?=[\s,;:.!?-]|$)/.exec(t);
  return m ? m[1].toLowerCase() + t.slice(m[1].length) : t;
}

export const stripEndPunct = (s: string) => squash(s).replace(/[.!?;,:]+$/, "");

/** Words a listener hears: prompts removed, one token per whitespace-separated word. */
export function spokenTokens(text: string): string[] {
  return squash(text.replace(CONTEXT_PROMPT_RE, " ")).match(/\S+/g) ?? [];
}

export const countSpokenWords = (text: string) => spokenTokens(text).length;

export function promptsIn(text: string): string[] {
  return [...text.matchAll(CONTEXT_PROMPT_RE)].map((m) => m[0]);
}

/**
 * Estimated speaking time in seconds at WORDS_PER_MINUTE. Figures ("$3.1M", "127%") take longer
 * to say than they take to read, so each token containing a digit adds half a second.
 */
export function estimateSeconds(text: string): number {
  const tokens = spokenTokens(text);
  const figures = tokens.filter((t) => /\d/.test(t)).length;
  return Math.round((tokens.length / WORDS_PER_MINUTE) * 60 + figures * 0.5);
}

export function timingFor(spokenWords: number, prompts: number): TimingStatus {
  if (prompts > 0) return "needs_context";
  if (spokenWords < SCRIPT_MIN_WORDS) return "short";
  if (spokenWords > SCRIPT_MAX_WORDS) return "long";
  return "on_target";
}

const STOP = new Set(
  "the a an and or for with from into onto that this those these their there then than to of in on at by as is was were be been being it its our my we i you your they them via using through across per over under about after before more most less least ahead each every one two three".split(
    " ",
  ),
);

/** Lower-case content words (≥ 3 letters, no stop words) for overlap scoring. */
export function contentWords(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of squash(s).toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u)) {
    if (w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)) out.add(w.replace(/(?:ing|ed|es|s)$/, "") || w);
  }
  return out;
}

export function overlap(a: string, b: string): number {
  const A = contentWords(a);
  let n = 0;
  for (const w of contentWords(b)) if (A.has(w)) n++;
  return n;
}

/** "Scaling outbound pipeline in mid-market." -> "scaling outbound pipeline in mid-market" (≤ max chars, word boundary). */
export function phrase(s: string, max = 90): string {
  let t = stripEndPunct(s);
  if (t.length > max) {
    t = t.slice(0, max);
    t = t.slice(0, Math.max(t.lastIndexOf(" "), 20)).replace(/[\s,;:–—-]+$/, "");
  }
  return lowerFirstWord(t);
}

/** "Salesforce, Gong and Clari" */
export function listJoin(items: string[]): string {
  const xs = items.filter(Boolean);
  if (xs.length <= 1) return xs.join("");
  if (xs.length === 2) return `${xs[0]} and ${xs[1]}`;
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

export const article = (w: string) => (/^[aeiou]/i.test(w.trim()) && !/^(?:uni|use|one)/i.test(w.trim()) ? "an" : "a");

/** Numbers and money as they appear in text ("$3.1M", "127%", "45", "FY25"). */
export function figuresIn(s: string): string[] {
  return [...(s ?? "").matchAll(/\$?\d+(?:[.,]\d+)*\s?(?:%|[KkMmBb](?![a-z]))?/g)].map((m) => m[0].replace(/\s/g, "").replace(/,/g, ""));
}
