// Writes sample exports (masked / unmasked, all templates) to a folder for eyeballing.
import fs from "node:fs";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { applyMaskToCurrentRoles } from "../src/lib/resume/mask.ts";
import { renderResumeDocx } from "../src/lib/export/docx.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";

const out = process.argv[2] ?? "samples";
fs.mkdirSync(out, { recursive: true });
for (const id of TEMPLATE_IDS) {
  for (const mask of [false, true]) {
    const base = makeSampleResume();
    base.templateSettings.templateId = id;
    const r = applyMaskToCurrentRoles(base, mask);
    const tag = `${id}_${mask ? "masked" : "full"}`;
    fs.writeFileSync(`${out}/${tag}.docx`, await renderResumeDocx(r));
    fs.writeFileSync(`${out}/${tag}.pdf`, (await renderResumePdf(r)).bytes);
  }
}
console.log("wrote", fs.readdirSync(out).length, "files to", out);
