# Contract issues

Things in the F1/F2 contract that are unclear or missing. The app is built around each one.
Nothing in the contract was changed.

1. **Wrong password on login has no code.** The list of codes has `unauthenticated` (401) but no
   "invalid credentials". The app treats a 401 from `/auth/login` as a wrong email or password and
   shows the API's `message` at the top of the form. If the backend uses 422 with `fields`
   instead, those messages show under the fields. Please confirm which one it is.

2. **Which call returns `not_approved`?** The contract says a 403 `not_approved` shows the pending
   screen, but employers get a normal `user` back from login, signup and `/me`. The app sends an
   employer to the pending screen whenever `approval_status` is not `approved`, and also when any
   other call answers 403 `not_approved`. Please confirm that `/me` still answers 200 for a
   pending employer.

3. **`rejected` copy.** `approval_status` can be `rejected`, but the contract does not say what the
   person should do next. The app shows a short "not approved, contact support" message on the
   same screen. There is no support address yet, so none is shown.

4. **CSRF on login and signup.** The token only exists after these calls, so the app does not send
   `X-CSRF-Token` on them. It sends the token on every other write, including logout. Please
   confirm the backend does not require it on login and signup.

5. **Duplicate email.** The app expects 409 `conflict` with `fields.email`. If the backend sends 409
   without `fields`, the message shows at the top of the form instead.

6. **Phone format in `fields`.** The app expects a phone error under the key `phone`, and the
   other keys `email`, `password`, `full_name` and `role`. A field with another name shows its
   message at the top of the form.

7. **Cookie and origin in live mode.** The app calls `/api/*` on its own origin and Next.js
   forwards it to the backend. The session cookie must therefore be set without a `Domain` that
   would reject `localhost:3010`, and `SameSite=Lax` or `Strict` works.
