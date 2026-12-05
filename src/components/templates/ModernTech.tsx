import React from "react";
import { TEMPLATE_LAYOUTS } from "../../lib/export/resumeBlocks";
import { ResumePage, type TemplateProps, type TemplateTheme } from "./common";

/**
 * ModernTech — left-aligned name, no rules, skills directly after the summary
 * Single column, no tables/boxes/icons. Renders the Scope & Attainment Header directly under
 * each role line and above the bullets (via the shared <ExperienceEntry>).
 */
const L = TEMPLATE_LAYOUTS.ModernTech;

export const ModernTech_THEME: TemplateTheme = {
  nameAlign: L.nameAlign,
  nameScale: L.nameScale,
  headingRule: L.headingRule,
  headingWeight: 600,
  roleGapPt: 6,
};

export function ModernTech({ resume }: TemplateProps) {
  return <ResumePage resume={resume} theme={ModernTech_THEME} />;
}
