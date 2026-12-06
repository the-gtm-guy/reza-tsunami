/**
 * OPTIONAL wording polish for the LIKELY QUESTIONS only. Off unless the deployment sets
 * TAILOR_OPENAI_API_KEY, TAILOR_OPENAI_MODEL and TAILOR_ZERO_RETENTION=confirmed (the same
 * attestation as tailoring and LinkedIn polish). Tab 6 is fully functional without it.
 *
 * What may leave the server: the deterministic question text, its closed-vocabulary kind and
 * role track, and the employer-provided problem/value angle. NEVER: the candidate's name or any
 * contact channel, interview STAR notes, resume lines, scorecard figures, scripts, or the brag
 * book. Scripts are always assembled locally from the candidate's own words.
 *
 * The missed-target (below-100% year) question is never sent: even its closed-vocabulary kind
 * would reveal private performance history.
 *
 * What may come back: a rephrased question. It is accepted only if it keeps the same sentence
 * shape (ends with "?" or "."), within 240 characters, keeps exactly the same figures, adds no brackets, and
 * introduces no new capitalised names. Otherwise the deterministic question is kept.
 */
import type { RoleTrack } from "../schema/resumeSchema.ts";
import type { QuestionKind } from "./types.ts";

export interface QuestionPolishItem {
  id: string;
  kind: QuestionKind;
  track: RoleTrack;
  text: string;
}
export interface QuestionPolishPacket {
  instructions: string;
  questions: QuestionPolishItem[];
}
export type QuestionPolisher = (packet: QuestionPolishPacket) => Promise<unknown>;

export const QUESTION_POLISH_INSTRUCTIONS =
  "Rephrase each behavioral interview question so it sounds like a natural hiring-manager question for the role track. Keep its meaning and any company or problem wording. Keep the same number of sentences; end with '?' or '.'. No numbers, no brackets, no new names. Reply as JSON {\"questions\":[{\"id\":string,\"text\":string}]}.";

export function configuredQuestionPolisher(
  env: Readonly<Record<string, string | undefined>> = process.env,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): QuestionPolisher | null {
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
        max_completion_tokens: 900,
        messages: [
          { role: "system", content: packet.instructions },
          { role: "user", content: JSON.stringify({ questions: packet.questions }) },
        ],
      }),
    });
    if (!res.ok) throw new Error("question polish unavailable");
    const result = await res.json();
    return JSON.parse(result.choices[0].message.content);
  };
}

const caps = (s: string) => new Set((s.match(/\b\p{Lu}[\p{L}\p{N}'’-]*/gu) ?? []).map((w) => w.toLowerCase()));

/** Why a polished question is rejected, or null when it may replace the deterministic one. */
export function rejectQuestionPolish(original: string, polished: unknown): string | null {
  if (typeof polished !== "string") return "not text";
  const p = polished.trim();
  if (!p) return "empty";
  if (p.length > 240) return "too long";
  if (!/[?.]$/.test(p) || /[?.!]\s+\S/.test(p.slice(0, -1)) !== /[?.!]\s+\S/.test(original.trim().slice(0, -1))) return "not one prompt";
  if (/[[\]{}<>]/.test(p)) return "brackets";
  const nums = (s: string) => (s.match(/\$|\d+(?:[.,]\d+)?/g) ?? []).sort().join("|");
  if (nums(p) !== nums(original)) return "figures changed";
  const known = caps(original);
  const words = p.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    const w = words[i].replace(/^[^\p{L}]+|[^\p{L}\p{N}'’-]+$/gu, "");
    if (!w || !/^\p{Lu}/u.test(w) || /[.!?]$/.test(words[i - 1])) continue;
    if (w === "I" || w.startsWith("I'") || w.startsWith("I’")) continue;
    if (!known.has(w.toLowerCase())) return "new names";
  }
  return null;
}
