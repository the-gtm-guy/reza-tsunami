import type { ComponentType } from "react";
import type { TemplateId } from "../../lib/schema/resumeSchema";
import type { TemplateProps } from "./common";
import { ClassicExecutive } from "./ClassicExecutive";
import { ModernTech } from "./ModernTech";
import { CorporateStandard } from "./CorporateStandard";
import { HybridPivot } from "./HybridPivot";

export { ClassicExecutive, ModernTech, CorporateStandard, HybridPivot };
export { ScopeAttainmentHeader } from "./common";

export const TEMPLATE_COMPONENTS: Record<TemplateId, ComponentType<TemplateProps>> = {
  ClassicExecutive,
  ModernTech,
  CorporateStandard,
  HybridPivot,
};
