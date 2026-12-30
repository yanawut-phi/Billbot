import type { Metadata, Viewport } from "next";
import { Anuphan } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

const font = Anuphan({
  subsets: ["thai", "latin"],
  variable: "--font",
  display: "swap",
});

export const metadata: Metadata = {
  title: "สมุดรายรับรายจ่าย",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#dfe8e3" },
    { media: "(prefers-color-scheme: dark)", color: "#10201c" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th" className={font.variable}>
      <body>{children}</body>
    </html>
  );
}
