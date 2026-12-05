import { z } from "zod";

export const ATS_PLATFORMS = [
  "Workday",
  "Taleo",
  "Greenhouse",
  "Lever",
  "iCIMS",
  "SmartRecruiters",
  "Unknown",
] as const;

export const AtsPlatformSchema = z.enum(ATS_PLATFORMS);
export type AtsPlatform = z.infer<typeof AtsPlatformSchema>;

export const RECOMMENDED_FORMATS = ["DOCX", "PDF_OR_DOCX"] as const;
export const RecommendedFormatSchema = z.enum(RECOMMENDED_FORMATS);
export type RecommendedFormat = z.infer<typeof RecommendedFormatSchema>;

export const TargetKeywordCategorySchema = z.enum([
  "role_title",
  "hard_skill",
  "tool",
  "certification",
  "competency",
  "domain",
]);
export type TargetKeywordCategory = z.infer<typeof TargetKeywordCategorySchema>;

export const TargetKeywordSchema = z.object({
  term: z.string().trim().min(1).max(160),
  acronym: z.string().trim().max(40).default(""),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  category: TargetKeywordCategorySchema.default("hard_skill"),
  occurrences: z.number().int().min(1).default(1),
});
export type TargetKeyword = z.infer<typeof TargetKeywordSchema>;

export const CompanyIndicatorsSchema = z.object({
  companyName: z.string().trim().max(160).default(""),
  missionStatement: z.string().trim().max(1800).default(""),
  culturalValues: z.array(z.string().trim().min(1).max(160)).max(16).default([]),
  topBusinessProblems: z.array(z.string().trim().min(1).max(400)).max(3).default([]),
  toneProfile: z.string().trim().max(160).default(""),
});
export type CompanyIndicators = z.infer<typeof CompanyIndicatorsSchema>;

export const FetchStatusEntrySchema = z.object({
  field: z.enum(["jobPostingUrl", "companyUrl"]),
  status: z.enum(["fetched", "fallback_blocked", "fallback_error", "skipped"]),
  note: z.string().trim().max(300),
});
export type FetchStatusEntry = z.infer<typeof FetchStatusEntrySchema>;

export const TargetCompanyProfileSchema = z.object({
  schemaVersion: z.literal("2026.2").default("2026.2"),
  atsPlatform: AtsPlatformSchema,
  recommendedFormat: RecommendedFormatSchema,
  formatRationale: z.string().trim().min(1).max(400),
  targetJobTitle: z.string().trim().max(160).default(""),
  keywords: z.array(TargetKeywordSchema).max(150).default([]),
  tiers: z.object({
    tier1: z.array(TargetKeywordSchema).max(100).default([]),
    tier2: z.array(TargetKeywordSchema).max(100).default([]),
    tier3: z.array(TargetKeywordSchema).max(100).default([]),
  }),
  companyIndicators: CompanyIndicatorsSchema,
  extractedJobDescription: z.string().trim().max(16000).default(""),
  fetchNotes: z.array(FetchStatusEntrySchema).max(6).default([]),
  mode: z.enum(["local", "model"]).default("local"),
});
export type TargetCompanyProfile = z.infer<typeof TargetCompanyProfileSchema>;

export const AnalyzeTargetRequestSchema = z
  .object({
    jobDescriptionText: z.string().trim().max(30000).default(""),
    jobPostingUrl: z.string().trim().max(1500).default(""),
    companyUrl: z.string().trim().max(1500).default(""),
    companyMissionNotes: z.string().trim().max(12000).default(""),
  })
  .strict();
export type AnalyzeTargetRequest = z.infer<typeof AnalyzeTargetRequestSchema>;
