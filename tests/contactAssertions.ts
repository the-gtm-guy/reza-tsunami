/** Assertions independent of the renderer's contactLine/buildResumeBlocks. Call them
 * on actual download bytes. These fixtures contain synthetic, published-on-resume
 * fields; private STAR/draft/evidence data has its own negative checks. */
import assert from "node:assert/strict";
import JSZip from "jszip";
import mammoth from "mammoth";
import { PDFDocument } from "pdf-lib";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import type { ResumeData } from "../src/lib/schema/resumeSchema.ts";

const compact = (s: string) => s.replace(/\s+/gu, " ").trim();
const xmlText = (s: string) =>
  [...s.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
    .map((m) =>
      m[1]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&"),
    )
    .join("");
export async function assertContactDownload(
  kind: "docx" | "pdf",
  bytes: Uint8Array,
  contact: ResumeData["contact"],
  headline: string,
) {
  const channels = [
    contact.email,
    contact.phone,
    contact.cityState,
    contact.linkedinUrl,
    contact.portfolioUrl,
  ].filter(Boolean);
  const line = channels.join(" | ");
  const first = [contact.fullName, line, headline].filter(Boolean);
  let extracted: string;
  if (kind === "docx") {
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("word/document.xml")!.async("string");
    // The name and contact must be the first two *direct* children of w:body.
    const paras = xml.match(
      /<w:body>\s*(<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>)\s*(<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>)/,
    );
    assert.ok(paras, "expected two top-level body paragraphs");
    assert.equal(xmlText(paras[1]), contact.fullName);
    assert.equal(
      xmlText(paras[2]),
      line,
      "all contact channels in ordinary visible text runs",
    );
    assert.doesNotMatch(
      xml,
      /<(?:w:(?:tbl|txbxContent|drawing|pict|headerReference|footerReference)\b|v:textbox\b)/,
    );
    assert.doesNotMatch(
      paras[2],
      /<w:(?:hyperlink|instrText|fldSimple|vanish|webHidden|object|sym)\b/,
    );
    assert.ok(
      !Object.keys(zip.files).some((k) =>
        /^word\/(?:header|footer)\d*\.xml$/.test(k),
      ),
    );
    const rels = await zip
      .file("word/_rels/document.xml.rels")
      ?.async("string");
    assert.doesNotMatch(
      rels ?? "",
      /relationships\/hyperlink\b/,
      "URLs must not exist as hidden link targets",
    );
    extracted = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) }))
      .value;
  } else {
    const pdf = await PDFDocument.load(bytes);
    assert.equal(
      pdf.getPages()[0].node.Annots()?.size() ?? 0,
      0,
      "no hidden link annotations on the contact page",
    );
    extracted = (await pdfParse(new Uint8Array(bytes), { max: 1 })).text;
  }
  const lines = extracted
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  assert.equal(lines[0], contact.fullName, `${kind}: first visible line`);
  assert.ok(
    compact(lines.join(" ")).startsWith(compact(first.join(" ")) + " "),
    `${kind}: name immediately followed by all supplied channels, before headline/content`,
  );
  return extracted;
}
