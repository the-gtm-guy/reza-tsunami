/**
 * Native OpenXML .docx exporter.
 *
 * ATS-safe by construction:
 *  - single linear column; NO tables, text boxes, shapes, images, headers or footers
 *  - role dates are right-aligned with a native right tab stop (never a table)
 *  - the Scope & Attainment Header is a normal body paragraph (bold labels + plain text),
 *    tight spacing.after, keepNext so it stays glued to Bullet 1, and NO borders/shading
 *  - bullets use native Word list numbering
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Tab,
  TabStopType,
  TextRun,
} from "docx";
import type { ResumeData } from "../schema/resumeSchema";
import {
  TEMPLATE_LAYOUTS,
  buildResumeBlocks,
  type Block,
} from "./resumeBlocks.ts";

const LETTER_W = 12240; // twips (8.5in)
const LETTER_H = 15840; // twips (11in)
const BULLET_REF = "ats-bullets";

/** Paragraph spacing, in twips (1pt = 20). */
export const DOCX_SPACING = {
  scopeAfter: 40, // tight: 2pt before the bullet list
  bulletAfter: 20,
  roleBefore: 120,
  headingBefore: 200,
  headingAfter: 60,
} as const;

export async function renderResumeDocx(resume: ResumeData): Promise<Buffer> {
  const { fontFamily, bodyFontSizePt, marginInches, templateId } =
    resume.templateSettings;
  const layout = TEMPLATE_LAYOUTS[templateId];
  const marginTw = Math.round(marginInches * 1440);
  const contentWidth = LETTER_W - marginTw * 2;
  const body = Math.round(bodyFontSizePt * 2); // half-points
  const font = fontFamily;

  const run = (text: string, o: { bold?: boolean; size?: number; italics?: boolean } = {}) =>
    new TextRun({
      text,
      font,
      size: o.size ?? body,
      bold: o.bold,
      italics: o.italics,
      color: "000000",
    });

  const children: Paragraph[] = [];
  const blocks: Block[] = buildResumeBlocks(resume).blocks;

  for (const block of blocks) {
    switch (block.kind) {
      case "name":
        children.push(
          new Paragraph({
            alignment:
              layout.nameAlign === "center" ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { after: 20 },
            keepNext: true,
            children: [run(block.text, { bold: true, size: Math.round(body * layout.nameScale) })],
          })
        );
        break;
      case "headline":
        children.push(
          new Paragraph({
            alignment:
              layout.nameAlign === "center" ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { after: 20 },
            keepNext: true,
            children: [run(block.text, { bold: true })],
          })
        );
        break;
      case "contact":
        children.push(
          new Paragraph({
            alignment:
              layout.nameAlign === "center" ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { after: 60 },
            children: [run(block.text)],
          })
        );
        break;
      case "heading":
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            keepNext: true,
            spacing: { before: DOCX_SPACING.headingBefore, after: DOCX_SPACING.headingAfter },
            border: layout.headingRule
              ? { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: "000000" } }
              : undefined,
            children: [run(block.text, { bold: true, size: Math.round(body * 1.1) })],
          })
        );
        break;
      case "paragraph":
      case "line":
        children.push(
          new Paragraph({ spacing: { after: 40 }, children: [run(block.text)] })
        );
        break;
      case "snapshot":
        children.push(
          new Paragraph({
            spacing: { before: 0, after: 20 },
            children: [run(`${block.label}:`, { bold: true }), run(` ${block.value}`)],
          })
        );
        break;
      case "role":
      case "entry":
        children.push(
          new Paragraph({
            keepNext: block.kind === "role",
            spacing: {
              before: block.kind === "role" ? DOCX_SPACING.roleBefore : 60,
              after: 0,
            },
            // Native right tab stop = right-aligned dates, no table.
            tabStops: [{ type: TabStopType.RIGHT, position: contentWidth }],
            children: [
              run(block.left, { bold: true }),
              ...(block.right
                ? [new TextRun({ children: [new Tab(), block.right], font, size: body, color: "000000" })]
                : []),
            ],
          })
        );
        break;
      case "scope": {
        // Scope & Attainment Header: plain body paragraph. No border, no shading, no table.
        const runs: TextRun[] = [];
        block.segments.forEach((seg, i) => {
          if (i > 0) runs.push(run(" | "));
          runs.push(run(`${seg.label}:`, { bold: true }));
          runs.push(run(` ${seg.value}`));
        });
        children.push(
          new Paragraph({
            keepNext: true,
            keepLines: true,
            spacing: { before: 0, after: DOCX_SPACING.scopeAfter },
            children: runs,
          })
        );
        break;
      }
      case "bullet":
        children.push(
          new Paragraph({
            numbering: { reference: BULLET_REF, level: 0 },
            spacing: { before: 0, after: DOCX_SPACING.bulletAfter },
            children: [run(block.text)],
          })
        );
        break;
    }
  }

  const doc = new Document({
    creator: "ATS-Proof Resume Builder",
    title: `${resume.contact.fullName} - Resume`,
    styles: {
      default: { document: { run: { font, size: body } } },
      paragraphStyles: [
        {
          id: "Heading2",
          name: "heading 2",
          basedOn: "Normal",
          next: "Normal",
          quickFormat: true,
          run: { font, size: Math.round(body * 1.1), bold: true, color: "000000" },
          paragraph: { spacing: { before: DOCX_SPACING.headingBefore, after: DOCX_SPACING.headingAfter } },
        },
      ],
    },
    numbering: {
      config: [
        {
          reference: BULLET_REF,
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "\u2022",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 360, hanging: 240 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: LETTER_W, height: LETTER_H },
            margin: { top: marginTw, bottom: marginTw, left: marginTw, right: marginTw },
          },
        },
        // Intentionally NO headers/footers: ATS parsers drop them.
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}
