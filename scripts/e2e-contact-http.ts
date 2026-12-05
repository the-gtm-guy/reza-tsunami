/** Smoke the built server, including the actual browser-side download projection.
 * No credentials or outside requests. Use BASE_URL to select the local server. */
import assert from "node:assert/strict";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";
import { buildExportRequestBody } from "../src/lib/export/client.ts";
import { maskSafeSample } from "../tests/helpers.ts";
import { assertContactDownload } from "../tests/contactAssertions.ts";

const origin = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const r = maskSafeSample();
r.contact = {
  fullName: "Production QA",
  email: "contact+check@candidate.test",
  phone: "+1 415 555 0172",
  cityState: "Fremont, CA",
  linkedinUrl: "https://linkedin.com/in/test-candidate",
  portfolioUrl: "https://portfolio.test/projects?one=1&two=2",
};
r.targetHeadline = "Service Operations Lead";
let count = 0;
for (const id of TEMPLATE_IDS)
  for (const maskCurrentRoles of [false, true]) {
    r.templateSettings.templateId = id;
    for (const kind of ["docx", "pdf"] as const) {
      const res = await fetch(new URL(`/api/export-${kind}`, origin), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: buildExportRequestBody(r, { maskCurrentRoles }),
      });
      assert.equal(res.status, 200, `${kind}: HTTP status`);
      const text = await assertContactDownload(
        kind,
        new Uint8Array(await res.arrayBuffer()),
        r.contact,
        r.targetHeadline,
      );
      assert.equal(text.includes("$2.45M"), !maskCurrentRoles);
      assert.doesNotMatch(
        text,
        /STAR-SECRET|interviewStarNotes|rawText|verifiedMetrics|confirmedWin|sourceVersionHash|Outcome Front-Loaded|Qualitative CAR/,
      );
      count++;
    }
    console.log(
      `PASS ${id} · mask ${maskCurrentRoles ? "on" : "off"} · DOCX + PDF`,
    );
  }
console.log(
  `PASS: name and all five visible contact channels in ${count} production downloads`,
);
