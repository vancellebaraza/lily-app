import type { MetadataRoute } from "next";

/** The web app manifest (served at /manifest.webmanifest and linked by Next). Icons are the brand files in public/. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Apptitude",
    short_name: "Apptitude",
    description: "Find jobs and grow your career in Kenya.",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#3b0f8c",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
