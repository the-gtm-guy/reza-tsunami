import React from "react";
import { TEMPLATE_LAYOUTS } from "../../lib/export/resumeBlocks";
import { ResumePage, type TemplateProps, type TemplateTheme } from "./common";

/**
 * HybridPivot — summary and skills first (pivot-friendly), then experience
 * Single column, no tables/boxes/icons. Renders the Scope & Attainment Header directly under
 * each role line and above the bullets (via the shared <ExperienceEntry>).
 */
const L = TEMPLATE_LAYOUTS.HybridPivot;

export const HybridPivot_THEME: TemplateTheme = {
  nameAlign: L.nameAlign,
  nameScale: L.nameScale,
  headingRule: L.headingRule,
  headingWeight: 700,
  roleGapPt: 6,
};

export function HybridPivot({ resume }: TemplateProps) {
  return <ResumePage resume={resume} theme={HybridPivot_THEME} />;
}
