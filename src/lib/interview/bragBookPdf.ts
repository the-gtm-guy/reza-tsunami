/**
 * Optional clean .pdf of the PRIVATE brag book. In memory only (pdf-lib). Reuses the resume
 * PDF text layout (base-14 Helvetica, per-glyph widths — pdf-lib's widthOfTextAtSize subtracts
 * kerning but drawText does not — and the same wrap algorithm). Characters outside WinAnsi are
 * reported in `substitutions`; the route refuses to return a PDF that would print "?" unless the
 * caller accepts it (the .md keeps every character).
 */
import { PDFDocument, rgb } from "pdf-lib";
import { createPdfTextLayout, type Face } from "../export/pdfLayout.ts";
import { BRAG_BOOK_TITLE, type StarPrepOk } from "./types.ts";
import { timingLabel } from "./bragBook.ts";

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 54;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const BANNER = "PRIVATE - DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN";

export interface BragBookPdfInput {
  fullName: string;
  generatedOn: string;
  result: Pick<StarPrepOk, "cards" | "scorecard" | "verifiedWins" | "honestGaps" | "target">;
}

export async function renderBragBookPdf(input: BragBookPdfInput): Promise<{ bytes: Uint8Array; substitutions: string[] }> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Private Interview Brag Book");
  pdf.setSubject(BRAG_BOOK_TITLE);
  pdf.setProducer("reza-tsunami");
  pdf.setCreator("reza-tsunami");
  const subs = new Set<string>();
  const layout = await createPdfTextLayout(pdf, "Helvetica", (ch) => subs.add(ch));

  let page = pdf.addPage([PAGE_W, PAGE_H]);
  let y = 0;
  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    startPage();
  };
  const startPage = () => {
    y = PAGE_H - MARGIN + 18;
    page.drawText(layout.clean(BANNER), { x: MARGIN, y, size: 7.5, font: layout.fonts.bold, color: rgb(0.6, 0.1, 0.1) });
    y -= 20;
  };
  startPage();

  const para = (text: string, opts: { size?: number; face?: Face; indent?: number; gap?: number; color?: [number, number, number] } = {}) => {
    const size = opts.size ?? 9.5;
    const face = opts.face ?? "regular";
    const indent = opts.indent ?? 0;
    const lead = size * 1.32;
    for (const line of layout.wrap([{ text, face }], size, CONTENT_W - indent)) {
      if (y - lead < MARGIN) newPage();
      y -= lead;
      let x = MARGIN + indent;
      for (const t of line.tokens) {
        page.drawText(t.text, { x, y, size, font: layout.fonts[t.face], color: opts.color ? rgb(...opts.color) : rgb(0, 0, 0) });
        x += t.fullWidth;
      }
    }
    y -= opts.gap ?? 4;
  };
  const heading = (t: string, size = 12) => {
    if (y - size * 3 < MARGIN) newPage();
    y -= 6;
    para(t, { size, face: "bold", gap: 4 });
  };

  const { result } = input;
  para(BRAG_BOOK_TITLE, { size: 13, face: "bold", gap: 6 });
  para(
    `Private prep material for ${input.fullName.trim() || "the candidate"}. It contains UNMASKED internal figures and private STAR stories. Do not upload it to an ATS, attach it to an application, or paste it into LinkedIn.`,
    { size: 9, color: [0.5, 0.1, 0.1], gap: 4 },
  );
  const meta = [`Generated: ${input.generatedOn}`];
  if (result.target && (result.target.jobTitle || result.target.companyName)) meta.push(`Target: ${[result.target.jobTitle, result.target.companyName].filter(Boolean).join(" at ")}`);
  para(meta.join(" · "), { size: 9, gap: 8 });

  heading("1. Scorecard (unmasked, multi-year)");
  if (!result.scorecard.length) para("No scorecard figures entered yet (Tab 1).");
  let lastRole = "";
  for (const r of result.scorecard) {
    if (r.roleId !== lastRole) {
      para(`${r.role} @ ${r.company} (${r.dates})`, { face: "bold", gap: 1 });
      lastRole = r.roleId;
    }
    para(`${r.metric}${r.period ? ` (${r.period})` : ""}: ${r.value}`, { indent: 12, gap: 1 });
  }

  heading("2. Verified win list (exact resume lines)");
  if (!result.verifiedWins.length) para("No finished XYZ/CAR resume lines yet.");
  result.verifiedWins.forEach((w, i) => para(`${i + 1}. [${w.framework}] ${w.text} - ${w.role} @ ${w.company}, ${w.dates}`, { gap: 2 }));

  heading("3. 60-90 second STAR scripts");
  result.cards.forEach((c, i) => {
    heading(`${i + 1}. ${c.question.text}`, 10.5);
    para(`Resume line (${c.resumeHeadline.framework}): ${c.resumeHeadline.text}`, { face: "bold", gap: 1 });
    para(`${c.roleTitle} @ ${c.company} (${c.dates})`, { size: 8.5, gap: 1 });
    if (c.scorecardLine) para(`Scorecard (private): ${c.scorecardLine}`, { size: 8.5, gap: 1 });
    if (c.question.targetAngle) para(`Target angle: ${c.question.targetAngle}`, { size: 8.5, gap: 1 });
    para(`Timing: ${timingLabel(c)}`, { size: 8.5, gap: 3 });
    for (const s of c.sections) {
      const label = s.part.charAt(0).toUpperCase() + s.part.slice(1);
      para(`${label} (${s.pct}%): ${s.text}`, { gap: 3 });
    }
    if (c.followUp) para(`If they ask what you learned: ${c.followUp}`, { size: 9, gap: 3 });
  });

  heading("4. Honest gaps to prepare for");
  if (result.honestGaps.length) {
    para("The target posting asks for these and your resume shows no evidence of them. Prepare a truthful answer - never claim them.", { size: 9 });
    for (const g of result.honestGaps) para(`- ${g}`, { indent: 8, gap: 1 });
  } else {
    para(result.target ? "None found against the analyzed target." : "Analyze a target in Tab 2 to see gaps.");
  }

  const bytes = await pdf.save({ useObjectStreams: false });
  return { bytes, substitutions: [...subs] };
}
