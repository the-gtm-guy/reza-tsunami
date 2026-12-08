import React from "react";
import type { ResumeData, WorkExperienceEntry } from "../../lib/schema/resumeSchema";
import {
  SECTION_TITLES,
  TEMPLATE_LAYOUTS,
  contactLine,
  dateRange,
  roleLeft,
  roleTrackFor,
  type SectionKey,
} from "../../lib/export/resumeBlocks";
import { buildScopeHeader, type BuiltScopeHeader } from "../../lib/resume/scopeHeader";
import { buildPerformanceSnapshot } from "../../lib/resume/performanceSnapshot";

/** Visual knobs a template may change. Everything stays single-column plain text. */
export interface TemplateTheme {
  nameAlign: "left" | "center";
  nameScale: number;
  headingRule: boolean;
  headingWeight: 600 | 700;
  /** Space above each role, in pt. */
  roleGapPt: number;
}

export interface TemplateProps {
  resume: ResumeData;
}

// ---------------------------------------------------------------------------
// Scope & Attainment Header — shared by all 4 templates
// ---------------------------------------------------------------------------

/**
 * ATS-safe by construction: one plain <p>, bold labels, " | " separators.
 * NO background, border, padding box, icon, table or float. It wraps to 1–2 lines.
 */
export function ScopeAttainmentHeader({ built }: { built: BuiltScopeHeader }) {
  if (!built.text) return null;
  return (
    <p data-scope-header="" data-masked={built.masked ? "true" : "false"} style={{ margin: "0 0 2pt 0" }}>
      {built.segments.map((seg, i) => (
        <React.Fragment key={seg.label}>
          {i > 0 ? " | " : null}
          <strong>{seg.label}:</strong> {seg.value}
        </React.Fragment>
      ))}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Work experience entry: Role | Company | Location  ......  MM/YYYY – MM/YYYY
//                        Scope & Attainment Header
//                        • bullets
// ---------------------------------------------------------------------------

export function ExperienceEntry({
  resume,
  entry,
  theme,
}: {
  resume: ResumeData;
  entry: WorkExperienceEntry;
  theme: TemplateTheme;
}) {
  const built = buildScopeHeader(entry.scopeHeader, roleTrackFor(resume, entry));
  const bullets = entry.bullets.map((b) => b.finalBullet.trim()).filter(Boolean);
  return (
    <div style={{ marginTop: `${theme.roleGapPt}pt` }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "12pt" }}>
        <strong>{roleLeft(entry)}</strong>
        <span style={{ whiteSpace: "nowrap" }}>{dateRange(entry)}</span>
      </div>
      <ScopeAttainmentHeader built={built} />
      {bullets.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: "14pt", listStyleType: "disc" }}>
          {bullets.map((text, i) => (
            <li key={i} style={{ marginBottom: "1pt" }}>
              {text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sections (order comes from TEMPLATE_LAYOUTS so HTML == .docx == .pdf)
// ---------------------------------------------------------------------------

function Heading({ children, theme }: { children: string; theme: TemplateTheme }) {
  return (
    <h2
      style={{
        margin: "10pt 0 3pt 0",
        fontSize: "1.1em",
        fontWeight: theme.headingWeight,
        borderBottom: theme.headingRule ? "0.6pt solid #000" : "none",
        paddingBottom: theme.headingRule ? "1pt" : 0,
      }}
    >
      {children}
    </h2>
  );
}

export function Section({
  section,
  resume,
  theme,
}: {
  section: SectionKey;
  resume: ResumeData;
  theme: TemplateTheme;
}) {
  switch (section) {
    case "summary": {
      const snapshotLines = buildPerformanceSnapshot(resume);
      return resume.executiveSummary || snapshotLines.length > 0 ? (
        <>
          <Heading theme={theme}>{SECTION_TITLES.summary}</Heading>
          {resume.executiveSummary && <p style={{ margin: 0 }}>{resume.executiveSummary}</p>}
          {snapshotLines.map((line, idx) => (
            <p
              key={`${line.label}-${idx}`}
              data-performance-snapshot=""
              style={{ margin: idx === 0 && resume.executiveSummary ? "2pt 0 0 0" : "1pt 0 0 0" }}
            >
              <strong>{line.label}:</strong> {line.value}
            </p>
          ))}
        </>
      ) : null;
    }
    case "skills":
      return resume.skills.length ? (
        <>
          <Heading theme={theme}>{SECTION_TITLES.skills}</Heading>
          <p style={{ margin: 0 }}>{resume.skills.join(", ")}</p>
        </>
      ) : null;
    case "experience":
      return resume.workExperience.length ? (
        <>
          <Heading theme={theme}>{SECTION_TITLES.experience}</Heading>
          {resume.workExperience.map((entry) => (
            <ExperienceEntry key={entry.id} resume={resume} entry={entry} theme={theme} />
          ))}
        </>
      ) : null;
    case "education":
      return resume.education.length ? (
        <>
          <Heading theme={theme}>{SECTION_TITLES.education}</Heading>
          {resume.education.map((ed) => (
            <div key={ed.id} style={{ marginTop: "3pt" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: "12pt" }}>
                <strong>{[ed.degree, ed.institution].filter(Boolean).join(" | ")}</strong>
                <span>{ed.graduationDate}</span>
              </div>
              {ed.honorsOrNotes && <p style={{ margin: 0 }}>{ed.honorsOrNotes}</p>}
            </div>
          ))}
        </>
      ) : null;
    case "certifications":
      return resume.certifications.length ? (
        <>
          <Heading theme={theme}>{SECTION_TITLES.certifications}</Heading>
          {resume.certifications.map((c) => (
            <p key={c} style={{ margin: 0 }}>
              {c}
            </p>
          ))}
        </>
      ) : null;
  }
}

/** Letter-sized single-column page. Contact info lives in the BODY, never a header/footer. */
export function ResumePage({
  resume,
  theme,
}: {
  resume: ResumeData;
  theme: TemplateTheme;
}) {
  const { fontFamily, bodyFontSizePt, marginInches, templateId } = resume.templateSettings;
  const layout = TEMPLATE_LAYOUTS[templateId];
  const align = theme.nameAlign;
  const contact = contactLine(resume);
  return (
    <div
      className="resume-paper"
      data-template={templateId}
      style={{
        width: "8.5in",
        minHeight: "11in",
        boxSizing: "border-box",
        padding: `${marginInches}in`,
        fontFamily: `"${fontFamily}", Arial, Helvetica, sans-serif`,
        fontSize: `${bodyFontSizePt}pt`,
        lineHeight: 1.2,
      }}
    >
      <h1
        style={{
          margin: 0,
          fontSize: `${theme.nameScale}em`,
          fontWeight: 700,
          textAlign: align,
        }}
      >
        {resume.contact.fullName}
      </h1>
      {contact && (
        <p data-resume-contact="" style={{ margin: "2pt 0 0 0", textAlign: align }}>{contact}</p>
      )}
      {resume.targetHeadline && (
        <p style={{ margin: "1pt 0 0 0", fontWeight: 700, textAlign: align }}>
          {resume.targetHeadline}
        </p>
      )}
      {layout.sectionOrder.map((key) => (
        <Section key={key} section={key} resume={resume} theme={theme} />
      ))}
    </div>
  );
}
