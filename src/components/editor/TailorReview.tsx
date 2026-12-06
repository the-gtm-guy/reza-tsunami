"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import {
  projectForTailoring,
  sourceVersionHash,
  type TailorProposal,
  type TailorResult,
  type TargetJobInput,
} from "../../lib/tailor/contract";
import {
  canDisplay,
  locateWin,
  requestClock,
  verifiedEdit,
} from "../../lib/tailor/approval";
import { isRoleMasked } from "../../lib/resume/mask";
import { button, field, primary } from "./TailorInputs";

export type Context = {
  resume: ResumeData;
  target: TargetJobInput;
  maskCurrent: boolean;
};
type Edit = Pick<
  TailorProposal,
  "roleId" | "bulletId" | "text" | "framework" | "sourceVersionHash"
>;
export class RevisionConflict extends Error {}
export async function askServer(
  c: Context,
  edit?: Edit,
): Promise<TailorResult> {
  const response = await fetch("/api/tailor-resume", {
    method: "POST",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      resume: projectForTailoring(c.resume),
      target: c.target,
      maskCurrent: c.maskCurrent,
      ...(edit ? { edit } : {}),
    }),
  });
  if (response.status === 409) throw new RevisionConflict();
  // Never display a response body/error from a failed call; it could contain private wording.
  if (!response.ok) throw new Error("Request failed");
  const result: TailorResult = await response.json();
  if (
    !result ||
    !Array.isArray(result.proposals) ||
    !Array.isArray(result.honestGaps) ||
    !result.honestGaps.every((x) => typeof x === "string") ||
    !Array.isArray(result.evidenceRequests) ||
    !result.evidenceRequests.every(
      (x) =>
        x &&
        typeof x.roleId === "string" &&
        typeof x.message === "string" &&
        (x.bulletId === undefined || typeof x.bulletId === "string"),
    ) ||
    !(edit
      ? result.mode === "verify"
      : result.mode === "local" || result.mode === "model")
  )
    throw new Error("Unexpected response");
  return result;
}
export const hashFor = (c: Context, roleId: string, bulletId: string) =>
  sourceVersionHash(c.resume, c.target, c.maskCurrent, roleId, bulletId);
export function useCommittedContext(ctx: Context) {
  const live = useRef<Context | null>(null);
  useLayoutEffect(() => {
    live.current = ctx;
    return () => {
      live.current = null;
    };
  }, [ctx]);
  return live;
}

type Row = {
  ticket: number;
  context: Context;
  text: string;
  framework: TailorProposal["framework"];
  proposal?: TailorProposal;
  status:
    | "verified"
    | "draft"
    | "editing"
    | "checking"
    | "accepting"
    | "withheld"
    | "failed"
    | "stale";
};
type Props = {
  initial: TailorProposal;
  baseline: Context;
  ctx: Context;
  onReject: () => void;
  onAccept: (
    c: Context,
    p: TailorProposal,
    hash: string,
    current: () => boolean,
  ) => boolean;
};

export function ApprovalRow({
  initial,
  baseline,
  ctx,
  onReject,
  onAccept,
}: Props) {
  const [row, setRow] = useState<Row>({
    ticket: 0,
    context: baseline,
    text: initial.text,
    framework: initial.framework,
    proposal: initial,
    status: "verified",
  });
  const textarea = useRef<HTMLTextAreaElement>(null);
  const live = useCommittedContext(ctx);
  const clock = useMemo(requestClock, []);
  const { roleId, bulletId } = initial;
  const win = locateWin(ctx.resume, roleId, bulletId);
  const masked = !win || isRoleMasked(win.role, ctx.maskCurrent);
  const safe = canDisplay(row.text, masked);
  const stale = row.context !== ctx || row.status === "stale";
  const verified =
    !stale && safe && row.status === "verified" ? row.proposal : undefined;
  function edit(text: string, framework: Row["framework"]) {
    const ticket = clock.next();
    setRow({ ticket, context: ctx, text, framework, status: "draft" }); // erase the receipt, not just its badge
  }
  async function check(input: Row, accept: boolean) {
    if (!clock.owns(input.ticket) || live.current !== ctx) return; // queued debounce or click from an obsolete render
    const ticket = clock.next();
    const current = () => live.current === ctx && clock.owns(ticket);
    const draft: Row = {
      ticket,
      context: ctx,
      text: input.text,
      framework: input.framework,
      status: accept ? "accepting" : "checking",
    };
    if (!current()) return;
    if (
      !win?.bullet.confirmedWin ||
      !canDisplay(input.text, masked) ||
      !input.text.trim()
    ) {
      setRow({ ...draft, status: "withheld" });
      return;
    }
    setRow(draft);
    try {
      const sourceVersionHash = await hashFor(ctx, roleId, bulletId);
      if (!current()) return;
      if (
        accept &&
        (!input.proposal ||
          sourceVersionHash !== input.proposal.sourceVersionHash)
      ) {
        setRow({ ...draft, status: "stale" });
        return;
      }
      const change: Edit = {
        roleId,
        bulletId,
        sourceVersionHash,
        text: input.text,
        framework: input.framework,
      };
      const result = await askServer(ctx, change);
      if (!current()) return;
      const p = verifiedEdit(result.proposals, change);
      if (!p || !canDisplay(p.text, masked)) {
        setRow({ ...draft, status: "withheld" });
        return;
      }
      if (
        accept &&
        input.proposal &&
        p.badge === input.proposal.badge &&
        p.words === input.proposal.words &&
        p.lines === input.proposal.lines
      ) {
        if (!onAccept(ctx, p, sourceVersionHash, current) && current())
          setRow({ ...draft, status: "stale" });
      } else {
        setRow({ ...draft, status: "verified", proposal: p }); // verification, including freshness recovery, NEVER commits
      }
    } catch (e) {
      if (current())
        setRow({
          ...draft,
          status: e instanceof RevisionConflict ? "stale" : "failed",
        });
    }
  }
  useEffect(() => {
    if (row.status !== "draft" || stale) return;
    const timer = window.setTimeout(() => {
      void check(row, false);
    }, 400);
    return () => window.clearTimeout(timer);
    // The immutable draft and context capture every input to the request. Tickets and the
    // committed-context ref also protect the time between request completion and a React commit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row, ctx, stale]);

  if (!win?.bullet.confirmedWin) return null;
  const original = win.bullet.finalBullet;
  return (
    <article
      className="space-y-3 rounded-lg border border-slate-200 bg-white p-3"
      data-testid="tailor-diff"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-semibold">
          Bullet {win.role.bullets.indexOf(win.bullet) + 1}
        </h5>
        {verified?.badge && (
          <span
            className={`shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-bold ${verified.badge === "Outcome Front-Loaded" ? "bg-emerald-100 text-emerald-900" : "bg-slate-100 text-slate-700"}`}
          >
            {verified.badge}
          </span>
        )}
      </div>
      {stale ? (
        <p role="status" className="text-xs text-amber-900">
          Source or settings changed. This comparison is out of date. Reverify
          or regenerate, then review again.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 rounded-md bg-slate-50 p-2.5">
            <h6 className="text-xs font-bold text-slate-700">
              Original · {win.bullet.framework}
            </h6>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">
              {canDisplay(original, masked)
                ? original || "No final bullet yet."
                : "Original concealed by confidentiality mask."}
            </p>
          </div>
          <div className="min-w-0 rounded-md bg-sky-50 p-2.5">
            <label className="block text-xs font-bold text-slate-700">
              {verified ? "Proposed · verified" : "Edit draft · not approved"}
              {safe && (
                <textarea
                  ref={textarea}
                  rows={4}
                  className={field}
                  value={row.text}
                  onChange={(e) => edit(e.target.value, row.framework)}
                />
              )}
            </label>
            {!safe && (
              <div className="mt-2 text-xs">
                Draft concealed by confidentiality mask.{" "}
                <button
                  type="button"
                  className={button}
                  onClick={() => edit("", row.framework)}
                >
                  Replace concealed draft
                </button>
              </div>
            )}
            <label className="mt-2 block text-xs font-medium">
              Framework
              <select
                className={field}
                value={row.framework}
                onChange={(e) =>
                  edit(row.text, e.target.value as Row["framework"])
                }
              >
                <option>XYZ</option>
                <option>CAR</option>
              </select>
            </label>
          </div>
        </div>
      )}
      <div aria-live="polite" className="text-xs text-slate-600">
        {verified &&
          `${verified.words} words · ${verified.lines} estimated ${verified.lines === 1 ? "line" : "lines"}. Editing requires fresh verification.`}
        {!stale &&
          row.status === "withheld" &&
          "Withheld. This wording did not pass the evidence or writing checks. Edit it, or confirm additional evidence and regenerate."}
        {!stale &&
          row.status === "failed" &&
          "Verification unavailable. Nothing was approved."}
        {!stale &&
          (row.status === "draft" || row.status === "checking") &&
          "Checking this edit against the confirmed win…"}
        {!stale &&
          row.status === "accepting" &&
          "Rechecking the exact wording before applying…"}
      </div>
      <div className="flex flex-wrap gap-2">
        {verified && (
          <button
            type="button"
            className={primary}
            onClick={() => void check(row, true)}
          >
            Accept
          </button>
        )}
        {verified && (
          <button
            type="button"
            className={button}
            onClick={() => {
              const ticket = clock.next();
              setRow({
                ticket,
                context: ctx,
                text: row.text,
                framework: row.framework,
                status: "editing",
              });
              textarea.current?.focus();
            }}
          >
            Edit
          </button>
        )}
        {(stale || row.status === "failed" || row.status === "editing") &&
          safe && (
            <button
              type="button"
              className={button}
              onClick={() => void check(row, false)}
            >
              Reverify against current source
            </button>
          )}
        <button
          type="button"
          className={button}
          onClick={() => {
            clock.next();
            onReject();
          }}
        >
          Reject
        </button>
      </div>
    </article>
  );
}
