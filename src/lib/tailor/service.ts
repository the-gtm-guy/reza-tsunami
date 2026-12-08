import { honestGaps } from "./gaps.ts";
import { z } from "zod";
import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";
import { preflightForTailoring } from "../export/preflight.ts";
import {
  TargetJobInputSchema,
  mergeTargetProfileIntoInput,
  projectForTailoring,
  sourceDigest,
  versionForWin,
  type TailorResult,
  type TailorProposal,
} from "./contract.ts";
import { TargetCompanyProfileSchema } from "../target/schema.ts";
import { choicesForWin, verifyClaim } from "./evidence.ts";
import { auditRhythm } from "./audit.ts";
import { configuredRanker, type Ranker, type RankPacket } from "./model.ts";
import { atsClue, concepts, prepareRelevance, targetTerms } from "./target.ts";
import { detectPivot, themesInText, verifiedTransferableThemes } from "../resume/pivot.ts";
import { stakeholderProposalBoost } from "../resume/stakeholders.ts";

/** Ranking weight for verified wording that shows a target-track capability (pivot roles only). */
const TRANSFERABLE_WEIGHT = 4;
const TRANSFERABLE_CAP = 8;

const identifier = z.string().min(1).max(200);
const requestSchema = z
  .object({
    resume: ResumeDataSchema,
    target: TargetJobInputSchema,
    /** Optional analyzed TargetCompanyProfile used strictly as relevance/prioritization context — never candidate evidence. */
    targetProfile: TargetCompanyProfileSchema.optional(),
    maskCurrent: z.boolean().default(false),
    edit: z
      .object({
        roleId: identifier,
        bulletId: identifier,
        text: z.string().trim().min(1).max(1500),
        framework: z.enum(["XYZ", "CAR"]),
        sourceVersionHash: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .optional(),
  })
  .strict();
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
const limit = 512 * 1024;
async function boundedJson(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        throw new RangeError();
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let i = 0;
  for (const p of parts) {
    bytes.set(p, i);
    i += p.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
function validKeys(r: ResumeData) {
  const ids = r.workExperience.map((x) => x.id);
  return (
    ids.length <= 30 &&
    new Set(ids).size === ids.length &&
    r.workExperience.every((e) => {
      const b = e.bullets.flatMap((x) => (x.id ? [x.id] : []));
      return (
        e.id.length <= 200 &&
        e.bullets.length <= 24 &&
        e.scopeHeader.general.kpis.length <= 48 &&
        e.scopeHeader.ae.multiYearAttainment.length <= 48 &&
        e.bullets.every(
          (b) =>
            !b.confirmedWin ||
            (b.confirmedWin.tools.length <= 12 &&
              [
                b.confirmedWin.outcome,
                b.confirmedWin.action,
                b.confirmedWin.coreKpi,
              ].every((s) => s.length <= 600)),
        ) &&
        b.every((k) => k.length <= 200) &&
        b.length === new Set(b).size
      );
    })
  );
}
/** Read-only. No rejected sentence, private source, raw model response or exception text
 * is returned. Generate and edit paths share the same two independent server gates. */
export async function handleTailor(
  req: Request,
  ranker: Ranker | null = configuredRanker(),
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await boundedJson(req);
  } catch (e) {
    return e instanceof RangeError
      ? json({ error: "Request is too large." }, 413)
      : json({ error: "Invalid JSON body." }, 400);
  }
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success)
    return json(
      { error: "Check the profile, target fields and proposal identifiers." },
      422,
    );
  const { resume: input, target: rawTarget, targetProfile, maskCurrent, edit } = parsed.data;
  const target = mergeTargetProfileIntoInput(rawTarget, targetProfile);
  const preflight = preflightForTailoring(input);
  if (!preflight.ok)
    return json(
      {
        error:
          "Use a real profile and confirm every role’s dates before tailoring.",
        codes: [...new Set(preflight.issues.map((x) => x.code))],
      },
      422,
    );
  // Enforce the same allowlist even for non-browser callers. Only preflight needed the real contact.
  const r = projectForTailoring(input);
  if (!validKeys(r))
    return json(
      {
        error:
          "Role and bullet IDs must be unique within their scope; use up to 30 roles, 24 wins and 48 scorecard rows per role. Keep confirmed clauses under 600 characters and tools to 12 per win.",
      },
      422,
    );
  try {
    const terms = targetTerms(target),
      digest = await sourceDigest(r, target, maskCurrent);
    const scoreFor = prepareRelevance(target, terms);
    const result: TailorResult = {
      mode: edit ? "verify" : "local",
      proposals: [],
      honestGaps: [],
      evidenceRequests: [],
    };
    const ask = (roleId: string, message: string, bulletId?: string) =>
      result.evidenceRequests.push({
        roleId,
        ...(bulletId ? { bulletId } : {}),
        message,
      });
    const variant = async (
      role: ResumeData["workExperience"][number],
      id: string,
      text: string,
      fw: "XYZ" | "CAR",
    ) => {
      const certified = verifyClaim(r, role.id, id, maskCurrent, text, fw);
      if (!certified) return null;
      // Gate 1 may recognize harmless spacing or a missing terminal period. Gate 2
      // must audit, and the receipt must identify, exactly what the user will accept.
      const fact = { ...certified, text };
      const rhythm = await auditRhythm(
        fact,
        r.templateSettings,
        role.roleTrackOverride ?? r.roleTrack,
        role.bullets.filter((b) => b.id !== id).map((b) => b.finalBullet),
      );
      if (!rhythm.ok) return null;
      // Pivot framing: which target-track capabilities this exact, already-verified wording
      // shows. Only for roles whose own scorecard differs from the Target Role Track.
      const ownTrack = role.roleTrackOverride ?? r.roleTrack;
      const transferable =
        ownTrack !== r.roleTrack ? themesInText(fact.text, r.roleTrack).map((t) => t.label) : [];
      return {
        roleId: role.id,
        bulletId: id,
        text: fact.text,
        framework: fact.framework,
        words: rhythm.words,
        lines: rhythm.lines,
        badge: rhythm.badge,
        sourceVersionHash: await versionForWin(digest, role.id, id),
        ...(transferable.length ? { transferable } : {}),
      } satisfies TailorProposal;
    };
    if (edit) {
      const role = r.workExperience.find((e) => e.id === edit.roleId);
      if (
        !role?.bullets.some((b) => b.id === edit.bulletId) ||
        edit.sourceVersionHash !==
          (await versionForWin(digest, edit.roleId, edit.bulletId))
      )
        return json(
          {
            error:
              "Source changed. Re-verify against the current profile, target and layout.",
          },
          409,
        );
      const p = await variant(role, edit.bulletId, edit.text, edit.framework);
      if (p) result.proposals.push(p);
      else
        ask(
          role.id,
          "Not verified. Check the whole outcome, its units and period, the linked action, and the 27-word / two-line limit.",
          edit.bulletId,
        );
      return json(result);
    }
    const pool: { p: TailorProposal; role: number; score: number }[] = [];
    const evidenceText: string[] = [],
      evidenceTools: string[] = [];
    for (const [roleNo, role] of r.workExperience.entries()) {
      for (const b of role.bullets) {
        if (!b.id) {
          ask(role.id, "Confirm this win and assign it a stable bullet ID.");
          continue;
        }
        const before = pool.length;
        for (const c of choicesForWin(r, role.id, b.id, maskCurrent)) {
          // Gate 1 returned this whole confirmed form. Gaps are about proof, not word count or font size.
          evidenceText.push(c.text);
          evidenceTools.push(...c.tools);
          const p = await variant(role, b.id, c.text, c.framework);
          if (!p) continue;
          pool.push({
            p,
            role: roleNo,
            // JD/company relevance first; in Transferable Pivot Mode, verified wording that shows
            // target-track capabilities (e.g. SDM -> Enablement: ramp-time cuts, call coaching)
            // ranks ahead of wording that does not. Ranking never adds or alters a claim.
            score:
              scoreFor(p.text) +
              stakeholderProposalBoost(p.text, r.activeStakeholders) +
              Math.min(TRANSFERABLE_CAP, TRANSFERABLE_WEIGHT * (p.transferable?.length ?? 0)),
          });
        }
        if (before === pool.length)
          ask(
            role.id,
            "Confirm a specific outcome and its linked action, or revise the evidence and rhythm. No unverified wording is shown.",
            b.id,
          );
      }
    }
    result.honestGaps = honestGaps(r, terms, evidenceText, evidenceTools);
    const pivot = detectPivot(r);
    if (pivot.isPivot) {
      result.pivot = {
        targetTrack: pivot.targetTrack,
        targetLabel: pivot.targetLabel,
        mostRecentTrack: pivot.mostRecentTrack,
        noPriorRoleInTarget: pivot.noPriorRoleInTarget,
        bridges: pivot.bridges.map(({ roleId, from, to, label }) => ({ roleId, from, to, label })),
        recommendedTemplate: "HybridPivot",
        // Gate 1 still decides every sentence; themes only name what verified lines/tags show.
        verifiedThemes: verifiedTransferableThemes(r).map(({ id, label, roleIds }) => ({ id, label, roleIds })),
      };
    }
    let order = pool
      .map((_, i) => i)
      .sort(
        (i, j) =>
          pool[j].score - pool[i].score ||
          pool[j].p.words - pool[i].p.words ||
          i - j,
      );
    if (ranker && order.length > 1 && order.length <= 200) {
      const packet: RankPacket = {
        target: {
          ats: atsClue(target.jobUrl),
          requirements: terms.map((t) => ({
            concepts: concepts(`${t.term} ${t.acronym}`),
            tier: t.tier,
          })),
          mission: concepts(target.mission),
          values: concepts(target.values.join(" ")),
          problems: concepts(target.businessProblems.join(" ")),
        },
        options: pool.map(({ p, role, score }, index) => ({
          index,
          role,
          track: r.workExperience[role].roleTrackOverride ?? r.roleTrack,
          framework: p.framework,
          concepts: concepts(p.text),
          match: score,
        })),
      };
      // A model can only permute existing indices. Bad/unavailable output never adds a claim.
      try {
        const ranking = await ranker(packet);
        if (
          Array.isArray(ranking) &&
          ranking.length > 0 &&
          ranking.length <= order.length &&
          new Set(ranking).size === ranking.length &&
          ranking.every((v) => Number.isInteger(v) && v >= 0 && v < pool.length)
        ) {
          const preferred = new Set<number>(ranking);
          order = [...preferred, ...order.filter((i) => !preferred.has(i))];
          result.mode = "model";
        }
      } catch {
        /* Never log prompts, provider errors or response bodies. */
      }
    }
    for (const [i, role] of r.workExperience.entries()) {
      const ids = new Set<string>(),
        verbs = new Set<string>();
      for (const n of order) {
        const { role: no, p } = pool[n];
        if (no !== i || ids.has(p.bulletId)) continue;
        const verb = p.text
          .trim()
          .match(/^\p{L}+/u)?.[0]
          .toLowerCase();
        if (!verb || verbs.has(verb)) continue;
        result.proposals.push(p);
        ids.add(p.bulletId);
        verbs.add(verb);
        if (ids.size === 5) break;
      }
      if (ids.size < 5) {
        for (const id of new Set(
          pool
            .filter((item) => item.role === i && !ids.has(item.p.bulletId))
            .map((item) => item.p.bulletId),
        )) {
          ask(
            role.id,
            "The verified wording repeats another opening in this role. Confirm a different action or opening, then regenerate.",
            id,
          );
        }
      }
      if (ids.size < 3)
        ask(
          role.id,
          `Only ${ids.size} distinct verified ${ids.size === 1 ? "win" : "wins"} ready. Aim for three to five; add evidence rather than padding.`,
        );
    }
    return json(result);
  } catch {
    return json(
      { error: "Verification did not complete. No suggestions were released." },
      500,
    );
  }
}
