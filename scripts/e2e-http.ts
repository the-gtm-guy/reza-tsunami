// Live HTTP check against a running server:  npm run build && npx next start -p 3100
//   node scripts/e2e-http.ts
import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import {
  asUserProfile,
  makeSampleResume,
  withMaskSafeCurrentRoleBullets,
} from "../src/lib/sample/sampleResume.ts";

const base = process.env.BASE_URL ?? "http://localhost:3100";
const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
let failures = 0;
const check = (label: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  — " + detail : ""}`);
  if (!ok) failures++;
};

const real = asUserProfile(makeSampleResume());
const safe = withMaskSafeCurrentRoleBullets(real);

// 1. normal exports
for (const kind of ["docx", "pdf"] as const) {
  const r = await post(`/api/export-${kind}`, { resume: real });
  check(`${kind} 200 for a real profile`, r.status === 200, r.headers.get("content-disposition") ?? "");
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = kind === "docx" ? (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value : (await pdfParse(new Uint8Array(bytes))).text;
  check(`${kind} contains the Scope header`, text.includes("Scope: Mid-Market FinTech"));
}

// 2. demo refused
for (const kind of ["docx", "pdf"] as const) {
  const r = await post(`/api/export-${kind}`, { resume: makeSampleResume() });
  check(`${kind} 422 for the fictional demo`, r.status === 422, JSON.stringify((await r.json()).preflight?.map((i: { code: string }) => i.code)));
}

// 3. masking: raw $ bullet withheld, mask-safe content released
for (const kind of ["docx", "pdf"] as const) {
  const leak = await post(`/api/export-${kind}`, { resume: real, options: { maskCurrentRoles: true } });
  check(`${kind} 422 when a masked role's bullet shows raw $`, leak.status === 422 && (await leak.json()).preflight.some((i: { code: string }) => i.code === "MASK_DOLLAR_LEAK"));
  const ok = await post(`/api/export-${kind}`, { resume: safe, options: { maskCurrentRoles: true } });
  check(`${kind} 200 for mask-safe content`, ok.status === 200);
}

// 4. scaffold / STAR blocked
const scaffold = structuredClone(real);
scaffold.workExperience[0].bullets[1].finalBullet = "Generated [YOUR PIPELINE $] in pipeline.";
check("docx 422 for unresolved [..] scaffold", (await post("/api/export-docx", { resume: scaffold })).status === 422);

// 5. PDF unicode gate
const polish = structuredClone(real);
polish.contact.fullName = "Błażej Śliwiński";
const gated = await post("/api/export-pdf", { resume: polish });
check("pdf 409 for a non-WinAnsi name", gated.status === 409, JSON.stringify((await gated.json()).characters));
const accepted = await post("/api/export-pdf", { resume: polish, options: { acceptPdfCharacterSubstitution: true } });
check("pdf 200 once the user accepts the replacements", accepted.status === 200, `substituted=${accepted.headers.get("x-export-substituted-chars")}`);
check("docx keeps the real name", (await mammoth.extractRawText({ buffer: Buffer.from(await (await post("/api/export-docx", { resume: polish })).arrayBuffer()) })).value.includes("Błażej Śliwiński"));

// 6. error handling
check("invalid resume -> 422", (await post("/api/export-docx", { resume: { contact: { fullName: "X" } } })).status === 422);
check("non-json -> 400/422", [400, 422].includes((await fetch(base + "/api/export-pdf", { method: "POST", body: "not json" })).status));

console.log(failures ? `\n${failures} FAILED` : "\nall e2e checks passed");
process.exit(failures ? 1 : 0);
