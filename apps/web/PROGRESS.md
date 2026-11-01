# Progress

Ports: the dev server runs on 3010. The backend runs on 8010.

## F0 — Setup (done)

Built: Next.js app in `apps/web`, Node 24 pinned in `.nvmrc` and `engines`, all dependencies
installed locally with a committed lockfile, scripts for dev, build, lint, typecheck, test and e2e,
Vitest and Playwright configs, Prettier, CI workflow, and the `src/app`, `components`, `features`
and `lib` folders. First tested helpers: KES formatting and phone normalisation.

Risks I watched for: a flaky registry connection (retried installs), peer conflict between
`vitest` and `@types/node` (moved to `@types/node` 24), and the `.env*` ignore rule hiding
`.env.example` (fixed).

Proof: `npm run lint`, `typecheck` and `test` pass (9 tests), `npm run build` passes, and
`npm run dev` answers HTTP 200 on port 3010.

## F1 — UI core and app shell (done)

Built: `src/styles/tokens.css` holds every colour, font, radius, shadow, size and motion value.
Components: Button, TextField (label, hint, linked error), Card, Toast, public layout, signed-in
layout with header. `DESIGN.md` describes the direction. No design skill was installed, so it was
written by hand.

Risks I watched for: low contrast (values and ratios are noted in the tokens file), tap targets
under 44px (a `touch` size token), motion for people who ask for less (one duration variable that
drops to near zero), and stray colours (Tailwind's default palette is switched off).

## F2 — Auth screens and session (done)

Built:
- Typed API client in `src/lib/api`. Mock mode is a fake `fetch` that answers with the contract's
  statuses and error shapes, so the client code is the same in both modes. Live mode calls `/api`.
- CSRF token held in memory, sent as `X-CSRF-Token` on every write after login, signup or `/me`.
- Session read through `/me` with TanStack Query. A 401 on another call goes to login. A 403
  `not_approved` goes to the pending screen.
- Login and signup forms (seeker or employer choice, 10-character password rule, phone accepts
  07xx, 01xx and +254 and is sent as 254 plus 9 digits). The API's field errors show under the
  right fields. Errors with no matching field show at the top of the form.
- Role guards and placeholder home pages for seeker, employer and admin. Employers who are not
  approved only see the pending-approval screen.
- No price is sent or computed. No tokens are kept in localStorage.

Contract problems: see `CONTRACT-ISSUES.md` (seven open questions, none blocking).

Proof: `npm run lint`, `typecheck`, `test` (42 tests) and `build` pass. One Playwright journey in
mock mode passes: sign up, reach `/seeker`, reload, log out, and get sent to login from a
protected page. It also runs an axe accessibility check on the signup page with no violations.

Not checked: live mode against the real backend (not started in this slice), and screens wider
than a phone by eye.
