import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Yukti — Voice Operations Workspace",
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
        {children}
      </body>
    </html>
  );
}