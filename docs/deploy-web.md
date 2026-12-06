# Deploying apps/web (Coolify)

The repository is a monorepo (`apps/api`, `apps/web`). The web app has its own `package.json`, lock file
and `Dockerfile` inside `apps/web`, and there is no root `package.json`, so the **build context is
`apps/web`**.

## Coolify settings

| Setting | Value |
| --- | --- |
| Source branch | `frontend` (until it is merged) |
| Build pack | Dockerfile |
| Base directory | `/apps/web` |
| Dockerfile location | `/Dockerfile` (relative to the base directory, so `apps/web/Dockerfile`) |
| Ports Exposes | `3010` (the only port the container listens on) |
| Health check path | `/` or `/healthz` (port 3010, method GET, expects 200) |
| Domain | your domain, `https://…` (Coolify's proxy handles TLS) |

Coolify's own health check can be used as well as the `HEALTHCHECK` already in the Dockerfile
(`wget` against the home page `/` every 30 seconds; the home page makes no call to the API).

## Build arguments (set them under "Build Variables" / "Build Args", not "Runtime")

`NEXT_PUBLIC_*` values are written into the browser code while the image is built, and
`next.config.ts` fixes the `/api` forwarding rule at the same moment. Changing any of these means a
**new build**, not just a restart.

| Name | Default | What it does |
| --- | --- | --- |
| `NEXT_PUBLIC_API_MODE` | `mock` | `mock`: the app runs on its pretend in-browser backend (the demo). `live`: it calls the real API. A live image contains no mock code (`npm run check:live-bundle` proves it). |
| `API_BASE_URL` | `http://localhost:8010` | Only used in `live` mode. Where Next forwards `/api/*`. Must be reachable from the web container, for example `http://api:8000` on Coolify's network. Not a secret. |
| `NEXT_PUBLIC_SITE_ENV` | `production` | Set to `staging` on the demo site: every response gets `X-Robots-Tag: noindex, nofollow`, the pages get a `noindex` meta tag, and `/robots.txt` disallows everything. |

`NEXT_PUBLIC_WS_URL` appears in `.env.example` but nothing in the code reads it yet, so there is
nothing to pass. There are no runtime settings today: the container needs no environment variables
(`PORT=3010` and `HOSTNAME=0.0.0.0` are set in the image).

Demo (staging) set: `NEXT_PUBLIC_API_MODE=mock`, `NEXT_PUBLIC_SITE_ENV=staging`.
Real site set: `NEXT_PUBLIC_API_MODE=live`, `API_BASE_URL=<api address>`, `NEXT_PUBLIC_SITE_ENV=production`.

## Build and run by hand

```bash
docker build -t lily-web apps/web \
  --build-arg NEXT_PUBLIC_API_MODE=mock \
  --build-arg NEXT_PUBLIC_SITE_ENV=staging
docker run --rm -p 3011:3010 lily-web      # http://localhost:3011/
```

The image is multi-stage (`node:24-alpine`): dependencies, build, then a run stage that holds only
`.next/standalone`, `.next/static` and `public`. It runs as the unprivileged `node` user.

## What the app sends (and what Cloudflare may cache)

Checked against a production build:

| Path | Cache-Control sent | Cloudflare |
| --- | --- | --- |
| `/_next/static/*` (hashed JS, CSS, fonts) | `public, max-age=31536000, immutable` | **Cache.** The file name changes when the content does. |
| `/_next/image?…` (resized pictures) | `public, max-age=86400, must-revalidate` | Cache is fine. |
| `/images/*` (public pictures, same name if replaced) | `public, max-age=86400` | Cache is fine; purge after replacing a picture. |
| `/`, `/login`, `/signup` | `public, max-age=0, must-revalidate` (with an ETag) | Do **not** use "Cache Everything" on HTML. Default behaviour (not cached) is right. If you do cache it, respect the origin headers, so it is revalidated each time. A year-old copy of a page would point at script files a later deploy removed. |
| `/seeker/*`, `/employer/*`, `/admin/*`, `/pending-approval` | `private, no-cache, no-store, max-age=0, must-revalidate` | **Never cache.** |
| `/verify-email`, `/forgot-password`, `/reset-password` | same as above, plus `Referrer-Policy: no-referrer` | **Never cache** (one-time tokens in the address). |
| `/api/*` (live mode, forwarded to the backend) | decided by the backend | **Never cache.** |
| `/healthz` | `no-store` | Never cache. |

Cloudflare rules to set:

1. Cache only `/_next/static/*` and `/images/*` explicitly (a Cache Rule: "Eligible for cache", respect origin TTL).
2. Bypass cache for everything else, in particular `/api/*`, `/seeker/*`, `/employer/*`, `/admin/*`.
3. Pages answer both HTML and Next's `RSC` data for the same address, and tell caches so with `Vary: rsc, next-router-state-tree, …`. Don't strip `Vary` and don't turn on "Cache Everything".
4. Don't enable Rocket Loader or "Auto Minify" for scripts; they can break React hydration.

## Security headers

Every response carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: strict-origin-when-cross-origin` and a `Permissions-Policy` that turns off camera,
microphone, geolocation, payment and USB. There is **no Content-Security-Policy** yet: Next inlines
scripts for each page, so a strict one needs a per-request nonce and a test of every screen. Add it
as `Content-Security-Policy-Report-Only` first.

## HTTPS note

`X-Frame-Options`, `nosniff` and the rest do not depend on HTTPS. Add `Strict-Transport-Security` at
Cloudflare or Coolify's proxy once the domain is on HTTPS only, not in the app, so a staging domain
can't pin itself to HTTPS by mistake.
