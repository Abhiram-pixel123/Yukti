import "./globals.css";
import type { Metadata } from "next";
import { I18nProvider } from "@/lib/i18n";

export const metadata: Metadata = {
  description: "Your Business. Your Voice. Your Intelligence.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="antialiased bg-[#f3f8f8] text-slate-900">
        <I18nProvider>{children}</I18nProvider>
      </body>
    </html>
  );
}