import { prepareExport, type ExportRequestBody } from "../../../lib/export/prepare";
import { renderResumeDocx } from "../../../lib/export/docx";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { resume, options?: { maskCurrentRoles?: boolean } } -> native OpenXML .docx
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
  const buf = await renderResumeDocx(prepared.resume);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${prepared.fileBase}.docx"`,
      "Cache-Control": "no-store",
      "X-Export-Warnings": String(prepared.warningCount),
    },
  });
}
