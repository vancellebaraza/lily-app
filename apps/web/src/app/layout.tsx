import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lily",
  description: "Find work and find people to hire in Kenya.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
