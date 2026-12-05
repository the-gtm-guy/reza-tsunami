import type { AtsPlatform, RecommendedFormat } from "./schema.ts";

export interface AtsDetectionResult {
  atsPlatform: AtsPlatform;
  recommendedFormat: RecommendedFormat;
  formatRationale: string;
}

const HOST_PATTERNS: Array<{ suffixes: readonly string[]; ats: AtsPlatform }> = [
  {
    suffixes: ["myworkdayjobs.com", "myworkdaysite.com"],
    ats: "Workday",
  },
  {
    suffixes: ["taleo.net"],
    ats: "Taleo",
  },
  {
    suffixes: ["greenhouse.io", "greenhouse.com"],
    ats: "Greenhouse",
  },
  {
    suffixes: ["lever.co"],
    ats: "Lever",
  },
  {
    suffixes: ["icims.com"],
    ats: "iCIMS",
  },
  {
    suffixes: ["smartrecruiters.com"],
    ats: "SmartRecruiters",
  },
];

function hostMatchesSuffix(hostname: string, suffix: string): boolean {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

const FORMAT_GUIDANCE: Record<
  AtsPlatform,
  { recommendedFormat: RecommendedFormat; formatRationale: string }
> = {
  Workday: {
    recommendedFormat: "DOCX",
    formatRationale:
      "Workday's legacy XML resume parser extracts single-column .docx most reliably with zero line-wrap scrambling.",
  },
  Taleo: {
    recommendedFormat: "DOCX",
    formatRationale:
      "Oracle Taleo frequently struggles with PDF font tables; upload native .docx for cleanest field ingestion.",
  },
  iCIMS: {
    recommendedFormat: "DOCX",
    formatRationale:
      "iCIMS parses OpenXML .docx paragraphs cleanly without PDF column or glyph artifacts.",
  },
  SmartRecruiters: {
    recommendedFormat: "DOCX",
    formatRationale:
      "DOCX is the safest default for SmartRecruiters structured profile parsing.",
  },
  Greenhouse: {
    recommendedFormat: "PDF_OR_DOCX",
    formatRationale:
      "Greenhouse preserves selectable UTF-8 PDF text layers and native .docx equally well; either format is safe.",
  },
  Lever: {
    recommendedFormat: "PDF_OR_DOCX",
    formatRationale:
      "Lever renders and indexes both text-layer PDF and native .docx accurately; either format works well.",
  },
  Unknown: {
    recommendedFormat: "DOCX",
    formatRationale:
      "ATS platform could not be confirmed from the URL; default to native .docx for maximum compatibility across parsers.",
  },
};

/**
 * Detects ATS vendor from a job posting URL hostname (exact domain or subdomain match only;
 * spoofed hostnames like `greenhouse.io.evil.test` return `Unknown`).
 */
export function detectAtsPlatform(jobPostingUrl?: string): AtsDetectionResult {
  const raw = (jobPostingUrl ?? "").trim();
  let atsPlatform: AtsPlatform = "Unknown";

  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        const host = parsed.hostname.toLowerCase();
        for (const { suffixes, ats } of HOST_PATTERNS) {
          if (suffixes.some((s) => hostMatchesSuffix(host, s))) {
            atsPlatform = ats;
            break;
          }
        }
        // Also recognize workday.com/careers or wd*.myworkday.com variants
        if (
          atsPlatform === "Unknown" &&
          (hostMatchesSuffix(host, "myworkday.com") ||
            (hostMatchesSuffix(host, "workday.com") && /\/jobs|\/careers/i.test(parsed.pathname)))
        ) {
          atsPlatform = "Workday";
        }
      }
    } catch {
      atsPlatform = "Unknown";
    }
  }

  return {
    atsPlatform,
    ...FORMAT_GUIDANCE[atsPlatform],
  };
}
