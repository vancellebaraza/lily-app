# Backend progress

Branch: `backend`. API: http://localhost:8010. Frontend origins allowed: http://localhost:3000 and http://localhost:3010.

## Local ports (chosen to avoid other projects on this machine)

| Service | Container | Host port |
| --- | --- | --- |
| API | (uvicorn) | 8010 |
| Postgres 16 | lily-postgres | 5433 |
| Redis 7 | lily-redis | 6380 |

The compose project is named `lily`; Lily never touches containers from other projects.
File storage is Cloudflare R2 (no local object store). See docs/R2-SETUP.md.

## P0 Skeleton: done

- FastAPI app factory, settings (refuses mock payments or the dev bucket in production),
  JSON logging that masks phones and secrets, one error handler producing the contract shape.
- `GET /api/health` returns database and redis status (200, or 503 when degraded).
- Storage module: R2 through boto3 with presigned PUT/GET, plus an in-memory fake for tests.
- `scripts/setup` and `scripts/setup.ps1` rebuild the venv and containers; `scripts/check_r2`
  is ready and waits for the R2 keys.
- CI: `.github/workflows/backend.yml` runs ruff, mypy and pytest.
- Verified: API started on 8010, `/api/health` returned 200 `{"status":"ok","database":"ok","redis":"ok"}`;
  ruff and mypy clean; 12 tests pass.

## P1 Database: done

- One Alembic migration (`0001`) creates all 27 tables with UUID keys, indexed foreign keys and
  CHECK constraints, plus a GIN index on `seeker_profiles.skill_names`.
- Three logins: `lily_migrator` (owns tables, Alembic only), `lily_app` (runtime), `lily_readonly`.
  Roles are created by `infra/postgres-init.sql`; table grants come from the migration.
- Seeker email and phone live only in `seeker_contacts`. `users` keeps just a keyed hash of the
  email (for login) and NULL contact columns for seekers. `lily_app` has no privilege at all on
  `seeker_contacts`; the readonly login cannot read it, password hashes or token tables.
- `get_unlocked_contact(employer_id, seeker_id)` (SECURITY DEFINER) is the only reader. It checks
  the unlock row, allows a user to read their own, and writes the audit row itself.
  `upsert_seeker_contact` is the only writer.
- `fulfil_payment(checkout_request_id, receipt)` runs in one transaction, locks the payment row and
  is idempotent. A trigger blocks any other path from marking a payment paid. `lily_app` cannot
  insert unlocks or enrollments, and the audit log is append-only for it.
- `python -m scripts.seed_dev` fills the dev database (idempotent; refuses production).
- Tests run against a separate `lily_test` database rebuilt from the migrations, never dev data.
- Source-scan tests fail the build if app code names `seeker_contacts`, or calls the SQL functions
  from outside the payment service or contacts repository.
- Verified: 29 tests pass, ruff and mypy clean.

## P2 Auth: done

- `POST /api/auth/signup`, `/login`, `/logout` and `GET /api/auth/me`, exactly as in the contract.
  Employers start `pending`; seekers and admins have `approval_status` null. Passwords are at
  least 10 characters and stored with argon2id.
- A session is a random 256-bit token. Only its SHA-256 hash is stored. The cookie `lily_session`
  is httpOnly, SameSite=Lax, and Secure when `APP_ENV=production`.
- The CSRF token is derived from the session token with the server secret, so nothing extra is
  stored. Login, signup and `/me` return it. Every signed-in POST, PUT, PATCH and DELETE must
  send it in `X-CSRF-Token`.
- Seeker email and phone are written only through `upsert_seeker_contact` and read back only
  through `get_unlocked_contact`. Seeker login finds the account by the keyed email hash.
- Rate limits in Redis: signup 5 per hour per IP, login 20 per minute per IP, and a 15 minute
  lockout of an account after 5 wrong passwords. If Redis is down the limiter lets requests
  through and logs a warning instead of locking everyone out.
- Every route declares who may call it (`public`, `any_user`, `seeker_only`, `employer_any`,
  `employer_approved`, `admin_only`). A route without a declaration is refused when it is
  defined, and the app also checks the OpenAPI document at startup and will not start if
  anything is missing. The declaration is published as `x-roles` in `apps/api/openapi.json`
  (regenerate with `python -m scripts.export_openapi`).
- `python -m scripts.create_admin` makes the first admin. It prompts for the details with a
  hidden password prompt, or reads `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PHONE` and
  `ADMIN_PASSWORD`. The password is never stored in the repo and is never printed. Admin
  passwords need 12 characters. It refuses to touch an existing email.
- Tests: signup, login, lockout, expiry, CSRF, cookie flags, create_admin, a test that fails when
  any route lacks a declaration, and a role matrix that calls every route as every kind of user.
- Verified: 62 tests pass, ruff and mypy clean, API started on 8010 and `/api/health` returned 200.

Built ahead of plan (its own commit, easy to revert): `POST /api/auth/verify-email`,
`/api/auth/reset-request` and `/api/auth/reset`, with single-use hashed tokens and a mock email
sender that writes to `apps/api/.dev-outbox/` in development. No real email provider is chosen
yet, so nothing is sent anywhere. This needs a proper review and a contract entry in the next
slice before the frontend relies on it.

Known limit: rate limits use the direct client address. Behind a proxy, the real client address
must be passed through before the per-IP limits mean anything in production. (Fixed 2026-12-05,
see "Rate-limit client IP behind the proxy".)

## Slice 2, Feature 1: contract file and auth review: done

- `docs/api-contract.md` is now the single source of truth for the frontend. Every route is marked
  built or planned. Built: health, signup, verify-email, login, logout, me, reset-request, reset,
  and the seeker profile routes.
- Review of verify-email and reset. Checked and already right: tokens are stored only as SHA-256
  hashes; verification tokens last 3 days and reset tokens 1 hour; both work once; a newer reset
  request cancels older links; a reset ends every session of the user in the same transaction as
  the password change. Added tests for each of these (hashes, expiry, replaced token, several
  sessions).
- Found and fixed: `reset-request` returned straight away for an unknown email, while a known one
  wrote to the database, committed and sent mail, so timing showed which accounts exist. Now both
  paths do the same lookups, the same retire-old-tokens write and a commit, and the email is sent
  after the response in a background task. A test compares the SQL run on both paths.
- Not a bug, but worth knowing: nothing resends a verification email yet, and a lockout from
  repeated wrong passwords is not cleared by a password reset.
- Added on request: the signup 409 now carries `fields: {"email": "An account with this email
  already exists."}`, with a test and a contract entry.

## Slice 2, Feature 2: seeker profile: done

- `GET /api/seekers/me` and `PUT /api/seekers/me` (role seeker only). PUT replaces everything in
  one transaction and locks the profile row, so two saves cannot mix. The repository takes the
  acting user and touches only that user's rows.
- Skills are stored lower case in `skills` and `seeker_skills`, and `seeker_profiles.skill_names`
  is rewritten on every save so the GIN index matches. `years_experience` is the total time across
  jobs with overlaps counted once. `status` is not touched here (search will decide that).
- Limits: 30 skills, 20 experience entries, 10 education entries, length limits on every text
  field, unknown fields (including email and phone) rejected. The formula for `completeness` is
  in `docs/api-contract.md`; the CV part stays 0 until CV upload exists.
- Tests: first save, update/replace, search column in step, validation errors in the contract
  shape, one seeker cannot reach another, employer and admin get 403, anonymous 401, CSRF, and
  completeness as fields are filled. The role-matrix test covers the new routes automatically.

## Slice 3, Item 1: small gaps: done

- `POST /api/auth/resend-verification` (signed in, any role, CSRF). Already verified: 202 and
  nothing sent. Otherwise older verification links are cancelled, a new one is issued and sent in
  a background task. Always `{"status": "accepted"}`. Limits: 3 per hour per user, 10 per hour per
  address.
- A successful password reset now clears the failed-login counter and any lockout. The lockout is
  in Redis, so it is cleared just after the database commit, not inside the same transaction. A
  failed reset leaves a lockout alone.
- main was merged into `backend` first (it only added `apps/web` and a frontend workflow).

## Slice 3, Item 2: CV upload: done

- Four seeker-only routes under `/api/seekers/me/cv`: `upload-url`, `confirm`, `download-url` and
  `DELETE`. The browser sends the file straight to R2; the API never handles the bytes. Only PDF
  and .docx, up to 5 MB. The server builds the key `cvs/<user id>/<uuid>.<ext>`; the client cannot
  send one.
- Migration `0002_cv_upload`: `files.uploaded_at` and a unique index so a user has at most one
  pending CV. The pending upload is a `files` row with status `pending` (not a column on the
  seeker row); the profile points at the active one through `cv_file_id`.
- Confirm checks the object with `head_object` (exists, size, type). A too-big or wrong-type
  upload is deleted. A good one becomes the active CV and the old object is deleted after the
  database commit; a failed object delete is logged and does not fail the request.
- Profiles now carry `cv: {filename, size, uploaded_at} | null`. The CV is worth 10 completeness
  points while it exists.
- upload-url is limited to 10 per hour per user.
- Storage calls that go over the network run in a worker thread so they do not block other
  requests.
- `scripts/check_r2` was not run: there is no `apps/api/.env`, so no R2 keys. The R2 path
  (presigned PUT with a fixed content length, `head_object`, delete) is therefore still untested
  against the real service; the tests use the in-memory fake.
- Left alone: an object that was uploaded but never confirmed stays in the bucket until the user
  asks for a new link (which deletes it) or deletes their CV. A lifecycle rule on the `cvs/`
  prefix in R2, or a cleanup job, should sweep these.

## Slice 4a, Item 1: employer company profile: done

- `GET /api/employers/me` and `PUT /api/employers/me` (role employer, any approval status, so a
  pending employer can fill it in). Seekers and admins get 403. The repository takes the acting
  user and reads or writes only that user's `employer_profiles` row.
- A new employer with no row gets blanks from GET. PUT replaces the whole profile with one upsert
  statement (it also creates a missing row). Unknown fields (email, phone, role) give 422. Length
  limits: company_name 200, industry 100, size 50, location 100, website 300, description 5000.
  `website` is empty or an http/https address with a host.
- Tests: blanks, missing row, every approval status, replace, trimming, unknown fields, each limit
  at and over, bad and good websites, one employer cannot reach another, role matrix, CSRF.

## Slice 4a, Item 2: admin approval queue: done

- `GET /api/admin/approvals` (admin only, `status` filter defaulting to pending, keyset paged by
  `(created_at, id)`, oldest first), `POST .../approve` and `POST .../reject`. The repository takes
  the acting user and refuses anyone who is not an admin as well as the route label doing it.
- A decision locks the user row (`FOR UPDATE`), so two admins cannot both win, then sets the four
  approval columns and appends the audit row in one transaction. A test makes the audit insert fail
  and checks that the status change rolls back with it.
- 404 for an unknown id or a user who is not an employer. 409 when the status is already the
  decision. Changing a decision is allowed.
- The principal is read from the database on every request, so a decision takes effect on the
  employer's existing session. A test uses a throwaway app with one `employer_approved` route to
  show pending 403 `not_approved`, approved 200, rejected 403, approved 200. That probe route lives
  only in the test; nothing test-only is in the real app.
- Added an `AuditLog` model (the table already existed).

## Slice 4b, Item 1: jobs: done

- Migration `0003_job_title_search`: a GIN index on `to_tsvector('english', title)` for the board.
- Employer routes under `/api/employers/me/jobs` (create as draft, own list with applicant count,
  get, replace, publish, close). All are `employer_approved`. `EmployerJobRepository` takes the
  acting user and filters by `employer_id` inside, so another employer's job is a 404. State
  changes lock the job row. A closed job is read-only (409).
- Public board `GET /api/jobs` and `GET /api/jobs/{id}`: public routes, 60 per minute per address.
  Open jobs of approved, active employers only. Filters `q` (Postgres full-text on the title),
  `location` (case-insensitive contains, `%` and `_` are literal) and `skill`. Keyset paged by
  `(created_at, id)`. Skills for a page are fetched in one query.
- The board's types hold no employer contact field; a test searches the raw JSON for the
  employer's email, phone and id.
- Moved the cursor helpers to `app/pagination.py`; the approvals queue uses them too.
- Applicant counts read the `applications` table, which has no routes yet (item 2).

## Slice 4b, Item 2: apply and applications: done

- `POST /api/jobs/{id}/apply` (seeker only). The job must be open and its employer still approved,
  else 404. The unique `(job_id, seeker_id)` constraint is used through `ON CONFLICT DO NOTHING`, so
  two identical requests racing still give one 201 and one 409.
- `GET /api/seekers/me/applications`: own applications only, newest first, keyset paged, with job
  title, company name, job status and application status.
- `GET /api/employers/me/jobs/{id}/applications`: approved employer, own job only. The applicant
  view is built from `seeker_profiles` and the skills tables, with its own response types that have
  no contact field. It never reads `users.email`, `users.phone` or the contact functions. A leak
  test checks the keys and searches the raw JSON for the seekers' real emails and phone numbers.
- Skills for a page of applicants come from one query.

## Slice 5, Item 1: searchable profiles and candidate search: done

- Migration `0004_searchable_profiles`: setting `searchable_min_completeness` (60) and a backfill
  that sets existing draft profiles at or above it to `approved`. A test downgrades to 0003 and
  migrates forward to check the backfill. A profile's `status` is now synced on every save and on
  CV confirm and delete (`SeekerProfileRepository._sync_status`); `hidden` is never touched.
- `GET /api/search/candidates` (approved employers, 60 per minute per user). Filtering and scoring
  are one SQL statement (`app/repositories/candidate_search.py`); the weights are read from
  `settings` inside that statement. The result type has no name or contact field; tests check the
  keys, the model fields, and search the raw JSON for the seekers' real emails and phones.
- The per-skill score is a `LEFT JOIN LATERAL` per candidate. A first version used a grouped CTE
  joined back to the candidates; EXPLAIN showed it re-running once per candidate, so it was
  replaced before commit. The lateral part is skipped when no skill was asked for.
- Keyset cursor is `(score, id)`; the score is the rounded integer, so ties are stable.

EXPLAIN (ANALYZE) on a seeded `lily_test` set of 1,000 seeker profiles (about 80% approved, 30
skills, 4 per person, random location, availability, salary and completeness), run as
`lily_migrator`, then truncated again. Case A: skills `skill3` (2 years) and `skill7` (1 year),
location `nairobi`, ceiling 150000, minimum experience 4; 25 candidates pass the hard filters.
Planning 8.3 ms, **execution 3.8 ms**:

```
Limit (actual rows=21)
  -> Sort (actual rows=21)                            top-N by score desc, user_id
     -> Nested Loop (actual rows=25)                  cross join to the one-row weights CTE
        -> Nested Loop Left Join (actual rows=25)
           -> Seq Scan on seeker_profiles p (actual rows=25)
                Filter: salary, skill_names && '{skill3,skill7}', status = 'approved', location
                Rows Removed by Filter: 975
           -> Aggregate (actual rows=1 loops=25)      the lateral skill score, once per candidate
              -> Nested Loop Left Join (actual rows=2 loops=25)
                 -> Hash Right Join: skills s with the 2 requested names (Function Scan)
                 -> Memoize -> Index Scan using seeker_skills_pkey (seeker_id, skill_id)
Execution Time: 3.792 ms
```

Case B, no filters (browse everyone approved, 823 rows scored, skill part skipped): execution
8.1 ms with a sequential scan. At this size the planner prefers a sequential scan over
`seeker_profiles_skills_gin`, and even with `enable_seqscan = off` it chose the
`(status, availability, location)` index, because 'skill3 or skill7' matches about 19% of
profiles. The GIN index (`skill_names &&`) is there for selective skill filters on a larger
table; it has not been shown to be used on this data. Re-check with `EXPLAIN` when profiles pass
about 10,000.

## Slice 5, Item 2: candidate detail and contact: done

- `GET /api/candidates/{id}`: the full profile of a searchable candidate (summary, experience,
  education, skills, `has_cv` as a boolean only) plus `unlocked` for this employer. No contact
  field; the CV file is not served to employers. Draft, hidden and unknown profiles are 404.
- `GET /api/candidates/{id}/contact`: goes through `ContactRepository.get_unlocked`, so the SQL
  function `get_unlocked_contact` decides and writes the audit row itself. No unlock gives 403
  `not_unlocked` (also for an unknown id). `seeker_contacts` is still named nowhere outside the
  contacts repository; the source-scan tests pass.
- Tests create unlocks (with a payment row) on the owner login, as the app login cannot; a test
  checks that the app login really cannot insert one.
- Contact views are audited only when they succeed. A route handler commits after the call so the
  function's audit row is kept.

## Slice 6, Item 1: payments with a mock provider: done

- `integrations/payments` (`base.py`, `mock.py`): `PaymentProvider` with `start_push(amount_kes,
  phone, reference)`, `query_status(request_id)` and `extract_request_id(body)`. No Daraja code. The
  mock keeps its state in Redis, so the API and a worker agree. A phone ending in `0` fails
  (`user_cancelled`); any other succeeds about 3 seconds later through `receive_callback`, the same
  code the route runs. Tests turn that task off (`MOCK_PAYMENT_AUTO_CALLBACK=false`) and use
  `complete()` and `deliver_callback()`; no sleeps.
- Routes (all in `docs/api-contract.md`): `GET /api/payments/unlock-price`, `POST /api/payments/stk`,
  `GET /api/payments/{id}/status` (approved employer, owner only), `POST /api/payments/callback/{secret}`
  (public label; wrong secret is 404, secret compared with `hmac.compare_digest`).
- Fee: setting `UNLOCK_FEE_KES` (placeholder 500, clearly marked in `config.py`, `.env.example` and
  plan.md). Production refuses to start unless it is set explicitly. The client cannot send an amount
  (422). The old `settings.unlock_price_kes` row is not read by anything.
- Start: candidate must be searchable (404), not already unlocked (409). One transaction takes an
  advisory lock per employer and candidate, expires a stale pending row, returns a fresh pending row
  as it is (no second push), checks the rate limit (3 new payments per employer per 10 minutes), and
  inserts the pending row before the provider is called. Migration `0005_payment_callbacks` adds a
  partial unique index (one pending unlock per employer and candidate) as a second guard, and the
  `payment_callbacks` table (raw bodies, insert and select only for the app login).
- Callback: stores the raw body, finds the payment by the provider's request id, asks the provider
  for the real status and amount, and fulfils only on a confirmed success whose amount equals ours
  and which has a receipt. Nothing in the body is read except the request id. Always 200.
- `fulfil_payment` is called from `services/payments.py` only; the source-scan tests now also forbid
  any other code from inserting unlocks or enrollments or setting a payment to paid, and keep the
  routes, repositories, jobs and integrations from naming fulfilment at all.
- Logs: phones are masked, the callback path is logged as `/api/payments/callback/[redacted]`.
- Rate limit on wrong callback secrets: 30 per minute per address (guessing slows down).

## Slice 6, Item 2: background jobs and unlock fulfilment: done

- `app/celery_app.py` (Celery on the same Redis, UTC, beat schedule) and `app/jobs/payments.py`.
  Three jobs, each an async function the tests call directly plus a thin Celery task (`payments.recheck`,
  `payments.sweep`, `payments.expire`): a re-check queued 30 seconds after a payment starts (a dead queue
  is logged and ignored; the sweep covers it), a sweep every minute over pending payments older than 30
  seconds, and an expiry every minute for pending payments past 15 minutes.
- The expiry job asks the provider one last time first: a success found then is fulfilled, not expired.
  A success confirmed later, by callback or by a status poll (expired payments are polled for 24 hours,
  at most every 30 seconds), still fulfils and logs "late success". We never keep money without delivering.
- Scripts: `scripts\run-worker.ps1`, `scripts\run-beat.ps1` (Windows runs the worker with
  `--pool=solo`), `scripts/run-worker`, `scripts/run-beat` (Linux). Run one worker and exactly one beat.
  Both need `lily-redis`. The beat schedule file `.celerybeat-schedule` is git-ignored.
- An unlock is created only by `fulfil_payment` (idempotent, trigger guard unchanged) and is permanent for
  the employer and candidate pair; plan.md says nothing about a duration (question for the owner).
- Tests added: the whole journey (403 `not_unlocked`, pay, contact returned, another employer still 403),
  replay and 8 simultaneous callbacks unlock once, wrong amount or status in the body ignored, wrong
  secret 404, expiry at 15 minutes, late success after expiry, two employers racing for one candidate,
  one employer starting five times at once (one payment, one push; the test fails if the advisory lock
  is removed), a callback racing the sweep and expiry, the rate limit, phone rules, raw body stored,
  masked phones in logs, role matrix, source scans, the mock settling itself through the real handler.
- Checked by hand: started a real worker (`scripts\run-worker.ps1`) against `lily-redis` and the dev
  database, queued `payments.recheck` and `payments.sweep`; both ran and succeeded, one event loop reused.
  Beat starts and loads the schedule; it was stopped before a scheduled task fired, so a beat-to-worker
  round trip is not verified.
- Verified: ruff, mypy and the full suite (419 tests) pass.
- Left alone: `settings.unlock_price_kes` (unused now), the frontend CONTRACT-ISSUES items.

## Payment safety net: done

- Sweep: `payments.sweep` now also asks the provider about **expired** payments (not asked for 5
  minutes) as well as pending ones, for 24 hours after creation. A late success unlocks through
  `reconcile()`, the same single path as a callback. The status poll uses the same 24 hour window
  (it was 24 hours after expiry before, 15 minutes longer).
- Migration `0006_payment_needs_review`: status `needs_review`, columns `review_reason`,
  `reported_amount_kes`, `reported_receipt`, a unique index on `mpesa_receipt`, and
  `fulfil_payment()` now returns `needs_review` for such a payment, so even a direct call cannot
  unlock it. Indexes for the admin list. Downgrade turns review rows into `expired`.
- `reconcile()` sets `needs_review` for a provider success with a wrong amount, no receipt, a
  malformed receipt or a receipt already used. Before, a wrong amount stayed pending and then
  expired. A `needs_review` payment is final until a person decides: the provider is not asked again.
- Decisions the brief did not cover: the employer status word `needs_review` is new in
  `GET /api/payments/{id}/status`; `POST /api/payments/stk` returns 409 while a payment for that
  candidate is under review (a second payment would charge twice); the receipt format check is
  letters and digits, 6 to 32 long (Daraja receipts are 10; this is a loose guard).
- `GET /api/admin/payments` (admin only, status filter, keyset paged, phone masked to the last 3
  digits in SQL, `needs_review_count`).
- Source-scan test: `PaymentWorkerRepository` may name only `payments` and `payment_callbacks`; the
  scan is itself tested against classes that stray.
- Docs: the Daraja fast-ack rules are in `docs/backend.md`. The current mock path still reconciles
  inside the callback request; that is written down there as a gap for when Daraja is added.

## Contact details in profile text: done

- `PUT /api/seekers/me` returns 422 naming the field when free text holds a phone number (Kenyan
  forms, words, swapped letters), an email (also "at ... dot com"), a social handle or a link.
  Years, salaries, dates, postal boxes and technology names pass.
- Corpus (`tests/contact_corpus.py`): 84 positive and 88 negative examples. 3 false negatives and 1
  false positive, all listed as known cases. The same people wrote the detector and the corpus, so
  the numbers are optimistic; fuzzed dates, year ranges and salaries (about 4,500 generated strings
  across 15 shapes) produce no false positives.
- `python -m scripts.scan_profiles` (read only, in a read-only transaction) lists profiles that would
  now be refused. It prints ids, field paths and kinds, never the contact details themselves.
- Links are refused outright, including a GitHub or LinkedIn address.

## AI foundation and seeker CV features: done (mock provider; real key not yet tried)

- Provider layer `app/integrations/ai`: interface, `MockAiProvider` (deterministic, no network),
  `AnthropicProvider` (official async SDK 2.6.0, `max_retries=0`). `AI_PROVIDER=mock|anthropic`;
  key only from `ANTHROPIC_API_KEY`. Production refuses to start unless AI is off or provider is
  anthropic with a key and the four price values set.
- Controls: `AI_ENABLED` kill switch (503), `AI_MONTHLY_BUDGET_USD` (503), per-seeker monthly limits
  per feature (429), one request at a time per seeker (429), all with plain messages.
- Migration `0007_ai_usage_and_consent`: table `ai_usage` (user, feature, model, tokens, cost,
  prompt version, status, attempts, error code, time; the app login can only SELECT and INSERT) and
  `seeker_profiles.ai_consent_at` / `ai_consent_version`.
- Consent: `GET` and `POST /api/ai/consent`; every AI route is 403 until the current wording version
  is agreed.
- `POST /api/ai/cv/review`, `/rewrite`, `/create` (contract in `docs/api-contract.md`).
- CV text extraction (`app/services/cv_text.py`): PDF via pypdf 7.0.0 (10 pages), DOCX via zipfile and
  ElementTree (no DOCTYPE or entities, 20 MB of XML), 5 MB file, 30,000 characters. None existed
  before. Added `Storage.get`.
- `contact_scan.py` now returns spans (`phone_spans`, `email_spans`, `link_spans`, `handle_spans`) and
  has `redact_contact_details()`. `has_*` and `find_contact_details` behave as before: corpus still
  84 positive (3 known misses) and 88 negative (1 known false positive).
- Decisions the brief did not cover: review uses the small model, rewrite and create the mid model;
  the typed name is not sent to the AI (the result shows it); `GET /api/ai/consent` and its
  `available` flag were added so the page knows whether to show the buttons; consent is tied to a
  wording version; handles are removed as well as phones, emails and links; the "no invention" check
  is a heuristic (numbers must occur in the source, names must share half their words), so a model
  that writes "five" for "5" is fine but "5" for "five" is rejected and retried; prices in `.env.example`
  are placeholders.
- Not done, on purpose: employer and admin AI features, PDF or Word download of the result, and any
  call to the real API (no key yet). `python -m scripts.ai_smoke` is ready for that.

## Employer and admin AI features: done (mock provider; real key not yet tried)

- `POST /api/ai/jobs/draft` (approved employers): notes in, a job-create-shaped draft out, with
  `"[add detail]"` placeholders and a `placeholders` list. Pay, benefits, years and skills not in the
  notes are rejected by the server (retry once, then 502).
- `POST /api/ai/candidates/{id}/summary` (approved employers): always returns the rule-based `why`;
  the AI summary only when the candidate's seeker agreed to the current wording; cached per employer,
  candidate and job by a hash of the exact text sent; never touches scoring or ranking.
- `POST /api/admin/ai/employers/{id}/summary` (admin): advisory summary and flags (server-side rule
  flags plus the model's); phone, email and website address are not sent; changes no approval state.
- Limits in env: `AI_LIMIT_JOB_DRAFT_PER_MONTH` (20), `AI_LIMIT_CANDIDATE_SUMMARY_PER_MONTH` (100),
  `AI_LIMIT_ADMIN_EMPLOYER_SUMMARY_PER_MONTH` (500). Same 429/503 behaviour.
- Migration `0008_ai_employer_admin`: `ai_usage.user_role`, three more feature names,
  `ai_summary_cache`. Applied to dev; fresh-database upgrade and downgrade checked.
- Consent wording bumped to `2026-11-v2`. Seekers on v1 keep the CV features but count as not
  consented for summaries (documented in the contract).
- Refactor: the shared pipeline moved from `ai_cv.py` to `ai_core.py` with no change in behaviour
  for the seeker routes (their tests pass unchanged except the module name patched).
- Decisions the brief did not cover: the candidate summary and admin summary also use the small model;
  a cached summary is served free and does not count against the limit; the switch also blocks cached
  views; the kill switch is checked before the "candidate has not agreed" answer; the job id goes in
  the body of the summary route, not the path; admin flags are mostly rule-based because the model
  cannot be given the email or website. (Withdrawing consent was added afterwards: see below.)
- Not done, on purpose: nothing beyond the three routes. Still untried against the real API.

## Seeker can withdraw AI consent: done
- `POST /api/ai/consent/withdraw` (chosen over DELETE: it is an action with a visible result, and
  the consent route already has POST). Clears the agreement, records `withdrawn_at`
  (migration `0009_ai_consent_withdrawal`), deletes the cached employer summaries about the seeker.
  `GET /api/ai/consent` shows `withdrawn_at`; agreeing again clears it.
- A cache write racing with a withdrawal is refused by the database (the insert only happens if the
  seeker still has a consent version, and holds a share lock on the profile row until commit).
- Where AI data is kept: see "Where AI data is stored" in backend.md.

## Contract fixes for the frontend: done
- (a) `unlock_status` (`locked|pending|under_review|unlocked`) on candidate detail and on every search
  result; one batched query per page (`repositories/unlock_status.py`). `unlocked` is kept.
- (b) 409 from `POST /api/payments/stk`: `already_unlocked` and `payment_under_review` (was `conflict`).
- (c) Payment status words: the API says `succeeded` everywhere, including `GET /api/admin/payments`
  and its `status` filter. Stored value stays `paid`; mapped at the edge in
  `repositories/admin_payments.py`. The filter value `paid` is now a 422.
- (d) `match.max` on every search result, from `settings.scoring_weights`; the defaults used when the
  row is missing live in one place (`DEFAULT_WEIGHTS` in `candidate_search.py`) and are passed to the SQL.
- (e) `user.approval_reason` for a rejected employer (null otherwise), on every response with `user`.
- Breaking for an existing frontend: the two 409 codes (was `conflict`), the admin payments word
  `paid` (response and filter). Additive: `unlock_status`, `match.max`, `approval_reason`.

## Admin counts: done
- `GET /api/admin/stats` (admin only): `employers_pending|approved|rejected`, `seekers`, `unlocks`,
  `payments_needing_review`. One SQL statement of six sub-counts (`repositories/admin_stats.py`), so
  nothing is paged. `unlocks` counts rows of the `unlocks` table, not payments.
- Decision the brief did not cover: `seekers` and the employer counts do not look at `is_active`, the
  same as the approvals list, so the numbers agree with what the admin can list.

## Unlocked contacts list: done
- `GET /api/employers/me/unlocks` (approved employers): candidate id, headline, location and unlock
  date, newest first, cursor paged on `(unlocks.created_at, unlocks.id)`. The query is fixed to the
  caller's id and reads `unlocks` and `seeker_profiles` only, so it cannot return contact details or
  another employer's rows. No migration.
- Decision the brief did not cover: the brief says "place"; the field is called `location`, as in
  every other candidate payload.

## Application status: done
- `PATCH /api/employers/me/applications/{id}` with `reviewed` or `rejected`. Found through the job's
  owner under a row lock, so someone else's application and a missing one are the same 404. Same
  status again is a 200 that changes nothing (first author and time kept, one audit row). `submitted`
  is a 422. Switching between `reviewed` and `rejected` is allowed.
- Migration `0010_application_status_changes`: `applications.status_changed_by` and
  `status_changed_at` (set together, CHECK), plus a partial index on the foreign key. An
  `application.status` audit row is written for each real change.
- The employer's applicants list now carries `status_changed_at`. The seeker's list already showed
  `status`; it gets no author or time.
- Decision the brief did not cover: the brief says `not_selected` and "new". The stored and published
  words were already `rejected` and `submitted` (database CHECK, contract, and the frontend, which
  shows `rejected` as "Not selected"), so the PATCH uses `reviewed | rejected`. Adding `not_selected`
  would make two words for one state. Changing it is one CHECK constraint and one Literal.

## Applicants are always viewable: done
- `GET /api/candidates/{id}` now opens a profile that is not searchable (draft or hidden) when its
  owner applied to one of the caller's own jobs (any job state). Same locked shape; contact still needs
  the paid unlock. Everyone else still gets 404; an application to another employer's job does not count.
- The same gate existed in two more places and got the same rule: `POST /api/ai/candidates/{id}/summary`
  (it reads the profile through the same repository method) and `POST /api/payments/stk` (without it an
  employer could open an applicant but not unlock them). Search still lists searchable profiles only.
- Decision the brief did not cover: a `hidden` profile (the seeker's own choice) is treated like a
  `draft` one, because the seeker chose to apply to that employer.

## Match score on applicants: done
- Each applicant in `GET /api/employers/me/jobs/{id}/applications` has `match: {score, max, label}`.
- One source of truth: the search SQL in `repositories/candidate_search.py` is now built from shared
  parts (weights, scoring, final select); search adds its hard filters as the candidate source and
  applicants use "these seeker ids, any profile status". Job-to-criteria (`criteria_from_job`) and the
  bind values are shared too. One query scores the page; a test shows 8 applicants cost the same number
  of statements as 2. A test checks applicants get the same score search gives for the same job.
- `label` is by share of `max` (80/60/40 %), which are the words and thresholds the frontend already used
  for search results, now decided by the server for applicants.
- The applicants list now loads the job through `EmployerJobRepository.get` (same 404 for a job that is
  not the caller's) instead of an ownership-only check.

## Already applied, and closed jobs: done
- `GET /api/jobs` and `GET /api/jobs/{id}` now carry `applied` (`true`/`false` for a signed-in seeker,
  `null` for everyone else) and `status` (`open`, or `closed` on the detail only). One extra query per
  list page. The routes stay declared `public`; the session is read only to personalise the answer
  (`access.optional_seeker`).
- Caching: middleware in `app/main.py` gives every GET on `/api/jobs` and `/api/jobs/{id}` a `Vary:
  Cookie`, and `Cache-Control: private, no-store` whenever a session cookie is sent (errors too). The
  cookie-less answer is the same for everyone. Tests compare two signed-out answers byte for byte and
  check the headers for seeker, employer, admin, a bogus cookie, and 404/422.
- Closed jobs: a seeker who applied can open `GET /api/jobs/{id}` (status closed); everyone else keeps
  the 404. A closed job is not in the list. A job of an employer who is no longer approved stays 404
  even for its applicants (the brief did not say; the board's existing rule is kept).
- Needs an infra setting that code cannot make: Cloudflare ignores `Vary: Cookie`, so the cache rule
  must bypass the cache when `lily_session` is present (written in api-contract.md).

## AI tweaks, task 1: match reasons even when AI is off: done
- `POST /api/ai/candidates/{id}/summary` answers 200 with the rule-based `why` when AI is off, over
  budget, refused by the candidate, or failing. New `ai_unavailable_reason`: `no_consent | off | budget
  | error`; the older `unavailable_reason` is kept (`candidate_has_not_agreed` = `no_consent`,
  `not_available` = the other three). A failed attempt is logged as `failed` and never counted. The
  employer's own 429 `ai_limit_reached` and `ai_busy`, and every 404/403/401, are unchanged.
- The 404 checks now run before the switch, so an unknown candidate is 404 while AI is off (was 503).
- Other AI routes (job draft, CV, admin summary) keep their 503/502 answers.

## AI tweaks, task 2: AI CV output that fits the profile: done
- Prompt `cv_write-2`. Dates are `YYYY-MM`, `YYYY` (no month known; never guessed) or null, with
  `current`; the server rejects a year not in the source and a month the source does not give.
- Every cap is the profile's own (`MAX_*` in `schemas/profile.py`; AI schemas and the prompt text are
  built from them): 30 skills of 80 characters, names only, deduped; bullets 197 characters x 10 so the
  joined `description` always fits 2000; summary 5000; headline 200.
- New: `headline_suggestion` (same no-invention check), `start`/`end`/`current`/`description` per job.
  `dates` is kept as display text. The mock reads month names, `03/2019`, ranges and "present".

## AI tweaks, task 3: no publishing with a leftover placeholder: done
- `POST /api/employers/me/jobs/{id}/publish` gives 422 `fields` for every one of title, description,
  location and skills that still contains `[add detail]` (any case). Drafts may keep it; close and edit
  are unchanged. Check lives in `EmployerJobRepository.publish`.

## Money safety, task 1: admin resolves a held payment: done
- `POST /api/admin/payments/{id}/resolve` `{action: confirm|reject, note: 5..500}`, admin + CSRF.
  Migration `0011` adds `resolution`, `resolved_by`, `resolved_at`, `resolution_note` to payments (set
  together; only on a held payment) and lets `fulfil_payment()` deliver a `needs_review` payment that
  an admin confirmed. Confirm = the single fulfil path; reject = `failed` / `rejected_by_admin` with
  `money_may_need_returning` in the admin list (no refund is made). 409 `payment_not_under_review`,
  `payment_already_resolved`, `payment_receipt_unusable`. Same action again is a 200 no-op; two admins
  and double clicks are serialised by a row lock. Audit rows `payment.confirm` / `payment.reject`.

## Money safety, task 2: fast M-Pesa callback: done
- `POST /api/payments/callback/{secret}` checks the secret, stores the body, queues the Celery task
  `payments.reconcile` and returns 200 at once; the provider query and the unlock now happen in the
  job (same `recheck_payment_job` / `PaymentService.reconcile` as the re-check and the sweep). A
  failed or slow queue (2 second limit) still gives 200; the sweep picks the payment up. Wrong secret:
  same 404, nothing stored or queued. Tests run the queued job with the real job function.

## M-Pesa Daraja provider: done (2026-12-01)
- `DarajaProvider` (STK push, STK query, cached OAuth token), `DARAJA_*` settings with startup
  refusal, migration `0012_callback_once`, `scripts/daraja_sandbox_smoke`, `docs/deploy-api.md`.
- The STK query has no receipt or amount (community sources; official pages unreadable), so by the
  owner's decision they come from the stored callback and must match; otherwise `needs_review`.
- Changed for both providers: a callback is stored only for our own request, and only once.
- Open: admin cannot confirm a held payment that has no receipt; a callback that arrives before the
  request id is saved is dropped (ends as `missing_callback`).

## Daraja fixes (2026-12-01): done
- Migration `0013`: `payments.reported_phone`, `payments.phone_flag`,
  `payment_callbacks.claims_success`. The phone check is information only.
- A push refusal is only HTTP 400, 401, 403, or 404 `404.001.03`; everything else is unclear. API:
  `checking` on the start and status responses (the frontend does not show it yet).
- Success callback and no settled query: stays pending, `needs_review` / `query_unsettled` at 24 h.

## Deployment files (2026-12-01): done
- One image (API, worker, scheduler, migrations), `docker-compose.production.yml` for Coolify,
  `.env.production.example`, `/healthz`, worker and scheduler healthchecks.
- Empty environment variables now count as not set (`env_ignore_empty`).
- Run locally against throwaway data in `lily-postgres` and `lily-redis`. Never deployed to Coolify.
- Open: no real email sender, no backups.

## Email through Resend (2026-12-01): done
- `ResendEmailProvider`, mock still the default; six branded templates; Celery task `email.send`
  with retries; `scripts/preview_emails`. `FRONTEND_URL` is now `APP_BASE_URL`.
- Forgot-password checked end to end (same answer, limits, single use, 1 hour, all sessions ended).
- Never sent through Resend for real: no key, domain not verified.

## Rate-limit client IP behind the proxy (2026-12-05): done
- `ratelimit.client_ip()` used the direct peer, which behind Coolify's Traefik is Traefik's Docker
  address, so every visitor shared one per-IP bucket (uvicorn only trusts `127.0.0.1` for
  `X-Forwarded-For`).
- It now believes `CF-Connecting-IP`, then the first untrusted `X-Forwarded-For` hop from the
  right, only when the peer is in `TRUSTED_PROXY_CIDRS` (default: Docker private ranges and
  loopback). Invalid values fall back to the peer. Tests: `tests/test_client_ip.py`.
- 2026-12-06: `CF-Connecting-IP` is believed only when the address Traefik saw (rightmost
  `X-Forwarded-For` hop) is a Cloudflare edge (`CLOUDFLARE_CIDRS`, default copied from
  cloudflare.com/ips that day). Cloudflare is not in front yet, so a sent header is ignored.
- Not verified against the live proxy. Traefik dropping a client's own `X-Forwarded-For` was
  checked in Traefik's source, not on the server (docs/deploy-api.md, "The visitor's IP").

## Not yet verified

- The Daraja provider has never called Safaricom (no keys): run `scripts/daraja_sandbox_smoke`.
  Result codes, field limits, the Till / head office mapping and the Go Live steps need checking
  against Safaricom.

- `scripts/check_r2` has not been run against R2 (needs keys in `apps/api/.env`).
