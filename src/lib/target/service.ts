import { z } from "zod";
import {
  AnalyzeTargetRequestSchema,
  TargetCompanyProfileSchema,
  type FetchStatusEntry,
  type TargetCompanyProfile,
} from "./schema.ts";
import { analyzeTargetCompany } from "./analyzer.ts";
import {
  safeFetchPublicText,
  validatePublicUrl,
  type SafeFetchOptions,
} from "./ssrfFetch.ts";

const MAX_REQUEST_BYTES = 256 * 1024;

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });

async function boundedJson(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new RangeError();
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(merged));
}

const ProviderIndicatorsSchema = z.object({
  companyName: z.string().trim().max(160).optional(),
  missionStatement: z.string().trim().max(1800).optional(),
  culturalValues: z.array(z.string().trim().min(1).max(160)).max(12).optional(),
  topBusinessProblems: z.array(z.string().trim().min(1).max(400)).max(3).optional(),
  toneProfile: z.string().trim().max(160).optional(),
});

export type TargetCompanyProvider = (payload: {
  jobDescriptionText: string;
  companyContextText: string;
}) => Promise<unknown>;

/**
 * Optional zero-retention provider refinement using ONLY public JD/company text
 * (zero candidate data ever enters `/api/analyze-target`).
 */
export function configuredTargetProvider(
  env: Readonly<Record<string, string | undefined>> = process.env,
): TargetCompanyProvider | null {
  const key = env.TAILOR_OPENAI_API_KEY;
  const model = env.TAILOR_OPENAI_MODEL;
  if (!key || !model || env.TAILOR_ZERO_RETENTION !== "confirmed") return null;

  return async ({ jobDescriptionText, companyContextText }) => {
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
        max_completion_tokens: 1200,
        messages: [
          {
            role: "system",
            content:
              'Analyze the public job description and company notes. Output JSON with optional keys: companyName (string), missionStatement (string), culturalValues (string[]), topBusinessProblems (up to 3 concise strings describing the core business problems this role is hired to solve), toneProfile (string). Stay strictly grounded in the provided text.',
          },
          {
            role: "user",
            content: JSON.stringify({
              jobDescriptionText: jobDescriptionText.slice(0, 12000),
              companyContextText: companyContextText.slice(0, 6000),
            }),
          },
        ],
      }),
    });
    if (!res.ok) throw new Error("provider unavailable");
    const body = await res.json();
    return JSON.parse(body.choices[0].message.content);
  };
}

export interface AnalyzeTargetServiceOptions {
  fetchOptions?: SafeFetchOptions;
  provider?: TargetCompanyProvider | null;
}

/**
 * Handles POST /api/analyze-target strictly in memory (zero disk writes, zero PII logging).
 * Rejects SSRF URLs explicitly (HTTP 400 SSRF_BLOCKED) and gracefully falls back to pasted
 * text whenever a legitimate public site blocks automated fetches.
 */
export async function handleAnalyzeTarget(
  req: Request,
  options: AnalyzeTargetServiceOptions = {},
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await boundedJson(req);
  } catch (e) {
    return e instanceof RangeError
      ? json({ error: "Request body is too large.", code: "PAYLOAD_TOO_LARGE" }, 413)
      : json({ error: "Invalid JSON body.", code: "INVALID_JSON" }, 400);
  }

  const parsed = AnalyzeTargetRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return json(
      {
        error: "Check the job description, URLs, and company mission fields.",
        code: "INVALID_INPUT",
      },
      422,
    );
  }

  const { jobDescriptionText, jobPostingUrl, companyUrl, companyMissionNotes } = parsed.data;
  const fetchOpts = options.fetchOptions ?? {};
  const fetchNotes: FetchStatusEntry[] = [];

  // Validate any supplied URLs up front so SSRF attempts are always blocked explicitly.
  for (const [field, urlVal] of [
    ["jobPostingUrl", jobPostingUrl],
    ["companyUrl", companyUrl],
  ] as const) {
    if (!urlVal) continue;
    const check = await validatePublicUrl(urlVal, fetchOpts.lookupFn);
    if (!check.ok) {
      if (check.code === "SSRF_BLOCKED") {
        return json(
          {
            error: `Blocked unsafe ${field}: ${check.reason}`,
            code: "SSRF_BLOCKED",
            field,
          },
          400,
        );
      }
      if (check.code === "INVALID_URL") {
        return json(
          {
            error: `Invalid ${field}. Provide a valid http:// or https:// URL.`,
            code: "INVALID_URL",
            field,
          },
          400,
        );
      }
      // DNS_FAILED on a public-looking hostname -> allow graceful fallback if pasted text exists
      fetchNotes.push({
        field,
        status: "fallback_error",
        note: "Hostname could not be resolved; analyzed pasted text instead.",
      });
    }
  }

  // Attempt safe server-side fetch of jobPostingUrl when JD text wasn't fully pasted (or to enrich)
  let effectiveJdText = jobDescriptionText;
  if (jobPostingUrl && !fetchNotes.some((n) => n.field === "jobPostingUrl")) {
    const res = await safeFetchPublicText(jobPostingUrl, fetchOpts);
    if (res.ok) {
      if (res.text.length > 40) {
        effectiveJdText = effectiveJdText
          ? `${effectiveJdText}\n\n${res.text}`
          : res.text;
        fetchNotes.push({
          field: "jobPostingUrl",
          status: "fetched",
          note: "Fetched public job posting text cleanly in memory.",
        });
      } else {
        fetchNotes.push({
          field: "jobPostingUrl",
          status: "fallback_error",
          note: "Job posting URL returned minimal text (likely JS-rendered); using pasted text.",
        });
      }
    } else if (res.code === "SSRF_BLOCKED") {
      return json(
        {
          error: `Blocked unsafe redirect on jobPostingUrl: ${res.reason}`,
          code: "SSRF_BLOCKED",
          field: "jobPostingUrl",
        },
        400,
      );
    } else {
      fetchNotes.push({
        field: "jobPostingUrl",
        status: res.code === "FETCH_BLOCKED" ? "fallback_blocked" : "fallback_error",
        note: res.reason,
      });
    }
  }

  let fetchedCompanyText = "";
  if (companyUrl && !fetchNotes.some((n) => n.field === "companyUrl")) {
    const res = await safeFetchPublicText(companyUrl, fetchOpts);
    if (res.ok) {
      fetchedCompanyText = res.text.slice(0, 12000);
      fetchNotes.push({
        field: "companyUrl",
        status: "fetched",
        note: "Fetched public company page text cleanly in memory.",
      });
    } else if (res.code === "SSRF_BLOCKED") {
      return json(
        {
          error: `Blocked unsafe redirect on companyUrl: ${res.reason}`,
          code: "SSRF_BLOCKED",
          field: "companyUrl",
        },
        400,
      );
    } else {
      fetchNotes.push({
        field: "companyUrl",
        status: res.code === "FETCH_BLOCKED" ? "fallback_blocked" : "fallback_error",
        note: res.reason,
      });
    }
  }

  if (!effectiveJdText.trim()) {
    return json(
      {
        error:
          "Provide the job description text (or a publicly fetchable job posting URL) to analyze the target role.",
        code: "MISSING_JOB_DESCRIPTION",
        fetchNotes,
      },
      422,
    );
  }

  let profile: TargetCompanyProfile = analyzeTargetCompany({
    jobDescriptionText: effectiveJdText,
    jobPostingUrl,
    companyUrl,
    companyMissionNotes,
    fetchedCompanyText,
    fetchNotes,
  });

  const provider =
    options.provider !== undefined ? options.provider : configuredTargetProvider();

  if (provider) {
    try {
      const enhancedRaw = await provider({
        jobDescriptionText: effectiveJdText,
        companyContextText: [companyMissionNotes, fetchedCompanyText].filter(Boolean).join("\n\n"),
      });
      const enhanced = ProviderIndicatorsSchema.safeParse(enhancedRaw);
      if (enhanced.success) {
        const d = enhanced.data;
        profile = TargetCompanyProfileSchema.parse({
          ...profile,
          mode: "model",
          companyIndicators: {
            companyName: d.companyName || profile.companyIndicators.companyName,
            missionStatement: d.missionStatement || profile.companyIndicators.missionStatement,
            culturalValues:
              d.culturalValues && d.culturalValues.length > 0
                ? d.culturalValues
                : profile.companyIndicators.culturalValues,
            topBusinessProblems:
              d.topBusinessProblems && d.topBusinessProblems.length > 0
                ? d.topBusinessProblems.slice(0, 3)
                : profile.companyIndicators.topBusinessProblems,
            toneProfile: d.toneProfile || profile.companyIndicators.toneProfile,
          },
        });
      }
    } catch {
      // Graceful fallback to local deterministic analysis
    }
  }

  return json(profile, 200);
}
