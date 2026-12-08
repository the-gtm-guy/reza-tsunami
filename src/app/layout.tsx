import "./globals.css";
import type { ReactNode } from "react";
import { THEME_INIT_SCRIPT } from "../lib/ui/theme";

export const metadata = {
  title: "ATS-Proof Resume Builder",
  description: "Scope & Attainment Header preview with ATS-safe .docx and .pdf export",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning: the inline script below may add the `dark` class to <html> before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="bg-slate-100 text-slate-900 antialiased">{children}</body>
    </html>
  );
}
