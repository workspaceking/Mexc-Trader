import "./globals.css";
import type { ReactNode } from "react";

export const metadata = {
  title: "MEXC Discipline",
  description: "Execution discipline engine — not a signal bot.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
