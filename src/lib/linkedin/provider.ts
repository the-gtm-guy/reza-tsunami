/**
 * OPTIONAL phrasing polish for LinkedIn copy. Off unless the deployment sets
 * TAILOR_OPENAI_API_KEY, TAILOR_OPENAI_MODEL and TAILOR_ZERO_RETENTION=confirmed (the same
 * attestation the tailoring ranker requires). Everything works without it.
 *
 * What may leave the server (the packet): the deterministic Headline, About hook (above-the-fold
 * text only) and buyer-safe Experience openings — already confidentiality-scanned — with every
 * employer name replaced by an ordinal token ("Company 1"). Never: contact channels or the name,
 * interview STAR notes, raw drafts, private evidence, resume bullets/highlights, the pasted live
 * profile, JD text or the company mission.
 *
 * What may come back: rephrased text only. A polished field is accepted only if it keeps every
 * number, tool/methodology, title and company token of the draft and adds none, stays within the
 * field's limit, has no STAR prose or [...] scaffold, and (when masking) no raw $ figure.
 * Anything else falls back to the deterministic draft.
 */
import { findStarNarrative, findUnresolvedPlaceholders } from "../resume/bulletChecks.ts";
import { findRawDollarFigures } from "../resume/scopeHeader.ts";
import { ABOUT_FOLD_CHARS, HEADLINE_MAX_CHARS } from "./types.ts";
import { mentions, normWords, toolsIn } from "./text.ts";

export interface PolishField {
  id: string;
  kind: "headline" | "aboutHook" | "opening";
  text: string;
  maxChars: number;
}
export interface PolishPacket {
  instructions: string;
  fields: PolishField[];
}
export type Polisher = (packet: PolishPacket) => Promise<unknown>;

export const POLISH_INSTRUCTIONS =
  "Improve the flow of each LinkedIn field for a buyer-facing, search-friendly profile. Rephrase only. Keep every number, percentage, deal-size band, tool, methodology, job title and 'Company N' token exactly as written. Do not add facts, numbers, employers, customers, tools, skills or claims. No STAR storytelling, no brackets. Stay within maxChars. Reply as JSON {\"fields\":[{\"id\":string,\"text\":string}]}.";

/** Disabled unless the deployment explicitly attests a zero-retention provider account. */
export function configuredPolisher(
  env: Readonly<Record<string, string | undefined>> = process.env,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init)
): Polisher | null {
  const key = env.TAILOR_OPENAI_API_KEY;
  const model = env.TAILOR_OPENAI_MODEL;
  if (!key || !model || env.TAILOR_ZERO_RETENTION !== "confirmed") return null;
  return async (packet) => {
    const res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        store: false,
        response_format: { type: "json_object" },
        max_completion_tokens: 1200,
        messages: [
          { role: "system", content: packet.instructions },
          { role: "user", content: JSON.stringify({ fields: packet.fields }) },
        ],
      }),
    });
    if (!res.ok) throw new Error("polish unavailable");
    const result = await res.json();
    return JSON.parse(result.choices[0].message.content);
  };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace employer names with ordinal tokens before transit; returns the reverse map. */
export function tokenizeCompanies(text: string, companies: string[]): string {
  let out = text;
  [...companies]
    .map((c, i) => ({ c: c.trim(), i }))
    .filter((x) => x.c.length > 0)
    .sort((a, b) => b.c.length - a.c.length)
    .forEach(({ c, i }) => {
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(c)}(?![\\p{L}\\p{N}])`, "gu"), `Company ${i + 1}`);
    });
  return out;
}

export function detokenizeCompanies(text: string, companies: string[]): string {
  return text.replace(/\bCompany (\d+)\b/g, (m, n) => companies[Number(n) - 1]?.trim() || m);
}

const NUM_RE = /\d+(?:[.,]\d+)?\s?[%KkMmBb+]?/g;
const numbers = (s: string) => [...s.matchAll(NUM_RE)].map((m) => m[0].replace(/\s/g, "").replace(",", ".")).sort();
const companyTokens = (s: string) => [...s.matchAll(/\bCompany \d+\b/g)].map((m) => m[0]).sort();

/** Capitalised words not at a sentence start must already exist in the draft (no new names). */
function newProperNouns(draft: string, polished: string): string[] {
  const known = new Set(normWords(draft).split(" "));
  const out: string[] = [];
  const words = polished.split(/\s+/);
  words.forEach((w, i) => {
    const clean = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!clean || !/^\p{Lu}/u.test(clean)) return;
    const prev = i === 0 ? "." : words[i - 1];
    if (/[.!?:|]$/.test(prev) || prev === "|" || prev === "·" || prev === "—") return;
    if (!normWords(clean).split(" ").every((part) => known.has(part))) out.push(clean);
  });
  return out;
}

export interface PolishGuard {
  masked: boolean;
  /** Exact titles that must survive in the field. */
  titles: string[];
  /** Honest gaps that must never appear. */
  gaps: string[];
}

/** Why a polished text is rejected, or null when it may replace the draft. */
export function rejectPolish(field: PolishField, polished: unknown, guard: PolishGuard): string | null {
  if (typeof polished !== "string") return "not text";
  const p = polished.trim();
  if (!p) return "empty";
  if (p.length > field.maxChars) return "too long";
  if (numbers(p).join("|") !== numbers(field.text).join("|")) return "numbers changed";
  if (companyTokens(p).join("|") !== companyTokens(field.text).join("|")) return "employer tokens changed";
  if (toolsIn(p).join("|") !== toolsIn(field.text).join("|")) return "tools changed";
  for (const t of guard.titles) if (field.text.includes(t) && !p.includes(t)) return "title changed";
  if (newProperNouns(field.text, p).length) return "new names";
  if (guard.gaps.some((g) => mentions(p, g) && !mentions(field.text, g))) return "added a gap term";
  if (findStarNarrative(p)) return "STAR prose";
  if (findUnresolvedPlaceholders(p).length) return "scaffold";
  if (guard.masked && findRawDollarFigures(p).length) return "raw $ figure";
  if (field.kind === "opening" && (p.match(/[.!?](\s|$)/g) ?? []).length > 3) return "more than 3 sentences";
  return null;
}

export const FIELD_LIMITS = { headline: HEADLINE_MAX_CHARS, aboutHook: ABOUT_FOLD_CHARS, opening: 600 } as const;
