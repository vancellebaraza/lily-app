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

Still open (small):
1. **Repeated skill.** The file says skill names have "no duplicates after that" but not what the
   API answers when the body has one. The app blocks it first, and would show a `skills.N.name`
   error if the API sends one.
2. **Education dates.** `start` and `end` are called optional, but not whether `null` is accepted
   or the keys must be left out. The app sends `null`.
3. **`Retry-After` on 429.** The file says the header is sent. The app shows a fixed wording
   ("wait an hour") and does not read it yet.
4. **Field name for a short new password.** The app reads `fields.new_password` on reset. The file
   does not name the key.
5. **CSRF header when signed in on public routes.** The file says every write made while signed in
   needs the token. The app sends it on verify-email, reset-request and reset when it has one, and
   does not send it on login and signup.
