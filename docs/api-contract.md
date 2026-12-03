# Lily API contract

This file is the single source of truth for the frontend. Each route is marked **built** (works
today, covered by tests) or **planned** (agreed shape, not implemented yet). Planned shapes may
still get small additions; anything that changes or removes a built behaviour is written up in
`docs/contract-changes.md` first.

## General rules

- Base path `/api`, JSON bodies, ids are UUID strings, times are ISO 8601 UTC, dates are
  `YYYY-MM-DD`, money is integer KES.
- Phone numbers are sent and stored as `254` plus 9 digits, digits only (`254712345678`).
- API runs on port 8010 in development. Allowed browser origins: `http://localhost:3010` and
  `http://localhost:3000`. Send requests with credentials.
- Auth is the httpOnly cookie `lily_session`. Every POST, PUT, PATCH and DELETE made while signed
  in needs the header `X-CSRF-Token`; its value comes from `csrf_token` in the login, signup or
  `/api/auth/me` response.
- Lists use `?limit=20&cursor=...` and return `{"items": [...], "next_cursor": null | "string"}`.

## Errors

The HTTP status plus:

```json
{"error": {"code": "validation_error", "message": "Some fields are invalid.", "fields": {"email": "..."}}}
```

`fields` is optional. For nested input the key is a dotted path, for example `skills.0.name`.

| Status | code |
| --- | --- |
| 401 | `unauthenticated` |
| 403 | `forbidden` |
| 403 | `not_approved` (employer not yet approved) |
| 403 | `not_unlocked` (candidate contact not unlocked) |
| 404 | `not_found` |
| 409 | `conflict` |
| 409 | `already_unlocked` (starting a payment for a candidate this employer already unlocked) |
| 409 | `payment_under_review` (starting a payment while an earlier payment for that candidate is being checked) |
| 422 | `validation_error` |
| 429 | `rate_limited` (has a `Retry-After` header in seconds) |
| 403 | `ai_consent_required` (AI helper: the seeker has not agreed yet) |
| 429 | `ai_limit_reached` (AI helper: monthly allowance used; `Retry-After` set) |
| 429 | `ai_busy` (AI helper: another AI request of this seeker is still running) |
| 503 | `ai_disabled`, `ai_budget_reached`, `ai_unavailable` (AI helper) |
| 502 | `ai_error`, `ai_bad_output` (AI helper) |

## Shared shapes

```
user = {id, email, full_name, phone, role: "seeker"|"employer"|"admin", email_verified,
        approval_status: null|"pending"|"approved"|"rejected", approval_reason: null|string}
session = {user, csrf_token}
```

Employers start with `approval_status: "pending"`. Seekers and admins have `null`.
`approval_reason` is the plain-text reason an admin gave when rejecting an employer. It is set only
for an employer whose `approval_status` is `"rejected"` and the admin gave a reason; it is `null`
for everyone else (always present in the object). It comes with every response that returns `user`
(`/auth/me`, login, signup), and only ever for the account itself.

## Auth

### POST /api/auth/signup: built
Public. Body `{email, password, full_name, phone, role: "seeker"|"employer"}`. Password at least
10 characters. Unknown fields are rejected. Returns **201** `session` and sets the cookie.

- **409 conflict** when the email is already registered, matched ignoring case:
  `{"error": {"code": "conflict", "message": "An account with this email already exists.", "fields": {"email": "An account with this email already exists."}}}`
  so the form can show the message under the email field.
- 422 for invalid fields. 429 after 5 signups per hour from one address.
- A verification email is sent (see verify-email).

### POST /api/auth/verify-email: built
Public. Body `{token}`. Returns **200** `{"status": "verified"}`. The token comes from the link in
the email (`<frontend>/verify-email?token=...`), is valid for 3 days and works once. An unknown,
used or expired token gives **422** with `fields: {"token": "invalid"}`.

### POST /api/auth/resend-verification: built
Signed in, any role, needs `X-CSRF-Token`. No body. Always returns **202**
`{"status": "accepted"}`. If the email is already verified nothing is sent. Otherwise earlier
verification links stop working and a new one is emailed. Limits: 3 per hour per user and 10 per
hour per address (**429** `rate_limited` with `Retry-After`).

### POST /api/auth/login: built
Public. Body `{email, password}`. Returns **200** `session` and sets the cookie. Wrong email or
password gives **401** `unauthenticated` with the same message for both. After 5 wrong passwords
the account is locked for 15 minutes (**429**). 20 attempts per minute per address.

### POST /api/auth/logout: built
Signed in, any role. Returns **204** and clears the cookie.

### GET /api/auth/me: built
Signed in, any role. Returns **200** `session` (use it to get a fresh `csrf_token` after a page
reload).

### POST /api/auth/reset-request: built
Public. Body `{email}`. Always returns **202** `{"status": "accepted"}`, whether or not the email
has an account (the response and its timing do not reveal which). If it does, a link
`<frontend>/reset-password?token=...` is emailed. Asking again cancels the earlier link. Limits:
5 per hour per address and 3 per hour per email.

Emails (sent in the background; a failed send never changes a response): confirm your email
(signup and resend), reset your password, password changed (after a reset), employer approved,
employer rejected (with the reason), payment received. Their links start with `APP_BASE_URL` and
point at `/verify-email?token=`, `/reset-password?token=`, `/forgot-password`, `/login` and
`/employer`.

### POST /api/auth/reset: built
Public. Body `{token, new_password}` (at least 10 characters). Returns **200**
`{"status": "password_changed"}`. The token is valid for 1 hour and works once. Every session of
that user is ended, so the user must log in again. A successful reset also clears any login
lockout and failed-attempt count on the account, so the new password works straight away. A bad, used, replaced or expired token gives
**422** with `fields: {"token": "invalid"}`.

## Seeker

### GET /api/seekers/me: built
Role `seeker`. Returns **200** `profile`.

### PUT /api/seekers/me: built
Role `seeker`. Body is the whole profile (everything below except `completeness` and `cv`, which are
ignored if sent, so a client may send back exactly what it read). The CV is never changed here. It **replaces** the previous profile: skills, experience and education not in
the body are removed. Returns **200** `profile`. Other roles get **403**.

```
profile = {
  headline, summary, location,
  expected_salary: integer KES | null,
  availability: "now" | "1_month" | "3_months",
  skills:     [{name, years}],
  experience: [{company, title, start, end, description}],
  education:  [{school, qualification, start, end}],
  completeness: 0..100,
  cv: {filename, size, uploaded_at} | null
}
```

A new seeker's profile is empty: empty strings, `expected_salary: null`, `availability: "now"`,
empty lists, `completeness: 0`, `cv: null`.

Limits and rules:

| Field | Rule |
| --- | --- |
| headline | up to 200 characters |
| summary | up to 5000 characters |
| location | up to 100 characters |
| expected_salary | integer from 0 to 10,000,000, or `null` |
| skills | up to 30. `name` 1 to 80 characters (stored lower case, trimmed, no duplicates after that). `years` number from 0 to 60, one decimal place |
| experience | up to 20. `company` and `title` 1 to 200 characters, `description` up to 2000 characters, `start` required, `end` optional (`null` = current job) and not before `start` |
| education | up to 10. `school` and `qualification` 1 to 200 characters, `start` and `end` optional, `end` not before `start` |

**No contact details in free text.** Employers pay to unlock a seeker's phone and email, so every
free-text field (headline, summary, location, skill names, and each experience and education
text field) is scanned. A phone number (Kenyan or international, with spaces, dashes or dots,
spelled out in words or with letters swapped in), an email address (including "name at gmail dot
com" styles), a social media handle (`@name`, `ig: name`, `WhatsApp: name`) or a link gives
**422** `validation_error` and nothing is saved:

```
{"error": {"code": "validation_error",
           "message": "Your experience 2, description contains a phone number. Please remove it. Employers get your contact details from Lily once they unlock your profile.",
           "fields": {"experience.1.description": "This looks like it contains a phone number. Please remove it."}}}
```

`fields` has one entry for every offending field, keyed by its position (`headline`, `summary`,
`location`, `skills.N.name`, `experience.N.company|title|description`, `education.N.school|qualification`,
N counting from 0). With several, `message` lists them: "These parts of your profile contain contact
details: headline (a social media handle); summary (a web link). Please remove them. ...". The text
that was found is never repeated in the response. Years, dates, salary figures and technology names
(ASP.NET, Node.js) pass. This is a heuristic: it stops the obvious and lightly disguised attempts and
cannot stop someone who describes a number in a way no pattern recognises. An existing profile that
already holds a number can still be read; it is refused when it is next saved.

Order of returned lists: skills by `years` (highest first) then name; experience and education
newest `start` first. The order sent in a PUT is not kept.

Dates are ISO dates (`2021-03-01`). The profile never contains an email or phone number; unknown
fields (including `email` or `phone`) are rejected with **422**. Contact details are changed
nowhere in this payload.

**completeness** is calculated by the server and is a whole number out of 100:

| Part | Points |
| --- | --- |
| headline not empty | 10 |
| summary not empty | 15 |
| location not empty | 10 |
| expected_salary set | 5 |
| at least 1 skill | 20 |
| at least 1 experience entry | 20 |
| at least 1 education entry | 10 |
| CV uploaded and confirmed | 10 |

Text counts as filled when it has something other than spaces. The CV part counts only while a confirmed CV exists (it goes back down if the CV is deleted).
`availability` always has a value, so it earns no points.

### CV upload: built
The browser uploads the file straight to storage (Cloudflare R2). The API never receives the file
bytes. A seeker has at most one CV. All four routes are role `seeker` only (others get **403**,
signed-out callers **401**).

Allowed types: `application/pdf` and
`application/vnd.openxmlformats-officedocument.wordprocessingml.document` (.docx). Largest file:
5 MB (5,242,880 bytes).

**1. POST /api/seekers/me/cv/upload-url**, needs `X-CSRF-Token`.
Body `{filename, content_type, size}` (`size` is an integer number of bytes). Returns **200**:

```json
{"upload_url": "https://...", "method": "PUT", "headers": {"Content-Type": "application/pdf"}, "expires_in": 600}
```

Then the browser sends `PUT upload_url` with exactly those `headers` and the file as the body.
The `Content-Type` must match, and the file must be exactly `size` bytes, or storage refuses it.
The link works for 10 minutes. The server picks the storage key itself
(`cvs/<user id>/<random id>.pdf|docx`); a client cannot choose or send a key, and unknown body
fields are rejected. `filename` is only a display name (folders are stripped, up to 200
characters). Asking again replaces any earlier unconfirmed upload. Errors: **422** with `fields`
`content_type` ("Only PDF and Word (.docx) files are allowed."), `size` ("The file must be 5 MB
or smaller.") or `filename`; **429** after 10 requests in an hour.

**2. POST /api/seekers/me/cv/confirm**, needs `X-CSRF-Token`. No body. Call it after the PUT
succeeded. The server checks that the object exists, is within 5 MB and has the declared type.
On success it becomes the active CV, any previous CV is deleted, and the response is **200** with
the full seeker `profile` (same shape as `GET /api/seekers/me`, with `cv` filled in and the new
`completeness`). **422** `validation_error` with `fields: {"file": "..."}` when there is no
pending upload, the file is not there yet (upload it and confirm again), it is too big, or it is
the wrong type (in the last two cases the uploaded file is deleted and a new upload link is
needed). Your current CV is never touched by a failed confirm.

**3. GET /api/seekers/me/cv/download-url** returns **200**
`{"download_url": "https://...", "expires_in": 300}`: a link that works for 5 minutes. **404**
`not_found` when there is no CV.

**4. DELETE /api/seekers/me/cv**, needs `X-CSRF-Token`. Deletes the file and clears the CV.
Returns **204** (also when there was no CV). `completeness` drops by 10.

### POST /api/jobs/{id}/apply: built
Role `seeker`, needs `X-CSRF-Token`. No body. The job must be open (and its employer still
approved); a draft, closed or unknown job gives **404** `not_found`. A second application to the
same job gives **409** `conflict`. Returns **201**:

```
application = {id, job_id, status: "submitted"|"reviewed"|"rejected", created_at}
```

`submitted` is new, `reviewed` is set by the employer, and `rejected` is shown as "Not selected".
Only the job's employer changes it (`PATCH /api/employers/me/applications/{id}`).

### GET /api/seekers/me/applications: built
Role `seeker`. `?limit=20&cursor=`, limit 1 to 100. The seeker's own applications, newest first,
keyset paged by `(created_at, id)`. Returns `{items: [my_application], next_cursor}`:

```
my_application = application + {job_title, company_name, job_status: "draft"|"open"|"closed"}
```

A job that has since been closed still shows, with `job_status: "closed"`. Other seekers'
applications are never visible.

## AI helper: built (mock provider until the Anthropic key exists)

Three groups of routes, each for one role (any other role gets **403**, signed-out **401**; writes
need `X-CSRF-Token`):

- **Seekers:** `/api/ai/consent`, `/api/ai/cv/review`, `/api/ai/cv/rewrite`, `/api/ai/cv/create`.
- **Approved employers** (a pending or rejected employer gets **403** `not_approved`):
  `/api/ai/jobs/draft`, `/api/ai/candidates/{id}/summary`.
- **Admins:** `/api/admin/ai/employers/{id}/summary`.

Nothing is saved by these routes except the usage log and the candidate-summary cache: the browser
shows the result and the person decides what to copy. Downloadable PDF or Word files do not exist yet.
All routes share the same switch, budget, limits and error messages below. Every request is logged
in `ai_usage` with the user's role (`seeker`, `employer` or `admin`).

**Order of checks** (first failure wins): AI switched off (**503** `ai_disabled`) -> for seeker
routes, no consent (**403** `ai_consent_required`) -> monthly budget used up (**503**
`ai_budget_reached`) -> the user's allowance for this feature used up (**429** `ai_limit_reached`) ->
another AI request of this user still running (**429** `ai_busy`) -> input problems (**404**, **422**).
Allowances per UTC month, from the environment: seekers 10 reviews, 5 rewrites, 5 creates;
employers 20 job drafts and 100 candidate summaries; admins 500 employer summaries (all defaults).

| Status / code | message (shown to the seeker as is) |
| --- | --- |
| 403 `ai_consent_required` | "Please agree to the AI helper terms first (POST /api/ai/consent)." |
| 429 `ai_limit_reached` | "You have used all 5 of your CV rewrites for this month. Your allowance starts again on 01 December 2026." `Retry-After` = seconds until then |
| 429 `ai_busy` | "You already have an AI request running. Wait for it to finish, then try again." |
| 503 `ai_disabled` | "The AI helper is switched off at the moment. Please try again later." |
| 503 `ai_budget_reached` | "The AI helper has reached its limit for this month. It will be back next month." |
| 503 `ai_unavailable` | "The AI helper is busy or not reachable right now. Please try again in a few minutes." (timeout, network, provider overloaded) |
| 502 `ai_error` | "The AI helper could not finish this request. Please try again later." |
| 502 `ai_bad_output` | "The AI helper did not give a usable answer this time. Please try again." |

A request that fails on our side (the 502 and 503 above, after the checks) is **never counted**
against the seeker's allowance. Limits and the budget run on the UTC calendar month.

### GET /api/ai/consent, POST /api/ai/consent: built
`GET` returns **200**:

```
{"consented": bool, "summaries_consented": bool, "consented_at": null | "ISO time",
 "withdrawn_at": null | "ISO time",
 "version": null | "2026-11-v2", "current_version": "2026-11-v2",
 "text": "the wording to show next to the button", "available": bool}
```

**Wording versions.** `2026-11-v1` covered the CV features only. `2026-11-v2` (current) adds that the
profile may be used to write short summaries shown to employers. A seeker who agreed to **v1**
- keeps the CV features (`consented: true`), but
- counts as **not consented for the summary feature** (`summaries_consented: false`): employers get
  no AI summary for them until they agree again (`POST /api/ai/consent` records v2 and a new time).
Any other version (or none) means `consented: false` and every seeker AI route is **403**. The page
should show `text` and call `POST` when `summaries_consented` is false. `available` is false while the
helper is switched off or the monthly budget is used up, so the page can hide the buttons. `POST`
takes `{"agree": true}` (anything else is **422**), stores the time and version on the seeker's
profile and returns the same shape. Agreeing again to the same version keeps the first time. It works
even while the helper is off.

### POST /api/ai/consent/withdraw: built
Role `seeker`. No body; needs `X-CSRF-Token`. Works at any time, also while the helper is off, also
if the seeker never agreed, and repeating it is harmless. Returns **200** with the same shape as
`GET /api/ai/consent`. In one step it:
- clears the agreement (`consented: false`, `summaries_consented: false`, `consented_at: null`,
  `version: null`) and records the time in `withdrawn_at`. Every seeker AI route is **403**
  `ai_consent_required` again until the seeker agrees anew;
- makes `ai_summary_available` **false** for this seeker's profile straight away
  (`unavailable_reason: "candidate_has_not_agreed"`; employers still get the rule-based `why`, and
  nothing is sent to the AI);
- **deletes** every stored AI summary about this seeker, for all employers.
Agreeing again (`POST /api/ai/consent`) clears `withdrawn_at` and records a new time. A summary that
is still being written when the seeker withdraws is not stored. Usage rows in `ai_usage` hold no
text and are kept.

### POST /api/ai/cv/review: built
No body. Reads the CV the seeker uploaded (PDF or .docx, up to 10 pages / 30,000 characters;
**404** `not_found` when none is uploaded; **422** with a plain message when the file cannot be read,
is a scan with no text, is password protected or is too long). Returns **200**:

```
{"suggestions": [{"area": "summary"|"experience"|"education"|"skills"|"language"|"layout"|"overall",
                  "problem": "up to 400 characters", "suggested_fix": "up to 400 characters",
                  "priority": "high"|"medium"|"low"}],   // 1 to 12, most important first
 "usage": {"used_this_month": 1, "limit_per_month": 10, "remaining": 9}}
```

### POST /api/ai/cv/rewrite: built
No body. Same input as review. Returns the CV as sections, with spelling and grammar fixed in
British English (see "AI output shape"). Uses a more capable model than review.

### POST /api/ai/cv/create: built
Body (unknown fields are **422**):

```
{"name": "1 to 100 characters", "history": "1 to 6000 characters: jobs, dates, what they did",
 "education": "up to 3000 characters (optional)", "skills": ["up to 40 skills of up to 80 characters"]}
```

Same code path and same output as rewrite. The `name` is not sent to the AI: it is only copied
into the result.

### AI output shape (rewrite and create)

```
{"name": "string",
 "contact": {"email": "string|null", "phone": "string|null"},
 "summary": "up to 5000 characters (the profile's summary limit)",
 "headline_suggestion": "string up to 200 characters, or null",
 "experience": [{"title", "company",                       // up to 200 characters each, up to 20 jobs
                 "start": "YYYY-MM | YYYY | null", "end": "YYYY-MM | YYYY | null", "current": false,
                 "bullets": ["up to 10, up to 197 characters each"],
                 "description": "the bullets as '- a\n- b', never over 2000 characters",
                 "dates": "display text such as 'Mar 2019 - present'; '' if none"}],
 "education": [{"qualification", "school", "start": "YYYY-MM | YYYY | null", "end": "same",
                "dates": "display text"}],                                                     // up to 10
 "skills": ["names only, up to 30, each up to 80 characters, each once"],
 "usage": {"used_this_month", "limit_per_month", "remaining"}}
```

**Built to be saved on the profile (prompt `cv_write-2`).** Every limit above is the profile's own
(`MAX_*` in `app/schemas/profile.py`; the AI schema and the prompt are built from them, so they
cannot drift). Any string longer than the profile accepts is refused by the server like any other
bad answer, and the model is asked once more.

- **Dates are never free text.** `start` and `end` are `"YYYY-MM"`, `"YYYY"` or `null`.
  `"YYYY"` means the source gave a year and no month: the month is **null, never guessed** (the
  server rejects a month that the source does not give next to that year, and a year the source does
  not contain). `current: true` means the job is still held and `end` is `null`. `dates` is a display
  string made from them; do not parse it. Education has no `current`; a lone year in the material is
  the `end` (the year the qualification was finished) when the mock reads it.
- **To save a date on the profile** (which needs a full date): `"YYYY-MM"` becomes the first of that
  month, `"YYYY"` becomes 1 January of that year. The month is lost, so show the seeker the date
  before saving. A job with `start: null` cannot be saved (the profile needs a start date): ask the
  seeker for it. `current: true` is saved as no end date.
- **Skills are names only.** The profile needs years per skill and the AI does not guess them, so
  the screen must ask the seeker for each skill's years. Names are returned once each (compared
  without case); the profile stores them in lower case.
- **`description`** is the bullets joined as `- first` newline `- second`, and can always be saved as
  the profile's experience `description` (a bullet is capped at 197 characters so 10 of them fit
  into 2000).
- **`headline_suggestion`** fits the profile headline (200 characters), is built only from the
  material (for example the latest job title) and passes the same no-invention check; `null` when
  there is nothing to build it from. Never `"[add detail]"`.
- **Changed from before:** `dates` is now display-only text (before it was the seeker's own wording
  and could be `"[add detail]"`); it is `""` when there is no date. New fields: `start`, `end`,
  `current`, `description`, `headline_suggestion`. Summary may now be longer (was 1500), bullets are
  shorter (197, was 400), and skills at most 30 (was 40).

- `contact` is always the account's email and phone. `name` is the account name (rewrite) or the
  name typed (create). The AI never supplies either.
- **Nothing is invented.** Where the seeker gave no detail the text is exactly `"[add detail]"`
  (a missing employer, dates, or the whole summary). Show such text so the seeker fills it in.
  The server rejects an answer that holds a number that is not in the source text, a date whose
  year or month is not in it, or an employer, school, qualification or suggested headline that
  shares less than half its words with it, and asks once more before
  returning **502** `ai_bad_output`. This is a safety net, not a proof.
- Contact details are removed from the text before it is sent to the AI (phone numbers, emails,
  links, social handles), and an answer containing any is rejected.
- Treat the result as a draft. It is not saved anywhere.

### POST /api/ai/jobs/draft: built
Role: **approved employer**. Body (unknown fields **422**):

```
{"role": "1 to 200 characters", "location": "up to 100 (optional)",
 "duties": "1 to 2500 characters, one per line or separated by ;",
 "must_haves": "up to 1500 (optional), separated by commas, ; or new lines",
 "pay": "up to 200 (optional), as the employer writes it"}
```

Returns **200**: the fields of the job create body, plus which fields still need filling in:

```
{"title", "description", "location", "min_experience_years", "salary_max": int | null,
 "skills": [{"name", "min_years"}], "placeholders": ["location", "description", ...],
 "usage": {used_this_month, limit_per_month, remaining}}
```

The first six fields can be sent as they are to `POST /api/employers/me/jobs` (they pass its
validation). The draft is **not saved**. Rules: nothing is invented. `salary_max` is set only when the
notes give pay, and then to a figure from the notes; with no pay it is `null` and the text does not
mention pay. Benefits, years of experience, skills and other numbers that are not in the notes make the
server reject the answer and ask once more (then **502** `ai_bad_output`). Where the notes give no
detail the text is exactly `"[add detail]"`, and `placeholders` lists the fields (`title`,
`description`, `location`) that hold it or are empty. Phone numbers, emails, links and handles in the
notes are removed before anything is sent.

### POST /api/ai/candidates/{candidate_id}/summary: built
Role: **approved employer**. Body `{"job_id": "uuid"}` (one of the employer's own jobs; another
employer's job or an unknown one is **404**; an unknown candidate, or one that is not searchable and did not apply to one of the employer's own
jobs, is **404**; same rule as `GET /api/candidates/{id}`).
Returns **200**:

```
{"candidate_id", "job_id",
 "why": {"strengths": ["Has python (3 years)."], "gaps": ["No sql on the profile."]},
 "ai_summary_available": bool,
 "ai_unavailable_reason": null | "no_consent" | "off" | "budget" | "error",
 "unavailable_reason": null | "candidate_has_not_agreed" | "not_available",   // older field, kept
 "summary": null | {"text": "up to 800 characters", "strongest_points": [up to 5], "gaps": [up to 5]},
 "cached": bool,
 "usage": null | {used_this_month, limit_per_month, remaining}}
```

- `why` is the rule-based explanation (skills with years, experience, location, salary, availability)
  and is **always** returned. It is plain sentences from the profile and the job, built without AI.
- **The plain reasons never depend on the AI.** This route answers **200** with `why` whenever the
  candidate and job are found and the caller is an approved employer, even when the AI helper is
  switched off, over its budget or failing. It no longer returns **503** or **502**. When there is no
  AI summary, `ai_summary_available` is `false`, `summary` and `usage` are `null`, and
  `ai_unavailable_reason` says why, so the screen can word each case:

  | `ai_unavailable_reason` | Meaning | Counted against the allowance |
  | --- | --- | --- |
  | `null` | there is an AI summary (`summary`) | yes, unless `cached: true` |
  | `no_consent` | the candidate has not agreed to AI summaries (see `summaries_consented`); nothing was sent | no |
  | `off` | the AI helper is switched off | no |
  | `budget` | the AI helper has used its monthly budget | no |
  | `error` | the provider failed, timed out, or gave no usable answer (or the profile could not be cleaned of contact details); nothing is stored | **no**: a failed attempt is logged but never counted |

  Checks run in this order and the first that applies wins: 404 (candidate or job) -> `off` ->
  `no_consent` -> a stored summary is served (`cached: true`) -> `budget` -> **429** `ai_limit_reached`
  (the employer's own monthly allowance, unchanged) -> **429** `ai_busy` (unchanged) -> the call
  (`error` if it fails). 404, 403 and 401 are unchanged.
- **Older field.** `unavailable_reason` is kept for existing code: `candidate_has_not_agreed` is the
  same fact as `no_consent`, and `not_available` stands for `off`, `budget` and `error`. New code should
  read `ai_unavailable_reason`.
- **What changed for existing code.** The two 503 codes (`ai_disabled`, `ai_budget_reached`) and the
  502/503 codes for a failed provider (`ai_error`, `ai_bad_output`, `ai_unavailable`) are no longer
  returned by this route; they come back as 200 with `ai_unavailable_reason`. Other AI routes keep
  their 503/502 answers. An unknown candidate or someone else's job is now **404** while the switch is
  off (it used to be **503**).
- The AI sees only what an employer may see before unlocking: headline, summary, location,
  availability, years, expected salary, skills, experience and education, and the job. It never sees
  a name, phone, email, link or handle (any left in old free text are removed), and a summary that
  contains one, a score, a rank, a percentage or hiring advice, or a number that is not in the
  profile or job is rejected. It **never changes the match score or the order of search results**;
  `GET /api/search/candidates` returns the same scores before and after.
- **Cache.** One stored summary per employer, candidate and job. It is served again, free and without
  using the employer's allowance (`cached: true`), until the text sent would change (the candidate's
  profile, the job, or the prompt version), then it is rebuilt. Another employer, or another job,
  has its own entry. The switch (`ai_disabled`) still applies to cached views.
- The 429 message names "candidate summaries".

## Employer

### GET /api/employers/me, PUT /api/employers/me: built
Role `employer`, any approval status (a pending employer can fill the profile in while waiting).
Seekers and admins get **403**, signed-out callers **401**. PUT needs `X-CSRF-Token`. Both return
**200**:

```
company_profile = {company_name, industry, size, location, website, description}
```

All six are strings. A new employer with no saved profile gets all of them as empty strings. PUT
**replaces** the whole profile (a missing field becomes empty). Text is trimmed. Unknown fields,
including `email`, `phone` and `role`, give **422** with the field name in `fields`.

| Field | Rule |
| --- | --- |
| company_name | up to 200 characters |
| industry | up to 100 characters |
| size | up to 50 characters (free text, for example `11-50`) |
| location | up to 100 characters |
| website | empty, or an `http://` or `https://` address with a host, up to 300 characters |
| description | up to 5000 characters |

An invalid website gives **422** with `fields.website` ("Enter a valid web address starting with
http:// or https://."). One employer can never read or change another's profile.

### Employer jobs: built
All six routes need an **approved** employer: a pending or rejected employer gets **403**
`not_approved`, seekers and admins **403** `forbidden`, signed-out callers **401**. Writes need
`X-CSRF-Token`. Another employer's job is **404** `not_found` on every route.

```
job_input = {title, description?, location?, min_experience_years?, salary_max?, skills?}
job = {id, title, description, location, min_experience_years, salary_max, status: "draft"|"open"|"closed",
       skills: [{name, min_years}], applicant_count, created_at, updated_at}
job_summary = job without description, skills and updated_at
```

| Field | Rule |
| --- | --- |
| title | required, 1 to 200 characters after trimming |
| description | up to 5000 characters (default empty) |
| location | up to 100 characters (default empty) |
| min_experience_years | 0 to 60, one decimal (default 0) |
| salary_max | integer KES from 0 to 10,000,000, or `null` (default) |
| skills | up to 20 of `{name, min_years}`. `name` 1 to 80 characters, trimmed and lower-cased like seeker skills; `min_years` 0 to 60, one decimal (default 0). Two entries with the same name after that give **422** `fields.skills`. Skills share the `skills` table with seekers |

Unknown fields (`status`, `employer_id`, ...) give **422**. Skills are returned highest `min_years`
first, then by name.

- **POST /api/employers/me/jobs**: body `job_input`. Returns **201** `job` with `status: "draft"`.
- **GET /api/employers/me/jobs**: `?limit=20&cursor=`, limit 1 to 100. Own jobs, newest first,
  keyset paged by `(created_at, id)`. Returns `{items: [job_summary], next_cursor}`. `applicant_count`
  is the number of applications.
- **GET /api/employers/me/jobs/{id}**: **200** `job`.
- **PUT /api/employers/me/jobs/{id}**: body `job_input`. **Replaces** the whole job, skills
  included, in one transaction. Works on a draft or an open job; an open job cannot be saved with
  an empty description (**422**). A closed job is read-only: **409** `conflict`.
- **POST /api/employers/me/jobs/{id}/publish**: draft to open. A job with no title or no
  description gives **422** with `fields`. So does a job whose `title`, `description`, `location` or
  `skills` still contains the AI helper's placeholder `[add detail]` (any letter case): `fields`
  names each such field with a plain message, e.g. `location: The location still says "[add detail]".
  Replace it with the real detail, then publish.` Saving a draft with the placeholder (POST/PUT) is
  still allowed, and so are closing and editing; only publishing is blocked. Any other state gives
  **409**. Returns **200** `job`.
- **POST /api/employers/me/jobs/{id}/close**: open to closed. Any other state gives **409**.
  Returns **200** `job`.

- **GET /api/employers/me/jobs/{id}/applications**: approved employer, own job only (another
  employer's job is **404**). `?limit=20&cursor=`, limit 1 to 100. Applicants newest first, keyset
  paged by `(created_at, id)`. Returns `{items: [applicant], next_cursor}`:

  ```
  applicant = {id, status: "submitted"|"reviewed"|"rejected", created_at,
               status_changed_at | null,
               match: {score, max, label},
               candidate: {seeker_id, headline, location, years_experience,
                           skills: [{name, years}], completeness}}
  ```

  There is **no email, phone, CV link or any other contact field**. Contact details still need an
  unlock (slice 6). Works for closed jobs too. `id` is the application id used by the PATCH below.
  `status_changed_at` is `null` while the status is still `submitted`.
- **`match`** is how well the applicant fits **this job**, worked out by the very same scoring as
  `GET /api/search/candidates?job_id=` (same SQL, same weights from `settings.scoring_weights`, same
  rounding), so an applicant who also appears in that search has the same `score`. `score` is a whole
  number, `max` is the most it can be (the sum of the weights, **100** by default), and `label` is a
  plain phrase by share of `max`: **Strong match** (80% or more), **Good match** (60%), **Some match**
  (40%), **Weak match** (below). No hard filter applies: an applicant is scored whatever their
  profile looks like now (even if it is no longer searchable). The whole page is scored in one query.
  No name is added to the applicant.

- **PATCH /api/employers/me/applications/{id}**: approved employer, needs `X-CSRF-Token`. Body
  `{"status": "reviewed" | "rejected"}` (`rejected` is what the screen calls "Not selected"). Returns
  **200**:

  ```
  {id, job_id, status, created_at, status_changed_at}
  ```

  - Only the employer who owns the job. An application of someone else's job, and an id that does
    not exist, give the same **404** `not_found`, so ids cannot be probed. Pending or rejected
    employers get **403** `not_approved`, seekers and admins **403** `forbidden`, signed-out **401**.
  - **There is no way back to `submitted`.** Sending `submitted` (or any other word, a missing
    `status`, or extra fields) gives **422** and changes nothing. Moving between `reviewed` and
    `rejected` is allowed.
  - **Safe to repeat.** Sending the status the application already has returns **200** with the
    same body and changes nothing: the time and author of the first change are kept.
  - Works for applications on closed jobs too.
  - The server records who changed it and when (and an audit row). The time is `status_changed_at`;
    the author is not part of any response.
  - The seeker sees the new word in `GET /api/seekers/me/applications` straight away. Seekers get
    no `status_changed_at`.

There is no delete route; close a job instead.

### GET /api/employers/me/unlocks: built
Approved employers only (a pending or rejected one gets **403** `not_approved`; seekers and admins
**403** `forbidden`; signed-out **401**). The candidates **this** employer has unlocked, newest unlock
first, keyset paged. Query: `limit` 1 to 100 (default 20), `cursor`. A bad `limit` or `cursor` gives
**422**. Returns **200**:

```
{"items": [{"candidate_id", "headline", "location", "unlocked_at"}], "next_cursor": null | "string"}
```

- Only the caller's own unlocks are ever listed; there is no way to ask for another employer's.
  Two employers who unlocked the same candidate each see it in their own list.
- **Never any contact details.** No email, phone or CV link. Use `GET /api/candidates/{id}/contact`
  (unchanged) for those. Open the profile with `GET /api/candidates/{candidate_id}`.
- Only real unlocks are listed. A payment that is pending, failed, expired or under review is not.
  The `location` field is the candidate's place, as everywhere else in this API.

### Public job board: built
Public (no login), limited to **60 requests per minute per address** across both routes (**429**
`rate_limited` with `Retry-After`). Only jobs with status `open` whose employer is still approved
appear. No response contains an employer email, phone or user id.

```
public_job = {id, status: "open"|"closed", applied: true|false|null, title, location, salary_max,
              min_experience_years, skills: [{name, min_years}], created_at, company_name}
```

- **`applied`** is for a signed-in **seeker**: `true` if they already applied to this job, `false` if
  not. It is `null` for everyone else (signed out, employer, admin), so the frontend no longer needs to
  download the seeker's applications to find out. On the list it costs one extra query for the whole
  page. A cookie that is invalid or expired counts as signed out.
- **`status`** is `open` for every job on the board. `closed` appears only on the detail of a job the
  signed-in seeker applied to (see below).
- **Caching.** The answer depends on who asks, so: any `GET /api/jobs` or `GET /api/jobs/{id}`
  request that carries a session cookie, whatever the role, and whatever the result (200, 404, 422),
  gets **`Cache-Control: private, no-store`**. Every answer from these two routes says
  **`Vary: Cookie`**. A request with no cookie gets the anonymous answer (`applied: null`), which is
  identical for everyone; its other cache headers are not touched. Cloudflare does not follow `Vary:
  Cookie`, so the cache rule for `/api/jobs*` **must bypass the cache when the `lily_session` cookie is
  present** (and must not override `private, no-store` with an edge TTL). A `null` `applied` that comes
  from a cached anonymous copy means "unknown", not "has not applied".

- **GET /api/jobs**: `?q=&location=&skill=&limit=20&cursor=`. Newest first, keyset paged by
  `(created_at, id)`, returns `{items: [public_job], next_cursor}`. `q` is a full-text search on
  the title (English word stems, all words must match, up to 100 characters). `location` is a
  case-insensitive "contains". `skill` is one skill name (case-insensitive, exact). Filters
  combine with AND. `company_name` comes from the employer profile (empty if not filled in).
- **GET /api/jobs/{id}**: `public_job` plus `description`. A draft or unknown job, or one of an
  employer who is no longer approved, gives **404**. A **closed** job gives **404** too, **except to a
  signed-in seeker who applied to it**: they get **200** with `status: "closed"` and `applied: true`
  (and the same `description`), so they can still read what they applied to. A closed job never
  appears in the list, not even for its applicants. A stranger, a seeker who did not apply, the
  employer and an admin all get **404** `not_found` for it.

## Search

### Searchable profiles: built
A seeker profile has a `status`: `draft`, `approved` or `hidden`. It is **searchable** when it is
`approved`. The server sets this on every profile save, CV confirm and CV delete (they change
`completeness`): at or above `settings.searchable_min_completeness` (default **60**) the profile
becomes `approved`, below it goes back to `draft`. A `hidden` profile is never changed by this.
Raising or lowering the setting takes effect for a profile at its next save or CV change.

### GET /api/search/candidates: built
Role `employer`, **approved** only (pending or rejected: **403** `not_approved`; seekers and
admins **403** `forbidden`; signed out **401**). Limit: **60 requests per minute per user**
(**429** `rate_limited`). All parameters are optional:

| Parameter | Meaning |
| --- | --- |
| `job_id` | One of the employer's own jobs (another's or unknown: **404**). Supplies defaults: its skills (with `min_years`), `min_experience_years`, `location` (if not empty) and `salary_max` as the salary ceiling |
| `skills` | Repeatable (`skills=python&skills=sql`), trimmed and lower-cased, up to 20. Replaces the job's skills; required years are then 0 |
| `location` | Text, up to 100 characters |
| `availability` | `now`, `1_month` or `3_months`: candidates available **by then** (`1_month` also returns `now`; `3_months` returns all) |
| `min_experience_years` | 0 to 60 |
| `max_salary` | The employer's ceiling, integer KES from 0 |
| `limit` | 1 to 50, default 20 |
| `cursor` | The `next_cursor` of the previous page |

Anything given explicitly overrides what `job_id` supplied. A bad value gives **422**.

**Hard filters**, applied first in this order: (1) profile status `approved`; (2) `availability`,
if given; (3) `location`, if given: a case-insensitive match on the whole value after trimming
(`nairobi` matches `Nairobi` but not `Nairobi, Kenya`); (4) `max_salary`, if given: a candidate
whose `expected_salary` is above it is removed, one with no expected salary stays; (5) `skills`,
if any are asked for: the candidate must have **at least one** of them.

**Score** (rounded to a whole number out of 100) for what is left. The weights come from
`settings.scoring_weights` (defaults `skills 40, experience 25, location 15, salary 10,
quality 10`; a missing key uses its default). Each factor is between 0 and 1 and is multiplied by
its weight:

| Factor | Rule |
| --- | --- |
| skills | for each requested skill: the candidate's years divided by the required years, at most 1; 1 when the required years are 0 and the candidate has the skill; 0 when the candidate lacks it. The factor is the average over the requested skills |
| experience | `min(years_experience / min_experience_years, 1)`; 1 when the minimum is 0 or not given |
| location | 1 on a case-insensitive match, 0 otherwise; 1 when no location was asked for |
| salary | 1 when `expected_salary` is at or below the ceiling; 0.5 when the candidate has none; 1 when no ceiling was given |
| quality | `completeness / 100` |

When a criterion is absent its factor is 1 for everyone, so it does not change the order.
Worked example (job wants python 4 years and sql 2 years; candidate has python 2 and sql 2,
completeness 80, nothing else asked): skills `(0.5 + 1) / 2 = 0.75` gives 30, experience 25,
location 15, salary 10, quality 8: total **88**.

Order: score descending, then candidate id ascending, so ties are stable. Keyset paged on
`(score, id)`; `cursor` is opaque.

Returns **200** `{"items": [result], "next_cursor": null | "string"}`:

```
result = {candidate_id, headline, location, years_experience, availability, expected_salary,
          completeness, skills: [{name, years}],
          match: {score, skills, experience, location, salary, quality,
                  max: {skills, experience, location, salary, quality}, matched_skills: [string]},
          unlock_status: "locked"|"pending"|"under_review"|"unlocked"}
```

`candidate_id` is the seeker's user id (use it with the candidate routes). `match.skills` to
`match.quality` are the points each factor gave (one decimal); `score` is their
sum rounded to an integer. `match.max` is the most each factor can give, read from the scoring
weights (`settings.scoring_weights`, defaults skills 40, experience 25, location 15, salary 10,
quality 10), so a bar can be drawn as `skills / max.skills` and the weights can change without a
frontend release. `unlock_status` is for the calling employer (see `GET /api/candidates/{id}`); it
costs one extra query per page, not per row. **There is no name, email, phone or other contact field**, and the
response type does not have one.

### GET /api/candidates/{id}: built
Role `employer`, **approved** only (others as for search). `id` is the `candidate_id` from search.
Returns **200**:

```
candidate = {candidate_id, headline, summary, location, expected_salary: integer | null,
             availability, years_experience, completeness,
             skills: [{name, years}],
             experience: [{company, title, start, end, description}],
             education: [{school, qualification, start, end}],
             has_cv: boolean, unlocked: boolean,
             unlock_status: "locked"|"pending"|"under_review"|"unlocked"}
```

A searchable (`approved`) profile can be viewed by any approved employer. **A profile that is not
searchable (draft or hidden) can still be viewed by the employer whose job its owner applied to**:
if an application to one of the caller's own jobs exists (open or closed job), the profile opens
even after it dropped below the search threshold. The answer has the same locked shape; contact
details still need the paid unlock. Every other caller, and an unknown profile, gets **404**
`not_found` (an application to another employer's job does not count). Such a profile is still
absent from search results. `unlock_status` is for the calling employer only (other employers' payments and
unlocks never count):
- `unlocked`: this employer has an unlock; fetch the contact. (`unlocked: true` is the same fact,
  kept for older code.)
- `under_review`: a payment for this candidate is held for a person to check; do not offer to pay.
- `pending`: a payment is running (the M-Pesa prompt was sent and has not timed out).
- `locked`: nothing paid and nothing running (also after a payment failed or expired).
When several apply the first in this list wins. `has_cv` says whether a CV exists and nothing more: employers
cannot download the file. **There is no name, email, phone or other contact field.** Experience
and education are newest first.

### GET /api/candidates/{id}/contact: built
Role `employer`, **approved** only. Returns **200** `{"email": "...", "phone": "254..."}` when this
employer has an unlock for the candidate; otherwise **403** `not_unlocked` (also for an unknown
id, so it reveals nothing). Every successful view writes an `audit_log` row (`contact.view`, actor
the employer, target the candidate). Unlocks are created only by a confirmed payment
(`POST /api/payments/stk`); there is no other way to get one. An unlock is permanent for that
employer and candidate.

## Payments: unlock, built

Employers pay by M-Pesa to unlock one candidate's contact details. The client never sends an
amount. The real M-Pesa (Daraja) provider is chosen with `PAYMENTS_PROVIDER=mpesa` (see
`deploy-api.md`); in development a mock provider stands in (a phone number ending in
`0` fails with `user_cancelled`, any other succeeds about 3 seconds after the push, through the
same callback handler the real provider will use). Courses will use the same payment table in
slice 7; their route is not part of this section.

### GET /api/payments/unlock-price: built
Role `employer`, **approved** only. Returns **200** `{"amount_kes": 500}`: the fee for one unlock,
whole KES, from the server setting `UNLOCK_FEE_KES`. **The value 500 is a development placeholder;
the real fee is not decided.** Production refuses to start unless the setting is given.

### POST /api/payments/stk: built
Role `employer`, **approved** only, CSRF required. Body (no other field is accepted, so an
`amount` gives **422**):

```
{"candidate_id": "uuid", "phone": "0712345678"}
```

`phone` may be `07..`, `01..`, `+254..` or `254..` (spaces and dashes are ignored); it is stored as
`254` plus 9 digits. Anything else gives **422** with `fields.phone`.

Returns **201** `{payment_id, status: "pending", amount_kes, expires_at}` for a new payment: the
customer's phone gets the M-Pesa prompt and the payment lives for 15 minutes. If this employer
already has a pending payment for this candidate under 15 minutes old, it is returned unchanged
with **200** and no second prompt is sent (the phone in the body is then ignored).

| Status | Meaning |
| --- | --- |
| 404 `not_found` | unknown candidate, or one that is not searchable (draft, hidden) unless the candidate applied to one of this employer's own jobs (then the employer can unlock them, same rule as `GET /api/candidates/{id}`) |
| 409 `already_unlocked` | this employer has already unlocked the candidate |
| 409 `payment_under_review` | an earlier payment for this candidate is under review (`needs_review`); do not pay again |
| 422 `validation_error` | bad phone or an extra field (`fields` names it) |
| 429 `rate_limited` | more than 3 new payments in 10 minutes for this employer (`Retry-After` is sent). Asking again for a payment that is already running does not count |
| 502 `provider_unavailable` | the provider could not be reached or refused; the payment is marked failed and the employer may try again at once |

If the provider may have received the request but gave no clear answer (any HTTP 500 included), the
response is **201** `pending` with `checking: true`. No second prompt is sent for this employer and
candidate (asking again returns the same payment). After 15 minutes it becomes `needs_review`
(`push_unconfirmed`).

Every start response has `checking` (boolean). When true, show "checking your payment" and do not
ask the employer to approve a prompt or pay again.

### GET /api/payments/{id}/status: built
Role `employer`, **approved** only; the owner only (another employer's payment, or an unknown id,
is **404**). Returns **200**:

```
{payment_id, status: "pending"|"succeeded"|"failed"|"expired"|"needs_review",
 failure_code: null|"user_cancelled"|"insufficient_funds"|"timeout"|"failed"|"provider_error",
 unlocked: boolean, checking: boolean, expires_at}
```

`checking` is true for a `pending` payment the server cannot answer for yet: the push got no clear
answer, or its 15 minutes are over and the result is still unsettled. A payment with a success
callback whose query never settles stays `pending` past `expires_at` (the candidate's
`unlock_status` stays `pending`) and becomes `needs_review` after 24 hours.

`failure_code` is set only when `status` is `failed`. `unlocked` is true once the contact can be
read (`GET /api/candidates/{id}/contact`). Poll about every 2 seconds while `pending`; the server
asks the provider itself at most every 30 seconds, so a missing callback does not leave the payment
stuck. A payment that is `expired` may still turn `succeeded` if the provider later confirms the
money (we never keep money without delivering): keep the "unlocked" check in mind after expiry.
The server keeps asking the provider about an expired payment for 24 hours after it was created, so
a lost callback still ends in an unlock.

`needs_review` means the provider confirmed money but the amount or the receipt is not what we
expected (wrong amount, no receipt, a malformed receipt, or a receipt already used by another
payment). Nothing is unlocked automatically and the server stops asking the provider; a person
resolves it (`POST /api/admin/payments/{id}/resolve`, below). Show the employer "We received your payment and are
checking it" and do not offer a second payment: `POST /api/payments/stk` for that candidate gives
**409** `payment_under_review` while one payment is under review (`already_unlocked` wins if the
candidate is unlocked too).

### POST /api/payments/callback/{secret}: built, provider only
Public (no cookie, no CSRF). `{secret}` is `PAYMENT_CALLBACK_SECRET`, compared in constant time;
a wrong secret gives **404** and nothing is stored. With the right secret the answer is always
**200** `{"status": "ok"}`, even for bodies that make no sense. A body is stored only when it names a
payment request this server created, and only the first time. It never unlocks anything on its own:
the server asks the provider for the status, and only a confirmed, matching success unlocks (for
M-Pesa the receipt and amount come from the stored body and must match; the phone is only noted). Replays are
ignored. The secret is never logged.

**The answer is fast.** The request only checks the secret, stores the raw body, queues a background
job (`payments.reconcile`) and returns. The provider is asked, and the unlock happens, in that job,
usually within a second or two of the callback; a client that watches `GET /api/payments/{id}/status`
should keep polling as before and may see `pending` for a moment after the provider's callback. If
the job cannot be queued the answer is still **200** and the once-a-minute sweep finishes the work
(for 24 hours). Only the first callback for a payment is stored; later ones change nothing.

## Announcements: built

Notices written by admins and superadmins and shown to every job seeker. Removing one is a soft
remove: it disappears for everyone at once and cannot be brought back. Every create and remove is
written to the audit log (`announcement.create`, `announcement.remove`, target type
`announcement`).

```
announcement = {id, title, body, author_id, author_name, created_at, read_count}
seeker_announcement = {id, title, body, created_at, read: bool}
```

### POST /api/admin/announcements: built
Role `admin` or `superadmin` (others **403**, signed-out **401**, no CSRF token **403**). Body
`{title, body}`; nothing else is accepted (any other field, `audience` and `author_id` included, is
a **422**). `title` is 1 to 120 characters and `body` 1 to 2000, both trimmed; blank is a **422**.
Returns **201** with an `announcement` (`read_count` 0). The audience is always job seekers.

At most 10 per author in any 24 hours, removed ones included. The 11th is **429** `rate_limited`
with `Retry-After` set to the seconds until the oldest of the 10 is a day old.

### GET /api/admin/announcements: built
Role `admin` or `superadmin`. `?limit=20&cursor=`, limit 1 to 100. Live announcements from every
author, newest first, keyset paged by `(created_at, id)`. Returns
`{items: [announcement], next_cursor}`. `read_count` is how many job seekers have read it.

### DELETE /api/admin/announcements/{id}: built
Role `admin` or `superadmin`, any author's announcement. **204**. **404** when it does not exist or
was already removed.

### GET /api/seekers/me/announcements: built
Role `seeker`. `?limit=20&cursor=`, limit 1 to 100. Live announcements, newest first, keyset paged
by `(created_at, id)`. Returns `{items: [seeker_announcement], next_cursor, unread_count}`.
`unread_count` counts every live announcement this seeker has not read, not just this page. No
author is shown.

### POST /api/seekers/me/announcements/{id}/read: built
Role `seeker`. **204**. Reading one twice is fine. **404** for an unknown or removed announcement.

### POST /api/seekers/me/announcements/read-all: built
Role `seeker`. Marks every live announcement read. **204**, also when there is nothing to mark.

## Staff chat: built

The superadmin writes to one admin (a direct thread) or to every admin at once (the all_admins
thread). Polling only: there is no websocket, so poll `GET /api/staff-chat/unread-count` for the
chat icon and the open thread's messages while it is on screen. Roles `admin` and `superadmin`
only: seekers and employers get **403** on every route, signed-out **401**. A disabled or removed
admin has no session, and the superadmin no longer sees or reaches their direct thread (**404**).

- **Direct thread:** only the superadmin and that admin read and write it. Anyone else gets **404**,
  as if it did not exist. It is made on the superadmin's first message to that admin.
- **all_admins thread:** every active admin reads it; only the superadmin writes to it.
- Message text is never written to the audit log or the server logs. Each message adds one
  `chat.send` audit row with the thread id (target type `chat_thread`) and the sender.

```
chat_thread = {id: null|string, kind: "direct"|"all_admins", admin_id: null|string,
               admin_name: null|string, last_message_preview: null|string,
               last_message_at: null|time, unread_count}
chat_message = {id, thread_id, sender_id, sender_name, body, created_at}
```

`last_message_preview` is the start of the last message (at most 120 characters). `unread_count`
counts messages from others sent after you last marked the thread read; your own never count.

### GET /api/staff-chat/threads: built
Returns `{items: [chat_thread]}`, newest activity first; threads with no messages yet come last
(all_admins first, then by admin name). The superadmin gets the all_admins thread plus one direct
entry per active admin; an admin it has not written to yet has `id: null` (start it with
`POST /api/staff-chat/direct/{admin_id}/messages`). An admin gets the all_admins thread plus their
own direct thread once the superadmin has started it.

### GET /api/staff-chat/threads/{id}/messages: built
`?limit=50&cursor=`, limit 1 to 100. Newest first, keyset paged by `(created_at, id)`. Returns
`{items: [chat_message], next_cursor}`. **404** for a thread the caller may not see.

### POST /api/staff-chat/threads/{id}/messages: built
Body `{body}` (1 to 2000 characters, trimmed; any other field is a **422**). **201** with the
`chat_message`. An admin writing to the all_admins thread gets **403**. **404** for a thread the
caller may not see. At most 30 messages per sender in any 10 minutes, then **429** `rate_limited`
with `Retry-After` in seconds.

### POST /api/staff-chat/threads/{id}/read: built
**204**. Marks the thread read up to now. **404** for a thread the caller may not see.

### POST /api/staff-chat/direct/{admin_id}/messages: built
Role `superadmin` only (an admin gets **403**). Body `{body}` as above. Finds or makes that admin's
direct thread and posts to it. **201** with the `chat_message` (its `thread_id` is the thread).
**404** unless `admin_id` is an active admin. Same rate limit.

### GET /api/staff-chat/unread-count: built
Returns `{unread_count}`: the total over every thread the caller sees.

## Courses: planned

- `GET /api/courses`
- `GET /api/courses/{id}` returns `{id, title, description, price_kes, lesson_count, enrolled}`
- `GET /api/courses/{id}/outline` (enrolled only)
- `GET /api/courses/{id}/lessons/{lesson_id}/playback` returns `{url, expires_at}`

## Chat and notifications: planned

- `GET, POST /api/conversations` (POST `{candidate_id}`, only after unlock)
- `GET /api/conversations/{id}/messages`
- `WS /ws/chat` sends `{type: "message", conversation_id, body, sent_at, sender_id}`
- `GET /api/notifications`, `POST /api/notifications/{id}/read`

## Admin

### GET /api/admin/approvals: built
Role `admin` only (others **403**, signed-out **401**). Employer accounts by approval status.
Query: `status=pending|approved|rejected` (default `pending`), `limit` 1 to 100 (default 20),
`cursor`. Order: `pending` is oldest signup first (`created_at`, `id`); `approved` and `rejected` are newest
decision first (`decided_at` descending, `id` descending). Keyset paged in both orders: a decision made between two
page requests never makes an item repeat or vanish. Returns **200**
`{"items": [approval], "next_cursor": null | "string"}`; pass `next_cursor` back as `cursor`. A bad
`status`, `limit` or `cursor` gives **422**.

```
approval = {user_id, full_name, email, phone, status: "pending"|"approved"|"rejected",
            company: company_profile, created_at, decided_at: null|time, reason: null|string}
```

`company` has the same six fields as `GET /api/employers/me` (blank strings when the employer has
not filled it in). `reason` is the admin's note from the latest decision.

### POST /api/admin/approvals/{user_id}/approve: built
Role `admin`, needs `X-CSRF-Token`. Body is optional: `{reason?}` (up to 500 characters; unknown
fields give **422**). Returns **200** `approval` with the new status.

### POST /api/admin/approvals/{user_id}/reject: built
Role `admin`, needs `X-CSRF-Token`. Body `{reason}`, required, 1 to 500 characters after trimming
(**422** otherwise). Returns **200** `approval`.

Rules for both decisions:

- Only users with role `employer` can be decided. An unknown id, or a seeker or admin id, gives
  **404** `not_found`.
- Deciding to the status the employer already has gives **409** `conflict` and changes nothing.
  Changing a decision (rejected to approved, approved to rejected) is allowed. An approve without
  a reason clears the old reason.
- One transaction sets `approval_status`, `approval_reason`, `approval_decided_by` and
  `approval_decided_at`, and writes an `audit_log` row (`approval.approve` or `approval.reject`,
  target the user id, meta `{previous_status, reason}`).
- The employer's own session sees the new status on its next request, no new login needed. An
  approved employer passes routes that need approval; a pending or rejected one gets **403**
  `not_approved`.

### GET /api/admin/stats: built
Role `admin` only (others **403**, signed-out **401**). The totals for the admin home, counted in the
database in one query, so the console never has to page through lists to count. Returns **200**:

```
{"employers_pending": 0, "employers_approved": 0, "employers_rejected": 0,
 "seekers": 0, "unlocks": 0, "payments_needing_review": 0}
```

- `employers_*` count employer accounts by `approval_status`. `seekers` counts seeker accounts.
  Admins are in none of them.
- `unlocks` counts real unlock records (the employer and candidate pairs that can read contact
  details), not payments. A payment that is pending, failed, expired or under review is not an unlock,
  and one employer unlocking one candidate counts once.
- `payments_needing_review` is the same number as `needs_review_count` on `GET /api/admin/payments`.
- Numbers only. No name, email or phone is in the answer.

### GET /api/admin/payments: built
Role `admin` only (others **403**, signed-out **401**). Every payment, newest first (`created_at`
descending, `id` descending), keyset paged. Query: `status=pending|succeeded|failed|expired|needs_review`
(none = all; the old word `paid` is no longer accepted and gives **422**), `limit` 1 to 100 (default 20), `cursor`. A bad `status`, `limit` or `cursor` gives
**422**. Returns **200**:

```
{"items": [payment], "next_cursor": null | "string", "needs_review_count": 0}

payment = {id, employer_id, employer_name, target_type: "unlock"|"course", target_id,
           amount_kes, phone: "*********678", status: same words as above, mpesa_receipt | null, failure_reason | null,
           review_reason | null, reported_amount_kes | null, reported_receipt | null,
           phone_flag: "missing"|"masked"|"hashed"|"different"|null, reported_phone: "*********678"|null,
           created_at, expires_at, paid_at | null, last_queried_at | null,
           resolution: "confirmed" | "rejected" | null, resolution_note | null,
           resolved_by | null, resolved_by_name | null, resolved_at | null,
           money_may_need_returning: false}
```

- `phone` is masked: nine asterisks and the **last 3 digits**. The full number never leaves the
  database for this route.
- **Payments waiting for a person:** `?status=needs_review`. `needs_review_count` is always the total
  number of such payments, whatever the filter, so the console can show a badge.
- For `needs_review`: `review_reason` is `amount_mismatch`, `missing_receipt`, `invalid_receipt`,
  `receipt_reused`, or (M-Pesa) `query_unsettled`, `missing_callback`, `invalid_callback`,
  `callback_conflict`, `push_unconfirmed` (the last three and `missing_callback` may have no
  reported receipt, so only reject is possible); `reported_amount_kes` and `reported_receipt` are what the provider said (they
  are not confirmed, so `mpesa_receipt` stays `null`).
- The five `resolution` fields are `null` until an admin settles a held payment (next section).
  `money_may_need_returning` is `true` for a rejected payment: the provider did take the money, we
  did not accept it, and **there is no automatic refund**, so a person returns it by hand.

### POST /api/admin/payments/{id}/resolve: built
Role `admin` only (others **403**, signed-out **401**). Needs `X-CSRF-Token`. Body (unknown fields
**422**):

```
{"action": "confirm" | "reject", "note": "5 to 500 characters, required (trimmed)"}
```

Returns **200** with the updated `payment` (same shape as the list). Only a payment in
`needs_review` can be resolved.

- **confirm**: the admin has checked the M-Pesa statement and accepts the money, **even when the
  amount differed** from the fee. The payment is delivered through the same single fulfil step as
  any success: `status` becomes `succeeded`, `mpesa_receipt` is the provider's reported receipt, the
  employer is unlocked and notified. `amount_kes` stays the fee we asked for; `reported_amount_kes`
  keeps what the provider said.
- **reject**: the money is not accepted. Nothing is unlocked and nothing ever can be for this
  payment. `status` becomes `failed` with `failure_reason: "rejected_by_admin"`, `resolution:
  "rejected"` and `money_may_need_returning: true`. A rejected payment **no longer blocks** the
  employer: `payment_under_review` stops and a new payment can be started; the candidate's
  `unlock_status` goes back to `locked`.
- The list and the employer's own status call show the new status words only (`succeeded`, `failed`
  are existing words); the employer sees `failure_code: "rejected_by_admin"` on a rejected payment.
- Who, when and why are saved on the payment (`resolved_by`, `resolved_at`, `resolution_note`) and
  an audit row is written (`payment.confirm` or `payment.reject`, with the note, the review reason
  and both amounts).
- **Repeating is safe.** The same action again is **200** with the first decision unchanged (the
  first admin and note stand; no second audit row, no second unlock). Two admins clicking at the
  same moment take turns on the payment.
- **409** codes: `payment_not_under_review` (pending, failed, expired or paid, never held),
  `payment_already_resolved` (the opposite action after a resolve),
  `payment_receipt_unusable` (confirm only: the provider gave no valid receipt, or that receipt
  already paid another payment; reject it instead and return the money by hand). **404** for an
  unknown id. **422** for a bad body.

### POST /api/admin/ai/employers/{employer_id}/summary: built
Role `admin` only (others **403**, signed-out **401**; an id that is not an employer is **404**).
Needs `X-CSRF-Token`. No body. Works for an employer in any approval state. Returns **200**:

```
{"employer_id", "company_name", "summary": "up to 600 characters",
 "flags": [{"kind", "source": "rule" | "ai", "message"}],
 "advisory": true, "usage": {used_this_month, limit_per_month, remaining}}
```

- **Advisory only.** The route changes nothing: not the approval status, not the reason, not the
  profile, not the audit log (the only write is the usage row). Approving or rejecting stays with
  `POST /api/admin/approvals/{user_id}/approve|reject`. The AI is told not to recommend, and an answer
  that approves, rejects, trusts or accuses is rejected.
- `flags` with `source: "rule"` are checks done by the server, not the AI: `personal_email_domain`
  (gmail, yahoo, outlook ...), `incomplete_profile` (no company name), `no_company_description`,
  `vague_description` (under 15 words), `no_website`, `website_mismatch` (the website name shares
  nothing with the company name). `source: "ai"` flags (`vague_description`, `unclear_business`,
  `inconsistent_details`, `other`) are the model's own and are dropped when a rule flag of the same
  kind exists.
- **Privacy.** The employer's phone and email are not sent, nor is the website address: the AI is
  told only the result of the checks and whether a website was given. Free text is cleaned of
  phone numbers, emails, links and handles first.
- The admin allowance is separate and generous (default 500 a month); same 429 and 503 behaviour.

### Still planned

- `GET /api/admin/users`
- `GET, POST, PUT /api/admin/courses`
- `GET /api/admin/audit`
- Refunding money by hand is not tracked: a rejected payment is only flagged.

## Other

- `GET /api/health`: built. Public. `{"status", "database", "redis"}`, 200, or 503 when degraded.
- `GET /healthz`: built. The same answer, for the container healthcheck.
