/**
 * "staging" or "production" (the default). Read at build time, so it is a Docker build argument.
 * Staging sends noindex everywhere and a robots.txt that disallows everything.
 */
export const isStaging = process.env.NEXT_PUBLIC_SITE_ENV === "staging";
