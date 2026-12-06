/**
 * POST /api/star-interview-prep — Tab 6: 60–90 second STAR interview cards + PRIVATE brag book.
 *
 * Request: { resume, target?, format?: "json" | "md" | "pdf", generatedOn?: "YYYY-MM-DD",
 *            options?: { acceptPdfCharacterSubstitution?: boolean } }
 *  - `resume` may include the private `interviewStarNotes`, confirmed-win evidence and the full
 *    UNMASKED scorecard: this is the one private flow that reads them. Contact channels are not
 *    needed and are discarded on arrival (the browser client never sends them).
 *  - `target` is the interview slice of the analyzed TargetCompanyProfile (title, company name,
 *    mission, values, top business problems, keyword tiers) — prioritization and framing only.
 *
 * Responses (all `Cache-Control: no-store`; nothing is written to disk, stored or logged):
 *   200 json  { status: "ok", cards, scorecard, verifiedWins, honestGaps, notices, bragBook }
 *   200 json  { status: "blocked", preflight }  demo profile or unconfirmed dates (no generation)
 *   200 md    text/markdown attachment  (FirstName-LastName-Private-Interview-Brag-Book.md)
 *   200 pdf   application/pdf attachment
 *   409 pdf   { error: "PDF_UNENCODABLE_CHARACTERS", characters } unless accepted — the .md keeps them
 *   422 md/pdf when blocked · 400 invalid JSON · 413 too large · 422 schema validation
 */
import { z } from "zod";
import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";
import { preflightResume, type PreflightIssue } from "../export/preflight.ts";
import { projectForInterview } from "./privacy.ts";
import { generateStarPrep } from "./generate.ts";
import { buildBragBookMarkdown, bragBookFileBase } from "./bragBook.ts";
import { renderBragBookPdf } from "./bragBookPdf.ts";
import { configuredQuestionPolisher, QUESTION_POLISH_INSTRUCTIONS, rejectQuestionPolish, type QuestionPolisher } from "./provider.ts";
import {
  BRAG_BOOK_TITLE,
  InterviewTargetSchema,
  MAX_INTERVIEW_BODY_CHARS,
  type InterviewFixTarget,
  type InterviewTarget,
  type StarCard,
  type StarPrepBlocked,
  type StarPrepOk,
} from "./types.ts";

export const PDF_UNENCODABLE_CODE = "PDF_UNENCODABLE_CHARACTERS";

const RequestSchema = z.object({
  resume: z.unknown(),
  target: z.unknown().optional().nullable(),
  format: z.enum(["json", "md", "pdf"]).default("json"),
  generatedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  options: z.object({ acceptPdfCharacterSubstitution: z.boolean().optional() }).optional(),
});

const SECURITY_HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: SECURITY_HEADERS });

export function fixForPreflight(i: PreflightIssue): InterviewFixTarget {
  const field = i.code === "DATES_UNCONFIRMED" ? i.field.replace(/\.startDate$/, ".datesConfirmed") : i.field;
  return { tab: "profile", roleId: i.roleId, field, bulletIndex: i.bulletIndex };
}

/** Private fields that were not needed and are discarded on arrival (contact channels, drafts). */
export function discardedFieldCount(r: ResumeData): number {
  const c = r.contact;
  let n = [c.phone, c.cityState, c.linkedinUrl, c.portfolioUrl].filter((v) => v.trim()).length;
  if (c.email && c.email !== "withheld@privacy.invalid") n++;
  for (const e of r.workExperience) for (const b of e.bullets) if (b.rawText.trim()) n++;
  return n;
}

async function polishQuestions(cards: StarCard[], polisher: QuestionPolisher): Promise<{ cards: StarCard[]; accepted: number; rejected: number }> {
  const items = cards
    .filter((c) => c.question.kind !== "missed_target_recovery")
    .map((c, i) => ({ id: `q${i}`, card: c, kind: c.question.kind, track: c.track, text: c.question.text }));
  if (!items.length) return { cards, accepted: 0, rejected: 0 };
  let reply: unknown;
  try {
    reply = await polisher({ instructions: QUESTION_POLISH_INSTRUCTIONS, questions: items.map(({ id, kind, track, text }) => ({ id, kind, track, text })) });
  } catch {
    return { cards, accepted: 0, rejected: 0 };
  }
  const out =
    reply && typeof reply === "object" && Array.isArray((reply as { questions?: unknown }).questions)
      ? ((reply as { questions: Array<{ id?: unknown; text?: unknown }> }).questions)
      : [];
  let accepted = 0;
  let rejected = 0;
  const replaced = new Map<StarCard, string>();
  for (const it of items) {
    const got = out.find((o) => o && o.id === it.id);
    if (!got) continue;
    if (rejectQuestionPolish(it.text, got.text)) {
      rejected++;
      continue;
    }
    replaced.set(it.card, String(got.text).trim());
    accepted++;
  }
  return {
    cards: cards.map((c) => (replaced.has(c) ? { ...c, question: { ...c.question, text: replaced.get(c)! } } : c)),
    accepted,
    rejected,
  };
}

export interface StarPrepInput {
  resume: ResumeData;
  target: InterviewTarget | null;
  generatedOn: string;
  privateFieldsDiscarded: number;
}

export async function runStarInterviewPrep(input: StarPrepInput, polisher: QuestionPolisher | null): Promise<StarPrepOk | StarPrepBlocked> {
  const { resume, target } = input;
  // Evidence gates only (demo fixture, unconfirmed default dates): STAR prose is welcome here.
  const gate = preflightResume(resume, { purpose: "tailor" });
  if (!gate.ok) {
    return {
      status: "blocked",
      message: "Interview stories are built only from a real profile with confirmed dates. Resolve the items below, then generate again.",
      preflight: gate.issues.map((i) => ({ ...i, fix: fixForPreflight(i) })),
    };
  }

  const gen = generateStarPrep(resume, target);
  let cards = gen.cards;
  let mode: StarPrepOk["mode"] = "local";
  if (polisher) {
    const p = await polishQuestions(cards, polisher);
    cards = p.cards;
    if (p.accepted) mode = "model";
    if (p.rejected) {
      gen.notices.push({ code: "QUESTION_POLISH_REJECTED", severity: "info", message: `${p.rejected} reworded question${p.rejected === 1 ? "" : "s"} changed a figure or added a name and ${p.rejected === 1 ? "was" : "were"} discarded.` });
    }
  }
  if (input.privateFieldsDiscarded > 0) {
    gen.notices.push({
      code: "PRIVATE_FIELDS_DISCARDED",
      severity: "info",
      message: `${input.privateFieldsDiscarded} unneeded private field(s) (contact channels or raw drafts) arrived and were discarded before generation.`,
    });
  }
  const targetOut = target && (target.targetJobTitle || target.companyName) ? { jobTitle: target.targetJobTitle, companyName: target.companyName } : null;
  const book = { cards, scorecard: gen.scorecard, verifiedWins: gen.verifiedWins, honestGaps: gen.honestGaps, target: targetOut };
  return {
    status: "ok",
    mode,
    ...book,
    notices: gen.notices,
    bragBook: {
      title: BRAG_BOOK_TITLE,
      filenameBase: bragBookFileBase(resume.contact.fullName),
      markdown: buildBragBookMarkdown({ fullName: resume.contact.fullName, generatedOn: input.generatedOn, result: book }),
    },
  };
}

export async function handleStarInterviewPrep(req: Request, polisher: QuestionPolisher | null = configuredQuestionPolisher()): Promise<Response> {
  const text = await req.text().catch(() => "");
  if (text.length > MAX_INTERVIEW_BODY_CHARS) return json({ error: "Request body too large" }, 413);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return json({ error: "Body must be JSON: { resume, target?, format? }" }, 400);
  }
  const body = RequestSchema.safeParse(raw);
  if (!body.success || body.data.resume === undefined) {
    return json(
      { error: "Invalid request", issues: body.success ? [{ path: "resume", message: "Required" }] : body.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      body.success ? 400 : 422,
    );
  }
  const parsed = ResumeDataSchema.safeParse(body.data.resume);
  if (!parsed.success) {
    return json({ error: "Resume failed schema validation", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 422);
  }
  let target: InterviewTarget | null = null;
  if (body.data.target !== undefined && body.data.target !== null) {
    const t = InterviewTargetSchema.safeParse(body.data.target);
    if (!t.success) return json({ error: "Target profile failed validation", issues: t.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, 422);
    target = t.data;
  }

  const discarded = discardedFieldCount(parsed.data);
  const resume = ResumeDataSchema.parse(projectForInterview(parsed.data));
  const out = await runStarInterviewPrep(
    { resume, target, generatedOn: body.data.generatedOn ?? new Date().toISOString().slice(0, 10), privateFieldsDiscarded: discarded },
    polisher,
  );

  const format = body.data.format;
  if (format === "json") return json(out);
  if (out.status === "blocked") return json(out, 422);

  const base = out.bragBook.filenameBase;
  if (format === "md") {
    return new Response(out.bragBook.markdown, {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${base}.md"`,
        "X-Private-Document": "interview-brag-book",
      },
    });
  }
  const { bytes, substitutions } = await renderBragBookPdf({ fullName: resume.contact.fullName, generatedOn: body.data.generatedOn ?? new Date().toISOString().slice(0, 10), result: out });
  if (substitutions.length && body.data.options?.acceptPdfCharacterSubstitution !== true) {
    return json(
      {
        error: PDF_UNENCODABLE_CODE,
        characters: substitutions,
        message: `The PDF's standard fonts cannot encode ${substitutions.map((c) => `"${c}"`).join(", ")}; they would print as "?". Download the .md instead — it keeps every character — or accept the replacements.`,
        recommendation: "md",
      },
      409,
    );
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...SECURITY_HEADERS,
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${base}.pdf"`,
      "X-Private-Document": "interview-brag-book",
      "X-Export-Substituted-Chars": String(substitutions.length),
    },
  });
}
