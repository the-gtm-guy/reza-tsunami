/** @type {import('next').NextConfig} */
const nextConfig = {
  // docx / pdf-lib / mammoth / pdf-parse run only in Node route handlers; keep them out of the client bundle.
  serverExternalPackages: ["docx", "pdf-lib", "mammoth", "pdf-parse", "jszip"],
};
export default nextConfig;
