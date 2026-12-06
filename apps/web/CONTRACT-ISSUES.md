# Contract issues

Questions raised while building against the contract. Nothing in the contract was changed.

## Resolved

1. **Wrong password on login.** Resolved: it is 401 `unauthenticated` with the message
   "Invalid email or password." The app shows that message at the top of the login form.
2. **Which call returns `not_approved`.** Resolved: `/me` returns 200 for a pending employer.
   403 `not_approved` only comes from routes that need an approved employer. The app keeps both
   paths: the pending screen for `approval_status` other than `approved`, and for any 403
   `not_approved`.
3. **`rejected` copy.** Resolved for now: the short "not approved, contact support" message stays.
4. **CSRF on login and signup.** Resolved: CSRF is not needed on login, signup, verify-email,
   reset-request or reset. It is needed on logout and every other signed-in write.
5. **Duplicate email.** Resolved: it will be 409 with `fields.email`. The backend is adding it.
   The app keeps its fallback (message at the top of the form) until the field shows up.
6. **Field names.** Resolved: `email`, `password`, `full_name`, `phone` and `role` are right.
7. **Cookie and origin in live mode.** Resolved: the cookie has no `Domain` and is `SameSite=Lax`.

## Slice 2: checked against `docs/api-contract.md`

The backend contract file appeared on `origin/backend` while this slice was being finished. It
differs from the slice brief in the ways below. The app now follows the file, and the mock matches it.

Differences found and fixed in the app:
1. **Skill `years` can have one decimal** (for example 2.5), not only whole numbers.
2. **Education:** `qualification` is required (1 to 200 characters). `start` and `end` are optional
   and the app sends `null` when they are empty.
3. **Completeness points** are headline 10, summary 15, location 10, expected pay 5, a skill 20,
   a job 20, education 10, CV 10. A new profile scores 0 and the most possible today is 90. The
   meter shows the server's number only; the sentence under it says a CV adds the last points.
4. **Text limits:** headline 200, summary 5000, location 100, pay 0 to 10,000,000, skill name 80,
   company, title, school and qualification 200, job description 2000. The form enforces them.
5. **Unknown fields are rejected** with 422, so the app only sends the contract's keys and sends
   `expected_salary: null` instead of leaving it out.
6. **Lists come back sorted** (skills by years, jobs and education newest first). After a save the
   form shows the server's order, so rows can move.
7. **Skill names** are stored in lower case. The form refuses a repeat before sending.
8. **New seeker:** GET returns 200 with an empty profile. The app still treats a 404 as blank.
9. **Reset and verify** bad tokens are `fields.token: "invalid"`. The app shows its own wording.

Answered after that (checked against `docs/api-contract.md` on `main`, which matches `backend`):
1. **Repeated skill.** Resolved: the backend answers 422 `validation_error`. Names are trimmed and
   lower-cased first, so "Wiring" and "wiring" are the same. The form blocks it before sending. If
   the 422 has no key the app can map, the message shows at the top of the form.
2. **Education dates.** Resolved: the file says `null` is accepted only for a job's `end`
   (`null` = current job). For education it only says the dates are optional, so the app leaves
   `start` and `end` out of the request when they are empty. A job's empty `end` is still `null`.
3. **`Retry-After` on 429.** Resolved: not read. The app shows a plain "try again later" message.
4. **Short new password.** Resolved: the key is `new_password`.
5. **CSRF header on public routes.** Resolved: harmless. The backend ignores it on login, signup,
   verify-email, reset-request and reset.

## Slice 3, CV upload

Read from `docs/api-contract.md` on `origin/backend` (commit `180f9a4`). Nothing in the contract is
wrong. These are gaps in what it says, found while building the card. The app works around each.

1. **Browser access to storage (open).** The `PUT` goes from the browser straight to R2. That only
   works if the bucket's CORS rules allow the web origin, the `PUT` method and the `Content-Type`
   header. The contract does not say so. Mock mode cannot show this. Worth checking before the
   first live run.
2. **Storage errors (open).** The contract says storage "refuses" a wrong type or size but not with
   which status. The app treats 403 as "the link ran out" and every other failure as "the upload
   did not finish", and offers Try again with a fresh link either way.
3. **Download link (open).** Not stated whether the link forces a download or shows the file in the
   browser. The app opens it in a new tab and lets the browser decide.
4. **`uploaded_at` format (assumed).** The example does not show one. The app reads it as an ISO 8601
   time and shows only the date. An unreadable value shows no date instead of an error.
5. **Which field a confirm error names (answered by the file).** `fields.file`. The card shows that
   message, and falls back to the top-level message.

Nothing else open.

## Slice 3b, public entry redesign

Questions for the backend owner. Nothing was built that needs an answer.

1. **"Remember me" (question).** The reference picture has a "Remember me" box on the login form.
   The contract has no such option: login takes only `email` and `password`, and the session
   lifetime is fixed on the server. The box is not built. Is a longer-lived session wanted? If yes the
   contract would need a field (for example `remember: boolean`) and a rule for how long it lasts.
2. **"Continue with Google" (question).** The reference also has a Google button. There is no OAuth
   route in the contract and none was built.

## Slice 4a: employer company profile, checked against `docs/api-contract.md`

Read from `origin/backend`. The contract is clear for `GET` and `PUT /api/employers/me`. Where it differs from the slice brief:

1. **Who may edit.** The contract says any approval status may read and save the company profile, rejected included. The brief keeps rejected employers on the pending page. The app follows the brief for the screen (a rejected employer is sent to `/pending-approval`, which still shows the existing message) while the mock, like the backend, would answer them. Nothing needs changing in the contract; it is a product choice worth confirming.
2. **No completeness number.** Seekers get `completeness` from the server; `company_profile` has only the six strings. The app counts filled fields itself (all six, equally) for the ring and the strip. If the backend later adds a score, the app should show that number instead.
3. **`website` limit.** 300 characters with an `http(s)://` host. The contract's error message is used word for word in the form and the mock.
4. **`size` is free text** (up to 50 characters, for example `11-50`), so the form has a text field, not a list.
5. **Unknown fields give 422.** The app sends exactly the six keys.

Nothing else open.

## Slice 5: admin approvals, checked against `docs/api-contract.md` on `origin/backend`

`GET /api/admin/approvals`, `POST /api/admin/approvals/{id}/approve` and `/reject`, and `GET /api/admin/payments` are **built** in the contract, and the app is written against them. Nothing was called against the real backend yet. What did not fit, and what was assumed:

1. **No totals, so counts come from reading pages (open).** The home counts waiting and approved employers, and paid unlocks, by reading every page (100 at a time, at most 10 pages) and counting. Over 1,000 rows it shows "1,000+". A `total` on those lists, or one `GET /api/admin/stats` returning `{pending_employers, approved_employers, seekers, unlocks}`, would make the home one cheap call.
2. **Waiting is oldest first (open).** The contract sorts `pending` oldest signup first; the screens want newest first. The app reads all pages and sorts itself. A `?order=newest` option would avoid that.
3. **Job seeker count: missing endpoint (open).** `GET /api/admin/users` is still "planned". The mock serves it with an **assumed** shape: `GET /api/admin/users?role=seeker&limit&cursor` returning `{items: [{id, full_name, role, created_at}], next_cursor}`, newest first. The live app does **not** call it; the Job seekers tile says "Not available yet" outside mock mode. If the real route returns a count or a different shape, only `countSeekers` in `lib/api/client.ts` and the flag `SEEKER_COUNT_AVAILABLE` in `features/admin/useAdmin.ts` change.
4. **Unlock count from payments (assumed).** Counted as `status=paid` payments whose `target_type` is `unlock`. If a paid unlock can be refunded or reversed, this is not the right number.
5. **The employer cannot see the reason (open).** `reason` is on the approval and in the admin list, but the user shape from `/auth/me` has no reason, so the employer's rejected screen still says "contact support". Say if the employer should see it.
6. **`created_at` is the signup date.** The approval has `created_at` and `decided_at` only, so the "date" in the list is the signup date.
7. **A decision can be changed afterwards (as the contract says).** The screens offer "Approve instead" on a rejected employer and "Reject instead" on an approved one.

## Slice 6: Find talent and unlock, checked against `docs/api-contract.md` (now copied from `origin/backend` into this branch)

Search, candidates and payments are **built** in the contract and the app is written against them. Nothing was called against the real backend. What did not fit:

1. **409 means two things (open).** `POST /payments/stk` answers 409 both for "already unlocked" and for "a payment is under review". The app tells them apart by reading the candidate again (`unlocked`). A distinct code (`already_unlocked`, `payment_under_review`) would save the extra call.
2. **No way to look up a payment or list payments for an employer (open).** If the employer closes the tab, the payment id is lost. The app does not store it; it relies on the candidate's `unlocked` flag turning true, and on a second start returning 200 for a payment still running. Fine for success; for `needs_review` there is no way to show the outcome except the same flag.
3. **No list of unlocked contacts (open).** The employer home's "Unlocked contacts" card stays Soon. A `GET /api/employer/unlocks` (candidate id, headline, unlocked_at) would let it be built.
4. **`job_id` on search (done in slice 8).** The jobs screens now exist and the picker sends `job_id`.
5. **Status word.** Payments use `succeeded` here but the admin payments list uses `paid`. The app handles each where it appears; worth one word.
6. **The price is a placeholder (assumed).** The mock says KES 500. The app only shows what `GET /payments/unlock-price` returns and never sends an amount.
7. **Rate limits.** The app reads `Retry-After` on 429 and turns it into words. If the header is missing it says "wait a moment".
8. **Match points have no published maximum.** The score breakdown shows points per part without "out of"; the reasons are written from what was asked and what came back, not from weights.
9. **Cursor is opaque.** Never read or built by the app. The mock uses a number as a string, which is its own business.

## Slice 7: AI CV helper, checked against the AI section of `docs/api-contract.md` (copied into this branch)

Consent, review, rewrite and create are built against the contract on a mock provider; nothing was called against the real backend. What did not line up:

1. **The AI result does not fit the profile one to one (open).** The profile needs ISO `start` dates and a `years` number per skill; the AI gives `dates` as free text and skills as plain strings. The app reads dates itself (`features/cvhelper/dates.ts`). Where it cannot, the field is left empty and the seeker picks the date; a year alone becomes January or December and the screen says to check the month. Skill years are never guessed: filled from the profile when the skill is already there, otherwise the seeker types them. Structured `start`/`end` and skill `years` in the AI output would remove this step.
2. **Bullets become one text.** Up to ten bullets of 400 characters per job, against one `description` of 2,000 characters. The app joins them one per line and warns before sending if it is too long.
3. **No headline, location, pay or availability in the result.** Apply keeps those from the current profile and replaces summary, experience, education and skills (the profile PUT replaces the whole profile).
4. **The profile holds 30 skills; the AI can return 40.** Said on screen before sending.
5. **No way to withdraw consent (open).** "Stop any time" can only mean "stop using it". A `DELETE /api/ai/consent` is needed if it should also forget the agreement.
6. **`403 ai_consent_required` message mentions the API route.** Not for seekers, so the app writes its own words.
7. **Usage is only learned after a call.** A `usage` object on `GET /ai/consent` would let the hub show what is left before pressing.
8. **Review and rewrite read the uploaded file on the server; the mock has no file text.** The mock builds its output from the saved profile instead, so it is plausible rather than faithful.
9. **The demo switch and `[demo:xxx]` phrases** exist only in mock mode (the switch is a store setting, not an API route); the live bundle contains neither, which `check:live-bundle` now checks.
10. **Not built:** employer candidate summary (the job draft is built in slice 8), admin summary, PDF/Word download (browser print only).

## Slice 8: employer jobs and the AI job draft, checked against `docs/api-contract.md`

The six `/employers/me/jobs` routes and `POST /ai/jobs/draft` are **built** in the contract and the app is written against them. Nothing was called against the real backend. What did not fit, and what was assumed:

1. **The API says `open`; people say "Published" (open).** The app shows "Published" everywhere and sends and reads `open`. The seeker side (`job_status`) also uses `open`. One word in the docs would help.
2. **The job summary has no description or skills (open).** The list cannot tell whether a draft is ready to publish, so the app reads the whole job (`GET /employers/me/jobs/{id}`) before publishing from the list. A `ready_to_publish` flag on the summary would save that call.
3. **No count of jobs by status (open).** The home card reads every page (100 at a time, at most 10) and counts. A `?status=` filter or a `counts` object would make it one cheap call.
4. **`placeholders` is advice, not a guard (open).** The draft says where "[add detail]" is, but `POST .../publish` will publish a job whose text still says it. The app blocks this itself (title, description, place). If the server should refuse it too, a 422 on `description` would fit.
5. **Pay, years and skills from the AI are used only if the notes had them.** The contract promises the server never invents them; the app does not rely on that alone. With no pay line in the notes `salary_max` from the answer is ignored; with no must-have line `min_experience_years` and `skills` are ignored. If the real draft sometimes takes years or skills from the duties on purpose, this second check hides them.
6. **Not said: PUT on a draft with an empty title.** Title is required, so the app never sends one.
7. **Skill order after a save.** The API lower-cases skill names and returns them highest years first, so the form lists them in that order after saving, not the order typed.
8. **Applications are not built.** `GET /employers/me/jobs/{id}/applications` exists; there is no screen yet. The list shows `applicant_count` only.
9. **`job_id` on search accepts any of the employer's own jobs (draft, open or closed).** The picker offers published jobs only (the brief), and a closed or unknown job in the address is left out with a note.
10. **Typed `skills` replace the job's skills (and their years become 0).** The mock does the same, and the reasons then name the typed skills. The score maths for skills with required years follows the contract's table; it was only checked against the mock.
11. **One demo switch for both roles.** It is a mock-only store setting shared with the seeker's CV helper. The employer draft has no consent step, so the "403 consent" choice is not meaningful there.
12. **Draft allowance is 20 a month (default).** The mock uses it; the real number comes from the environment, and the app only shows what `usage` says.

## Slice 9: seeker jobs and applications, checked against `docs/api-contract.md`

Nothing was called against the real backend. What did not fit, and what was assumed:

1. **No "already applied" on the job (open).** `GET /jobs/{id}` and `GET /jobs` say nothing about the caller, so the app reads all of the seeker's applications (pages of 100, at most 1,000) to know which jobs show "Applied", and a 409 on apply settles the rest. An `applied: true` (or `application_id`) on the job for a signed-in seeker would remove that call.
2. **A closed job has no page (open).** `GET /jobs/{id}` is 404 for closed jobs, so a seeker who applied cannot open the job again once it closes; the applications list only has its title, company and `job_status`. The app shows those and does not link it. If the closed job should stay readable for people who applied, say so.
3. **No profile-readiness rule on apply (question).** The contract lists only 404 and 409 for apply. The brief mentioned a "profile too thin" refusal "if the contract says so": it does not, so none is built. If the backend later refuses thin profiles, it needs a code and a message; the app shows a 403 or 422 message as sent.
4. **What the employer sees (assumed).** The confirm step says the employer sees the headline, place, skills and years of experience and not the contact details, taken from the `applicant` shape. Say if a CV link or the profile summary is also shared.
5. **No total for the home counts (open).** Open jobs are counted from one page of 100 ("100+" past it); applications from up to 1,000 rows. A `total` on both lists would make these one cheap call.
6. **Apply has no stated rate limit.** Only the public board's 60 a minute is written. The app handles any 429 (reading `Retry-After`) the same way.
7. **`q` is full-text on the title only (as written).** A word in the description does not match; the form is labelled "Job title" for that reason. The mock approximates word stems.
8. **`skill` is a single whole name.** There is no list of skill names to pick from, so the field is free text with the hint "One skill, spelled in full".
9. **Status `reviewed` and `rejected` wording (assumed).** Shown as "Reviewed" ("the employer has looked at your application") and "Not selected". Nothing in the contract says what moves an application to `reviewed`.

## Slice 10: applicants and the AI match summary, checked against `docs/api-contract.md`

Nothing was called against the real backend. What did not fit, and what was assumed:

1. **No way to change an application's status (open).** The contract has only `GET .../applications` for an employer. Nothing sets `reviewed` or `rejected`, and nothing says what does. The list is read only. If employers should do this, it needs a route (for example `PATCH` on the application) and the allowed moves.
2. **No match score on an applicant (open).** `applicant` has no `match`. Search results have one, but only for searchable profiles and in pages, so joining them would be a guess. If applicants should show a score, add `match` for the job to the applicant, computed the same way as search.
3. **No name (as written).** The applicant has only a headline, so the headline is the title of each row.
4. **An applicant's profile may not open (question).** The candidate page is 404 unless the profile is `approved` (searchable). An applicant who applied and later fell below the threshold, or hid the profile, is listed but their page says "This candidate isn't available". Should an employer be able to read the profile of someone who applied to their job?
5. **Employer-side wording (assumed).** `submitted` is shown as "New", `reviewed` as "Reviewed", `rejected` as "Not selected".
6. **`ai_summary_available: false` has two reasons (as written).** Both show the same quiet line, so the screen does not reveal that a person has not agreed. If the employer should be told, say so.
7. **429 on the summary names "candidate summaries" (as written).** Shown as sent, with the wait from `Retry-After` in words.
8. **The 503 and 502 answers carry no `why` (observed from the contract).** The rule-based reasons are only in the 200 answer, so when the AI is off or over budget the employer gets no reasons at all, although they need no AI. A reasons-only answer when the switch is off would let the screen still explain the match.
9. **No "is it cached" check (open).** The only way to know an answer is cached is to call. The page therefore never calls on load and keeps the answer it got for the session.

## Slice 11: admin payments and the AI employer summary, checked against `docs/api-contract.md`

Nothing was called against the real backend. What did not fit, and what was assumed:

1. **`paid` or `succeeded` (open).** `GET /admin/payments?status=` takes `paid`, while the employer's `GET /payments/{id}/status` says `succeeded`, and the admin `payment.status` is not listed. The screen accepts either and shows "Paid". The mock sends `paid`. Which word do admin items carry?
2. **No candidate on a payment (open).** `payment` has `target_type` and `target_id` but no candidate name or headline (and the admin has no candidate route), so a payment says "Unlock of a candidate's contact details" without naming them. If the console should show who, the payment needs a headline or an admin route to read one.
3. **No way to resolve a held payment (as written).** "Resolving a needs_review payment (approve or refund) is not built." The page is read only and says so. It also means a held payment never leaves the queue.
4. **The admin home count is only a number (as written).** `needs_review_count` is on every page, so the home reads one row (`limit=1`) to get it. The unlock tile still counts `status=paid` rows of type unlock by reading pages (up to 1,000), as before.
5. **Time of a payment (assumed).** Dates are shown in Nairobi time with the hour and minute, from `created_at` and `paid_at`.
6. **Failure words (assumed).** `failure_reason` is not listed. The screen words the employer-side codes (`user_cancelled`, `insufficient_funds`, `timeout`, `failed`, `provider_error`) and shows anything else as it came.
7. **No cache or `cached` flag on the admin summary (as written).** Every call counts. The page never calls on load, and keeps the answer in the page cache for the session.
8. **Flag kinds (as written).** The screen has a short title for each listed kind and shows an unknown one as words, so a new kind does not break it.
9. **The summary says "approve" nowhere (as written).** The server rejects an answer that approves, rejects, trusts or accuses. The screen adds a line that a flag is a reason to look closer, not a finding.
