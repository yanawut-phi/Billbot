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
  themeColor: "#000000",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th" className={font.variable}>
      <body>{children}</body>
    </html>
  );
}
