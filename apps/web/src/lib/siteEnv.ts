/**
 * "staging" or "production" (the default). Read at build time, so it is a Docker build argument.
 * Staging sends noindex everywhere and a robots.txt that disallows everything.
 */
/** The public address of the site, for absolute links in share previews (Open Graph, Twitter). Build time. */
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3010";

export const isStaging = process.env.NEXT_PUBLIC_SITE_ENV === "staging";
