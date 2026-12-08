"use client";

import React, { useEffect, useRef, useState, type ReactNode } from "react";

/** 8.5in at 96 dpi — the fixed width every template paper renders at. */
export const PAPER_WIDTH_PX = 816;

/**
 * Presentation-only wrapper for the 8.5" x 11" resume paper. "Fit width" scales the paper
 * down (never up) to the preview column with CSS zoom; "100%" shows it at true size and
 * scrolls horizontally. The template output itself is never modified.
 */
export function PaperPreview({ children }: { children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [hostWidth, setHostWidth] = useState(0);
  const [fit, setFit] = useState(true);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const measure = () => setHostWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = fit && hostWidth > 0 ? Math.min(1, hostWidth / PAPER_WIDTH_PX) : 1;

  const btn = (active: boolean) =>
    `whitespace-nowrap px-2.5 py-1 font-semibold ${
      active ? "bg-slate-900 text-white" : "bg-white text-slate-800 hover:bg-slate-50"
    }`;

  return (
    <div data-testid="paper-preview">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
        <span>
          US Letter, 8.5&quot; × 11&quot;
          {scale < 1 ? ` · shown at ${Math.round(scale * 100)}%` : ""}
        </span>
        <div role="group" aria-label="Preview zoom" className="flex overflow-hidden rounded-md border border-slate-300">
          <button type="button" aria-pressed={fit} data-zoom="fit" onClick={() => setFit(true)} className={btn(fit)}>
            Fit width
          </button>
          <button type="button" aria-pressed={!fit} data-zoom="actual" onClick={() => setFit(false)} className={btn(!fit)}>
            100%
          </button>
        </div>
      </div>
      {/* Preview stage: follows the workspace theme (dark behind the sheet in dark mode). */}
      <div data-testid="paper-stage" className="min-w-0 rounded-lg bg-slate-100 p-2">
        <div ref={hostRef} className="min-w-0 overflow-x-auto">
          {/* The sheet itself is print-accurate in BOTH themes: white paper, dark ink (light-scope
              restores the light palette inside it), matching the white .docx / .pdf exports. */}
          <div
            data-testid="paper-sheet"
            data-paper-scale={scale.toFixed(3)}
            className="light-scope w-max bg-white text-black shadow-lg ring-1 ring-slate-300"
            style={{ zoom: scale }}
          >
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
