import { handleParseResume } from "../../../lib/import/service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleParseResume(req);
}
