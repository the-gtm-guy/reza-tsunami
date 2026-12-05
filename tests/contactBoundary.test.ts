import assert from "node:assert/strict";
import test from "node:test";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";
import { buildExportRequestBody } from "../src/lib/export/client.ts";
import { bytesOf, maskSafeSample, postExport } from "./helpers.ts";
import { assertContactDownload } from "./contactAssertions.ts";

for (const templateId of TEMPLATE_IDS)
  for (const maskCurrentRoles of [false, true]) {
    test(`${templateId}: top-body contact survives the download path with quota masking ${maskCurrentRoles ? "on" : "off"}`, async () => {
      const r = maskSafeSample();
      r.templateSettings.templateId = templateId;
      r.contact = {
        fullName: "Quinn Contact",
        email: "quinn+qa@apply.test",
        phone: "+1 (415) 555-0142",
        cityState: "Oakland, CA",
        linkedinUrl: "https://linkedin.com/in/quinn-qa",
        portfolioUrl: "https://quinn.test/work?a=one&b=two",
      };
      r.targetHeadline = "Commercial Operations Lead";
      const body = JSON.parse(buildExportRequestBody(r, { maskCurrentRoles }));
      for (const kind of ["docx", "pdf"] as const) {
        const res = await postExport(kind, body);
        assert.equal(res.status, 200);
        const text = await assertContactDownload(
          kind,
          await bytesOf(res),
          r.contact,
          r.targetHeadline,
        );
        assert.equal(
          text.includes("$2.45M"),
          !maskCurrentRoles,
          `${kind}: financial mask still changes the output`,
        );
      }
    });
  }
test("optional contact fields are omitted cleanly without empty separators or a substitute identity", async () => {
  const r = maskSafeSample();
  r.contact.phone = "";
  r.contact.cityState = "";
  r.contact.linkedinUrl = "";
  r.contact.portfolioUrl = "";
  for (const kind of ["docx", "pdf"] as const) {
    const res = await postExport(kind, JSON.parse(buildExportRequestBody(r)));
    assert.equal(res.status, 200);
    await assertContactDownload(
      kind,
      await bytesOf(res),
      r.contact,
      r.targetHeadline,
    );
  }
});
