/**
 * Selectable UTF-8 text-layer .pdf exporter (pdf-lib, base-14 fonts).
 *
 * ATS-safe by construction: real text (no images), one linear column, no tables/boxes,
 * no header/footer content. The Scope & Attainment Header is drawn as plain body text with
 * bold labels immediately below the role line and above Bullet 1. Every drawn run keeps its
 * literal spaces so text extractors (pdf-parse / pdf.js) join runs on one baseline cleanly.
 *
 * Font note: base-14 fonts are used so the file is small and always extractable. Arial /
 * Helvetica / Calibri / Verdana map to Helvetica; Georgia / Garamond / Times New Roman map to
 * Times. Characters outside WinAnsi are replaced with "?" and reported in `substitutions`.
 */
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from "pdf-lib";
import type { ResumeData } from "../schema/resumeSchema";
import {
  TEMPLATE_LAYOUTS,
  buildResumeBlocks,
  type Block,
} from "./resumeBlocks.ts";

const PAGE_W = 612;
const PAGE_H = 792;

type Face = "regular" | "bold";
interface Run {
  text: string;
  face: Face;
}
interface Token {
  text: string; // word + trailing whitespace
  face: Face;
  width: number; // width of the word WITHOUT trailing whitespace
  fullWidth: number;
}
interface Line {
  tokens: Token[];
}
interface Laid {
  lines: Line[];
  size: number;
  x: number;
  align: "left" | "center";
  before: number;
  after: number;
  keepNext: boolean;
  bullet?: boolean;
  rightText?: string; // right-aligned run on the LAST line (same as a Word right tab stop)
  rule?: boolean;
}

export interface PdfRenderResult {
  bytes: Uint8Array;
  /** Characters that could not be encoded and were replaced by "?". */
  substitutions: string[];
}

const FALLBACKS: Record<string, string> = {
  "\u2018": "'",
  "\u2019": "'",
  "\u201C": '"',
  "\u201D": '"',
  "\u00A0": " ",
  "\u2011": "-",
  "\u2212": "-",
  "\u2026": "...",
  // Line breaks/tabs inside a line are rendering whitespace, not unencodable text.
  "\r": " ",
  "\n": " ",
  "\t": " ",
  "\v": " ",
  "\f": " ",
  "\u2028": " ",
  "\u2029": " ",
};

function pickFonts(family: string): { regular: StandardFonts; bold: StandardFonts } {
  return ["Georgia", "Garamond", "Times New Roman"].includes(family)
    ? { regular: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold }
    : { regular: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold };
}

export async function renderResumePdf(resume: ResumeData): Promise<PdfRenderResult> {
  const { fontFamily, bodyFontSizePt, marginInches, templateId } =
    resume.templateSettings;
  const layout = TEMPLATE_LAYOUTS[templateId];
  const margin = marginInches * 72;
  const contentW = PAGE_W - margin * 2;
  const body = bodyFontSizePt;

  const pdf = await PDFDocument.create();
  pdf.setTitle(`${resume.contact.fullName} - Resume`);
  pdf.setAuthor(resume.contact.fullName);
  pdf.setCreator("ATS-Proof Resume Builder");
  pdf.setProducer("ATS-Proof Resume Builder");

  const names = pickFonts(fontFamily);
  const fonts: Record<Face, PDFFont> = {
    regular: await pdf.embedFont(names.regular),
    bold: await pdf.embedFont(names.bold),
  };
  const supported = new Set(fonts.regular.getCharacterSet());
  const supportedBold = new Set(fonts.bold.getCharacterSet());
  const substitutions = new Set<string>();

  const clean = (s: string): string => {
    let out = "";
    for (const ch of s.normalize("NFC")) {
      const cp = ch.codePointAt(0) as number;
      if (supported.has(cp) && supportedBold.has(cp)) out += ch;
      else if (FALLBACKS[ch] !== undefined) out += FALLBACKS[ch];
      else {
        substitutions.add(ch);
        out += "?";
      }
    }
    return out;
  };

  // Measure glyph-by-glyph. pdf-lib's widthOfTextAtSize() subtracts kerning pairs, but drawText()
  // emits a plain Tj (no kerning), so whole-string widths come out narrower than what is drawn
  // and squeeze the gap before the next run (e.g. "| Attainment:"). Per-glyph widths match.
  const glyphW: Record<Face, Map<string, number>> = { regular: new Map(), bold: new Map() };
  const width = (t: string, face: Face, size: number) => {
    let w = 0;
    for (const ch of t) {
      let g = glyphW[face].get(ch);
      if (g === undefined) {
        g = fonts[face].widthOfTextAtSize(ch, 1000);
        glyphW[face].set(ch, g);
      }
      w += g;
    }
    return (w * size) / 1000;
  };

  /** Word-wrap runs into lines. Tokens keep trailing whitespace so extraction has real spaces. */
  const wrap = (runs: Run[], size: number, maxW: number, firstMaxW = maxW): Line[] => {
    const tokens: Token[] = [];
    for (const r of runs) {
      for (const m of clean(r.text).matchAll(/\S+\s*|\s+/g)) {
        const text = m[0];
        const word = text.replace(/\s+$/, "");
        tokens.push({
          text,
          face: r.face,
          width: width(word, r.face, size),
          fullWidth: width(text, r.face, size),
        });
      }
    }
    const lines: Line[] = [];
    let cur: Token[] = [];
    let used = 0;
    let limit = firstMaxW;
    for (const t of tokens) {
      const isSpaceOnly = t.text.trim() === "";
      if (cur.length === 0 && isSpaceOnly) continue; // no leading whitespace on a line
      if (cur.length > 0 && used + t.width > limit + 0.01) {
        lines.push({ tokens: cur });
        cur = [];
        used = 0;
        limit = maxW;
        if (isSpaceOnly) continue;
      }
      cur.push(t);
      used += t.fullWidth;
    }
    if (cur.length) lines.push({ tokens: cur });
    return lines;
  };

  const R = (text: string, face: Face = "regular"): Run => ({ text, face });

  // ---- lay out every block ------------------------------------------------
  const laid: Laid[] = [];
  const blocks: Block[] = buildResumeBlocks(resume).blocks;
  const bulletIndent = 14;
  const center = layout.nameAlign === "center";

  for (const b of blocks) {
    switch (b.kind) {
      case "name": {
        const size = body * layout.nameScale;
        laid.push({
          lines: wrap([R(b.text, "bold")], size, contentW),
          size, x: margin, align: center ? "center" : "left",
          before: 0, after: 2, keepNext: true,
        });
        break;
      }
      case "headline":
        laid.push({
          lines: wrap([R(b.text, "bold")], body, contentW),
          size: body, x: margin, align: center ? "center" : "left",
          before: 0, after: 2, keepNext: true,
        });
        break;
      case "contact":
        laid.push({
          lines: wrap([R(b.text)], body, contentW),
          size: body, x: margin, align: center ? "center" : "left",
          before: 0, after: 3, keepNext: false,
        });
        break;
      case "heading":
        laid.push({
          lines: wrap([R(b.text, "bold")], body * 1.1, contentW),
          size: body * 1.1, x: margin, align: "left",
          before: 10, after: 4, keepNext: true, rule: layout.headingRule,
        });
        break;
      case "paragraph":
      case "line":
        laid.push({
          lines: wrap([R(b.text)], body, contentW),
          size: body, x: margin, align: "left", before: 0, after: 2, keepNext: false,
        });
        break;
      case "role":
      case "entry": {
        const rightW = b.right ? width(clean(b.right), "regular", body) : 0;
        const lines = wrap([R(b.left, "bold")], body, contentW);
        const last = lines[lines.length - 1];
        const lastW = last ? last.tokens.reduce((n, t, i) => n + (i === last.tokens.length - 1 ? t.width : t.fullWidth), 0) : 0;
        // If the date cannot share the final line, give it its own (right-aligned) line so the
        // role block never ends in an orphaned fragment like "CA".
        if (b.right && lastW + 12 + rightW > contentW) lines.push({ tokens: [] });
        laid.push({
          lines,
          size: body, x: margin, align: "left",
          before: b.kind === "role" ? 6 : 3, after: 0,
          keepNext: b.kind === "role", rightText: b.right,
        });
        break;
      }
      case "scope": {
        // Plain body text, bold labels, separated by " | ". No box, no shading.
        const runs: Run[] = [];
        b.segments.forEach((seg, i) => {
          if (i > 0) runs.push(R(" | "));
          runs.push(R(`${seg.label}:`, "bold"));
          runs.push(R(` ${seg.value}`));
        });
        laid.push({
          lines: wrap(runs, body, contentW),
          size: body, x: margin, align: "left",
          before: 0, after: 2, keepNext: true,
        });
        break;
      }
      case "bullet":
        laid.push({
          lines: wrap([R(b.text)], body, contentW - bulletIndent),
          size: body, x: margin + bulletIndent, align: "left",
          before: 0, after: 1, keepNext: false, bullet: true,
        });
        break;
    }
  }

  // ---- paginate + draw ----------------------------------------------------
  const lineH = (size: number) => size * 1.2;
  const heightOf = (l: Laid) =>
    l.before + l.lines.length * lineH(l.size) + l.after;

  let page: PDFPage = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - margin;
  const bottom = margin;

  const drawLine = (line: Line, l: Laid, baseline: number, first: boolean, lastLine: boolean) => {
    const total = line.tokens.reduce((n, t, i) => {
      const last = i === line.tokens.length - 1;
      return n + (last ? t.width : t.fullWidth);
    }, 0);
    let x = l.x;
    if (l.align === "center") x = margin + (contentW - total) / 2;

    // merge consecutive tokens of the same face into one drawn run (keeps spaces)
    const groups: { face: Face; text: string }[] = [];
    line.tokens.forEach((t, i) => {
      const last = i === line.tokens.length - 1;
      const text = last ? t.text.replace(/\s+$/, "") : t.text;
      const g = groups[groups.length - 1];
      if (g && g.face === t.face) g.text += text;
      else groups.push({ face: t.face, text });
    });

    if (l.bullet && first) {
      page.drawText("\u2022 ", {
        x: l.x - bulletIndent, y: baseline, size: l.size,
        font: fonts.regular, color: rgb(0, 0, 0),
      });
    }
    for (const g of groups) {
      if (!g.text) continue;
      page.drawText(g.text, {
        x, y: baseline, size: l.size, font: fonts[g.face], color: rgb(0, 0, 0),
      });
      x += width(g.text, g.face, l.size);
    }
    if (l.rightText && lastLine) {
      // Leading space glyph (invisible; digits stay flush right) so text extractors that join
      // same-baseline runs read "Remote, CA 03/2023 – Present", never "CA03/2023".
      const t = clean(` ${l.rightText}`);
      const tw = width(t, "regular", l.size);
      page.drawText(t, {
        x: margin + contentW - tw, y: baseline, size: l.size,
        font: fonts.regular, color: rgb(0, 0, 0),
      });
    }
  };

  for (let i = 0; i < laid.length; i++) {
    // keep-with-next chunk: consecutive keepNext blocks + the block that follows them
    let j = i;
    let need = 0;
    while (j < laid.length) {
      need += heightOf(laid[j]);
      if (!laid[j].keepNext) break;
      j++;
    }
    const isPageTop = Math.abs(y - (PAGE_H - margin)) < 0.01;
    if (!isPageTop && y - need < bottom) {
      page = pdf.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - margin;
    }

    const l = laid[i];
    const isTop = Math.abs(y - (PAGE_H - margin)) < 0.01;
    y -= isTop ? 0 : l.before;
    for (let k = 0; k < l.lines.length; k++) {
      if (y - lineH(l.size) < bottom && k > 0) {
        page = pdf.addPage([PAGE_W, PAGE_H]);
        y = PAGE_H - margin;
      }
      const baseline = y - l.size; // top-down cursor
      drawLine(l.lines[k], l, baseline, k === 0, k === l.lines.length - 1);
      y -= lineH(l.size);
    }
    if (l.rule) {
      page.drawLine({
        start: { x: margin, y: y + 1 }, end: { x: margin + contentW, y: y + 1 },
        thickness: 0.6, color: rgb(0, 0, 0),
      });
    }
    y -= l.after;
  }

  // Classic xref table (no object streams): the most conservative structure for legacy
  // ATS PDF parsers. Content streams stay Flate-compressed (standard, universally supported).
  return {
    bytes: await pdf.save({ useObjectStreams: false }),
    substitutions: [...substitutions],
  };
}
