import { prepareExport, type ExportRequestBody } from "../../../lib/export/prepare";
import { renderResumePdf } from "../../../lib/export/pdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { resume, options?: { maskCurrentRoles?: boolean } } -> selectable-text .pdf
 * Rendered in memory and streamed back; nothing is written to disk or logged.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as ExportRequestBody | null;
  const prepared = prepareExport(body);
  if (!prepared.ok) {
    return Response.json(
      { error: prepared.error, issues: prepared.issues },
      { status: prepared.status }
    );
  }
  const { bytes, substitutions } = await renderResumePdf(prepared.resume);
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${prepared.fileBase}.pdf"`,
      "Cache-Control": "no-store",
      "X-Export-Warnings": String(prepared.warningCount),
      // Characters outside the PDF base-14 (WinAnsi) set were replaced with "?"
      "X-Export-Substituted-Chars": String(substitutions.length),
    },
  });
}
