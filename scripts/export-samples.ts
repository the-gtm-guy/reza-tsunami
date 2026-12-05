// Writes sample exports (full / masked, all templates) to a folder for eyeballing.
// Uses the fixture presented as a real profile and mask-safe bullets, because the export
// preflight (correctly) refuses the demo flag and refuses raw $ figures in a masked role.
import fs from "node:fs";
import {
  asUserProfile,
  makeSampleResume,
  withMaskSafeCurrentRoleBullets,
} from "../src/lib/sample/sampleResume.ts";
import { applyMaskToCurrentRoles } from "../src/lib/resume/mask.ts";
import { renderResumeDocx } from "../src/lib/export/docx.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { preflightResume } from "../src/lib/export/preflight.ts";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";

const out = process.argv[2] ?? "samples";
fs.mkdirSync(out, { recursive: true });
for (const id of TEMPLATE_IDS) {
  for (const mask of [false, true]) {
    const base = withMaskSafeCurrentRoleBullets(asUserProfile(makeSampleResume()));
    base.templateSettings.templateId = id;
    const r = applyMaskToCurrentRoles(base, mask);
    const gate = preflightResume(r);
    if (!gate.ok) throw new Error(`preflight blocked ${id} mask=${mask}: ${gate.issues.map((i) => i.code).join(",")}`);
    const tag = `${id}_${mask ? "masked" : "full"}`;
    fs.writeFileSync(`${out}/${tag}.docx`, await renderResumeDocx(r));
    fs.writeFileSync(`${out}/${tag}.pdf`, (await renderResumePdf(r)).bytes);
  }
}
console.log("wrote", fs.readdirSync(out).length, "files to", out);
