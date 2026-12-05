import React from "react";
import { TEMPLATE_LAYOUTS } from "../../lib/export/resumeBlocks";
import { ResumePage, type TemplateProps, type TemplateTheme } from "./common";

/**
 * ClassicExecutive — centered name, ruled section headings, summary-first chronological order
 * Single column, no tables/boxes/icons. Renders the Scope & Attainment Header directly under
 * each role line and above the bullets (via the shared <ExperienceEntry>).
 */
const L = TEMPLATE_LAYOUTS.ClassicExecutive;

export const ClassicExecutive_THEME: TemplateTheme = {
  nameAlign: L.nameAlign,
  nameScale: L.nameScale,
  headingRule: L.headingRule,
  headingWeight: 700,
  roleGapPt: 7,
};

export function ClassicExecutive({ resume }: TemplateProps) {
  return <ResumePage resume={resume} theme={ClassicExecutive_THEME} />;
}
