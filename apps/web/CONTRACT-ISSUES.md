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

## Open (slice 2)

The full contract is not on `origin/backend` yet (`docs/api-contract.md` is missing), so these are
checked against the shapes in the slice brief only. Re-check them when the file appears.

1. **New seeker, no profile yet.** The brief does not say what `GET /api/seekers/me` returns before
   the first save. The app handles both: a 200 with empty values, or a 404 `not_found`, which it
   treats as a blank profile.
2. **Empty end date.** `end` for a job or a course that has not finished is sent as `null`. The
   brief only says dates are ISO dates. Please confirm `null` is accepted for experience and
   education.
3. **Empty text and optional salary.** Empty `headline`, `summary`, `location`, `description` and
   `qualification` are sent as empty strings. `expected_salary` is left out when blank. Please
   confirm the server accepts both, and whether any of these should be required.
4. **Row error keys.** The app maps keys like `skills.0.name` and `experience.1.end` to the matching
   row field. A key it cannot map, or an error on the whole list such as `skills`, shows at the top
   of the form.
5. **Field name for the new password.** The reset call sends `new_password`, and the app reads a
   field error under `new_password`. A bad token is read from `fields.token`.
6. **Who can verify.** The app calls `verify-email` and `reset` whether or not the person is
   signed in, and sends the CSRF token if it has one. Please confirm the server ignores it there.
