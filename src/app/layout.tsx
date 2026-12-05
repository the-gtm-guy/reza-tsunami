import "./globals.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "ATS-Proof Resume Builder",
  description: "Scope & Attainment Header preview with ATS-safe .docx and .pdf export",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-100 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
