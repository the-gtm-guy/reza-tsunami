import mammoth from "mammoth";

export const MAX_RESUME_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB strict cap

export type SupportedResumeKind = "pdf" | "docx" | "txt";

const EXTENSION_MAP: Record<string, SupportedResumeKind> = {
  ".pdf": "pdf",
  ".docx": "docx",
  ".txt": "txt",
};

const ALLOWED_MIMES: Record<SupportedResumeKind, readonly string[]> = {
  pdf: ["application/pdf", "application/x-pdf", "application/octet-stream", ""],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/zip",
    "application/octet-stream",
    "",
  ],
  txt: ["text/plain", "application/octet-stream", ""],
};

export interface FileValidationResult {
  ok: true;
  kind: SupportedResumeKind;
}

export interface FileValidationError {
  ok: false;
  status: 400 | 413 | 415;
  code: "FILE_EMPTY" | "FILE_TOO_LARGE" | "UNSUPPORTED_FILE_TYPE" | "INVALID_FILE_SIGNATURE";
  message: string;
}

function getExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot) : "";
}

function hasPdfSignature(bytes: Uint8Array): boolean {
  // PDF header "%PDF-" may appear within the first 1024 bytes per PDF spec.
  const limit = Math.min(bytes.length, 1024);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, limit));
  return head.includes("%PDF-");
}

function hasZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function looksLikeBinary(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0x00) return true;
  }
  return false;
}

/**
 * Validates file extension, MIME type, 5 MB cap, non-empty payload, and magic bytes.
 * Never logs filenames or content.
 */
export function validateResumeFile(
  meta: { name: string; type?: string; size?: number },
  bytes: Uint8Array,
): FileValidationResult | FileValidationError {
  const size = meta.size ?? bytes.byteLength;
  if (size <= 0 || bytes.byteLength === 0) {
    return {
      ok: false,
      status: 400,
      code: "FILE_EMPTY",
      message: "Uploaded file is empty. Upload a .pdf, .docx, or .txt resume.",
    };
  }
  if (size > MAX_RESUME_UPLOAD_BYTES || bytes.byteLength > MAX_RESUME_UPLOAD_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "FILE_TOO_LARGE",
      message: "Resume file exceeds the 5 MB size limit.",
    };
  }

  const ext = getExtension(meta.name);
  const kind = EXTENSION_MAP[ext];
  if (!kind) {
    return {
      ok: false,
      status: 415,
      code: "UNSUPPORTED_FILE_TYPE",
      message: "Only .pdf, .docx, and .txt resume files are supported.",
    };
  }

  const normalizedMime = (meta.type ?? "").split(";")[0].trim().toLowerCase();
  if (normalizedMime && !ALLOWED_MIMES[kind].includes(normalizedMime)) {
    return {
      ok: false,
      status: 415,
      code: "UNSUPPORTED_FILE_TYPE",
      message: "File content type does not match a supported .pdf, .docx, or .txt resume.",
    };
  }

  if (kind === "pdf" && !hasPdfSignature(bytes)) {
    return {
      ok: false,
      status: 415,
      code: "INVALID_FILE_SIGNATURE",
      message: "File does not appear to be a valid PDF document.",
    };
  }
  if (kind === "docx" && !hasZipSignature(bytes)) {
    return {
      ok: false,
      status: 415,
      code: "INVALID_FILE_SIGNATURE",
      message: "File does not appear to be a valid .docx document.",
    };
  }
  if (kind === "txt" && looksLikeBinary(bytes)) {
    return {
      ok: false,
      status: 415,
      code: "INVALID_FILE_SIGNATURE",
      message: "Text file contains binary data. Upload a plain UTF-8 .txt resume.",
    };
  }

  return { ok: true, kind };
}

type PdfParseFn = (data: Uint8Array) => Promise<{ text?: string }>;

let cachedPdfParse: PdfParseFn | null = null;

async function loadPdfParse(): Promise<PdfParseFn> {
  if (cachedPdfParse) return cachedPdfParse;
  // IMPORTANT: import pdf-parse/lib/pdf-parse.js directly (avoids pdf-parse root index test fixture read).
  const mod = (await import("pdf-parse/lib/pdf-parse.js")) as unknown;
  const candidate =
    typeof mod === "function"
      ? (mod as PdfParseFn)
      : ((mod as { default?: PdfParseFn }).default as PdfParseFn);
  cachedPdfParse = candidate;
  return cachedPdfParse;
}

/**
 * Extracts raw text strictly in memory (zero disk writes).
 * For PDF, ALWAYS passes a standalone `new Uint8Array(bytes)` — NEVER a pooled Node Buffer
 * (pdf-parse 1.1.1 / pdf.js 1.10 ignores Buffer.byteOffset).
 */
export async function extractResumeText(
  kind: SupportedResumeKind,
  bytes: Uint8Array,
): Promise<string> {
  if (kind === "pdf") {
    const pdfParse = await loadPdfParse();
    // Create a fresh standalone Uint8Array copy so byteOffset is guaranteed 0 and never a pooled Buffer.
    const standalone = new Uint8Array(bytes.byteLength);
    standalone.set(bytes);
    const parsed = await pdfParse(standalone);
    return (parsed?.text ?? "").replace(/\r\n/g, "\n").trim();
  }

  if (kind === "docx") {
    const result = await mammoth.extractRawText({
      buffer: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    });
    return (result?.value ?? "").replace(/\r\n/g, "\n").trim();
  }

  return new TextDecoder("utf-8", { fatal: false })
    .decode(bytes)
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .trim();
}
