import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";
import { applyMaskToCurrentRoles } from "../resume/mask.ts";
import { buildResumeBlocks } from "./resumeBlocks.ts";

export interface ExportRequestBody {
  resume: unknown;
  options?: {
    /**
     * "Mask Raw Dollar Quotas" for every CURRENT role. true = on, false = off,
     * omitted = leave each role's own confidentialityMode as saved.
     */
    maskCurrentRoles?: boolean;
  };
}

export type Prepared =
  | { ok: true; resume: ResumeData; warningCount: number; fileBase: string }
  | { ok: false; status: number; error: string; issues?: unknown };

/** Validate + apply options. Nothing is stored; the request body lives only in memory. */
export function prepareExport(body: ExportRequestBody | null): Prepared {
  if (!body || typeof body !== "object" || body.resume === undefined) {
    return { ok: false, status: 400, error: "Body must be JSON: { resume, options? }" };
  }
  const parsed = ResumeDataSchema.safeParse(body.resume);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: "Resume failed schema validation",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  }
  let resume = parsed.data;
  if (typeof body.options?.maskCurrentRoles === "boolean") {
    resume = applyMaskToCurrentRoles(resume, body.options.maskCurrentRoles);
  }
  const fileBase =
    resume.contact.fullName.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Resume";
  return {
    ok: true,
    resume,
    warningCount: buildResumeBlocks(resume).warnings.filter((w) => w.severity === "warn").length,
    fileBase: `${fileBase}_Resume`,
  };
}
