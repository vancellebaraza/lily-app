# Lily: master plan

The single source of truth for what Lily is, what is built and what is left.
Every agent reads this file first, then `backend.md` or `frontend.md` for its own side (frontend agents also `frontend-skills.md`).

Snapshot: 2026-11-02. Facts were taken from the repo up to backend slice 2 and frontend slice 1,
and from the agents' slice 3 reports. **If the code or `docs/api-contract.md` disagrees with this
file, the code and the contract win. Fix this file in the same commit.**

## 0. How agents use this file

1. Read this file, then your side's file (`backend.md` or `frontend.md`), then your progress file
   (`docs/PROGRESS-backend.md` or `apps/web/PROGRESS.md`).
2. Backend agents: `docs/api-contract.md` is the exact API. Frontend agents read it with
   `git show origin/backend:docs/api-contract.md` (or from `main` once merged).
3. Build one slice at a time (section 11). Never start the next slice without being told.
4. When a slice is finished: tick its boxes in section 11, add a line to section 12, commit, push.
5. Do not change a decision in this file on your own. If a decision looks wrong, say so in your
   report and wait.
6. Commits carry no AI attribution lines (no Co-Authored-By, no "Generated with").
7. Frontend agents: before any UI work read `docs/frontend-skills.md`, pick the design skills that
   fit, follow them, and say in your report which you used and what each changed.
8. The owner's laptop is slow. Run only the tests you need while working. Run the full suite once
   at the end. Never start containers other than `lily-postgres` and `lily-redis`. Never touch
   containers you did not create. Free your dev server port when you finish.

## 1. What Lily is

A hiring marketplace for Kenya, built for the client **Cranford Resource Group**.

- **Job seekers** make a profile and upload a CV. Their email and phone stay private.
- **Employers** register, wait for an admin to approve them, post jobs, and search ranked
  candidates. They pay by M-Pesa to unlock one candidate's contact details.
- **Admins** approve employers, manage content, and see payments and the audit log.
- **Extras:** paid courses with video, live classes, chat between an employer and an unlocked
  seeker, in-app notifications. An Android app comes later.

Builder: Vance Baraza, Vancelle Tech Hub (Nairobi). The product name "Apptitude" (it was "Lily") and the domain are
not final (see section 13).

## 2. Roles and who may do what

| Role | Gets in | Can do |
| --- | --- | --- |
| `seeker` | Signs up, no approval | Own profile, CV, apply to jobs, buy courses, chat after being unlocked |
| `employer` | Signs up, starts `pending`, admin sets `approved` or `rejected` | Pending: log in, see the "we are checking your account" screen. Approved: company profile, jobs, search, unlock, chat |
| `admin` | Created only by `python -m scripts.create_admin` | Approvals, content, payments view, audit log |

Route role labels used in code: `public`, `any_user`, `seeker_only`, `employer_any`,
`employer_approved`, `admin_only`. A route without a label stops the app from starting.

Where each role lands after login (`homeFor` in the frontend): admin `/admin`, seeker `/seeker`,
approved employer `/employer`, any other employer `/pending-approval`.

## 3. Stack

| Part | Choice |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript strict, Tailwind 4 with one `tokens.css`, react-hook-form + zod 4, TanStack Query 5, Vitest, Testing Library, Playwright + axe |
| Backend | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 async + asyncpg, Alembic, argon2, ruff, mypy, pytest + httpx |
| Data | PostgreSQL 16, Redis 7 |
| Jobs | Celery with Redis (payment re-check, expiry sweep, later email/SMS/CV parsing) |
| Files | Cloudflare R2 via boto3 presigned URLs. Dev bucket `lily-dev`. Tests use an in-memory fake, never R2 |
| Deploy plan | One VPS, Docker Compose, managed with Coolify (free, self-hosted on that server). Cloudflare in front for DNS, CDN, firewall and R2 |
| Not used | Supabase (dropped), Cloudflare Containers (not suited to Postgres), MinIO (image would not pull) |

Third parties sit behind interfaces in `app/integrations/<name>/` (`base.py`, `mock.py`, `real.py`).
Nothing outside that folder knows which one runs.

| Service | Interface | Mock now | Real later |
| --- | --- | --- | --- |
| Payments | PaymentProvider | Fake STK. Phone ending in `0` fails, anything else succeeds after about 3 s by posting to the real callback handler | M-Pesa Daraja |
| Email | EmailProvider | Writes files to `apps/api/.dev-outbox/` | Resend |
| SMS | SmsProvider | Logs | Africa's Talking |
| Storage | StorageProvider | In-memory fake (tests) | R2 (dev and prod, different buckets) |
| Course video | VideoProvider | Private R2 file + presigned link | Cloudflare Stream |
| Live classes | LiveClassProvider | Placeholder room | Cloudflare RealtimeKit |
| AI helper (CV review, rewrite, create) | AiProvider | MockAiProvider | Anthropic API (`AI_PROVIDER=anthropic`) |

## 4. Repo, folders and git

Repo: `github.com/vancellebaraza/lily-app` (private). Default branch `main`.

```
lily-app/
  apps/api/      FastAPI backend       (backend agent)
  apps/web/      Next.js frontend      (frontend agent)
  docs/          plan.md, backend.md, frontend.md, frontend-skills.md, api-contract.md, PROGRESS-backend.md, R2-SETUP.md
  infra/         docker-compose.dev.yml, postgres-init.sql
  scripts/       setup / setup.ps1, run-api / run-api.ps1, check_r2 / check_r2.ps1
  .github/workflows/  backend.yml, frontend.yml
```

On the owner's machine (`C:\Users\Administrator\Lily-App-system\`):

| Folder | What it is | Branch |
| --- | --- | --- |
| `lily-backend` | Backend agent's own clone | `backend` |
| `lily-frontend` | Frontend agent's own clone | `frontend` |
| `lily-main` | Clone for merging and for running the whole app. No agent edits it | `main` |
| `emil-skills` | Design skills repo, outside the project, never committed | n/a |

Rules:

- One agent per folder. Two agents in one folder tangle their edits.
- Agents work on their own branch and push to it. The owner merges pull requests into `main`.
- Start each slice with `git fetch origin` and merge `origin/main` into your branch.
- Commit one item at a time with a plain message (`feat:`, `fix:`, `test:`, `docs:`, `chore:`).
- Never commit `.env`, keys, `.dev-outbox/`, `.next/`, `node_modules/`, `.venv/`.

## 5. Local setup and ports

| Service | Container or process | Host port |
| --- | --- | --- |
| API (uvicorn) | none | 8010 |
| Web (Next.js dev) | none | 3010 |
| Postgres 16 | `lily-postgres` | 5433 (127.0.0.1 only) |
| Redis 7 | `lily-redis` | 6380 (127.0.0.1 only) |

Compose project name is `lily`. The owner also runs other projects ("Alumni") on this machine.
Ports 3000, 5432 and 8000 belong to them. Never use those and never touch their containers.

Backend environment (`apps/api/.env`, copy from `.env.example`, never commit):

| Variable | Dev value or meaning |
| --- | --- |
| `APP_ENV` | `development` or `production` |
| `API_PORT` | `8010` |
| `DATABASE_URL` | `postgresql+asyncpg://lily_app:...@127.0.0.1:5433/lily` |
| `MIGRATOR_DATABASE_URL` | same host, user `lily_migrator` (Alembic only) |
| `REDIS_URL` | `redis://127.0.0.1:6380/0` |
| `CORS_ORIGINS` | JSON list: `http://localhost:3000`, `http://localhost:3010` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | From the owner. Never in chat, never in git |
| `R2_BUCKET` | `lily-dev` (production must use its own bucket, the app refuses `lily-dev` in production) |
| `STORAGE_PROVIDER` | `r2` |
| `PAYMENTS_PROVIDER` | `mock` (the app refuses `mock` in production) |
| `PAYMENT_CALLBACK_SECRET` | dev placeholder, real secret in production |
| `UNLOCK_FEE_KES` | unlock fee in whole KES. Dev default 500 is a **placeholder**; production refuses to start without it (fee not decided, section 13) |
| `SECRET_KEY` | Used for the keyed email hash and CSRF tokens. 32+ random characters in production |

Frontend environment (`apps/web/.env.local`, copy from `.env.example`):

| Variable | Meaning |
| --- | --- |
| `NEXT_PUBLIC_API_MODE` | `mock` (default, no backend needed) or `live` |
| `API_BASE_URL` | Where Next.js forwards `/api/*` in live mode, `http://localhost:8010` |
| `NEXT_PUBLIC_WS_URL` | Chat socket in dev live mode, `ws://localhost:8010/ws/chat` |

R2 bucket CORS (set once in Cloudflare, R2, bucket, Settings, CORS policy): origin
`http://localhost:3010`, methods `PUT` and `GET`, header `Content-Type`. Browser CV uploads fail
without it.

## 6. Design system (frontend)

Everything lives in `apps/web/src/styles/tokens.css`. Rebrand there and nowhere else. The default
Tailwind palette is switched off, so only the names below exist.

### Landing-only tokens (slice 3c)

Added to `tokens.css`, never used by signed-in screens, no existing token changed: `cream` (landing canvas),
`hero` and `hero-raised` (navy sampled from the photo), `on-hero`, `on-hero-soft`, `hero-accent` (italic word on navy),
`accent-on-cream`, three icon-tile gradients (`tile-blue`, `tile-amber`, `tile-green`, from and to), `radius-hero`,
`radius-tile`, `shadow-hero`, `shadow-card-lift`, `shadow-tile`, `text-landing-hero` and `text-landing-title` (fluid
display sizes), `font-editorial` (Instrument Serif, big landing headings only) and the motion times
`--motion-hero`, `--motion-photo`, `--motion-reveal`, `--motion-page`, `--motion-step`. Motion rules and the page
transition approach are in `apps/web/DESIGN.md`.

Employer company profile (slice 4a item 1) adds no tokens.

### Sidebar polish tokens (slice 3f)

Top bar buttons (slice 4b item 1) adds: `--gradient-round-btn`, `--gradient-round-btn-open`, `--gradient-badge`, `--shadow-round-dome` (and `-hover`, `-press`, `-open`), `--color-icon-blue-tint`, `--color-icon-amber-tint`, `--color-icon-amber-deep`.

Employer home (slice 4a item 2) adds: `--color-tile-red-from/to`, `--shadow-tile-red`.

Seeker home polish (item 2) adds: `--color-card-warm`, `--color-card-edge`, `--shadow-card-soft`, `--radius-card-lg`, `--radius-welcome`, `--radius-stat`, `--radius-squircle-lg`, `--color-tile-violet-from/to`, `--shadow-tile-blue/amber/green/teal/violet`, `--text-stat`; `--text-welcome` and `--text-welcome-lg` are now 40px and 72px.

Sidebar (item 1) adds: `--color-tile-dark-from/to`, `--radius-squircle`, `--radius-nav`, `--shadow-tile-dark`, `--shadow-tile-glow`, `--shadow-round`, `--spacing-rail`, `--motion-collapse`, `--motion-pill`, `--motion-sidebar-in`. The shell's own `--container-shell` is now 1400px.

### Signed-in shell tokens (slice 3e)

New only, no existing token changed: `--color-sidebar`, `--color-sidebar-raised`, `--color-on-sidebar`,
`--color-on-sidebar-soft` (aliases of the hero navy set), `--color-sidebar-muted`, `--color-tile-teal-from/to`,
`--color-notice-tint`, `--color-notice-ink`, `--radius-shell` (the hero radius), `--shadow-shell-card` (the card
shadow), `--shadow-popover`, `--shadow-sidebar-tile`, `--spacing-sidebar` (264px), `--container-shell` (1180px),
`--shell-inset` (14px), `--shell-tabbar`, `--shell-topbar`, `--text-welcome`, `--text-welcome-lg`, and the motion times
`--motion-shell-rise`, `--motion-shell-step`, `--motion-ring`, `--motion-panel`. Shell rules are in `apps/web/DESIGN.md`.

### Hero card and login frame tokens (slice 3d)

New only, no existing token changed: `--container-hero-content` (90rem, the hero's inner column; the hero card itself
has no width cap from 1280px and stays 14px from the edges), `--radius-auth-frame` (the hero radius),
`--auth-frame-inset` (14px), `--auth-split-photo` and `--auth-split-form` (55fr and 45fr), `--text-auth-heading`
(34px) and `--text-auth-heading-lg` (44px), `--motion-auth-photo` (1200ms), `--motion-auth-rise` (300ms) and
`--motion-auth-step` (40ms). Login photo: `public/images/auth-side.jpg`. Rules are in `apps/web/DESIGN.md`.

### Colours

| Token | Hex | Use | Contrast on white |
| --- | --- | --- | --- |
| `canvas` | `#f5f5f7` | Page background | n/a |
| `surface` | `#ffffff` | Cards, inputs, header | n/a |
| `ink` | `#1d1d1f` | Main text | 16:1 |
| `ink-soft` | `#515154` | Secondary text | 7.8:1 |
| `line` | `#86868b` | Control borders | 3.6:1 |
| `hairline` | `#e5e5ea` | Quiet dividers (decoration only) | n/a |
| `accent` | `#0066cc` | The one accent: main action, links | 5.6:1 |
| `accent-strong` | `#004fa3` | Hover and pressed | n/a |
| `on-accent` | `#ffffff` | Text on accent | n/a |
| `scrim` | `canvas` at 80% | Veil over the photo behind text | n/a |
| `accent-tint` | `#e8f1fb` | Soft accent backgrounds | n/a |
| `danger` | `#b3261e` | Errors | 6.5:1 |
| `danger-tint` | `#fdecea` | Error background | n/a |
| `success` | `#1e6b34` | Success | 6.3:1 |
| `success-tint` | `#e6f4ea` | Success background | n/a |

Text needs 4.5:1 (WCAG 2.1 AA). Control edges need 3:1.

### Type

Two families, loaded with `next/font/google` in `app/layout.tsx`. Next downloads them at build and
serves them from our own domain (`display: swap`, latin subset, no runtime request to Google, no
new dependency). This replaces the old "system fonts only, nothing downloaded" rule. The system
stack stays as the fallback.

| Use | Family | Weights |
| --- | --- | --- |
| Headings (`font-display`, all h1 to h3, tabs) | Plus Jakarta Sans | 600, 700, 800 |
| Body, forms, buttons (`font-sans`) | Inter | 400, 500, 600 |

The variables are `--font-heading-face` and `--font-body-face` (set on `<html>`), mapped to
`--font-display` and `--font-sans` in `tokens.css`. The first build needs network access once.

| Name | Size | Line height | Letter spacing |
| --- | --- | --- | --- |
| `hero` | 3.5rem | 1.04 | -0.028em |
| `display` | 2.25rem | 1.1 | -0.022em |
| `headline` | 1.5rem | 1.2 | -0.01em |
| `lead` | 1.1875rem | 1.5 | n/a |
| `body` | 1.0625rem | 1.5 | n/a |
| `small` | 0.9375rem | 1.45 | n/a |

### Shape, size, motion

| Token | Value |
| --- | --- |
| `radius-control` | 0.875rem |
| `radius-card` | 1.5rem |
| `radius-pill` | 999px |
| `shadow-card` | `0 1px 2px rgb(0 0 0 / 0.04), 0 10px 30px rgb(0 0 0 / 0.06)` |
| `shadow-lift` | `0 1px 2px rgb(0 0 0 / 0.06), 0 16px 44px rgb(0 0 0 / 0.24)` (a card on a photo) |
| `shadow-toast` | `0 8px 30px rgb(0 0 0 / 0.18)` |
| `spacing-touch` | 2.75rem (44px, smallest tap target) |
| `spacing-control` | 3rem (48px, default control height) |
| `spacing-header` | 3.5rem |
| `container-narrow` | 26rem (forms) |
| `container-page` | 60rem (signed-in pages) |
| `container-auth` | 28rem (the login and signup card) |
| `container-wide` | 76rem (auth layout and landing) |
| `container-hero` | 100rem (the landing hero card stops growing) |
| `ease-calm` | `cubic-bezier(0.2, 0.8, 0.2, 1)` |
| `--motion-duration` | 180ms (about 0 when the person prefers reduced motion) |
| `--focus-ring` | `3px solid` accent |

### Buttons

One `Button` component and a `buttonClass()` helper for links that look like buttons.

| Variant | Look | Use |
| --- | --- | --- |
| `primary` | Accent background, white text, `accent-strong` on hover and press | The one main action on a screen |
| `secondary` | `accent-tint` background, `accent-strong` text, `hairline` on hover | Other actions |
| `quiet` | No background, accent text, `accent-tint` on hover | Low-priority actions |

`size="lg"` (3.5rem, bolder, press squeeze) is for the one main action, such as Sign In. All buttons: pill shape, `min-h-control` (48px), `min-w-touch` (44px), `px-6`, body size, medium
weight, colour transition at `--motion-duration`. Disabled is 60% opacity and not clickable.
`loading` shows "Please wait…", sets `aria-busy` and blocks a second press.

### Components that exist

`Button`, `TextField` (label, hint, error), `Card`, `Toast` (our own, no library), `Wordmark`
(text "Lily"), `PublicLayout`, `AppLayout` (header, optional notice strip), `SelectField`,
`TextAreaField`, `VerifyNotice`, `PasswordField` (show/hide), `AuthShell` and `AuthCard` (login and signup), `Pitch` (shared headline and chips), `LandingHeader`, `icons` (inline SVG, no icon library). `TextField` takes an `icon` and a `trailing` slot. Feature folders: `features/auth`, `features/account`,
`features/profile`.

### Design rules

- Calm, uncluttered, one thing to do per screen. Apple-style in spirit. Cards float on the grey page.
- One accent colour. Rounded corners, soft shadows, generous whitespace.
- Every button, link and field is at least 44px tall and wide.
- Fields always have a visible label. Errors sit under the field and are linked with `aria-describedby`.
- Colour is never the only signal. Errors always have text.
- Works from 360px wide, no horizontal scroll.
- Subtle motion only (short fade and rise). Reduced motion turns it off.
- No new dependency without the owner asking for it.

## 7. Database (PostgreSQL 16)

27 tables, UUID primary keys (`gen_random_uuid()`), foreign keys with indexes, CHECK constraints.
Money is whole KES as integers, never floats. Migrations: `0001_initial_schema`, `0002_cv_upload`, `0003_job_title_search`, `0004_searchable_profiles`, `0005_payment_callbacks`, `0006_payment_needs_review`, `0007_ai_usage_and_consent`, `0008_ai_employer_admin`, `0009_ai_consent_withdrawal`.

| Table | Purpose and key columns |
| --- | --- |
| `users` | `email_hash` (keyed hash, unique, login lookup), `email`, `phone` (NULL for seekers), `password_hash` (argon2id), `full_name`, `role` (seeker/employer/admin), `email_verified`, `approval_status` (pending/approved/rejected, employers only), `approval_reason`, `approval_decided_by/at`, `is_active`. Phone must match `^254[0-9]{9}$` |
| `sessions` | `user_id`, `token_hash` (unique), `expires_at`, `last_seen_at`, `user_agent` |
| `password_resets` | `user_id`, `token_hash`, `expires_at`, `used_at` (1 hour, single use) |
| `email_verifications` | `user_id`, `token_hash`, `expires_at`, `used_at` (3 days, single use) |
| `seeker_profiles` | `user_id` PK, `headline` (200), `summary` (5000), `location`, `expected_salary`, `availability` (now/1_month/3_months), `completeness` 0 to 100, `years_experience`, `status` (draft/approved/hidden), `skill_names text[]` (GIN index), `cv_file_id` |
| `seeker_contacts` | `seeker_id` PK, `email`, `phone`. **Private.** `lily_app` has no privileges on it |
| `skills` | `name` (lower-case, trimmed, 1 to 80, unique) |
| `seeker_skills` | `seeker_id`, `skill_id`, `years` (0 to 60, one decimal) |
| `experiences` | `seeker_id`, `company`, `title`, `start_date`, `end_date` (null if current), `description` |
| `education` | `seeker_id`, `school`, `qualification`, `start_date`, `end_date` (both optional) |
| `files` | `owner_id`, `kind` (cv/course_video/other), `object_key` (unique), `filename`, `content_type`, `size_bytes`, `status` (pending/ready), `uploaded_at` (added in 0002; unique index: one pending CV per user) |
| `employer_profiles` | `user_id` PK, `company_name`, `industry`, `size`, `location`, `website`, `description` |
| `jobs` | `employer_id`, `title`, `description`, `min_experience_years`, `location`, `salary_max`, `status` (draft/open/closed) |
| `job_skills` | `job_id`, `skill_id`, `min_years` |
| `applications` | `job_id`, `seeker_id`, `status` (submitted/reviewed/rejected), unique per job and seeker |
| `courses` | `title`, `description`, `price_kes`, `published` |
| `lessons` | `course_id`, `title`, `position`, `video_file_id`, `duration_seconds` |
| `payments` | `user_id`, `target_type` (unlock/course), `target_id`, `amount_kes`, `phone`, `status` (pending/paid/failed/expired/needs_review), `checkout_request_id` (unique), `mpesa_receipt`, `failure_reason`, `expires_at`, `last_queried_at`, `paid_at` |
| `payment_callbacks` | `payment_id`, `checkout_request_id`, `raw_body`, `received_at`, `accepted` (one per request, migration 0012), `claims_success` (0013). Insert and select only for the app login (migration 0005). A partial unique index allows one pending unlock payment per employer and candidate |
| `unlocks` | `employer_id`, `seeker_id`, `payment_id`, unique per employer and seeker |
| `enrollments` | `user_id`, `course_id`, `payment_id`, unique per user and course |
| `live_classes` | `course_id`, `title`, `starts_at`, `duration_minutes`, `provider_ref`, `status` (scheduled/live/ended/cancelled) |
| `conversations` | `employer_id`, `seeker_id`, unique pair |
| `conversation_members` | `conversation_id`, `user_id` |
| `messages` | `conversation_id`, `sender_id`, `body` (1 to 4000), `sent_at` |
| `notifications` | `user_id`, `type`, `title`, `body`, `read_at` |
| `audit_log` | `actor_id`, `action`, `target_type`, `target_id`, `meta` jsonb. Append-only for the app |
| `settings` | `key`, `value` jsonb. Seeded: `scoring_weights` `{"skills":40,"experience":25,"location":15,"salary":10,"quality":10}`, `unlock_price_kes` `500` (old placeholder row; nothing reads it, the fee is the `UNLOCK_FEE_KES` setting), `searchable_min_completeness` `60` (migration 0004) |

### Database logins and the two locks

| Login | Use |
| --- | --- |
| `lily_migrator` | Owns the tables. Alembic only |
| `lily_app` | Runtime API. Least rights |
| `lily_readonly` | Reports and backups. Cannot read contacts, password hashes or token tables |

**Contact lock (three layers).** (1) `lily_app` has no SELECT on `seeker_contacts`. (2) The only
reader is the SECURITY DEFINER function `get_unlocked_contact(employer_id, seeker_id)`. It returns
contact details only if an unlock row exists (or the caller is the seeker), and writes an audit
row itself. The only writer is `upsert_seeker_contact`. (3) A source-scan test fails the build if
any app code names `seeker_contacts` or calls these functions from outside the contacts repository.

**Payment lock.** `fulfil_payment(checkout_request_id, receipt)` runs in one transaction, locks the
payment row and is idempotent. A trigger (`payments_guard`) blocks any other path from marking a
payment paid. `lily_app` cannot insert unlocks or enrollments. Only `fulfil_payment` can.

## 8. Auth and security rules

- Passwords: argon2id, at least 10 characters (admins 12). A dummy hash is checked for unknown
  emails so timing does not reveal accounts.
- Session: random 256-bit token, only its SHA-256 hash stored. Cookie `lily_session`: httpOnly,
  SameSite=Lax, no `Domain`, `Secure` in production.
- CSRF: a token derived from the session token with the server secret. Returned by login, signup
  and `/me`. Every signed-in POST, PUT, PATCH, DELETE sends it as `X-CSRF-Token`. Not needed on
  login, signup, verify-email, reset-request and reset. Needed on logout.
- Rate limits (Redis, fail open if Redis is down): signup 5/hour/IP, login 20/minute/IP, 5 wrong
  passwords lock the account for 15 minutes (cleared by a successful reset), reset-request
  5/hour/IP and 3/hour/email, resend-verification 3/hour/user and 10/hour/IP, CV upload-url
  10/hour/user. The client IP comes from trusted proxies' forwarded headers
  (`TRUSTED_PROXY_CIDRS`, docs/deploy-api.md).
- Every route declares its roles. Every repository method takes the acting user and adds the
  ownership filter itself. A generated role-matrix test calls every route as every role.
- Reset-request does the same work for known and unknown emails, and sends the email after the
  response in a background task.
- Reset ends all of the person's sessions in the same transaction as the password change.
- Mock payments and the dev bucket are refused in production.
- Logs never hold passwords, tokens or full phone numbers.
- First admin only through `scripts.create_admin`, never a seed file.
- Every admin action and every contact view goes to `audit_log`.
- Uploads are checked for type and size. Browser uploads go straight to R2 on short presigned links.
- Production: HTTPS only, HSTS, standard security headers, database reachable only from the API
  and worker containers, containers run as non-root, `pip-audit` and `npm audit` in CI, nightly
  encrypted backups to a private R2 bucket with a tested restore.

## 9. API (exact shapes are in `docs/api-contract.md`)

General: base path `/api`, JSON, UUID ids, ISO 8601 UTC times, money as integer KES, phones as
`254` plus 9 digits.

Error shape: `{"error": {"code": "...", "message": "...", "fields": {"field": "message"}}}`
(`fields` is optional).

| Code | HTTP |
| --- | --- |
| `unauthenticated` | 401 (also wrong email or password: "Invalid email or password.") |
| `forbidden` | 403 |
| `not_approved` | 403 (employer not approved, only from routes that need approval; `/me` still returns 200) |
| `not_unlocked` | 403 |
| `not_found` | 404 |
| `conflict` | 409 (duplicate email carries `fields.email`) |
| `validation_error` | 422 |
| `rate_limited` | 429 |

Status words: `{"status":"verified"}`, `{"status":"accepted"}` (202), `{"status":"password_changed"}`.

| Route | Who | Status |
| --- | --- | --- |
| `GET /api/health` | public | built |
| `POST /api/auth/signup`, `/login`, `/logout`, `GET /api/auth/me` | public / any user | built |
| `POST /api/auth/verify-email`, `/reset-request`, `/reset` | public | built |
| `POST /api/auth/resend-verification` | any user | built (slice 3) |
| `GET /api/seekers/me`, `PUT /api/seekers/me` | seeker | built. PUT replaces the whole profile. Rejects unknown fields (email, phone give 422). Ignores `completeness` and `cv` if sent |
| `POST /api/seekers/me/cv/upload-url`, `/cv/confirm`, `GET /cv/download-url`, `DELETE /cv` | seeker | built (slice 3) |
| `GET /api/seekers/me/applications`, `POST /api/jobs/{id}/apply` | seeker | planned |
| `GET/PUT /api/employers/me` | employer | planned |
| `GET/POST/PUT /api/jobs` (employer's own) | approved employer | planned |
| `GET /api/jobs`, `GET /api/jobs/{id}` (public job board) | public | planned |
| `GET /api/search/candidates`, `GET /api/candidates/{id}`, `GET /api/candidates/{id}/contact` | approved employer | planned. Search never returns contact fields. Contact only after unlock |
| `GET /api/payments/unlock-price`, `POST /api/payments/stk` (body: `candidate_id`, `phone`), `GET /api/payments/{id}/status`, `POST /api/payments/callback/{secret}` | approved employer, provider | built (slice 6, mock provider; course payments come in slice 7) |
| `GET /api/courses`, `/courses/{id}/outline`, `/courses/{id}/playback` | learner | planned |
| `GET/POST /api/conversations`, `WS /ws/chat` | unlocked pairs | planned |
| `GET /api/notifications`, mark read | any user | planned |
| `/api/admin/approvals`, `/content`, `/payments`, `/audit` | admin | planned |

Seeker profile payload: `headline`, `summary`, `location`, `expected_salary` (int or null),
`availability`, `skills[{name, years}]`, `experience[{company, title, start, end|null, description}]`,
`education[{school, qualification, start?, end?}]`; returned with `completeness` and
`cv {filename, size, uploaded_at} | null`. Limits: 30 skills, 20 experience, 10 education.
Skill names are trimmed and lower-cased, duplicates give 422. Lists come back sorted: skills by
years then name, experience and education newest first.

CV rules: PDF or .docx, up to 5 MB. The server builds the key `cvs/<user_id>/<uuid>.<ext>`, the
client never sends one. Flow: `upload-url` gives `{upload_url, method:"PUT", headers, expires_in}`,
the browser PUTs the file straight to R2 with no cookies, then `confirm` checks the object and
returns the full profile. `download-url` gives `{download_url, expires_in: 300}`. `DELETE` returns
204 even if there is no CV and needs CSRF.

## 10. Business rules

**Completeness (0 to 100).** Headline 10, summary 15, location 10, expected salary 5, skills 20,
experience 20, education 10, CV 10. Without a CV the most a profile can score is 90. The server
computes it, the client never sends it.

**Search (built).** Hard filters first: approved profile, location, availability, salary
expectation above the employer's ceiling removes the candidate. Then rank the rest out of 100:
skills overlap 40, experience 25, location 15, salary fit 10, profile quality 10. One SQL query,
GIN index on skills, keyset paging on (score, id). The response type has no contact fields. Weights
live in `settings.scoring_weights`. A profile's `status` becomes `approved` (searchable) when its
completeness reaches `settings.searchable_min_completeness` (60); exact rules are in
`docs/api-contract.md`.

**Unlock and payment flow (built with the mock provider).** The client sends only the candidate and phone. The server reads
the price (`UNLOCK_FEE_KES`, later `courses.price_kes`). The API starts an STK push and stores a
pending payment. The provider callback arrives on a secret path and is stored raw, trusted for
nothing but "go and check". An STK Query confirms the result, then `fulfil_payment()` creates the
unlock or enrollment. Running it twice does nothing. If the callback never comes, the status poll
re-queries after 30 seconds and a Celery job sweeps pending payments every minute. Pending after 15
minutes becomes `expired`, but a success the provider confirms later still unlocks. An unlock is permanent for that employer and candidate (owner to confirm).

**Chat (planned).** WebSocket authenticated by the session cookie. Save the message to Postgres,
then publish to a Redis channel. Offline users get a notification. A conversation can only be
created by one function that checks the unlock.

**Notifications (planned).** One call, `notify(user_id, kind, payload)`, writes the in-app row and
queues email and SMS through the interfaces.

## 11. Build plan and status

Tick a box only when the work is committed, pushed and its checks pass.

Gates: **G0** schema applies and login works. **G1** a seeker builds a profile, an employer
searches, no contact field anywhere. **G2** full journey on the mock provider, a replayed callback
never unlocks twice. **G3** backup restores on a clean machine and the stack deploys to staging.

### Backend

- [x] P0 Skeleton: app factory, config, JSON logging, error handler, health route, storage module, CI
- [x] P1 Database: 27 tables, three logins, contact lock, payment lock, seed script, source-scan tests (G0)
- [x] P2 Auth: signup, login, logout, me, sessions, CSRF, rate limits, role labels, role matrix, `create_admin`
- [x] Slice 2: verify-email, reset-request and reset reviewed and fixed, `docs/api-contract.md`, seeker profile GET/PUT
- [x] Slice 3: resend-verification, reset clears lockout, CV upload with R2 (pushed, 147 tests, R2 not yet tried for real)
- [x] Slice 4a: employer company profile, admin approval queue (pushed, 216 tests)
- [x] Slice 4b: jobs (employer posts, public board), seeker apply, applications lists (pushed)
- [x] Slice 5: searchable profiles, candidate search with scoring, candidate detail, contact behind the unlock check (pushed) (G1)
- [x] Slice 6: payments and unlock with mock provider, callback, status poll, Celery re-check/sweep/expiry (pushed) (G2, mock provider only; no real M-Pesa)
- [x] Slice 3d: landing hero card follows the window width (14px inset, 90rem content column); login and signup redesigned as a photo panel plus form panel, photo kept mounted between the two
- [x] Slice 3e: signed-in app shell for every role (floating dark sidebar, top bar with Messages and Notifications panels, phone tab bar, amber verify strip)
- [x] Slice 4a item 1: employer company profile
- [x] Slice 3f item 2: seeker home polish
- [x] Slice 3f item 1: sidebar and top bar polish with a collapsible rail
- [x] Slice 3e item 2: seeker home (welcome card, profile ring and missing list, CV card, Soon cards)
- [x] Slice 4a: employer company profile and employer home
- [x] Slice 4b: top bar buttons and panels (shell polish)
- [ ] Slice 7: courses, enrollment on payment, outline, presigned playback
- [ ] Slice 8: chat WebSocket, Redis fan-out, notifications
- [ ] Slice 9: admin console routes (approvals, content, payments, audit)
- [ ] Slice 10: security pass: contact-leak scan, replay tests, dependency audit
- [ ] Slice 11: Dockerfiles, compose, CI, backups with a restore drill (G3)
- [ ] After G3: Daraja, Resend, Africa's Talking, Cloudflare Stream and RealtimeKit, Anthropic CV parsing

### Frontend

- [x] F0 Shell: Next.js app, tokens, Button/TextField/Card/Toast, layouts, API client with mock and live modes
- [x] Slice 1: signup, login, logout, role homes, pending-approval screen, route guards
- [x] Slice 2: verify-email, forgot and reset password, verify notice, seeker profile editor with completeness meter
- [x] Slice 3: resend-verification button, CV upload card (pushed)
- [x] Slice 3c: landing redesign (rounded photo hero, serif headings, glossy cards, calm motion) and enter-only page transitions for the whole app
- [x] Slice 3b: public entry redesign. Item 1: login and signup on one shell with animated tabs, real typography. Item 2: public landing page at `/`
- [ ] Slice 4: employer profile, jobs (create, edit, list), job board and apply (seeker)
- [ ] Slice 5: employer candidate search and candidate view, filters and result cards
- [ ] Slice 6: unlock flow (pay by M-Pesa, waiting state, result), contact view after unlock
- [ ] Slice 7: course catalogue, buy, outline, video player
- [ ] Slice 8: chat and notifications
- [ ] Slice 9: admin console (approvals, content, payments, audit)
- [ ] Slice 10: accessibility, error and empty states, mobile review of every screen
- [ ] Slice 11: switch to live mode against the real API, end-to-end journeys
- [ ] Later: Android app

## 12. Slice log

Add one line per finished slice: date, what, commit.

- Slice 1 to 2 (backend): auth, verify/reset review, seeker profile. 108 tests. Head `6db7535`, merged to main (PR 1).
- Slice 1 to 2 (frontend): auth screens, verify and reset, seeker profile. 109 unit tests, 3 Playwright journeys. Merged to main (PR 2).
- Backend slice 3: resend-verification and CV upload. 147 tests. Head `180f9a4`, pushed to `backend`, not yet merged.
- Backend slice 4a: employer company profile and admin approval queue. 216 tests. Pushed to `backend`, not yet merged.
- Backend slice 4b: employer jobs, public job board, apply, applications lists. Pushed to `backend`, not yet merged.
- Backend slice 5: searchable profiles (migration 0004), candidate search, candidate detail, contact behind the unlock. 337 tests. Pushed to `backend`, not yet merged.
- Backend slice 6: mock-provider payments (unlock price, STK start, status, secret-path callback), Celery re-check/sweep/expiry, migration 0005. Pushed to `backend`, not yet merged. 419 tests.
- Frontend slice 3: resend button (`061f580`, `7f4244c`) and CV card (`1f0777b`), pushed to `frontend`, not yet merged.
- Frontend slice 3b item 1: login and signup redesign (photo, one shell, animated tabs, Plus Jakarta Sans and Inter). Item 2: landing page at `/` (hero, how it works, courses line, footer, "Open app" when signed in). Commit hashes in `apps/web/PROGRESS.md`.
- Frontend slice 4b item 2: Messages and Notifications panels (warm card, nub, header tile, composed empty-state illustrations). Details in `apps/web/DESIGN.md`.
- Frontend slice 4b item 1: Messages and Notifications buttons (domed face, two-tone icons, one-shot hover motion, accent open state, count badge component with no data yet). Details in `apps/web/DESIGN.md`.
- Frontend slice 4a item 2: employer home (welcome card, company ring, next step, three Soon cards) and the waiting screen in the new look. Details in `apps/web/DESIGN.md`.
- Frontend slice 4a item 1: employer company profile at `/employer/company` (GET and PUT `/employers/me`, six fields counted for the progress, pending employers may open it, phone tab bar for employers). Details in `apps/web/DESIGN.md`.
- Frontend slice 3f item 2: seeker home polish (full-photo welcome card with a floating stat strip, ring and list profile card, CV card with pill actions, warm card surface, coloured glossy tiles). Details in `apps/web/DESIGN.md`.
- Frontend slice 3f item 1: sidebar and top bar polish (glossy squircle tiles, one sliding active pill, COMING SOON group, icon-only Log out, collapsible icon rail remembered in one boolean, 1400px content width). Details in `apps/web/DESIGN.md`.
- Frontend slice 3e item 1: signed-in app shell (dark floating sidebar, cream page area, top bar with empty Messages and Notifications panels, phone top bar and tab bar, restyled verify-email strip). Commit hashes in `apps/web/PROGRESS.md`.
- Frontend slice 3d: hero card with a 14px inset at every width from 1280px (content in a 90rem column) and the login and signup redesign (rounded photo panel plus white form panel, serif heading, photo persists between the two forms). LCP is the photo, CLS 0. Commit hashes in `apps/web/PROGRESS.md`.
- Frontend slice 3c: landing page redesigned (hero card with the Kenya photo, Instrument Serif, cream sections) and 200ms enter-only page transitions. Commit hashes in `apps/web/PROGRESS.md`.

## 13. Open decisions and owner to-dos

Decisions that are not made yet:

1. **Unlock fee** (what an employer pays per candidate) and the course prices. 500 KES is a placeholder (`UNLOCK_FEE_KES`; production will not start without it). Also open: how long an unlock lasts (built as permanent) and refunds (nothing built).
2. **M-Pesa route:** the client's own paybill or till, or an aggregator.
3. **Accounts:** whose name the domain, Cloudflare and Google Play accounts sit under (should be the client's, with Vance as manager).
4. **Brand and domain:** the name users see and the domain to buy.
5. **Hosting region** (close to Nairobi) and **Postgres placement** (same server with nightly dumps, or managed).

To-dos for the owner:

- Put the R2 keys in `apps/api/.env`, set the bucket CORS (section 5), then run `scripts/check_r2`.
- Ask the client for the Daraja paperwork now (certificate of incorporation, KRA PIN, business permit). Go-live took 2 to 4 weeks in one third-party source.
- Merge the agents' pull requests on GitHub.
- The Cranford agreement still needs ID number, address, signature and a delivery date.

## 14. Known gaps and ideas not yet done

- Free text (summary, headline, experience descriptions) can contain a phone number or email and let an employer skip the unlock. Detect contact details in free text before launch.
- CV upload: the file type is trusted from the browser. Add a first-bytes check (`%PDF`, zip header) at confirm.
- Uploaded but never confirmed CV objects stay in the bucket. Add a cleanup job. Do **not** use a lifecycle rule on `cvs/`, it would delete real CVs too.
- Download link has no original filename (needs a Content-Disposition option on the storage interface).
- Frontend leave-page warning does not cover the Log out button or the browser Back button.
- Wider-than-phone layouts have not been reviewed by eye.
- Nothing has been run against R2 or in live mode (frontend with real backend) yet.
