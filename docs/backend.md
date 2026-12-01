# Lily: backend guide

For the backend agent. Read `plan.md` first (product, database, security, status), then this file,
then `docs/PROGRESS-backend.md` and `docs/api-contract.md`.

Work in `lily-backend` on branch `backend`. Python 3.12 in a virtual environment. Build one slice
at a time and stop when it is done.

## 1. Commands

Windows (PowerShell) first, because that is the owner's machine. Run from the repo root.

| What | Command |
| --- | --- |
| Rebuild venv, start containers, migrate | `scripts\setup.ps1` (Linux/macOS: `scripts/setup`) |
| Run the API on 8010 | `scripts\run-api.ps1` (`scripts/run-api`) |
| Check R2 (needs keys) | `scripts\check_r2.ps1` (`scripts/check_r2`) |
| Preview every email as HTML (sends nothing) | `scripts\preview_emails.ps1` (`scripts/preview_emails`) |
| Lint | `ruff check .` (in `apps/api`) |
| Types | `mypy .` (in `apps/api`) |
| Tests | `pytest` (in `apps/api`). Use `pytest path::test` while working |
| New migration | `alembic revision -m "..."` (in `apps/api`, as `lily_migrator`) |
| Seed dev data (idempotent, refuses production) | `python -m scripts.seed_dev` |
| First admin | `python -m scripts.create_admin` (hidden password prompt, never printed) |
| Regenerate `openapi.json` | `python -m scripts.export_openapi` |
| Profiles that hold contact details (read only) | `python -m scripts.scan_profiles` |
| Check the real AI provider once the key is set | `python -m scripts.ai_smoke` |
| Try M-Pesa with sandbox keys | `scripts\daraja_sandbox_smoke.ps1 --check`, then `--phone 07...` (see `deploy-api.md`) |
| Background worker (payment re-check, sweep, expiry) | `scripts\run-worker.ps1` (Linux: `scripts/run-worker`). Windows runs tasks one at a time (`--pool=solo`) |
| Scheduler (sweep and expiry every minute) | `scripts\run-beat.ps1` (Linux: `scripts/run-beat`). Run exactly one beat |

Only containers `lily-postgres` (5433) and `lily-redis` (6380) may run. Tests use a separate
`lily_test` database rebuilt from the migrations, never dev data.

## 2. Code layout (`apps/api`)

```
app/
  main.py              app factory, startup checks
  config.py            settings (refuses mock payments or lily-dev bucket in production)
  db.py                async engine and session
  models.py            SQLAlchemy models
  errors.py            one handler producing the contract error shape
  logging_setup.py     JSON logs, masks phones and secrets
  principal.py         the acting user
  access.py            role dependencies (public, any_user, seeker_only, employer_any, employer_approved, admin_only)
  route_check.py       fails startup if a route has no role label
  security.py          argon2, session tokens, CSRF, keyed email hash
  ratelimit.py         Redis limits (fail open)
  redis_client.py
  api/                 routers: auth.py, health.py, seekers (profile, cv), payments.py, ...
  services/            business logic: auth.py, ...
  repositories/        data access, takes the acting user: accounts.py, contacts.py, ...
  schemas/             Pydantic request and response types
  celery_app.py        Celery app and beat schedule
  jobs/                payments.py (async jobs + thin Celery tasks), schedule.py (queue the re-check)
  integrations/        email/, storage/ (base.py, mock.py, real.py), payments/ (base.py, mock.py, daraja.py), ai/ (base.py, mock.py,
                       anthropic_provider.py, prompts/*.txt), later sms/, video/, live/
alembic/versions/      0001 ... 0008_ai_employer_admin.py
scripts/               check_r2, create_admin, export_openapi, scan_profiles, seed_dev, ai_smoke
tests/                 conftest, actors, helpers, test_* (role matrix, route declarations, code rules, db security)
```

Layers: router (HTTP only) calls a service (rules) calls a repository (SQL). Routers never write SQL.

## 3. Rules that never bend

1. **Every route declares its role.** No label, no startup. Labels appear as `x-roles` in `openapi.json`.
2. **Every repository method takes the acting user** and adds the ownership filter itself.
3. **Seeker contacts.** No code outside `repositories/contacts.py` names `seeker_contacts` or calls
   `get_unlocked_contact` / `upsert_seeker_contact`. The source-scan test fails the build if it does.
   Search and list response types have no contact fields at all.
4. **Payments.** Only the payment service calls `fulfil_payment`. Nothing else creates an unlock
   or enrollment. The client never sends an amount. A callback never delivers on its own: ask the
   provider (see the Daraja section for the one case where it supplies receipt and amount).
5. **Errors** always use the contract shape and codes (plan.md section 9). Add `fields` for 422
   and for the duplicate-email 409.
6. **Unknown fields are rejected** (`extra="forbid"`) on every request body.
7. **Secrets** only from the environment. Never in code, logs, tests or commits. Never print keys.
8. **Logs** never hold passwords, tokens or full phone numbers.
9. **Migrations** are new files. Never edit an old migration. Each has a working downgrade where
   possible, and takes no long locks.
10. **Time and money.** UTC everywhere. Money is integer KES.
11. **Network calls inside async code** (boto3, etc.) run in a worker thread so they do not block.
12. **No commit carries AI attribution.**

## 4. Add a route: checklist

1. Write the schema (request, response) in `schemas/`.
2. Add the repository method (takes the acting user, ownership filter inside).
3. Add the service function (rules, transaction boundary, rate limit if needed).
4. Add the router function with its role label. Signed-in writes need CSRF automatically through the dependency.
5. Update `docs/api-contract.md` in the same commit (path, role, request, response, errors, limits).
6. Tests: happy path, validation errors in contract shape, another user's records give 404 or 403,
   every wrong role gives 403, anonymous gives 401, CSRF missing gives 403 on writes.
   The role-matrix test picks up new routes from OpenAPI. Add the route to it where needed.
7. Regenerate `openapi.json`.
8. Run `ruff`, `mypy`, and the full `pytest` once.

## 5. Auth details (built)

- Signup: seekers' email and phone go only to `seeker_contacts` via `upsert_seeker_contact`; the
  `users` row keeps the keyed email hash. Employers start `pending`. Duplicate email gives 409 with
  `fields.email = "An account with this email already exists."`.
- Login finds the account by the keyed hash. Unknown email still verifies a dummy hash.
- Verification tokens last 3 days, reset tokens 1 hour, both single use and stored as hashes. A newer
  reset request cancels older links. A reset ends every session and clears the failed-login
  counter and lockout (Redis, cleared just after the database commit).
- Reset-request: same lookups, same write and commit for known and unknown emails. A test compares
  the SQL on both paths. The email is queued after the response.
- **Email** (2026-12-01): `integrations/email/` (`mock.py` default, `resend.py`), wording in
  `app/email_templates.py`, sending in `jobs/emails.py` (worker, retries). Queue with
  `jobs.schedule.schedule_email`, only after the commit; it never raises. `payment_received` is sent
  by the payment service when it delivers. See them all: `scripts\preview_emails.ps1`
  (`scripts/preview_emails`). A worker must be running for mock mail to reach `.dev-outbox/`.
- Resend-verification: signed in, any role, CSRF. Already verified gives 202 and sends nothing.

## 6. Seeker profile and CV (built)

- `PUT /api/seekers/me` replaces the whole profile in one transaction and locks the profile row.
  `skill_names` is rewritten on every save. `years_experience` counts overlapping jobs once and is
  not in the payload. Profile `status` stays `draft`; the search slice decides when it becomes `approved`.
- CV: pending upload is a `files` row (`status = pending`). The profile points at the active CV through
  `cv_file_id`. Confirm uses `head_object` (exists, size, type). A too-big or wrong-type file is deleted.
  A confirm for a file that has not arrived keeps the pending row so the client can retry. A good file
  replaces the old CV and the old object is deleted after the commit (a failed delete is logged only).

## 7. What the slices still need

### Slice 4: employers, approvals, jobs
- 4a (built): `GET/PUT /api/employers/me` and the admin approval queue.
- 4b (built): employer jobs, public job board, apply, applications lists.
- Employer jobs: create, edit, publish, close, list own. Salary, skills with minimum years, minimum experience.
- Public job board `GET /api/jobs` with keyset paging, and `GET /api/jobs/{id}`.
- Seeker apply: `POST /api/jobs/{id}/apply`, `GET /api/seekers/me/applications`. One application per job per seeker.
- Notify the employer on a new application and the seeker on approval once notifications exist (slice 8). Until then, only write the audit row.

### Slice 5: search (built)
- `GET /api/search/candidates` for approved employers only. Filters: skills, location, availability, salary ceiling, experience. Hard filters first, then score (plan.md section 10). One SQL query, keyset paging.
- `GET /api/candidates/{id}`: profile without contacts. `GET /api/candidates/{id}/contact`: 403 `not_unlocked` unless an unlock exists, then `get_unlocked_contact`.
- Profile becomes searchable (`status = approved`) when completeness reaches a threshold the owner confirms.
- Tests: no contact field in any search response, ordering and tie-breaks, keyset paging, filters.

### Slice 6: payments and unlock, mock provider (built)
- `integrations/payments`: `PaymentProvider` (`start_push`, `query_status`, `extract_request_id`) and a
  mock whose state lives in Redis. Phone ending `0` fails (`user_cancelled`), else success about 3 s
  later through `PaymentService.receive_callback`, the same code the route runs. Tests set
  `MOCK_PAYMENT_AUTO_CALLBACK=false` and use `complete()` / `deliver_callback()`.
- Routes: `GET /api/payments/unlock-price`, `POST /api/payments/stk`, `GET /api/payments/{id}/status`,
  `POST /api/payments/callback/{secret}`. Shapes in `docs/api-contract.md`.
- `services/payments.py` is the only place that calls `fulfil_payment`. `reconcile()` is the one
  path (callback, status poll, 30-second re-check, sweep, expiry): ask the provider, fail or fulfil.
  A callback body is stored raw (once, only for a request we created). Success needs a receipt
  and an amount equal to ours. A success after we marked a payment expired still fulfils (logged).
- Celery (`app/celery_app.py`, `app/jobs/payments.py`): re-check 30 s after start, sweep every minute
  (pending older than 30 s), expiry every minute (pending past 15 min, after one last provider
  query). Jobs are async functions the tests call directly; the Celery task is a thin wrapper that
  runs them on one long-lived event loop per worker process.
- Fee: `UNLOCK_FEE_KES` (placeholder 500; production refuses to start without it). An unlock is
  permanent for the employer and candidate pair.
- Not built: refunds, course payments
  (slice 7 reuses the payment table and `reconcile`).

### Payment safety net (built)
- **Lost callbacks.** `payments.sweep` (every minute) asks the provider about every payment that is
  still unresolved, for 24 hours after it was created: pending ones older than 30 seconds, and
  expired ones not asked about for 5 minutes. The status poll uses the same 24 hour window. All of it
  goes through `PaymentService.reconcile()`, so a late success unlocks the contact through the same
  single path as a callback.
- **`needs_review`.** When the provider confirms money but the amount or receipt is wrong
  (`amount_mismatch`, `missing_receipt`, `invalid_receipt`, or `receipt_reused` for a receipt that
  already paid another payment), `reconcile()` sets the payment to `needs_review`, keeps what the
  provider said in `review_reason`, `reported_amount_kes` and `reported_receipt`, and never unlocks.
  `fulfil_payment()` itself refuses such a payment, and nothing asks the provider again. The employer
  cannot start a second payment for that candidate meanwhile.
- **Resolving a held payment.** `POST /api/admin/payments/{id}/resolve` (`PaymentService.resolve_held`)
  locks the payment row, so two admins take turns. *confirm* records who/when/why (migration `0011`:
  `resolution`, `resolved_by`, `resolved_at`, `resolution_note`) and then calls the same
  `fulfil_payment()` as any success; the SQL function now lets a `needs_review` payment through only
  when `resolution = 'confirmed'`. *reject* sets `status = 'failed'`, `failure_reason =
  'rejected_by_admin'`, `resolution = 'rejected'`: the existing words do the rest (final, never
  unlocks, no longer blocks a new attempt). No automatic refund. An audit row is written either way.
- **Admin view.** `GET /api/admin/payments` (`status` filter, `status=needs_review` for the queue,
  keyset paged, phone shown as the last 3 digits only).
- **No-user repository.** `PaymentWorkerRepository` runs with no acting user, so a test scans its
  source and fails if it names any table other than `payments` and `payment_callbacks`, builds SQL
  from anything but the fixed column list, or uses the ORM models.

### M-Pesa Daraja provider (built, not yet run against Safaricom)
`integrations/payments/daraja.py`, chosen with `PAYMENTS_PROVIDER=mpesa`. Settings, result codes, the
sandbox script and Go Live: `deploy-api.md`.
- The STK push is sent once. An unclear answer raises `PushUnconfirmed`: the payment stays pending
  (so no second push) and is held as `push_unconfirmed` when it runs out. Only the token call retries.
- The STK query returns no receipt or amount. The provider sets `evidence_from_callback`, and
  `reconcile()` reads them from the stored callback. **Owner's rule (2026-12-01):**
  query success plus a matching stored callback is paid; everything else about a success is
  `needs_review`; no callback after 10 minutes is `missing_callback`; the callback alone never unlocks.
- **Owner's changes (2026-12-01):** the payer phone is only recorded and flagged (`phone_flag`);
  every HTTP 500 on the push is unclear (`checking: true`, no second push); a success callback whose
  query never settles keeps the payment from expiring and is held as `query_unsettled` at 24 hours.
- Tests: `tests/test_daraja_provider.py` and `tests/test_daraja_payments.py`, over
  `httpx.MockTransport` (`tests/daraja_helpers.py`). No test calls Safaricom.

### The Daraja callback: acknowledge fast, work in a job (built)
The callback route follows these rules for both providers:

1. **Answer 200 at once.** Safaricom expects a reply within seconds and retries or gives up on a
   slow endpoint. The request does only what is cheap and local: check the secret in the path (404 if
   wrong), store the raw body in `payment_callbacks` (only the first one for a request we created),
   queue a Celery job, return
   `{"status": "ok"}`. It always returns 200 after the secret check, even for a body that makes no
   sense, so the provider never retries because of us.
2. **Do the real work in the job, not in the request.** The job calls `PaymentService.reconcile()`:
   ask the provider (STK Query) for the truth, then fail the payment or fulfil it. Nothing slow runs
   inside the request: no provider call, no `fulfil_payment`, no waiting on locks.
3. **The body delivers nothing.** The request reads only the checkout request id. The outcome comes
   from the provider's own answer; for Daraja the job then checks receipt, amount and phone in the
   stored body against the payment.
4. **A lost job is not a lost payment.** If the queue is down the request still returns 200 (log it);
   the sweep finds the payment within a minute and for 24 hours. Jobs are idempotent, so a callback
   that arrives twice, or races the sweep, unlocks once.

**How it is built.** `PaymentService.receive_callback` checks the secret, finds the payment by the
checkout request id in the body, stores the body, commits, then calls `schedule_reconcile()`
(`app/jobs/schedule.py`). That sends the Celery task `payments.reconcile` (no delay) and gives up after
2 seconds, so a dead or slow queue cannot hold the reply; it logs a warning and returns. The task runs
`recheck_payment_job`, which is `PaymentService.reconcile()`, the same code as the 30-second re-check
and the sweep. A body that names no known payment is logged, not stored, and nothing is queued. If
a callback beats the saving of the checkout id it is therefore lost: the mock still settles by the
sweep, a Daraja payment ends as `missing_callback`. A repeat callback is ignored (not stored, not
queued). The jobs are idempotent, so racing jobs unlock once.

Running the development stack therefore needs the worker (`scripts/run-worker`) for a callback to
settle a payment quickly; without it the status poll and the sweep (beat) still settle it later.

**In the tests.** The `queued_reconciles` fixture replaces only the broker call, so nothing goes to
Redis. `tests/payment_helpers.py` gives `send_callback()` (the request alone), `run_queued_jobs()` (runs
the real job function for each queued payment) and `post_callback()` (both, one after the other), so the
real path is tested: request, queue, job. `tests/test_payment_callback.py` covers the fast reply,
duplicates, a wrong secret, a down or hanging queue, and the sweep picking up a lost job.

### Contact details in profile text (built)
`PUT /api/seekers/me` scans every free-text field with `app/services/contact_scan.py` and returns 422
naming each field that holds a phone number, an email, a social handle or a link. It is a set of
heuristics, not a guarantee. `tests/contact_corpus.py` holds the positive and negative examples and the
known misses; add a case there whenever the detector is changed. `python -m scripts.scan_profiles`
lists stored profiles that would now be refused (read only).

### AI helper for seekers (built, mock provider by default)
Code: `app/integrations/ai/` (interface in `base.py`, `MockAiProvider`, `AnthropicProvider`,
`prompts/`), `app/services/ai_cv.py` (all the rules), `app/services/cv_text.py` (PDF and DOCX text),
`app/repositories/ai.py` (consent and the `ai_usage` log), `app/api/ai.py`, `app/schemas/ai.py`.

- **Switching to the real provider is environment only:** `AI_PROVIDER=anthropic` and
  `ANTHROPIC_API_KEY=...`. The key is read from that variable and nowhere else, and never logged.
  Models: `AI_MODEL_SMALL` (review, default `claude-haiku-5-5`), `AI_MODEL_MID` (rewrite and create,
  default `claude-sonnet-5-5`). Production refuses to start with `AI_ENABLED=true` unless the
  provider is `anthropic`, the key is set and all four `AI_PRICE_*_PER_MTOK` values are set.
  `AI_ENABLED=false` runs production without AI.
- **Controls.** `AI_ENABLED` is the kill switch. `AI_MONTHLY_BUDGET_USD` caps the estimated spend
  of all seekers per UTC month (every `ai_usage` row counts, including failed ones, because a failed
  request can still cost tokens). `AI_LIMIT_CV_REVIEW|REWRITE|CREATE_PER_MONTH` are per seeker and
  count only rows with `status = 'ok'`. The cost estimate is `tokens x AI_PRICE_*` per million tokens;
  the shipped prices are placeholders, check the provider's price list and set all four.
- **The budget is checked before a call, not reserved**, so concurrent requests can overshoot it by
  the cost of the requests already in flight (a handful of cents). A Redis key
  (`ai:inflight:<user>`) allows one AI request per seeker at a time; if Redis is down the guard is
  skipped (same fail-open rule as the rate limiter).
- **Per request:** checks, read the CV, remove contact details
  (`contact_scan.redact_contact_details`, which cannot return text that still scans as holding any,
  and raises instead), release the database connection, call the provider, validate, write one
  `ai_usage` row, commit. The model call never holds a database transaction open.
- **Prompts** are files with a first line `version: name-n`; change the version with the wording.
  The CV is sent inside `<cv_text>` tags as data; any `<cv_text>` tag in the CV itself is deleted so
  it cannot close the block. Rewrite and create share one prompt (`cv_write`) and one code path.
- **Validation.** Model output is parsed (a code fence is tolerated), checked by the Pydantic
  schemas in `app/schemas/ai.py` (`extra="forbid"`, length caps), scanned for contact details, and
  for rewrite and create checked by `invented_facts()`. One retry with the reason added; then
  **502** `ai_bad_output`. Both attempts are paid for and recorded (`attempts = 2`).
- **Failures.** Timeout, network, 408/409/429/5xx from the provider -> **503** `ai_unavailable`;
  other provider errors and crashes -> **502** `ai_error`. Provider text is never put in a response
  or a log. The SDK is built with `max_retries=0` so every call is visible in `ai_usage`.
- **Tests never call the network.** `MockAiProvider` for end to end; `AnthropicProvider` is tested
  with the SDK's HTTP client pointed at a fake transport (`tests/test_ai_provider.py`);
  `ScriptedProvider` (tests/ai_helpers.py) plays chosen model answers.
- **Smoke test with the real key:** `python -m scripts.ai_smoke` (two real requests, a few cents).
- `Storage.get(key, max_bytes)` was added to read the stored CV (R2 and memory).

### AI helper for employers and admins (built, mock provider by default)
The shared machinery moved to `app/services/ai_core.py` (`AiRunner`): switch, budget, per-user limit,
one request at a time, contact removal, provider call with one retry, output checks, usage row. The
three groups of features only choose the input, prompt, schema and checks:
`ai_cv.py` (seeker, plus the consent wording), `ai_employer.py` (job drafts, candidate summaries),
`ai_admin.py` (employer summaries). Features are listed once, in `SPECS` in `ai_core.py` (model tier,
prompt file, token cap, which `AI_LIMIT_*` setting and the noun used in the 429 message).

- **Usage by role.** `ai_usage.user_role` (migration `0008`) is set from the acting user; the limit
  query is per user and feature, so employers and admins have their own allowances.
- **CV output fits the profile.** `ModelCv` in `schemas/ai.py` takes every limit from
  `schemas/profile.py` (`MAX_*`), and the `cv_write` prompt text is filled from the same values at
  load time (`CV_PROMPT_VALUES`), so a profile change cannot leave the AI output unsavable. Dates are
  ISO (`YYYY-MM` or `YYYY`); `invented_facts` in `ai_cv.py` checks dates, numbers, names and the
  headline against the source. Test: `tests/test_ai_cv_fit.py`.
- **Models.** All three new features use the small model (`AI_MODEL_SMALL`); the mid model is used
  only for CV rewrite and create.
- **Candidate summary.** Input is `CandidateDetail` (the pre-unlock view: no name, no contact field)
  plus the employer's own job, both rendered as labelled lines and cleaned by `redact_contact_details`.
  The seeker's consent is read with `AiRepository.seeker_consent_version`, which returns only the
  version string. No consent for the current wording means no call, no usage row, no cache write.
  The summary has no link to scoring: nothing in `candidate_search.py` or `services/search.py`
  imports it, and a test compares the ranking before and after.
- **Cache** (`ai_summary_cache`, one row per employer, candidate and job). The key to freshness is
  `input_hash` = SHA-256 of the prompt version and the exact text sent, so any change to the profile
  fields an employer can see, to the job, or to the prompt invalidates it with no extra bookkeeping.
  A hit costs nothing and is not counted against the limit. The row is replaced in place.
- **Consent wording** is `AI_CONSENT_VERSION` in `ai_cv.py` (`CV_CONSENT_VERSIONS` accepted for the CV
  features, `SUMMARY_CONSENT_VERSIONS` for summaries). Change the text and the version together; a new
  version that must not lock people out of the CV features is added to `CV_CONSENT_VERSIONS`.
- **Admin summary.** `ai_admin.py` imports no approval-decision code; `ApprovalRepository.get_employer`
  is read only. Rule flags are computed in code (`rule_flags`), so the important ones do not depend on
  the model.
- `python -m scripts.ai_smoke` now covers all five model-backed features.

- The candidate summary is the one AI route that never fails because of the AI: off, over budget, no
  candidate consent and provider failure all return 200 with the rule-based `why` and
  `ai_unavailable_reason` (`no_consent|off|budget|error`). Only the employer's own 429 stays an error.
  A failed attempt is recorded as `failed` and is not counted.

### Where AI data is stored (and what is not)
| Place | What it holds | Text? |
|---|---|---|
| `ai_usage` (Postgres) | one row per request: user, role, feature, model, token counts, cost, prompt version, ok/failed, attempts, error code, time | no |
| `ai_summary_cache` (Postgres) | the last AI summary of a candidate for one employer and job (the model's output) and a hash of the input | **yes, output only**: deleted when the seeker withdraws consent |
| `seeker_profiles.ai_consent_*` | when and to which wording version the seeker agreed, and when they withdrew | no |
| Redis `ai:inflight:<user>` | a lock while a request runs (a few minutes at most) | no |
| Application logs | event names, error types and the kind of rejection (for example "it contained facts not in the input", without the facts); never CV text, prompts or model output | no |
| The uploaded CV file in storage | the seeker's own file, as before; the AI features only read it | not AI data |
CV text read for a review, rewrite or create, the prompts and the model answers for CV features, job
drafts and admin summaries exist only in memory during the request and are returned to the caller.
Nothing is kept by the AI provider layer (the mock keeps requests in memory in tests only).

### Admin counts, unlocked contacts list, application status (built)
- `GET /api/admin/stats` (admin): six totals in one SQL statement (`repositories/admin_stats.py`).
  `unlocks` counts the `unlocks` table, never payments. Add a new total there, not by paging a list.
- `GET /api/employers/me/unlocks` (approved employer): the caller's own unlocks, newest first
  (`repositories/unlocks.py`). The query is pinned to `actor.user_id` and reads `unlocks` and
  `seeker_profiles` only. Contact details stay behind `GET /api/candidates/{id}/contact`.
- `PATCH /api/employers/me/applications/{id}` (approved employer): `reviewed` or `rejected`, never back
  to `submitted`. The row is found through the job's owner under `FOR UPDATE`, so a stranger gets 404.
  A repeat changes nothing. `applications.status_changed_by/at` (migration 0010) and an
  `application.status` audit row record who and when. The author is never put in a response.

### Public job routes and caching (built)
- `GET /api/jobs` and `GET /api/jobs/{id}` are `public` but read the session cookie to add `applied`
  for a seeker (`access.optional_seeker`, never refuses). Anything with a session cookie is answered
  `Cache-Control: private, no-store` plus `Vary: Cookie` (middleware `job_board_cache_headers` in
  `main.py`, errors included). A new field on these routes that depends on the caller must keep this.
- Closed jobs open on the detail route only for a seeker who applied (`PublicJobRepository.get`).
- Cloudflare: bypass cache when the `lily_session` cookie is present for `/api/jobs*`; do not set an
  edge TTL override that ignores `private, no-store`.

### Slice 7: courses
Catalogue, enrollment on payment through `fulfil_payment`, outline, presigned playback for enrolled learners only.

### Slice 8: chat and notifications
WebSocket `/ws/chat` using the session cookie. Save, then publish to Redis. Conversation created by one function that checks the unlock. `notify()` writes the in-app row and queues email and SMS through the interfaces.

### Deployment: done early (2026-12-01)
`apps/api/Dockerfile`, `docker-compose.production.yml`, `.env.production.example`, `/healthz`:
see `deploy-api.md`. A new setting goes in `config.py`, the compose file and the example (a test
checks). A new runtime package goes in `requirements.txt` and both lock files.

### Slice 9 to 11
Admin console routes, security pass (contact-leak scan, replay tests, `pip-audit`), Dockerfiles and compose, backups with a restore drill.

### Backlog (small, do when told)
- CV confirm: check the first bytes (`%PDF`, zip header) and not only the browser's content type.
- Download link with the original filename (Content-Disposition option on the storage interface).
- Cleanup job for CV uploads that were never confirmed. No lifecycle rule on `cvs/`.
- Pass the real client IP through the proxy before the per-IP limits count for anything.
- Run `scripts/check_r2` once the keys exist.

## 8. Definition of done for a slice

- `ruff`, `mypy` and the full test suite pass. The test count only goes up.
- `docs/api-contract.md`, `docs/PROGRESS-backend.md` and `plan.md` (section 11 and 12) are updated.
- Role-matrix test covers every new route.
- Nothing left running except `lily-postgres` and `lily-redis`.
- Committed in small steps with plain messages, no AI attribution, pushed to `backend`.

## 9. Report format

When you stop, reply short: what was built, decisions you made that the brief did not cover,
anything you noticed and left alone, and anything not verified (for example R2 not tried for real).
