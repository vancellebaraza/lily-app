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
