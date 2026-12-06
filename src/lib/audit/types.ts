/**
 * Types for the real-bytes ATS parser simulator (/api/ats-audit).
 *
 * "Real bytes" means every verdict is computed from the .docx and .pdf files the canonical
 * exporters actually produce, read back with mammoth / the WordprocessingML XML / pdf-parse.
 * Nothing here is an official vendor parser and nothing here certifies a pass in one.
 */
import type { TemplateId } from "../schema/resumeSchema";
import type { PreflightIssue } from "../export/preflight";

export const CHECK_IDS = [
  "contact_visibility",
  "reading_order",
  "section_headers",
  "date_parsability",
  "docx_xml_hygiene",
  "pdf_encoding",
  "keyword_coverage",
  "export_integrity",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

export type CheckStatus = "pass" | "warn" | "fail" | "na";
export type FindingSeverity = "fail" | "warn" | "info";

/** Where the editor should send the user. `field` is a ResumeData-style path (as in preflight). */
export interface FixTarget {
  tab: "profile" | "target" | "export";
  roleId?: string;
  field: string;
  bulletIndex?: number;
}

export interface AuditFinding {
  severity: FindingSeverity;
  format: "docx" | "pdf" | "both";
  message: string;
  fix?: FixTarget;
}

export interface AuditCheck {
  id: CheckId;
  number: number;
  title: string;
  status: CheckStatus;
  /** Points available for this check (weights sum to 100). */
  weight: number;
  /** pass = weight, warn = half, fail = 0. `na` checks are excluded from the score. */
  earned: number;
  summary: string;
  findings: AuditFinding[];
}

export interface AuditScore {
  /** 0-100, rounded. Earned / applicable x 100. */
  value: number;
  earned: number;
  possible: number;
  breakdown: Array<{ id: CheckId; title: string; status: CheckStatus; weight: number; earned: number }>;
}

export interface KeywordCoverageDetail {
  tier: 1 | 2 | 3;
  term: string;
  acronym: string;
  /** docx = found in the extracted .docx text; pdf likewise. */
  inDocx: boolean;
  inPdf: boolean;
  /** "complete" = full term AND acronym both present; "partial" = only one of a pair. */
  state: "matched" | "partial" | "missing";
  occurrences: number;
}

export interface KeywordAudit {
  present: boolean;
  tiers: Array<{ tier: 1 | 2 | 3; total: number; matched: number; partial: number; missing: number; coveragePct: number }>;
  matched: KeywordCoverageDetail[];
  missing: KeywordCoverageDetail[];
  stuffed: Array<{ form: string; count: number }>;
  /** Strings found in the Tier 1 text — the viewer highlights these; exported files never do. */
  highlightTier1: string[];
}

export interface ExtractedView {
  text: string;
  lines: string[];
  bytes: number;
  filename: string;
}

export interface AuditRecommendation {
  format: "DOCX" | "PDF_OR_DOCX";
  reason: string;
  atsPlatform: string;
  pdfSubstitutedCharacters: string[];
  pdfSubstitutionCount: number;
}

export interface AuditBlocked {
  status: "blocked";
  message: string;
  preflight: Array<PreflightIssue & { fix: FixTarget }>;
  coverageStatement: string;
}

export interface AuditOk {
  status: "ok";
  template: TemplateId;
  masked: boolean;
  score: AuditScore;
  checks: AuditCheck[];
  keywords: KeywordAudit;
  extracted: { docx: ExtractedView; pdf: ExtractedView & { pages: number } };
  recommendation: AuditRecommendation;
  coverageStatement: string;
}

export type AuditResult = AuditOk | AuditBlocked;

export const COVERAGE_STATEMENT =
  "These checks open the real .docx and .pdf files this app generates and read them back with mammoth (plus the WordprocessingML XML inside the .docx package) and pdf-parse — the kind of plain-text extraction an applicant tracking system starts from — and then apply structural best practices. They are NOT an official certification from, and do not guarantee a pass in, Workday, Taleo, Greenhouse, Lever, iCIMS, SmartRecruiters or any other vendor's parser.";
