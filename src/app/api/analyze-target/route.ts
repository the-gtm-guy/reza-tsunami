import { handleAnalyzeTarget } from "../../../lib/target/service.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleAnalyzeTarget(req);
}
