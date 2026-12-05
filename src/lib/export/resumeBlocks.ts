/**
 * Shared, presentation-agnostic block model for the .docx and .pdf exporters.
 *
 * Both exporters walk the SAME ordered `Block[]`, so the Scope & Attainment Header is
 * guaranteed to sit directly under the role line and above Bullet 1 in every format.
 * The block order mirrors the live HTML templates (same section order per template).
 *
 * ATS rules enforced here: single linear column, no tables/boxes/icons, contact info in
 * the body (never in a page header/footer), standard section names, MM/YYYY dates,
 * STAR/interview notes and draft text never exported (only `finalBullet`).
 */
import type {
  ResumeData,
  RoleTrack,
  TemplateId,
  WorkExperienceEntry,
} from "../schema/resumeSchema";
import {
  buildScopeHeader,
  containsDollarFigure,
  type ScopeHeaderSegment,
  type ScopeHeaderWarning,
} from "../resume/scopeHeader.ts";

export type SectionKey =
  | "summary"
  | "skills"
  | "experience"
  | "education"
  | "certifications";

export const SECTION_TITLES: Record<SectionKey, string> = {
  summary: "Summary",
  skills: "Skills",
  experience: "Work Experience",
  education: "Education",
  certifications: "Certifications",
};

export interface TemplateLayout {
  nameAlign: "left" | "center";
  headingRule: boolean;
  sectionOrder: SectionKey[];
  /** Name font size multiplier relative to body size. */
  nameScale: number;
}

/** Visual differences between the four templates. All are single-column. */
export const TEMPLATE_LAYOUTS: Record<TemplateId, TemplateLayout> = {
  ClassicExecutive: {
    nameAlign: "center",
    headingRule: true,
    sectionOrder: ["summary", "experience", "education", "skills", "certifications"],
    nameScale: 2.0,
  },
  ModernTech: {
    nameAlign: "left",
    headingRule: false,
    sectionOrder: ["summary", "skills", "experience", "education", "certifications"],
    nameScale: 1.9,
  },
  CorporateStandard: {
    nameAlign: "left",
    headingRule: true,
    sectionOrder: ["summary", "experience", "education", "skills", "certifications"],
    nameScale: 1.8,
  },
  HybridPivot: {
    nameAlign: "left",
    headingRule: true,
    sectionOrder: ["summary", "skills", "experience", "education", "certifications"],
    nameScale: 1.9,
  },
};

export type Block =
  | { kind: "name"; text: string }
  | { kind: "headline"; text: string }
  | { kind: "contact"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  /** Left: "Job Title | Company | Location"; right-aligned: "MM/YYYY – MM/YYYY". */
  | { kind: "role"; left: string; right: string }
  /** Scope & Attainment Header: ordinary body paragraph, bold labels, never boxed. */
  | { kind: "scope"; segments: ScopeHeaderSegment[]; text: string }
  | { kind: "bullet"; text: string }
  | { kind: "line"; text: string }
  | { kind: "entry"; left: string; right: string };

export const DATE_RANGE_SEPARATOR = " \u2013 ";

export function roleTrackFor(
  resume: ResumeData,
  entry: WorkExperienceEntry
): RoleTrack {
  return entry.roleTrackOverride ?? resume.roleTrack;
}

export function dateRange(entry: Pick<WorkExperienceEntry, "startDate" | "endDate">) {
  return `${entry.startDate}${DATE_RANGE_SEPARATOR}${entry.endDate}`;
}

export function contactLine(resume: ResumeData): string {
  const c = resume.contact;
  return [c.email, c.phone, c.cityState, c.linkedinUrl, c.portfolioUrl]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" | ");
}

export function roleLeft(entry: WorkExperienceEntry): string {
  return [entry.roleTitle, entry.company, entry.location]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" | ");
}

export interface BuiltBlocks {
  blocks: Block[];
  /** Header warnings across all roles, for the preview UI. */
  warnings: Array<ScopeHeaderWarning & { roleLabel: string }>;
}

export function buildResumeBlocks(resume: ResumeData): BuiltBlocks {
  const layout = TEMPLATE_LAYOUTS[resume.templateSettings.templateId];
  const blocks: Block[] = [];
  const warnings: BuiltBlocks["warnings"] = [];

  blocks.push({ kind: "name", text: resume.contact.fullName });
  if (resume.targetHeadline) blocks.push({ kind: "headline", text: resume.targetHeadline });
  const contact = contactLine(resume);
  if (contact) blocks.push({ kind: "contact", text: contact });

  for (const section of layout.sectionOrder) {
    switch (section) {
      case "summary":
        if (resume.executiveSummary) {
          blocks.push({ kind: "heading", text: SECTION_TITLES.summary });
          blocks.push({ kind: "paragraph", text: resume.executiveSummary });
        }
        break;
      case "skills":
        if (resume.skills.length) {
          blocks.push({ kind: "heading", text: SECTION_TITLES.skills });
          blocks.push({ kind: "line", text: resume.skills.join(", ") });
        }
        break;
      case "experience":
        if (resume.workExperience.length) {
          blocks.push({ kind: "heading", text: SECTION_TITLES.experience });
          for (const entry of resume.workExperience) {
            blocks.push({
              kind: "role",
              left: roleLeft(entry),
              right: dateRange(entry),
            });
            // Scope & Attainment Header — directly under the role line, BEFORE bullets.
            const header = buildScopeHeader(entry.scopeHeader, roleTrackFor(resume, entry));
            for (const w of header.warnings) {
              warnings.push({ ...w, roleLabel: `${entry.roleTitle} @ ${entry.company}` });
            }
            if (header.text) {
              blocks.push({ kind: "scope", segments: header.segments, text: header.text });
            }
            // The mask only rewrites the header. Never edit the user's own bullets silently
            // (zero-fabrication rule); warn so the leak is fixed through the approve-diff flow.
            if (header.masked) {
              for (const b of entry.bullets) {
                if (b.finalBullet && containsDollarFigure(b.finalBullet)) {
                  warnings.push({
                    code: "MASK_BULLET_DOLLARS",
                    severity: "warn",
                    message: `A bullet still shows a $ figure while Mask Raw Dollar Quotas is on: "${b.finalBullet.trim().slice(0, 60)}…" Rewrite it with percentages before sending.`,
                    roleLabel: `${entry.roleTitle} @ ${entry.company}`,
                  });
                }
              }
            }
            for (const b of entry.bullets) {
              const text = b.finalBullet.trim(); // never rawText, never STAR notes
              if (text) blocks.push({ kind: "bullet", text });
            }
          }
        }
        break;
      case "education":
        if (resume.education.length) {
          blocks.push({ kind: "heading", text: SECTION_TITLES.education });
          for (const ed of resume.education) {
            blocks.push({
              kind: "entry",
              left: [ed.degree, ed.institution].filter(Boolean).join(" | "),
              right: ed.graduationDate,
            });
            if (ed.honorsOrNotes) blocks.push({ kind: "line", text: ed.honorsOrNotes });
          }
        }
        break;
      case "certifications":
        if (resume.certifications.length) {
          blocks.push({ kind: "heading", text: SECTION_TITLES.certifications });
          for (const c of resume.certifications) blocks.push({ kind: "line", text: c });
        }
        break;
    }
  }
  return { blocks, warnings };
}
