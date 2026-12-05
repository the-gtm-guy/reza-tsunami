import React from "react";
import { TEMPLATE_LAYOUTS } from "../../lib/export/resumeBlocks";
import { ResumePage, type TemplateProps, type TemplateTheme } from "./common";

/**
 * CorporateStandard — left-aligned, ruled headings, conservative chronological order
 * Single column, no tables/boxes/icons. Renders the Scope & Attainment Header directly under
 * each role line and above the bullets (via the shared <ExperienceEntry>).
 */
const L = TEMPLATE_LAYOUTS.CorporateStandard;

export const CorporateStandard_THEME: TemplateTheme = {
  nameAlign: L.nameAlign,
  nameScale: L.nameScale,
  headingRule: L.headingRule,
  headingWeight: 700,
  roleGapPt: 6,
};

export function CorporateStandard({ resume }: TemplateProps) {
  return <ResumePage resume={resume} theme={CorporateStandard_THEME} />;
}
