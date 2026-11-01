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
| 422 | `validation_error` |
| 429 | `rate_limited` (has a `Retry-After` header in seconds) |

## Shared shapes

```
user = {id, email, full_name, phone, role: "seeker"|"employer"|"admin", email_verified,
        approval_status: null|"pending"|"approved"|"rejected"}
session = {user, csrf_token}
```

Employers start with `approval_status: "pending"`. Seekers and admins have `null`.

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
Role `seeker`. Body is the whole profile (everything below except `completeness`, which is
ignored if sent). It **replaces** the previous profile: skills, experience and education not in
the body are removed. Returns **200** `profile`. Other roles get **403**.

```
profile = {
  headline, summary, location,
  expected_salary: integer KES | null,
  availability: "now" | "1_month" | "3_months",
  skills:     [{name, years}],
  experience: [{company, title, start, end, description}],
  education:  [{school, qualification, start, end}],
  completeness: 0..100
}
```

A new seeker's profile is empty: empty strings, `expected_salary: null`, `availability: "now"`,
empty lists, `completeness: 0`.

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

Text counts as filled when it has something other than spaces. The CV part stays at 0 until CV
upload is built. `availability` always has a value, so it earns no points.

### POST /api/seekers/me/cv/upload-url: planned
Role `seeker`. Body `{filename, content_type, size}`. Returns `{upload_url, file_id}`.

### POST /api/seekers/me/cv/{file_id}/complete: planned
Role `seeker`.

### GET /api/jobs: planned
Open jobs (list shape above).

### POST /api/jobs/{id}/apply: planned

### GET /api/seekers/me/applications: planned

## Employer

### GET, PUT /api/employers/me: planned
Body `{company_name, industry, size, location, website, description}`.

### GET, POST /api/employers/me/jobs: planned

### GET, PUT, DELETE /api/employers/me/jobs/{id}: planned
`job = {title, description, skills: [{name, min_years}], min_experience_years, location, salary_max, status: "draft"|"open"|"closed"}`

## Search: planned

### POST /api/search/candidates
Body `{job_id?, filters: {skills[], location, min_years, max_salary, availability}, limit, cursor}`.
Returns items `[{candidate_id, headline, location, years_experience, top_skills[], expected_salary, score, unlocked}]`.
Never contains any contact field.

### GET /api/candidates/{id}
Profile summary without contact details, plus `unlocked`.

### GET /api/candidates/{id}/contact
Returns `{email, phone}`, or **403** `not_unlocked`.

## Payments: planned

- `POST /api/payments/stk` body `{target_type: "unlock"|"course", target_id, phone}` returns **202**
  `{payment_id, status: "pending"}`. The client never sends an amount.
- `GET /api/payments/{id}/status` returns `{status: "pending"|"paid"|"failed"|"expired"}`.
- `POST /api/payments/callback/{secret}` is for the payment provider only.
- Mock provider: a phone number ending in 0 fails, any other succeeds after about 3 seconds.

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

## Admin: planned

- `GET /api/admin/users`, `GET /api/admin/approvals`
- `POST /api/admin/approvals/{user_id}` body `{decision: "approved"|"rejected", reason?}`
- `GET, POST, PUT /api/admin/courses`
- `GET /api/admin/payments`, `GET /api/admin/audit`

## Other

- `GET /api/health`: built. Public. `{"status", "database", "redis"}`, 200, or 503 when degraded.
