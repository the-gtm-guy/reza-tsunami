/**
 * POST /api/linkedin-sync — LinkedIn Companion Generator + Workday/Greenhouse parity audit.
 *
 *   200 { status: "blocked", preflight }  the canonical preflight refused the profile (fictional
 *                                         demo, unconfirmed dates, [...] scaffolds, STAR prose)
 *   200 { status: "ok", headline, about, experience, pinnedSkills, honestGaps, parity, … }
 *   400 invalid JSON · 413 body too large · 422 schema validation
 *
 * Request: { resume, target?, options?: { maskCurrentRoles?, resumeMaskCurrentRoles? },
 *            existingLinkedinText? }
 *  - `options.maskCurrentRoles` is the LinkedIn Confidentiality Mode for CURRENT roles and
 *    defaults to TRUE ("Currently Employed / Actively Prospecting"). It only ADDS masking: a
 *    role's own "Mask Raw Dollar Quotas" flag is always honored.
 *  - `target` is the keyword slice of the analyzed TargetCompanyProfile — prioritization only.
 *  - `existingLinkedinText` is parsed in memory for the parity audit, never stored, logged,
 *    echoed back in full, or sent to a provider.
 *
 * Works with no API key. With the zero-retention provider attested (see provider.ts) the
 * deterministic copy may be rephrased under strict fact guards. Nothing is stored or logged.
 */
import { z } from "zod";
import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";
import { preflightResume, type PreflightCode, type PreflightIssue } from "../export/preflight.ts";
import { projectForLinkedIn } from "./privacy.ts";
import { isRoleMasked } from "../resume/mask.ts";
import {
  LinkedInTargetSchema,
  MAX_LINKEDIN_BODY_CHARS,
  MAX_LIVE_TEXT_CHARS,
  type LinkedInDraft,
  type LinkedInFixTarget,
  type LinkedInNotice,
  type LinkedInSyncBlocked,
  type LinkedInSyncOk,
  type LinkedInTarget,
} from "./types.ts";
import { aboutShape, experienceCopyText, generateLinkedInDraft, type GenerateContext } from "./generate.ts";
import { scanPublicCopy } from "./confidentiality.ts";
import { auditGenerated, auditLive, recruiterView } from "./parity.ts";
import {
  configuredPolisher,
  detokenizeCompanies,
  FIELD_LIMITS,
  POLISH_INSTRUCTIONS,
  rejectPolish,
  tokenizeCompanies,
  type PolishField,
  type Polisher,
} from "./provider.ts";

/** Preflight codes that gate LinkedIn generation. Mask leaks are handled per field (withheld). */
export const LINKEDIN_GATE_CODES: readonly PreflightCode[] = ["DEMO_PROFILE", "DATES_UNCONFIRMED", "UNRESOLVED_PLACEHOLDER", "STAR_NARRATIVE"];

const RequestSchema = z.object({
  resume: z.unknown(),
  target: z.unknown().optional().nullable(),
  options: z
    .object({
      maskCurrentRoles: z.boolean().optional(),
      resumeMaskCurrentRoles: z.boolean().optional(),
    })
    .optional(),
  existingLinkedinText: z.string().max(MAX_LIVE_TEXT_CHARS, `Paste at most ${MAX_LIVE_TEXT_CHARS} characters of LinkedIn text`).optional(),
});

export function privateFieldCount(resume: ResumeData): number {
  let n = 0;
  const c = resume.contact;
  if ([c.phone, c.cityState, c.linkedinUrl, c.portfolioUrl].some((v) => v.trim()) || (c.email && c.email !== "withheld@privacy.invalid")) n++;
  for (const e of resume.workExperience) {
    if (e.interviewStarNotes && Object.values(e.interviewStarNotes).some((v) => v.trim())) n++;
    for (const b of e.bullets) {
      if (b.rawText.trim()) n++;
      if (b.confirmedWin) n++;
      if (b.verifiedMetrics.length) n++;
    }
  }
  return n;
}

export function fixForPreflight(i: PreflightIssue): LinkedInFixTarget {
  const field = i.code === "DATES_UNCONFIRMED" ? i.field.replace(/\.startDate$/, ".datesConfirmed") : i.field;
  return { tab: "profile", roleId: i.roleId, field, bulletIndex: i.bulletIndex };
}

export interface LinkedInSyncInput {
  resume: ResumeData;
  target: LinkedInTarget | null;
  maskCurrentRoles: boolean;
  resumeMaskCurrentRoles: boolean;
  existingLinkedinText: string;
  privateFieldsDiscarded: number;
}

async function polish(
  draft: LinkedInDraft,
  resume: ResumeData,
  maskCurrentRoles: boolean,
  context: GenerateContext,
  polisher: Polisher
): Promise<{ draft: LinkedInDraft; accepted: number; rejected: number }> {
  const companies = resume.workExperience.map((e) => e.company);
  const anyMasked = resume.workExperience.some((e) => isRoleMasked(e, maskCurrentRoles));
  const hookEnd = draft.about.text.indexOf("\n\n");
  const hook = hookEnd >= 0 ? draft.about.text.slice(0, hookEnd) : draft.about.text;
  const fields: PolishField[] = [];
  if (draft.headline.text) fields.push({ id: "headline", kind: "headline", text: tokenizeCompanies(draft.headline.text, companies), maxChars: FIELD_LIMITS.headline });
  if (hook && hook.length <= FIELD_LIMITS.aboutHook) fields.push({ id: "aboutHook", kind: "aboutHook", text: tokenizeCompanies(hook, companies), maxChars: FIELD_LIMITS.aboutHook });
  draft.experience.forEach((x, i) => {
    if (x.opening) fields.push({ id: `opening:${i}`, kind: "opening", text: tokenizeCompanies(x.opening, companies), maxChars: FIELD_LIMITS.opening });
  });
  if (!fields.length) return { draft, accepted: 0, rejected: 0 };

  let reply: unknown;
  try {
    reply = await polisher({ instructions: POLISH_INSTRUCTIONS, fields });
  } catch {
    return { draft, accepted: 0, rejected: 0 };
  }
  const out = (reply && typeof reply === "object" && Array.isArray((reply as { fields?: unknown }).fields)
    ? (reply as { fields: Array<{ id?: unknown; text?: unknown }> }).fields
    : []) as Array<{ id?: unknown; text?: unknown }>;
  const next: LinkedInDraft = structuredClone(draft);
  let accepted = 0;
  let rejected = 0;
  const titles = resume.workExperience.map((e) => e.roleTitle);
  for (const f of fields) {
    const got = out.find((o) => o.id === f.id);
    if (!got) continue;
    const role = f.kind === "opening" ? resume.workExperience[Number(f.id.split(":")[1])] : undefined;
    const masked = role ? isRoleMasked(role, maskCurrentRoles) : anyMasked;
    if (rejectPolish(f, got.text, { masked, titles, gaps: context.gaps })) {
      rejected++;
      continue;
    }
    const text = detokenizeCompanies(String(got.text).trim(), companies);
    accepted++;
    if (f.kind === "headline") next.headline = { ...next.headline, text, length: text.length };
    else if (f.kind === "aboutHook") {
      next.about = aboutShape(text + draft.about.text.slice(hook.length), context.terms, new Set(context.gaps.map((g) => g.toLowerCase())));
    } else {
      const i = Number(f.id.split(":")[1]);
      next.experience[i] = { ...next.experience[i], opening: text };
      next.experience[i].copyText = experienceCopyText(next.experience[i]);
    }
  }
  return { draft: next, accepted, rejected };
}

export async function runLinkedInSync(input: LinkedInSyncInput, polisher: Polisher | null): Promise<LinkedInSyncOk | LinkedInSyncBlocked> {
  const { resume, target, maskCurrentRoles } = input;

  const gate = preflightResume(resume, { purpose: "export", maskCurrentRoles }).issues.filter((i) => LINKEDIN_GATE_CODES.includes(i.code));
  if (gate.length) {
    return {
      status: "blocked",
      message:
        "LinkedIn copy is generated only from a real profile with confirmed dates and finished, STAR-free bullets. Resolve the items below, then generate again.",
      preflight: gate.map((i) => ({ ...i, fix: fixForPreflight(i) })),
    };
  }

  const { draft: raw, context } = generateLinkedInDraft(resume, target, { maskCurrentRoles });
  let { draft } = scanPublicCopy(raw, resume, maskCurrentRoles, context);
  let mode: LinkedInSyncOk["mode"] = "local";
  if (polisher) {
    const p = await polish(draft, resume, maskCurrentRoles, context, polisher);
    if (p.accepted) {
      mode = "model";
      // Independent backstop again on the polished copy.
      draft = scanPublicCopy(p.draft, resume, maskCurrentRoles, context).draft;
    }
    if (p.rejected) {
      draft.notices.push({
        code: "POLISH_REJECTED",
        severity: "info",
        message: `${p.rejected} polished field${p.rejected === 1 ? "" : "s"} changed a fact, number, tool or title and ${p.rejected === 1 ? "was" : "were"} discarded; the verified wording is shown instead.`,
      });
    }
  }
  if (input.privateFieldsDiscarded > 0) {
    draft.notices.push({
      code: "PRIVATE_FIELDS_DISCARDED",
      severity: "info",
      message: `${input.privateFieldsDiscarded} private field(s) (contact, interview notes, drafts or private evidence) arrived and were discarded before generation.`,
    });
  }

  const generated = auditGenerated(resume, draft, maskCurrentRoles, context);
  const liveText = input.existingLinkedinText.trim();
  const live = liveText ? auditLive(resume, liveText, maskCurrentRoles, context) : null;

  return {
    status: "ok",
    mode,
    ...draft,
    masking: {
      maskCurrentRoles,
      maskedRoleIds: resume.workExperience.filter((e) => isRoleMasked(e, maskCurrentRoles)).map((e) => e.id),
    },
    parity: { generated, live: live?.report ?? null },
    recruiterView: recruiterView(resume, draft, live?.matches ?? null, input.resumeMaskCurrentRoles),
    liveEntries: live?.entries ?? [],
    privateFieldsDiscarded: input.privateFieldsDiscarded,
  };
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

export async function handleLinkedInSync(req: Request, polisher: Polisher | null = configuredPolisher()): Promise<Response> {
  const text = await req.text().catch(() => "");
  if (text.length > MAX_LINKEDIN_BODY_CHARS) return json({ error: "Request body too large" }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: "Body must be JSON: { resume, target?, options?, existingLinkedinText? }" }, 400);
  }
  const body = RequestSchema.safeParse(raw);
  if (!body.success || body.data.resume === undefined) {
    return json(
      { error: "Invalid request", issues: body.success ? [{ path: "resume", message: "Required" }] : body.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      body.success ? 400 : 422
    );
  }
  const parsed = ResumeDataSchema.safeParse(body.data.resume);
  if (!parsed.success) {
    return json({ error: "Resume failed schema validation", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 422);
  }
  let target: LinkedInTarget | null = null;
  if (body.data.target !== undefined && body.data.target !== null) {
    const t = LinkedInTargetSchema.safeParse(body.data.target);
    if (!t.success) return json({ error: "Target profile failed validation", issues: t.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 422);
    target = t.data;
  }
  const discarded = privateFieldCount(parsed.data);
  const resume = ResumeDataSchema.parse(projectForLinkedIn(parsed.data));
  const out = await runLinkedInSync(
    {
      resume,
      target,
      maskCurrentRoles: body.data.options?.maskCurrentRoles !== false,
      resumeMaskCurrentRoles: body.data.options?.resumeMaskCurrentRoles === true,
      existingLinkedinText: body.data.existingLinkedinText ?? "",
      privateFieldsDiscarded: discarded,
    },
    polisher
  );
  return json(out);
}

export { projectForLinkedIn };
export type { LinkedInNotice };
