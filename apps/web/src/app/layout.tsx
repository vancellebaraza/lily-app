import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { isStaging, siteUrl } from "@/lib/siteEnv";
import { Providers } from "./providers";

// Self-hosted at build time by Next. No request to Google when a visitor opens the app.
const body = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-body-face",
});
const heading = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  display: "swap",
  variable: "--font-heading-face",
});

// The admin console faces (admin and superadmin only, see styles/admin-theme.css). Served from our own
// origin and not preloaded, so seeker and employer pages never download them.
const adminSans = localFont({
  src: "../../node_modules/@fontsource-variable/jost/files/jost-latin-wght-normal.woff2",
  variable: "--font-ac-sans-face",
  weight: "100 900",
  display: "swap",
  preload: false,
});
const adminSerif = localFont({
  src: "../../node_modules/@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2",
  variable: "--font-ac-serif-face",
  weight: "300 700",
  display: "swap",
  preload: false,
  adjustFontFallback: "Times New Roman",
});

const SITE_TITLE = "Apptitude · Find jobs. Grow your career.";
const SITE_DESCRIPTION =
  "Apptitude connects job seekers and employers across Kenya: find work, hire people, and build skills with short courses.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Apptitude",
  description: SITE_DESCRIPTION,
  applicationName: "Apptitude",
  // The brand files live in public/ under their own names. The manifest comes from app/manifest.ts.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon-16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    siteName: "Apptitude",
    locale: "en_KE",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Apptitude. Find jobs. Grow your career." }],
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: "/og-image.png", alt: "Apptitude. Find jobs. Grow your career." }],
  },
  // Staging is a demo site. The header and robots.txt say the same.
  ...(isStaging ? { robots: { index: false, follow: false } } : {}),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Same value as --color-canvas in tokens.css. A test keeps the two in step.
  themeColor: "#f5f5f7",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${heading.variable} ${adminSans.variable} ${adminSerif.variable}`}>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-3"
        >
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
