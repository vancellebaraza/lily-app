import type { NextConfig } from "next";

const apiBase = process.env.API_BASE_URL ?? "http://localhost:8010";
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
    // These pages carry one-time tokens in the address, so the browser must not pass it on.
    const noReferrer = [{ key: "Referrer-Policy", value: "no-referrer" }];
    return ["/verify-email", "/forgot-password", "/reset-password"].map((source) => ({
      source,
      headers: noReferrer,
    }));
  },
  async rewrites() {
    // In live mode the browser talks to one origin and Next forwards /api to the backend.
    if (!isLive) return [];
    return [{ source: "/api/:path*", destination: `${apiBase}/api/:path*` }];
  },
};

export default nextConfig;
