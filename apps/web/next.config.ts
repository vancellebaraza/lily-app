import type { NextConfig } from "next";

const apiBase = process.env.API_BASE_URL ?? "http://localhost:8010";
// "staging" or "production" (default). Staging tells search engines to ignore the site.
const isStaging = process.env.NEXT_PUBLIC_SITE_ENV === "staging";
const isLive = process.env.NEXT_PUBLIC_API_MODE === "live";

const nextConfig: NextConfig = {
  output: "standalone",
  // Only the live-bundle check sets this, so it does not touch the normal .next folder.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  // The dev-only "N" badge sat over the phone tab bar and swallowed taps in the browser tests.
  devIndicators: false,
  // 75 is the default. 90 is for the large hero photo, where compression shows most. 85 is the login photo.
  images: { qualities: [75, 85, 90] },
  async headers() {
    const rule = (source: string, headers: { key: string; value: string }[]) => ({ source, headers });
    const cache = (value: string) => [{ key: "Cache-Control", value }];

    // Every page. No strict Content-Security-Policy yet: it needs testing on every screen first.
    const everywhere = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
      ...(isStaging ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] : []),
    ];

    // Signed-in screens: the page itself is the same for everyone, but it must never sit in a shared
    // cache (Cloudflare, a proxy), and the browser should not keep it either.
    const signedIn = "private, no-cache, no-store, max-age=0, must-revalidate";
    // Pages that carry a one-time token in the address: no referrer, and no cache of any kind.
    const noReferrer = [{ key: "Referrer-Policy", value: "no-referrer" }];

    return [
      rule("/:path*", everywhere),
      ...["/seeker/:path*", "/employer/:path*", "/admin/:path*", "/pending-approval"].map((s) => rule(s, cache(signedIn))),
      ...["/verify-email", "/forgot-password", "/reset-password"].map((s) => rule(s, [...noReferrer, ...cache(signedIn)])),
      // Public pages: always ask the server if the page changed. A year-old page would point at
      // script files that a newer deploy has removed.
      ...["/", "/login", "/signup"].map((s) => rule(s, cache("public, max-age=0, must-revalidate"))),
      // The health check is never cached.
      rule("/healthz", cache("no-store")),
      // Pictures in /public keep their names, so one day, not a year.
      rule("/images/:path*", cache("public, max-age=86400")),
    ];
  },
  async rewrites() {
    // In live mode the browser talks to one origin and Next forwards /api to the backend.
    if (!isLive) return [];
    return [{ source: "/api/:path*", destination: `${apiBase}/api/:path*` }];
  },
};

export default nextConfig;
