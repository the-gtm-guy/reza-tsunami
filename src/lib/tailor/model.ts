import type { RoleTrack } from "../schema/resumeSchema.ts";

/** Closed vocabulary + ordinal positions ONLY. No names, stable identifiers, dates,
 * dollar amounts, free text, resumes, job URLs, or draft/target strings go to a model. */
export interface RankPacket {
  target: {
    ats: string | null;
    requirements: { concepts: string[]; tier: number }[];
    mission: string[];
    values: string[];
    problems: string[];
  };
  options: {
    index: number;
    role: number;
    track: RoleTrack;
    framework: "XYZ" | "CAR";
    concepts: string[];
    match: number;
  }[];
}
export type Ranker = (packet: RankPacket) => Promise<unknown>;
/** Disabled unless deployment explicitly attests a zero-retention provider account.
 * store:false alone is NOT a zero-retention agreement. No SDK tracing, logs or retries. */
export function configuredRanker(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Ranker | null {
  const key = env.TAILOR_OPENAI_API_KEY,
    model = env.TAILOR_OPENAI_MODEL;
  if (!key || !model || env.TAILOR_ZERO_RETENTION !== "confirmed") return null;
  return async (packet) => {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        store: false,
        response_format: { type: "json_object" },
        max_completion_tokens: 1800,
        messages: [
          {
            role: "system",
            content:
              'Rank pre-verified resume wording options for this job and its business priorities. Output only JSON {"order":[integer indices]}. Prefer required terms over incidental overlap. Do not write, change, or infer candidate facts.',
          },
          { role: "user", content: JSON.stringify(packet) },
        ],
      }),
    });
    if (!res.ok) throw new Error("ranking unavailable");
    const result = await res.json();
    return JSON.parse(result.choices[0].message.content).order;
  };
}
