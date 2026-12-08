/**
 * The 8 deterministic Pass / Warn / Fail checks, all computed from the extracted REAL bytes.
 *
 * Severity rules: any `fail` finding -> check fails; else any `warn` -> warn; else pass.
 * Score weights sum to 100 (see WEIGHTS); pass = full, warn = half, fail = 0; `na` is excluded.
 */
import { ATS_DATE_REGEX, ATS_SAFE_FONTS, type ResumeData } from "../schema/resumeSchema.ts";
import { SECTION_TITLES, dateRange, roleTrackFor, type Block } from "../export/resumeBlocks.ts";
import { CLEAN_FILENAME_RE } from "../export/filename.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../resume/bulletChecks.ts";
import { findRawDollarFigures, roleCustomAcvBand, stripDealSizeBands } from "../resume/scopeHeader.ts";
import { findMoneyFigures } from "../resume/moneyFigures.ts";
import { isDemoProfile } from "../resume/profile.ts";
import type { DocxExtract, PdfExtract } from "./extract.ts";
import { squash } from "./extract.ts";
import { STUFFING_THRESHOLD, type AuditTarget } from "./keywords.ts";
import {
  CHECK_IDS,
  type AuditCheck,
  type AuditFinding,
  type AuditScore,
  type CheckId,
  type CheckStatus,
  type FixTarget,
  type KeywordAudit,
} from "./types.ts";

export const WEIGHTS: Record<CheckId, number> = {
  contact_visibility: 14,
  reading_order: 16,
  section_headers: 10,
  date_parsability: 12,
  docx_xml_hygiene: 12,
  pdf_encoding: 10,
  keyword_coverage: 12,
  export_integrity: 14,
};

const TITLES: Record<CheckId, string> = {
  contact_visibility: "Contact Visibility",
  reading_order: "Linear Reading Order",
  section_headers: "Standard Section Headers",
  date_parsability: "Date Parsability",
  docx_xml_hygiene: "DOCX XML Hygiene",
  pdf_encoding: "PDF Encoding & Selectable Text",
  keyword_coverage: "Target Keyword Coverage & Anti-Stuffing",
  export_integrity: "Export Integrity & Masking Safety",
};

/** Section labels ATS parsers recognise. The exporters only ever emit these. */
export const STANDARD_HEADINGS = new Set([
  "Summary",
  "Professional Summary",
  "Skills",
  "Technical Skills",
  "Work Experience",
  "Professional Experience",
  "Experience",
  "Education",
  "Certifications",
]);

const MAX_EXPORT_BYTES = 2 * 1024 * 1024;

export interface AuditContext {
  /** Effective (masked, minimised) resume the exporters rendered. */
  resume: ResumeData;
  blocks: Block[];
  masked: boolean;
  docx: DocxExtract;
  pdf: PdfExtract;
  /** Characters the PDF base-14 fonts replaced with "?" (distinct). */
  pdfSubstitutions: string[];
  /** Occurrences of those characters in the rendered text. */
  pdfSubstitutionOccurrences: number;
  /** Exactly what the PDF renderer prints for a string (WinAnsi / fallback / "?"). */
  pdfClean: (s: string) => string;
  target: AuditTarget | null;
  keywords: KeywordAudit;
  filenames: { docx: string; pdf: string };
  privateFieldsDiscarded: number;
  /** Private strings (STAR notes, drafts) that must never appear in a file. */
  privateStrings: string[];
}

const compact = (s: string) => s.normalize("NFC").replace(/\s+/gu, "");

function finish(id: CheckId, findings: AuditFinding[], passSummary: string, na = false): AuditCheck {
  const fails = findings.filter((f) => f.severity === "fail").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const status: CheckStatus = na ? "na" : fails ? "fail" : warns ? "warn" : "pass";
  const weight = WEIGHTS[id];
  const earned = status === "pass" ? weight : status === "warn" ? weight / 2 : 0;
  const summary =
    status === "pass" || status === "na"
      ? passSummary
      : [fails && `${fails} failure${fails > 1 ? "s" : ""}`, warns && `${warns} warning${warns > 1 ? "s" : ""}`]
          .filter(Boolean)
          .join(", ");
  return { id, number: CHECK_IDS.indexOf(id) + 1, title: TITLES[id], status, weight, earned, summary, findings };
}

// ---------------------------------------------------------------------------------------------
// Expected items, derived from the SAME block model both exporters walk
// ---------------------------------------------------------------------------------------------

interface Item {
  text: string;
  kind: "name" | "contact" | "headline" | "heading" | "text" | "role" | "date" | "scope" | "bullet" | "entry";
  label: string;
  fix: FixTarget;
  roleId?: string;
}

function itemsFromBlocks(resume: ResumeData, blocks: Block[]): Item[] {
  const items: Item[] = [];
  let roleIdx = -1;
  let eduIdx = -1;
  let bulletNo = 0;
  let section = "";
  const roleLabel = (i: number) => {
    const r = resume.workExperience[i];
    return `${r?.roleTitle || "Role"} @ ${r?.company || "company"}`;
  };
  const bulletIndices = (i: number) =>
    resume.workExperience[i].bullets.flatMap((b, j) => (b.finalBullet.trim() ? [j] : []));

  for (const b of blocks) {
    switch (b.kind) {
      case "name":
        items.push({ text: b.text, kind: "name", label: "Name", fix: { tab: "profile", field: "contact.fullName" } });
        break;
      case "contact":
        items.push({ text: b.text, kind: "contact", label: "Contact line", fix: { tab: "profile", field: "contact.email" } });
        break;
      case "headline":
        items.push({ text: b.text, kind: "headline", label: "Headline", fix: { tab: "profile", field: "targetHeadline" } });
        break;
      case "heading":
        section = b.text;
        items.push({ text: b.text, kind: "heading", label: `Heading "${b.text}"`, fix: { tab: "profile", field: "workExperience" } });
        break;
      case "paragraph":
        items.push({ text: b.text, kind: "text", label: "Summary", fix: { tab: "profile", field: "executiveSummary" } });
        break;
      case "snapshot":
        items.push({ text: b.text, kind: "text", label: "Performance Snapshot", fix: { tab: "profile", field: "workExperience" } });
        break;
      case "line":
        items.push({
          text: b.text,
          kind: "text",
          label: section || "Section text",
          fix: {
            tab: "profile",
            field: section === SECTION_TITLES.skills ? "skills" : section === SECTION_TITLES.certifications ? "certifications" : "education",
          },
        });
        break;
      case "role": {
        roleIdx++;
        bulletNo = 0;
        const r = resume.workExperience[roleIdx];
        items.push({ text: b.left, kind: "role", label: `${roleLabel(roleIdx)} — title line`, roleId: r?.id, fix: { tab: "profile", roleId: r?.id, field: `workExperience[${roleIdx}].roleTitle` } });
        if (b.right)
          items.push({ text: b.right, kind: "date", label: `${roleLabel(roleIdx)} — dates`, roleId: r?.id, fix: { tab: "profile", roleId: r?.id, field: `workExperience[${roleIdx}].startDate` } });
        break;
      }
      case "scope": {
        const r = resume.workExperience[roleIdx];
        // Same string both exporters draw: "Label: value | Label: value".
        const text = b.segments.map((g) => `${g.label}: ${g.value}`).join(" | ");
        items.push({ text, kind: "scope", label: `${roleLabel(roleIdx)} — Scope & Attainment Header`, roleId: r?.id, fix: { tab: "profile", roleId: r?.id, field: `workExperience[${roleIdx}].scopeHeader` } });
        break;
      }
      case "bullet": {
        const r = resume.workExperience[roleIdx];
        const j = bulletIndices(roleIdx)[bulletNo++] ?? 0;
        items.push({ text: b.text, kind: "bullet", label: `${roleLabel(roleIdx)} — bullet ${j + 1}`, roleId: r?.id, fix: { tab: "profile", roleId: r?.id, field: `workExperience[${roleIdx}].bullets[${j}].finalBullet`, bulletIndex: j } });
        break;
      }
      case "entry": {
        if (section === SECTION_TITLES.education) eduIdx++;
        items.push({ text: [b.left, b.right].filter(Boolean).join(" "), kind: "entry", label: `Education entry ${eduIdx + 1}`, fix: { tab: "profile", field: `education[${Math.max(eduIdx, 0)}].degree` } });
        break;
      }
    }
  }
  return items;
}

// ---------------------------------------------------------------------------------------------
// 1. Contact Visibility
// ---------------------------------------------------------------------------------------------

function topLines(lines: string[], headings: Set<string>): string[] {
  const firstHeading = lines.findIndex((l) => headings.has(l));
  const n = firstHeading > 0 ? Math.min(firstHeading, 12) : Math.min(lines.length, 12);
  return lines.slice(0, Math.max(n, 1));
}

function checkContact(ctx: AuditContext): AuditCheck {
  const c = ctx.resume.contact;
  const tokens: Array<{ label: string; field: string; value: string }> = (
    [
      ["Display name", "contact.fullName", c.fullName],
      ["Email", "contact.email", c.email],
      ["Phone", "contact.phone", c.phone],
      ["Location", "contact.cityState", c.cityState],
      ["LinkedIn", "contact.linkedinUrl", c.linkedinUrl],
      ["Portfolio", "contact.portfolioUrl", c.portfolioUrl],
    ] as const
  )
    .map(([label, field, value]) => ({ label, field, value: squash(value) }))
    .filter((t) => t.value);
  const headings = new Set(ctx.blocks.filter((b) => b.kind === "heading").map((b) => (b as { text: string }).text));
  const findings: AuditFinding[] = [];

  for (const format of ["docx", "pdf"] as const) {
    const lines = (format === "docx" ? ctx.docx : ctx.pdf).lines;
    const top = topLines(lines, headings);
    const topCompact = compact(top.join(" "));
    for (const t of tokens) {
      const expected = format === "pdf" ? squash(ctx.pdfClean(t.value)) : t.value;
      const fix: FixTarget = { tab: "profile", field: t.field };
      if (!topCompact.includes(compact(expected))) {
        findings.push({ severity: "fail", format, fix, message: `${t.label} is not intact in the top lines of the extracted .${format} (expected "${expected}").` });
      } else if (expected !== t.value) {
        findings.push({ severity: "warn", format, fix, message: `${t.label} prints as "${expected}" in the .pdf because its font cannot encode every character. Use the .docx.` });
      }
    }
    const name = tokens.find((t) => t.field === "contact.fullName");
    if (name) {
      const expected = format === "pdf" ? squash(ctx.pdfClean(name.value)) : name.value;
      if (lines.length && compact(lines[0]) !== compact(expected) && topCompact.includes(compact(expected))) {
        findings.push({ severity: "warn", format, fix: { tab: "profile", field: "contact.fullName" }, message: `The candidate name is not the first line of the extracted .${format}.` });
      }
    }
  }
  return finish("contact_visibility", findings, `Name and ${Math.max(tokens.length - 1, 0)} contact channel(s) are intact in the top body lines of both files.`);
}

// ---------------------------------------------------------------------------------------------
// 2. Linear Reading Order
// ---------------------------------------------------------------------------------------------

function sequence(flowCompact: string, items: Item[], format: "docx" | "pdf", clean: (s: string) => string): AuditFinding[] {
  const findings: AuditFinding[] = [];
  let cursor = 0;
  for (const it of items) {
    const needle = compact(format === "pdf" ? clean(it.text) : it.text);
    if (!needle) continue;
    const at = flowCompact.indexOf(needle, cursor);
    if (at >= 0) {
      cursor = at + needle.length;
      continue;
    }
    const anywhere = flowCompact.indexOf(needle);
    findings.push({
      severity: "fail",
      format,
      fix: it.fix,
      message:
        anywhere >= 0
          ? `${it.label} was extracted out of order from the .${format} (it appears before text that should precede it).`
          : `${it.label} is missing or altered in the extracted .${format}.`,
    });
  }
  return findings;
}

function checkOrder(ctx: AuditContext): AuditCheck {
  const items = itemsFromBlocks(ctx.resume, ctx.blocks);
  const findings = [
    ...sequence(compact(ctx.docx.lines.join(" ")), items, "docx", ctx.pdfClean),
    ...sequence(compact(ctx.pdf.lines.join(" ")), items, "pdf", ctx.pdfClean),
  ];
  const roles = ctx.resume.workExperience.length;
  return finish("reading_order", findings, `${roles} role(s) extract as Role/Date → Scope & Attainment Header → Bullets in strict order in both files (${items.length} blocks checked per file).`);
}

// ---------------------------------------------------------------------------------------------
// 3. Standard Section Headers
// ---------------------------------------------------------------------------------------------

function checkHeaders(ctx: AuditContext): AuditCheck {
  const findings: AuditFinding[] = [];
  const headings = ctx.blocks.filter((b): b is Extract<Block, { kind: "heading" }> => b.kind === "heading").map((b) => b.text);

  for (const h of headings) {
    if (!STANDARD_HEADINGS.has(h)) {
      findings.push({ severity: "fail", format: "both", fix: { tab: "export", field: "templateSettings.templateId" }, message: `"${h}" is not an ATS-recognised section label.` });
    }
    for (const format of ["docx", "pdf"] as const) {
      const lines = (format === "docx" ? ctx.docx : ctx.pdf).lines;
      if (!lines.includes(h)) {
        findings.push({ severity: "fail", format, fix: { tab: "export", field: "templateSettings.templateId" }, message: `The "${h}" heading is not on its own line in the extracted .${format}.` });
      }
    }
  }
  const styled = (ctx.docx.documentXml.match(/<w:pStyle w:val="Heading2"\/>/g) ?? []).length;
  if (styled < headings.length) {
    findings.push({ severity: "warn", format: "docx", message: `Only ${styled} of ${headings.length} headings use Word's built-in Heading style.` });
  }
  const r = ctx.resume;
  if (!r.workExperience.length) {
    findings.push({ severity: "fail", format: "both", fix: { tab: "profile", field: "workExperience" }, message: "There is no Work Experience section — add at least one role." });
  }
  if (!r.education.length) {
    findings.push({ severity: "warn", format: "both", fix: { tab: "profile", field: "education" }, message: "No Education section. Most ATS forms expect one." });
  }
  if (!r.skills.length) {
    findings.push({ severity: "warn", format: "both", fix: { tab: "profile", field: "skills" }, message: "No Skills section. ATS keyword matching relies on one." });
  }
  return finish("section_headers", findings, `${headings.length} heading(s), all standard labels, each on its own line in both files.`);
}

// ---------------------------------------------------------------------------------------------
// 4. Date Parsability
// ---------------------------------------------------------------------------------------------

const MONTH_NAME_DATE = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(?:19|20)\d{2}\b/;
const YEAR_RANGE = /\b(?:19|20)\d{2}\s*[\u2013\u2014-]\s*(?:(?:19|20)\d{2}|Present)\b/;

function monthIndex(d: string): number {
  const [m, y] = d.split("/").map(Number);
  return y * 12 + m;
}

function checkDates(ctx: AuditContext): AuditCheck {
  const findings: AuditFinding[] = [];
  const flows = {
    docx: compact(ctx.docx.lines.join(" ")),
    pdf: compact(ctx.pdf.lines.join(" ")),
  };
  ctx.resume.workExperience.forEach((e, i) => {
    const label = `${e.roleTitle} @ ${e.company}`;
    const fix: FixTarget = { tab: "profile", roleId: e.id, field: `workExperience[${i}].startDate` };
    if (!ATS_DATE_REGEX.test(e.startDate)) findings.push({ severity: "fail", format: "both", fix, message: `${label}: start date "${e.startDate}" is not MM/YYYY.` });
    if (!(ATS_DATE_REGEX.test(e.endDate) || e.endDate === "Present")) findings.push({ severity: "fail", format: "both", fix: { ...fix, field: `workExperience[${i}].endDate` }, message: `${label}: end date "${e.endDate}" is not MM/YYYY or Present.` });
    if (e.datesConfirmed === false) findings.push({ severity: "fail", format: "both", fix: { ...fix, field: `workExperience[${i}].datesConfirmed` }, message: `${label}: dates are not confirmed.` });
    if (ATS_DATE_REGEX.test(e.startDate) && ATS_DATE_REGEX.test(e.endDate) && monthIndex(e.startDate) > monthIndex(e.endDate)) {
      findings.push({ severity: "fail", format: "both", fix, message: `${label}: the start date (${e.startDate}) is after the end date (${e.endDate}).` });
    }
    const range = dateRange(e);
    for (const format of ["docx", "pdf"] as const) {
      if (!flows[format].includes(compact(range))) {
        findings.push({ severity: "fail", format, fix, message: `${label}: the date range "${range}" is not intact in the extracted .${format}.` });
      }
    }
    // Employment dates belong on the date line only; month-name / bare-year ranges in free text can confuse date logic.
    for (const text of [...e.bullets.map((b) => b.finalBullet), e.scopeHeader.segmentOrTerritory, e.scopeHeader.targetPersona]) {
      if (MONTH_NAME_DATE.test(text) || YEAR_RANGE.test(text)) {
        findings.push({ severity: "warn", format: "both", fix, message: `${label}: a date-like phrase in free text ("${squash(text).slice(0, 50)}…") can be misread as an employment date. Keep dates on the date line in MM/YYYY.` });
        break;
      }
    }
  });
  ctx.resume.education.forEach((ed, i) => {
    const fix: FixTarget = { tab: "profile", field: `education[${i}].graduationDate` };
    if (!ed.graduationDate) {
      findings.push({ severity: "warn", format: "both", fix, message: `Education entry ${i + 1} (${ed.degree}) has no graduation date.` });
      return;
    }
    if (!ATS_DATE_REGEX.test(ed.graduationDate)) findings.push({ severity: "fail", format: "both", fix, message: `Education entry ${i + 1}: "${ed.graduationDate}" is not MM/YYYY.` });
    for (const format of ["docx", "pdf"] as const) {
      if (!flows[format].includes(compact(ed.graduationDate))) {
        findings.push({ severity: "fail", format, fix, message: `Education entry ${i + 1}: "${ed.graduationDate}" is not intact in the extracted .${format}.` });
      }
    }
  });
  const n = ctx.resume.workExperience.length + ctx.resume.education.filter((e) => e.graduationDate).length;
  return finish("date_parsability", findings, `${n} dated entr${n === 1 ? "y is" : "ies are"} confirmed, MM/YYYY (or Present), and intact in both files.`);
}

// ---------------------------------------------------------------------------------------------
// 5. DOCX XML hygiene
// ---------------------------------------------------------------------------------------------

const FORBIDDEN_XML: Array<[RegExp, string]> = [
  [/<w:tbl[\s>/]/, "a table (<w:tbl>)"],
  [/<w:txbxContent\b/, "a text box (<w:txbxContent>)"],
  [/<v:textbox\b/, "a legacy text box (<v:textbox>)"],
  [/<w:drawing\b/, "a drawing / image (<w:drawing>)"],
  [/<w:pict\b/, "a legacy picture/shape (<w:pict>)"],
  [/<mc:AlternateContent\b/, "alternate content (shapes)"],
  [/<w:object\b/, "an embedded object"],
  [/<w:headerReference\b/, "a header reference"],
  [/<w:footerReference\b/, "a footer reference"],
  [/<w:(?:vanish|webHidden)\b/, "hidden text"],
  [/<w:(?:fldSimple|instrText|fldChar)\b/, "a field code"],
  [/<w:hyperlink\b/, "a hyperlink wrapper"],
  [/<w:sdt\b/, "a content control (<w:sdt>)"],
  [/<w:sym\b/, "a symbol glyph"],
  [/<w:(?:ins|del)\s/, "tracked changes"],
  [/<w:(?:footnoteReference|endnoteReference|commentReference)\b/, "a footnote/endnote/comment"],
  [/<w:altChunk\b/, "an embedded alternate chunk"],
];

function checkDocxXml(ctx: AuditContext): AuditCheck {
  const findings: AuditFinding[] = [];
  const { documentXml: xml, parts, relsXml } = ctx.docx;
  const push = (message: string) => findings.push({ severity: "fail", format: "docx", message });

  if (!xml) push("word/document.xml is missing from the package.");
  for (const [re, what] of FORBIDDEN_XML) if (re.test(xml)) push(`The real .docx contains ${what}.`);
  const hf = parts.filter((p) => /^word\/(?:header|footer)\d*\.xml$/.test(p));
  if (hf.length) push(`The real .docx contains header/footer part(s): ${hf.join(", ")}. ATS parsers drop them.`);
  if (/relationships\/(?:header|footer|hyperlink|image|oleObject)\b/.test(relsXml)) push("The .docx relationships reference a header, footer, hyperlink, image or embedded object.");
  const media = parts.filter((p) => /^word\/(?:media|embeddings)\//.test(p));
  if (media.length) push(`The .docx package embeds media: ${media.join(", ")}.`);
  const cols = [...xml.matchAll(/<w:cols\b[^>]*\bw:num="(\d+)"/g)].find((m) => Number(m[1]) > 1);
  if (cols) push(`The .docx uses ${cols[1]} text columns; ATS-safe resumes are single-column.`);

  // Typography the user locked in: ATS-safe fonts, >= 10pt, 0.5-1.0in margins.
  // Only what the text can inherit: document defaults + the Heading 2 style (the package also
  // carries unused boilerplate styles such as 9pt footnote text that no paragraph references).
  const heading2 = /<w:style [^>]*w:styleId="Heading2"[\s\S]*?<\/w:style>/.exec(ctx.docx.stylesXml)?.[0] ?? "";
  const defaults = /<w:docDefaults>[\s\S]*?<\/w:docDefaults>/.exec(ctx.docx.stylesXml)?.[0] ?? "";
  const styled = xml + defaults + heading2;
  const fonts = new Set([...styled.matchAll(/w:ascii="([^"]+)"/g)].map((m) => m[1]));
  for (const f of fonts) if (!(ATS_SAFE_FONTS as readonly string[]).includes(f)) push(`Font "${f}" is not on the ATS-safe list.`);
  const sizes = [...styled.matchAll(/<w:sz w:val="(\d+)"/g)].map((m) => Number(m[1]));
  if (sizes.length && Math.min(...sizes) < 20) push(`Text smaller than 10pt found (${Math.min(...sizes) / 2}pt).`);
  const mar = /<w:pgMar\b([^>]*)>/.exec(xml)?.[1] ?? "";
  for (const side of ["top", "right", "bottom", "left"]) {
    const v = Number(new RegExp(`w:${side}="(\\d+)"`).exec(mar)?.[1]);
    if (!Number.isFinite(v) || v < 720 || v > 1440) push(`The ${side} page margin is outside 0.5–1.0 inch.`);
  }
  const tabs = (xml.match(/<w:tab\/>/g) ?? []).length;
  if (!findings.length && tabs === 0 && ctx.resume.workExperience.length) {
    findings.push({ severity: "warn", format: "docx", message: "No native right-tab stops found for role dates." });
  }
  return finish("docx_xml_hygiene", findings, `Zero tables, zero text boxes, zero header/footer parts in the real .docx package (${parts.length} parts inspected; ${tabs} native right-tab stops for dates).`);
}

// ---------------------------------------------------------------------------------------------
// 6. PDF encoding & selectable text
// ---------------------------------------------------------------------------------------------

function checkPdf(ctx: AuditContext): AuditCheck {
  const findings: AuditFinding[] = [];
  const expected = compact(ctx.pdfClean(ctx.blocks.map((b) => ("text" in b ? b.text : `${b.left} ${b.right}`)).join(" ")));
  const got = compact(ctx.pdf.text).length;
  if (ctx.pdf.pages < 1 || got === 0) {
    findings.push({ severity: "fail", format: "pdf", message: "The .pdf has no selectable text layer." });
  } else if (got < expected.length * 0.9) {
    findings.push({ severity: "fail", format: "pdf", message: `Only ${got} of ~${expected.length} expected characters were extractable from the .pdf text layer.` });
  }
  if (ctx.pdf.hasImageXObjects) findings.push({ severity: "fail", format: "pdf", message: "The .pdf contains embedded images; ATS parsers cannot read text inside images." });
  if (ctx.pdf.hasAnnotations) findings.push({ severity: "warn", format: "pdf", message: "The .pdf contains annotations/links that some parsers read as hidden text." });
  if (ctx.pdf.pages > 2) findings.push({ severity: "warn", format: "pdf", message: `The .pdf runs ${ctx.pdf.pages} pages; most ATS-targeted resumes stay within 2.` });

  if (ctx.pdfSubstitutions.length > 0) {
    const chars = ctx.pdfSubstitutions.map((c) => `"${c}"`).join(", ");
    const c = ctx.resume.contact;
    const inIdentity = ctx.pdfSubstitutions.some((ch) => [c.fullName, c.email, c.phone, c.cityState, c.linkedinUrl, c.portfolioUrl].some((v) => v.includes(ch)));
    findings.push({
      severity: inIdentity ? "fail" : "warn",
      format: "pdf",
      fix: inIdentity ? { tab: "profile", field: "contact.fullName" } : undefined,
      message: `${ctx.pdfSubstitutions.length} character(s) (${chars}; ${ctx.pdfSubstitutionOccurrences} occurrence(s)) are outside the PDF's standard-font WinAnsi set and print as "?". Download the .docx instead — it keeps every character.`,
    });
  }
  return finish("pdf_encoding", findings, `Selectable text layer present (${ctx.pdf.pages} page(s), ${got} characters), zero WinAnsi "?" substitutions, no images.`);
}

// ---------------------------------------------------------------------------------------------
// 7. Target keyword coverage & anti-stuffing
// ---------------------------------------------------------------------------------------------

export const TIER1_PASS_PCT = 60;

function checkKeywords(ctx: AuditContext): AuditCheck {
  const k = ctx.keywords;
  if (!k.present || !ctx.target) {
    return finish("keyword_coverage", [], "No target job analyzed yet — run the Tab 2 analyzer to add keyword coverage. This check is excluded from the score.", true);
  }
  const findings: AuditFinding[] = [];
  const fix: FixTarget = { tab: "target", field: "targetProfile.keywords" };
  const t1 = k.tiers.find((t) => t.tier === 1)!;
  if (t1.total > 0 && t1.coveragePct < TIER1_PASS_PCT) {
    const gaps = k.missing.filter((m) => m.tier === 1).slice(0, 8).map((m) => (m.acronym ? `${m.term} (${m.acronym})` : m.term));
    findings.push({
      severity: "warn", format: "both", fix,
      message: `Tier 1 coverage is ${t1.coveragePct}% (${t1.matched + t1.partial}/${t1.total}). Missing: ${gaps.join(", ")}. These are skill gaps, not terms to paste in — add one only if it is true and you can back it with a verified win.`,
    });
  }
  for (const s of k.stuffed) {
    findings.push({ severity: "warn", format: "both", fix: { tab: "profile", field: "workExperience" }, message: `"${s.form}" appears ${s.count} times (more than ${STUFFING_THRESHOLD}). Repeating one keyword reads as stuffing — keep each occurrence tied to a distinct, verified outcome.` });
  }
  const partial = k.matched.filter((m) => m.tier === 1 && m.state === "partial");
  for (const p of partial.slice(0, 6)) {
    findings.push({ severity: "info", format: "both", fix, message: `"${p.term}${p.acronym ? ` / ${p.acronym}` : ""}": only one form of the full-term + acronym pair appears. Spell out both only where it is natural and true.` });
  }
  return finish("keyword_coverage", findings, `Tier 1 coverage ${t1.coveragePct}%, no keyword repeated more than 5 times. Job-description terms are context, never evidence.`);
}

// ---------------------------------------------------------------------------------------------
// 8. Export integrity & masking safety
// ---------------------------------------------------------------------------------------------

const UI_METADATA = /interviewStarNotes|rawText|verifiedMetrics|confirmedWin|datesConfirmed|sourceVersionHash|profileSource|activeStakeholders|includePerformanceSnapshot|CROSS_STAKEHOLDER|\[object Object\]|\bundefined\b|\bNaN\b|STAR-SECRET|Mask Raw Dollar Quotas|Outcome Front-Loaded|Qualitative CAR|Jump to Fix|Run Real-File ATS Audit|Readiness Score|What the ATS Actually Sees|Fictional demo/;

function checkIntegrity(ctx: AuditContext): AuditCheck {
  const findings: AuditFinding[] = [];

  for (const format of ["docx", "pdf"] as const) {
    const extract = format === "docx" ? ctx.docx : ctx.pdf;
    const name = ctx.filenames[format];
    if (extract.bytes >= MAX_EXPORT_BYTES) findings.push({ severity: "fail", format, message: `The .${format} is ${(extract.bytes / 1024 / 1024).toFixed(2)} MB; keep resumes under 2 MB.` });
    if (!CLEAN_FILENAME_RE.test(name)) findings.push({ severity: "fail", format, message: `File name "${name}" is not a clean FirstName-LastName-TargetRole-Resume name.` });
    else if (/^Resume\./.test(name) || !name.includes("-")) findings.push({ severity: "warn", format, fix: { tab: "profile", field: "contact.fullName" }, message: `File name "${name}" carries no candidate name.` });

    const text = format === "docx" ? ctx.docx.text : ctx.pdf.text;
    const meta = UI_METADATA.exec(text);
    if (meta) findings.push({ severity: "fail", format, message: `Interface or internal metadata ("${meta[0]}") leaked into the extracted .${format} text.` });
    for (const ph of findUnresolvedPlaceholders(text)) findings.push({ severity: "fail", format, message: `Unresolved scaffold ${ph} found in the extracted .${format} text.` });
    const lines = format === "docx" ? ctx.docx.lines : [squash(ctx.pdf.text)];
    for (const line of lines) {
      const star = findStarNarrative(line);
      if (star) {
        findings.push({ severity: "fail", format, message: `STAR-style narrative ("${star}") found in the extracted .${format} text.` });
        break;
      }
    }
    const flat = compact(text);
    const leaked = ctx.privateStrings.find((s) => compact(s).length >= 12 && flat.includes(compact(s)));
    if (leaked) findings.push({ severity: "fail", format, message: `Private interview-note or draft text ("${squash(leaked).slice(0, 40)}…") appears in the .${format}.` });
  }
  if (ctx.privateFieldsDiscarded > 0) {
    findings.push({ severity: "warn", format: "both", message: `The audit request carried ${ctx.privateFieldsDiscarded} private field(s) (interview notes or drafts). They were discarded and never rendered — the browser should strip them before sending.` });
  }
  if (isDemoProfile(ctx.resume)) findings.push({ severity: "fail", format: "both", message: "Demo data reached the export." });

  if (ctx.masked) findings.push(...maskLeakFindings(ctx));
  return finish("export_integrity", findings, `Both files under 2 MB, clean file names, no UI metadata, scaffolds, STAR notes${ctx.masked ? ", and zero leaked dollar figures with masking on" : ""}.`);
}


// ---------------------------------------------------------------------------------------------
// Masking safety on the extracted text
// ---------------------------------------------------------------------------------------------

const reEsc = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** First match of `needle` at/after `from`, ignoring whitespace differences. Positions are in `flow`. */
function findLoose(flow: string, needle: string, from: number): { start: number; end: number } | null {
  const chars = [...needle.normalize("NFC").replace(/\s+/gu, "")];
  if (!chars.length) return null;
  const re = new RegExp(chars.map(reEsc).join("\\s*"), "gu");
  re.lastIndex = from;
  const m = re.exec(flow);
  return m ? { start: m.index, end: m.index + m[0].length } : null;
}

/**
 * Mirrors the export preflight on the REAL extracted text of both files. With masking active:
 *  - masked roles' headers/bullets and all document-level text (headline, summary, skills, …) are
 *    scanned strictly (fail-closed);
 *  - identity/place text (name, contact, role + company + location lines, education) only for
 *    unambiguous money, because names and addresses can legitimately contain digits ("3M");
 *  - the headers and bullets of roles the user did NOT mask are exempt (masking is per role).
 * Regions are located from the expected block order, so text that differs from what the masked
 * exporter should have produced (e.g. unmasked bytes) stays in the strictly scanned remainder.
 */
function maskLeakFindings(ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const items = itemsFromBlocks(ctx.resume, ctx.blocks);
  const maskedRole = new Map(ctx.resume.workExperience.map((e) => [e.id, e.scopeHeader.confidentialityMode]));
  const bands = ctx.resume.workExperience.flatMap((e) => {
    const b = roleCustomAcvBand(e.scopeHeader, roleTrackFor(ctx.resume, e));
    return b ? [b] : [];
  });
  const stripAll = (t: string) => bands.reduce((acc, b) => stripDealSizeBands(acc, b), stripDealSizeBands(t, null));

  for (const format of ["docx", "pdf"] as const) {
    const lines = (format === "docx" ? ctx.docx : ctx.pdf).lines;
    const flow = lines.join(" ");
    const spans: Array<{ start: number; end: number; basic: boolean }> = [];
    let cursor = 0;
    for (const it of items) {
      const hit = findLoose(flow, format === "pdf" ? ctx.pdfClean(it.text) : it.text, cursor);
      if (!hit) continue;
      cursor = hit.end;
      const exempt = (it.kind === "scope" || it.kind === "bullet") && it.roleId !== undefined && maskedRole.get(it.roleId) === false;
      const basic = it.kind === "name" || it.kind === "contact" || it.kind === "role" || it.kind === "entry";
      if (exempt || it.kind === "date") spans.push({ ...hit, basic: false });
      else if (basic) spans.push({ ...hit, basic: true });
    }
    const mask = (s: number, e: number, text: string) => text.slice(0, s) + " ".repeat(e - s) + text.slice(e);
    let remainder = flow;
    for (const sp of spans) remainder = mask(sp.start, sp.end, remainder);
    const seen = new Set<string>();
    const report = (fig: string, where: string) => {
      const key = `${where}|${fig}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ severity: "fail", format, fix: { tab: "profile", field: "workExperience" }, message: `Masking is active, but "${fig}" is visible in the extracted .${format} text (${where}).` });
    };
    for (const fig of findRawDollarFigures(stripAll(remainder))) report(fig, "masked role or document text");
    for (const sp of spans) {
      if (!sp.basic) continue;
      for (const fig of findMoneyFigures(stripAll(flow.slice(sp.start, sp.end)))) report(fig, "name, contact or role line");
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

export function runChecks(ctx: AuditContext): AuditCheck[] {
  return [
    checkContact(ctx),
    checkOrder(ctx),
    checkHeaders(ctx),
    checkDates(ctx),
    checkDocxXml(ctx),
    checkPdf(ctx),
    checkKeywords(ctx),
    checkIntegrity(ctx),
  ];
}

export function scoreChecks(checks: AuditCheck[]): AuditScore {
  const applicable = checks.filter((c) => c.status !== "na");
  const possible = applicable.reduce((n, c) => n + c.weight, 0);
  const earned = applicable.reduce((n, c) => n + c.earned, 0);
  return {
    value: possible === 0 ? 0 : Math.round((earned / possible) * 100),
    earned,
    possible,
    breakdown: checks.map((c) => ({ id: c.id, title: c.title, status: c.status, weight: c.weight, earned: c.earned })),
  };
}
