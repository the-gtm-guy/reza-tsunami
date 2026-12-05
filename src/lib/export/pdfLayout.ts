/** The PDF renderer and rhythm audit must use the same letter page, hanging indent,
 * base-14 faces, character substitutions, unkerned glyph metrics and wrap algorithm. */
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import type { ResumeData } from "../schema/resumeSchema.ts";
import { oneLine } from "./resumeBlocks.ts";

type Settings = ResumeData["templateSettings"];
export const PAGE_W = 612;
export const BULLET_INDENT = 14;
export function pdfGeometry(settings: Settings) {
  const margin = settings.marginInches * 72;
  return { margin, contentW: PAGE_W - 2 * margin };
}

export type Face = "regular" | "bold";
export interface Run {
  text: string;
  face: Face;
}
interface Token {
  text: string; // word + trailing whitespace
  face: Face;
  width: number; // width of the word WITHOUT trailing whitespace
  fullWidth: number;
}
export interface Line {
  tokens: Token[];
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

export async function createPdfTextLayout(pdf: PDFDocument, fontFamily: string, onSubstitution?: (ch: string) => void) {
  const names = pickFonts(fontFamily);
  const fonts: Record<Face, PDFFont> = {
    regular: await pdf.embedFont(names.regular),
    bold: await pdf.embedFont(names.bold),
  };
  const supported = new Set(fonts.regular.getCharacterSet());
  const supportedBold = new Set(fonts.bold.getCharacterSet());

  const clean = (s: string): string => {
    let out = "";
    for (const ch of s.normalize("NFC")) {
      const cp = ch.codePointAt(0) as number;
      if (supported.has(cp) && supportedBold.has(cp)) out += ch;
      else if (FALLBACKS[ch] !== undefined) out += FALLBACKS[ch];
      else {
        onSubstitution?.(ch);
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

  function wrapBullet(text: string, settings: Settings) {
    const maxW = pdfGeometry(settings).contentW - BULLET_INDENT;
    const lines = wrap([{ text: oneLine(text), face: "regular" }], settings.bodyFontSizePt, maxW);
    // A single unbreakable word occupies ONE line in the renderer even when it overflows.
    const overwide = lines.some(line => line.tokens.some(token => token.width > maxW + 0.01));
    return { lines, overwide };
  }
  return { fonts, clean, width, wrap, wrapBullet };
}

// Only base-14 glyph widths are cached (two families). Never cache resume strings or reports.
const metrics = new Map<StandardFonts, Promise<Awaited<ReturnType<typeof createPdfTextLayout>>>>();
export async function measurePdfBullet(text: string, settings: Settings) {
  const key = pickFonts(settings.fontFamily).regular;
  let layout = metrics.get(key);
  if (!layout) {
    layout = PDFDocument.create().then(pdf => createPdfTextLayout(pdf, settings.fontFamily));
    metrics.set(key, layout);
  }
  const { lines, overwide } = (await layout).wrapBullet(text, settings);
  return { lines: lines.length, overwide };
}
