import type { MetadataRoute } from "next";

/** The brand navy, the same as the console sidebar (--color-ac-side). Also the splash screen colour. */
export const BRAND_NAVY = "#0a2638";

/** The web app manifest (served at /manifest.webmanifest and linked by Next). Icons are the brand files in public/. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Apptitude",
    short_name: "Apptitude",
    description: "Find jobs and grow your career in Kenya.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: BRAND_NAVY,
    theme_color: BRAND_NAVY,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // For job seekers. Anyone else who uses one is taken to their own home.
    shortcuts: [
      {
        name: "Jobs",
        short_name: "Jobs",
        url: "/seeker/jobs",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
      {
        name: "My profile",
        short_name: "Profile",
        url: "/seeker/profile",
        icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }],
      },
    ],
  };
}
