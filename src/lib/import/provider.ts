import { z } from "zod";
import { dedupeToolsCi } from "../resume/toolCatalog.ts";
import {
  ATS_DATE_REGEX,
  ResumeDataSchema,
  type ResumeBullet,
  type ResumeData,
  type WorkExperienceEntry,
} from "../schema/resumeSchema.ts";
import {
  extractDateRange,
  parseDateEndpoint,
  type ImportedDateWarning,
  type ParsedResumeResult,
} from "./resumeParser.ts";

/**
 * Redacts all candidate contact channels (name, email, phone, location, LinkedIn, portfolio)
 * from raw resume text BEFORE any optional outbound provider call.
 * Preserves PR #2's strict contact privacy boundary at the LLM transport layer.
 */
export function redactContactForProvider(
  rawText: string,
  contact: ResumeData["contact"],
  originalName?: string,
): string {
  let out = rawText;

  const exactLiterals = [
    originalName,
    contact.fullName,
    contact.email,
    contact.phone,
    contact.cityState,
    contact.linkedinUrl,
    contact.portfolioUrl,
    // Also strip protocol-less variants of LinkedIn / portfolio URLs
    contact.linkedinUrl.replace(/^https?:\/\/(?:www\.)?/i, ""),
    contact.portfolioUrl.replace(/^https?:\/\/(?:www\.)?/i, ""),
  ]
    .map((s) => (s ?? "").trim())
    .filter((s) => s.length >= 3)
    .sort((a, b) => b.length - a.length);

  for (const literal of exactLiterals) {
    const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), "[REDACTED]");
  }

  // Defense-in-depth regex scrubbing for any remaining email, phone, or profile URLs
  out = out
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED_EMAIL]")
    .replace(/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/g, "[REDACTED_PHONE]")
    .replace(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+(?:\/)?/gi, "[REDACTED_URL]")
    .replace(/https?:\/\/[^\s|,;]+/gi, "[REDACTED_URL]");

  return out;
}

const ProviderExtractionSchema = z.object({
  targetHeadline: z.string().trim().max(160).optional(),
  executiveSummary: z.string().trim().max(2500).optional(),
  workExperience: z
    .array(
      z.object({
        company: z.string().trim().min(1).max(160),
        roleTitle: z.string().trim().min(1).max(160),
        location: z.string().trim().max(120).optional(),
        rawDateText: z.string().trim().max(120).optional(),
        startDate: z.string().trim().max(40).optional(),
        endDate: z.string().trim().max(40).optional(),
        bullets: z.array(z.string().trim().min(1).max(600)).max(24).default([]),
      }),
    )
    .max(30)
    .optional(),
  skills: z.array(z.string().trim().min(1).max(80)).max(120).optional(),
  certifications: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
});

export type ResumeExtractionProvider = (redactedText: string) => Promise<unknown>;

/**
 * Uses the exact same zero-retention opt-in provider configuration as `/api/tailor-resume`.
 * Disabled unless TAILOR_OPENAI_API_KEY, TAILOR_OPENAI_MODEL, and TAILOR_ZERO_RETENTION=confirmed are set.
 */
export function configuredResumeParserProvider(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ResumeExtractionProvider | null {
  const key = env.TAILOR_OPENAI_API_KEY;
  const model = env.TAILOR_OPENAI_MODEL;
  if (!key || !model || env.TAILOR_ZERO_RETENTION !== "confirmed") return null;

  return async (redactedText: string) => {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        store: false,
        response_format: { type: "json_object" },
        max_completion_tokens: 2400,
        messages: [
          {
            role: "system",
            content:
              'Extract structured resume sections strictly verbatim from the provided contact-redacted resume text. Output JSON with optional keys: targetHeadline, executiveSummary, workExperience ([{company, roleTitle, location, rawDateText, startDate, endDate, bullets}]), skills, certifications. NEVER invent metrics, percentages, dollar figures, dates, months, titles, or skills not literally present in the text. Keep every bullet metric verbatim.',
          },
          { role: "user", content: redactedText.slice(0, 24000) },
        ],
      }),
    });
    if (!res.ok) throw new Error("provider unavailable");
    const json = await res.json();
    return JSON.parse(json.choices[0].message.content);
  };
}

function normalizeForContainment(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

function extractNumericTokens(s: string): string[] {
  return Array.from(s.matchAll(/\$?\d+(?:,\d{3})*(?:\.\d+)?%?[KMBkmb]?/g)).map((m) =>
    m[0].toLowerCase(),
  );
}

/**
 * Verifies every numeric token in a provider-extracted string literally appears in the source text,
 * preventing any hallucinated metrics, percentages, dollars, or years.
 */
function numbersGroundedInSource(candidate: string, sourceNormalized: string): boolean {
  const tokens = extractNumericTokens(candidate);
  return tokens.every((tok) => sourceNormalized.includes(tok));
}

function hasQuantitativeMetric(text: string): boolean {
  return /(?:\$\s?\d|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|[KMB]\b|x\b|days?\b|hours?\b|ms\b|accounts?\b|deals?\b|SQOs?\b))/i.test(
    text,
  );
}

/**
 * Optionally refines heuristic extraction using the configured zero-retention provider.
 * Strictly strips all contact channels before transit and rejects any hallucinated claims/numbers.
 */
export async function maybeEnhanceWithProvider(
  rawText: string,
  heuristic: ParsedResumeResult,
  provider: ResumeExtractionProvider | null = configuredResumeParserProvider(),
): Promise<ParsedResumeResult> {
  if (!provider) return heuristic;

  try {
    const redacted = redactContactForProvider(
      rawText,
      heuristic.resume.contact,
      heuristic.strippedCredentials.originalName,
    );
    const rawResponse = await provider(redacted);
    const parsed = ProviderExtractionSchema.safeParse(rawResponse);
    if (!parsed.success) return heuristic;

    const sourceNorm = normalizeForContainment(rawText);
    const data = parsed.data;
    const nextResume: ResumeData = {
      ...heuristic.resume,
      profileSource: "user",
      contact: { ...heuristic.resume.contact }, // ALWAYS preserve local contact + stripped credentials
    };

    if (
      data.targetHeadline &&
      sourceNorm.includes(normalizeForContainment(data.targetHeadline))
    ) {
      nextResume.targetHeadline = data.targetHeadline;
    }

    if (
      data.executiveSummary &&
      numbersGroundedInSource(data.executiveSummary, sourceNorm)
    ) {
      nextResume.executiveSummary = data.executiveSummary;
    }

    const ambiguousDates: ImportedDateWarning[] = [];

    if (data.workExperience && data.workExperience.length > 0) {
      const verifiedRoles: WorkExperienceEntry[] = [];
      for (let idx = 0; idx < data.workExperience.length; idx++) {
        const item = data.workExperience[idx];
        // Verify company and title are grounded in source text
        if (
          !sourceNorm.includes(normalizeForContainment(item.company)) ||
          !sourceNorm.includes(normalizeForContainment(item.roleTitle))
        ) {
          continue;
        }

        const roleId = `exp-import-${verifiedRoles.length + 1}`;
        // Re-verify dates strictly against raw text / rawDateText so provider can never invent months!
        let startDate = "01/2024";
        let endDate = "Present";
        let isCurrentRole = true;
        let datesConfirmed = false;
        let dateReason: string | undefined;
        const rawDateStr = item.rawDateText || `${item.startDate ?? ""} - ${item.endDate ?? ""}`.trim();

        const range = extractDateRange(rawDateStr);
        if (range && numbersGroundedInSource(range.rawDateText, sourceNorm)) {
          startDate = range.startDate;
          endDate = range.endDate;
          isCurrentRole = range.isCurrentRole;
          datesConfirmed = range.datesConfirmed;
          dateReason = range.reason;
        } else {
          const left = item.startDate ? parseDateEndpoint(item.startDate) : null;
          const right = item.endDate ? parseDateEndpoint(item.endDate) : null;
          if (
            left &&
            right &&
            !left.isPresent &&
            ATS_DATE_REGEX.test(left.normalized) &&
            (right.isPresent || ATS_DATE_REGEX.test(right.normalized)) &&
            numbersGroundedInSource(left.normalized.slice(-4), sourceNorm) &&
            (right.isPresent || numbersGroundedInSource(right.normalized.slice(-4), sourceNorm))
          ) {
            startDate = left.normalized;
            endDate = right.normalized;
            isCurrentRole = right.isPresent;
            // Verify month itself wasn't invented when rawDateText didn't contain a month
            datesConfirmed = left.confident && right.confident && !!item.rawDateText && !/^\d{4}\s*[-–—]/.test(item.rawDateText.trim());
            if (!datesConfirmed) {
              dateReason = `Confirm dates for ${item.roleTitle} (${startDate} – ${endDate}).`;
            }
          } else {
            dateReason = "Employment dates could not be verified verbatim; confirm MM/YYYY dates.";
          }
        }

        if (!datesConfirmed) {
          ambiguousDates.push({
            roleId,
            company: item.company,
            roleTitle: item.roleTitle,
            rawDateText: rawDateStr || "(not detected)",
            normalizedStart: startDate,
            normalizedEnd: endDate,
            reason: dateReason ?? "Parsed date requires user confirmation.",
          });
        }

        const verifiedBullets: ResumeBullet[] = [];
        for (const text of item.bullets) {
          if (!numbersGroundedInSource(text, sourceNorm)) continue;
          verifiedBullets.push({
            id: `${roleId}-b${verifiedBullets.length + 1}`,
            rawText: text,
            framework: hasQuantitativeMetric(text) ? "XYZ" : "CAR",
            finalBullet: text,
            verifiedMetrics: [],
          });
        }

        const heuristicMatch = heuristic.resume.workExperience[idx];
        verifiedRoles.push({
          id: roleId,
          company: item.company,
          roleTitle: item.roleTitle,
          location:
            item.location && sourceNorm.includes(normalizeForContainment(item.location))
              ? item.location
              : (heuristicMatch?.location ?? ""),
          startDate,
          endDate,
          isCurrentRole,
          datesConfirmed,
          scopeHeader: heuristicMatch?.scopeHeader ?? {
            segmentOrTerritory: "",
            targetPersona: "",
            dealSizeOrBookSummary: "",
            confidentialityMode: false,
            sdr: {
              attainmentCadence: "QUARTERLY",
              attainmentPeriodLabel: "",
              quotaMetric: "",
              pipelineWindowLabel: "",
              sqoOrMeetingAttainmentPct: null,
              pipelineSourcedUsd: null,
              outboundMotionTags: [],
            },
            ae: {
              multiYearAttainment: [],
              acv: null,
              acvBand: null,
              salesCycleLength: "",
              winRate: null,
              rankOrClub: "",
              methodologies: [],
              tools: [],
            },
            cs: {
              bookSizeArr: null,
              accountCount: null,
              nrrPct: null,
              grrPct: null,
              logoChurnPct: null,
              expansionArr: null,
              scalableSystems: [],
              tools: [],
            },
            general: { kpis: [] },
          },
          bullets: verifiedBullets,
        });
      }

      if (verifiedRoles.length > 0) {
        nextResume.workExperience = verifiedRoles;
      }
    }

    if (data.skills && data.skills.length > 0) {
      const groundedSkills = data.skills.filter((s) =>
        sourceNorm.includes(normalizeForContainment(s)),
      );
      if (groundedSkills.length > 0) {
        // Known tool aliases ("ChiliPiper", "Sales Nav") resolve to the canonical spelling; no duplicates.
        nextResume.skills = dedupeToolsCi(groundedSkills);
      }
    }

    if (data.certifications && data.certifications.length > 0) {
      const groundedCerts = data.certifications.filter((c) =>
        sourceNorm.includes(normalizeForContainment(c)),
      );
      const merged = [...heuristic.strippedCredentials.certifications];
      for (const c of groundedCerts) {
        if (!merged.some((m) => m.toLowerCase() === c.toLowerCase())) {
          merged.push(c);
        }
      }
      if (merged.length > 0) nextResume.certifications = merged;
    }

    const validation = ResumeDataSchema.safeParse(nextResume);
    return {
      ...heuristic,
      resume: validation.success ? validation.data : nextResume,
      mode: "provider",
      schemaValid: validation.success,
      ambiguousDates:
        data.workExperience && data.workExperience.length > 0
          ? ambiguousDates
          : heuristic.ambiguousDates,
    };
  } catch {
    // Graceful fallback to deterministic heuristic result; never log PII or provider payloads.
    return heuristic;
  }
}
