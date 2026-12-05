import mammoth from "mammoth";
import JSZip from "jszip";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { spawnSync } from "node:child_process";

import type { ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { buildResumeBlocks, type Block } from "../src/lib/export/resumeBlocks.ts";
import { handleExport } from "../src/lib/export/handlers.ts";
import type { ExportRequestBody } from "../src/lib/export/prepare.ts";
import {
  asUserProfile,
  makeSampleResume,
  withMaskSafeCurrentRoleBullets,
} from "../src/lib/sample/sampleResume.ts";

export const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** The fixture as a real user profile (see asUserProfile). */
export const userSample = () => asUserProfile(makeSampleResume());
export const maskSafeSample = () => withMaskSafeCurrentRoleBullets(userSample());

/** Real request -> response round trip through the shared route handler. */
export async function postExport(
  kind: "docx" | "pdf",
  body: ExportRequestBody | unknown
): Promise<Response> {
  return handleExport(
    kind,
    new Request(`http://localhost/api/export-${kind}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

export const bytesOf = async (res: Response) => new Uint8Array(await res.arrayBuffer());

/** pdf-parse 1.1.1 / pdf.js 1.10 ignore Buffer byteOffset: always hand it a standalone copy. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  return (await pdfParse(new Uint8Array(bytes))).text;
}

export async function docxText(bytes: Uint8Array): Promise<string> {
  return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
}

export function popplerText(bytes: Uint8Array): string | null {
  if (spawnSync("pdftotext", ["-v"]).error) return null;
  return spawnSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(bytes) }).stdout.toString();
}

export async function docxParts(bytes: Uint8Array): Promise<{ names: string[]; xml: string }> {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files);
  const xml = await zip.file("word/document.xml")!.async("string");
  return { names, xml };
}

/** Texts that must appear, in this order, in any faithful rendering of the block model. */
export function expectedSequence(blocks: Block[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case "role":
      case "entry":
        out.push(b.left);
        if (b.right) out.push(b.right);
        break;
      default:
        out.push(b.text);
    }
  }
  return out.map(norm).filter(Boolean);
}

/** Asserts every block text occurs in order in the extracted text; returns the first miss. */
export function firstMissingInOrder(extracted: string, expected: string[]): string | null {
  const hay = norm(extracted);
  let pos = 0;
  for (const piece of expected) {
    const at = hay.indexOf(piece, pos);
    if (at < 0) return piece;
    pos = at + piece.length;
  }
  return null;
}

export { buildResumeBlocks };
export type { ResumeData };
