import {
  MAX_RESUME_UPLOAD_BYTES,
  extractResumeText,
  validateResumeFile,
} from "./extractText.ts";
import { parseResumeTextHeuristic } from "./resumeParser.ts";
import {
  configuredResumeParserProvider,
  maybeEnhanceWithProvider,
  type ResumeExtractionProvider,
} from "./provider.ts";

const MAX_MULTIPART_BODY_BYTES = MAX_RESUME_UPLOAD_BYTES + 128 * 1024; // 5MB file + multipart framing

const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });

/**
 * In-memory resume upload & parser endpoint handler.
 * Enforces file type & 5 MB size cap, zero disk writes, zero PII logging.
 */
export async function handleParseResume(
  req: Request,
  provider: ResumeExtractionProvider | null = configuredResumeParserProvider(),
): Promise<Response> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_MULTIPART_BODY_BYTES) {
      return json(
        { error: "Resume file exceeds the 5 MB size limit.", code: "FILE_TOO_LARGE" },
        413,
      );
    }
  }

  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.includes("multipart/form-data")) {
    return json(
      {
        error: "Upload a .pdf, .docx, or .txt file using multipart/form-data.",
        code: "INVALID_CONTENT_TYPE",
      },
      400,
    );
  }

  let formData: FormData;
  try {
    // Stream-bound the request payload in memory before passing to FormData parser
    const reader = req.body?.getReader();
    if (!reader) {
      return json({ error: "Empty request body.", code: "FILE_EMPTY" }, 400);
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_MULTIPART_BODY_BYTES) {
          await reader.cancel();
          return json(
            { error: "Resume file exceeds the 5 MB size limit.", code: "FILE_TOO_LARGE" },
            413,
          );
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const synthetic = new Response(merged, {
      headers: { "content-type": req.headers.get("content-type")! },
    });
    formData = await synthetic.formData();
  } catch {
    return json({ error: "Could not parse uploaded form data.", code: "BAD_MULTIPART" }, 400);
  }

  const entry = formData.get("file");
  if (!entry || typeof entry === "string") {
    return json(
      { error: "Missing resume file in form field 'file'.", code: "FILE_MISSING" },
      400,
    );
  }

  const file = entry as File;
  if (file.size > MAX_RESUME_UPLOAD_BYTES) {
    return json(
      { error: "Resume file exceeds the 5 MB size limit.", code: "FILE_TOO_LARGE" },
      413,
    );
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return json({ error: "Could not read uploaded file bytes.", code: "READ_ERROR" }, 400);
  }

  const validation = validateResumeFile(
    { name: file.name, type: file.type, size: file.size },
    bytes,
  );
  if (!validation.ok) {
    return json({ error: validation.message, code: validation.code }, validation.status);
  }

  let rawText: string;
  try {
    rawText = await extractResumeText(validation.kind, bytes);
  } catch {
    return json(
      {
        error:
          "Could not extract text from this file. Ensure it is a selectable-text .pdf, valid .docx, or UTF-8 .txt file.",
        code: "EXTRACTION_FAILED",
      },
      422,
    );
  }

  if (!rawText || rawText.trim().length < 10) {
    return json(
      {
        error:
          "No readable text was found in this file. If this is a scanned image PDF, export a text-based PDF or .docx first.",
        code: "NO_TEXT_EXTRACTED",
      },
      422,
    );
  }

  const heuristic = parseResumeTextHeuristic(rawText);
  const result = await maybeEnhanceWithProvider(rawText, heuristic, provider);
  return json(result, 200);
}
