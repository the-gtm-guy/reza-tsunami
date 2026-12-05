"use client";

import React, { useRef, useState } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import type {
  ImportedDateWarning,
  ParsedResumeResult,
} from "../../lib/import/resumeParser";

const MAX_CLIENT_BYTES = 5 * 1024 * 1024;

export interface ResumeImportCardProps {
  currentResume: ResumeData;
  onImported: (
    nextResume: ResumeData,
    ambiguousDates: ImportedDateWarning[],
  ) => void;
  onFocusRoleDates?: (roleId: string) => void;
}

export function ResumeImportCard({
  currentResume,
  onImported,
  onFocusRoleDates,
}: ResumeImportCardProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<ParsedResumeResult | null>(null);
  const [previousSnapshot, setPreviousSnapshot] = useState<ResumeData | null>(
    null,
  );

  async function handleFile(file: File) {
    setError("");
    const lower = file.name.toLowerCase();
    if (!/\.(?:pdf|docx|txt)$/.test(lower)) {
      setError("Unsupported file type. Upload a .pdf, .docx, or .txt resume.");
      return;
    }
    if (file.size === 0) {
      setError("This file is empty.");
      return;
    }
    if (file.size > MAX_CLIENT_BYTES) {
      setError("File exceeds the 5 MB upload limit.");
      return;
    }

    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);

      const res = await fetch("/api/parse-resume", {
        method: "POST",
        cache: "no-store",
        body: form,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          (body && typeof body.error === "string" && body.error) ||
            "Could not parse this resume file.",
        );
        return;
      }

      const parsed = body as ParsedResumeResult;
      setPreviousSnapshot(currentResume);
      setSummary(parsed);
      onImported(parsed.resume, parsed.ambiguousDates ?? []);
    } catch {
      setError("Upload failed. Check your connection and retry.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <section
      aria-labelledby="import-resume-heading"
      data-testid="resume-import-card"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Tab 1 · Import Existing Resume
          </span>
          <h2
            id="import-resume-heading"
            className="mt-0.5 text-base font-bold text-slate-900"
          >
            Upload .pdf, .docx, or .txt (In-Memory Only)
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Processed strictly in memory with zero disk storage or PII logging.
            Metrics are preserved verbatim — nothing is invented, and ambiguous
            dates stay unconfirmed until you verify them below.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            className="hidden"
            aria-label="Import existing resume file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
            }}
          />
          <button
            type="button"
            disabled={busy}
            data-testid="import-resume-button"
            onClick={() => inputRef.current?.click()}
            className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? "Parsing in memory…" : "Import Existing Resume"}
          </button>
          {previousSnapshot && (
            <button
              type="button"
              onClick={() => {
                onImported(previousSnapshot, []);
                setPreviousSnapshot(null);
                setSummary(null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Undo import
            </button>
          )}
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
        >
          {error}
        </p>
      )}

      {summary && (
        <div
          role="status"
          data-testid="import-resume-summary"
          className="mt-3 space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-slate-800"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-950">
              Imported {summary.resume.workExperience.length} role(s),{" "}
              {summary.resume.workExperience.reduce(
                (n, r) => n + r.bullets.length,
                0,
              )}{" "}
              bullet(s), {summary.resume.education.length} education entry(s), and{" "}
              {summary.resume.skills.length} skill(s).
            </span>
            <span className="rounded bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700 ring-1 ring-slate-200">
              {summary.mode === "provider"
                ? "Provider-assisted (contact redacted)"
                : "Deterministic heuristic parser"}
            </span>
          </div>

          {(summary.strippedCredentials.degrees.length > 0 ||
            summary.strippedCredentials.certifications.length > 0) && (
            <p className="text-emerald-950">
              <strong>Display name cleaned:</strong> Stripped{" "}
              {[
                ...summary.strippedCredentials.degrees,
                ...summary.strippedCredentials.certifications,
              ].join(", ")}{" "}
              from your name header and placed them in Education / Certifications.
            </p>
          )}

          {summary.ambiguousDates.length > 0 && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-amber-950">
              <p className="font-semibold">
                {summary.ambiguousDates.length} role(s) need date confirmation
                before tailoring or exporting:
              </p>
              <ul className="mt-1 space-y-1">
                {summary.ambiguousDates.map((w) => (
                  <li key={w.roleId} className="flex flex-wrap items-center gap-2">
                    <span>
                      <strong>
                        {w.roleTitle} @ {w.company}
                      </strong>{" "}
                      ({w.rawDateText} → {w.normalizedStart} – {w.normalizedEnd}
                      ): {w.reason}
                    </span>
                    {onFocusRoleDates && (
                      <button
                        type="button"
                        onClick={() => onFocusRoleDates(w.roleId)}
                        className="font-semibold underline"
                      >
                        Confirm date
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {summary.warnings.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-slate-700">
              {summary.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
