import { handleTailor } from "../../../lib/tailor/service.ts";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  return handleTailor(req);
}
