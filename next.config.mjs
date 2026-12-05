/** @type {import('next').NextConfig} */
const nextConfig = {
  // docx / pdf-lib run only in Node route handlers; keep them out of the client bundle.
  serverExternalPackages: ["docx", "pdf-lib"],
};
export default nextConfig;
