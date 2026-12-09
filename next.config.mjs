/**
 * Site-wide HTTP security headers. Exported so tests can assert the exact policy.
 * (Rate limiting and per-request API headers live in src/middleware.ts.)
 */
export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), browsing-topics=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // Framing/base/form/object restrictions only — no script-src, so Next.js hydration is unaffected.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  // Browsers ignore HSTS over plain http (local dev); on your HTTPS custom domain it pins TLS.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

/** Resume / PII API routes: never cache, never index. */
export const API_HEADERS = [
  { key: "Cache-Control", value: "no-store" },
  { key: "Pragma", value: "no-cache" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Desktop (Electron) packaging only: `NEXT_OUTPUT=standalone` makes `next build` also emit
  // .next/standalone/server.js. Left unset (Vercel, Docker, `next start`, tests, smokes) `output`
  // stays undefined, so those builds are byte-for-byte what they were before the desktop app.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" } : {}),
  // docx / pdf-lib / mammoth / pdf-parse run only in Node route handlers; keep them out of the client bundle.
  serverExternalPackages: ["docx", "pdf-lib", "mammoth", "pdf-parse", "jszip"],
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: "/api/:path*", headers: API_HEADERS },
    ];
  },
};
export default nextConfig;
