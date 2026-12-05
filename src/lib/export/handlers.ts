/**
 * Request handlers behind /api/export-docx and /api/export-pdf. The route files are one-line
 * wrappers so tests can drive the real request -> response round trip (status, headers, bytes).
 *
 *   422  { error, issues }     resume failed schema validation
 *   422  { error, preflight }  content preflight blocked the export (nothing was rendered)
 *   409  { error: "PDF_UNENCODABLE_CHARACTERS", characters, … }  PDF only: the base-14 fonts
 *        would print some characters as "?". Resubmit with
 *        options.acceptPdfCharacterSubstitution = true to download anyway; .docx keeps them.
 */
import { prepareExport, type ExportRequestBody } from "./prepare.ts";
import { renderResumeDocx } from "./docx.ts";
import { renderResumePdf } from "./pdf.ts";

export const PDF_UNENCODABLE_CODE = "PDF_UNENCODABLE_CHARACTERS";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function handleExport(kind: "docx" | "pdf", req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as ExportRequestBody | null;
  const prepared = prepareExport(body);
  if (!prepared.ok) {
    return Response.json(
      { error: prepared.error, issues: prepared.issues, preflight: prepared.preflight },
      { status: prepared.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (kind === "docx") {
    const buf = await renderResumeDocx(prepared.resume);
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": DOCX_MIME,
        "Content-Disposition": `attachment; filename="${prepared.fileBase}.docx"`,
        "Cache-Control": "no-store",
        "X-Export-Warnings": String(prepared.warningCount),
      },
    });
  }

  const { bytes, substitutions } = await renderResumePdf(prepared.resume);
  const accepted = body?.options?.acceptPdfCharacterSubstitution === true;
  if (substitutions.length > 0 && !accepted) {
    return Response.json(
      {
        error: PDF_UNENCODABLE_CODE,
        characters: substitutions,
        message: `The PDF's standard fonts cannot encode ${substitutions.map((c) => `"${c}"`).join(", ")}; they would print as "?" (including in your name or contact details, which ATS parsers read). Download the .docx instead — it keeps every character — or accept the replacements.`,
        recommendation: "docx",
      },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${prepared.fileBase}.pdf"`,
      "Cache-Control": "no-store",
      "X-Export-Warnings": String(prepared.warningCount),
      // Characters outside WinAnsi that were replaced with "?" (0 unless the user accepted).
      "X-Export-Substituted-Chars": String(substitutions.length),
      // Code points, so a lone surrogate or control character can never break the header.
      "X-Export-Substituted-List": substitutions.map((c) => `U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`).join(","),
    },
  });
}
