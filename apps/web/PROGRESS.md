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

## F1 — UI core and app shell (done)

Built: `src/styles/tokens.css` holds every colour, font, radius, shadow, size and motion value.
Components: Button, TextField (label, hint, linked error), Card, Toast, public layout, signed-in
layout with header. `DESIGN.md` describes the direction. No design skill was installed, so it was
written by hand.

Risks I watched for: low contrast (values and ratios are noted in the tokens file), tap targets
under 44px (a `touch` size token), motion for people who ask for less (one duration variable that
drops to near zero), and stray colours (Tailwind's default palette is switched off).

## F2 — Auth screens and session (done)

Built:
- Typed API client in `src/lib/api`. Mock mode is a fake `fetch` that answers with the contract's
  statuses and error shapes, so the client code is the same in both modes. Live mode calls `/api`.
- CSRF token held in memory, sent as `X-CSRF-Token` on every write after login, signup or `/me`.
- Session read through `/me` with TanStack Query. A 401 on another call goes to login. A 403
  `not_approved` goes to the pending screen.
- Login and signup forms (seeker or employer choice, 10-character password rule, phone accepts
  07xx, 01xx and +254 and is sent as 254 plus 9 digits). The API's field errors show under the
  right fields. Errors with no matching field show at the top of the form.
- Role guards and placeholder home pages for seeker, employer and admin. Employers who are not
  approved only see the pending-approval screen.
- No price is sent or computed. No tokens are kept in localStorage.

Contract problems: see `CONTRACT-ISSUES.md` (seven open questions, none blocking).

Proof: `npm run lint`, `typecheck`, `test` (42 tests) and `build` pass. One Playwright journey in
mock mode passes: sign up, reach `/seeker`, reload, log out, and get sent to login from a
protected page. It also runs an axe accessibility check on the signup page with no violations.

Not checked: live mode against the real backend (not started in this slice), and screens wider
than a phone by eye.

## Slice 2 — Verification, password reset and seeker profile (done)

### F1 — Email verification and password reset

Built:
- `/verify-email` reads the token, removes it from the address with `history.replaceState`, calls
  the API once (also under React strict mode), and shows success, a bad link, or a server problem
  with a Try again button that reuses the token held in memory.
- `/forgot-password` always shows "If that account exists, we sent a link", and shows a friendly
  message on 429.
- `/reset-password` applies the 10-character rule, clears the local session, and sends the person
  to login with a short message.
- All three pages send `Referrer-Policy: no-referrer`. The token is never logged.
- "Forgot your password?" link on the login page.
- A dismissible reminder under the header when `email_verified` is false. Dismissing it is kept in
  memory only and comes back after a reload.
- Mock mode: any token starting with `mock-` works. See the README for how to try it.

Risks I watched for: the single-use token being used twice by strict mode, a retry button that
needs a token we had just removed from the address, and the guest-only guard bouncing a signed-in
person who opens an email link (these pages use their own layout without the guard).

### F2 — Seeker profile

Built:
- `/seeker/profile`, linked from the seeker home page. GET to load, one form, PUT to save the
  whole profile. Nothing is cached in browser storage.
- The server's completeness number as a meter with a plain sentence about what is missing. The most possible today is 90, because the last 10 points are for a CV.
- Repeating rows for skills, jobs and education with Add and Remove buttons (44px, labelled per
  row). Limits of 30, 20 and 10 are enforced in the form and the add button turns off at the limit.
- API field errors, including `skills.0.name` style keys, show under the right row field. Anything
  else shows at the top.
- Warning before leaving with unsaved changes: the browser prompt on close or reload, and a
  confirm box when following a link inside the app.
- Mock mode: GET and PUT that check the role, the limits and the dates, and work out a simple
  completeness (the client never sends one).

Contract: the backend's `docs/api-contract.md` appeared late in the slice. The app and the mock now follow it (decimal years, required qualification, optional education dates, text limits, the server's completeness points, sorted lists). See `CONTRACT-ISSUES.md`.

### Proof

`npm run lint`, `typecheck`, `test` (103 tests) and `build` pass. One Playwright run in mock mode
passes 3 journeys: signup to logout (from slice 1), log in as the demo seeker, fill the profile,
save, reload and see it again, and an axe scan of the verify, forgot, reset and filled-in profile
pages with no violations. The run also checks the no-referrer header.

### Not checked or known gaps

- Live mode against the real backend. I read `docs/api-contract.md` but have not run against the real API.
- The leave-page warning does not cover the Log out button or the browser Back button, only
  closing or reloading the tab and links inside the app.
- Mock mode keeps its fake server data (accounts and profiles) in the browser's localStorage so a
  reload works. That is the pretend backend, not the app. The app code never stores a profile.
- Layouts wider than a phone were not reviewed by eye.

### Follow-up after the contract answers

- Education dates are left out of the request when empty (a job's empty end is still `null`).
- The 429 message on the forgot-password page is now a plain "try again later".
- The mock backend is only used in mock mode:
  - `src/lib/api/index.ts` loads it with a dynamic import inside the mock-only branch, so a live
    build does not contain it.
  - `createMockFetch` and `createBrowserStore` throw if `NEXT_PUBLIC_API_MODE` is `live`.
  - `npm run check:live-bundle` builds once in mock mode (the mock markers must be found, so the
    search is known to work) and once in live mode (they must be absent), then deletes both
    folders. It runs in CI after the build. Unit tests in `src/lib/api/mode.test.ts` cover the
    choice of live or mock and the guard.

## Slice 3 — Resend verification and CV upload

### Item 1 — Resend verification (done)

- The "please verify your email" notice has a **Resend email** button. It calls
  `POST /api/auth/resend-verification` (the CSRF header is added like every other write).
- Success shows the toast "We sent a new link." and the button turns off for 60 seconds with a
  visible countdown ("Resend in 42s"). The countdown comes from the clock, not from counting
  ticks, so a sleeping tab catches up.
- A 429 shows "You asked too many times. Please wait and try again." and also waits 60 seconds.
  Any other error shows its message and the button stays usable.
- The text never says whether the email was already verified. The server answers 202 either way
  and so does the mock.
- Only the sentence in the notice is a live region. The button's countdown is not, so a screen
  reader is not told about every second.
- Mock mode: the route needs a session and the CSRF header, always answers 202, and limits to 3
  an hour per user.
- Tests: 6 notice tests (send, countdown, no double send, 429, other error, no mention of
  "already") and 3 mock/client tests.

### Item 2 — CV upload (done)

Where: a "Your CV" card at the top of `/seeker/profile`, under the completeness meter. It saves on
its own and does not wait for "Save profile".

- **Flow** (follows `docs/api-contract.md`): ask `POST /seekers/me/cv/upload-url`, send the file
  with a `PUT` to the link using exactly the headers it returned, then `POST /seekers/me/cv/confirm`.
  The confirm answer is the whole profile, so the card and the meter update from it.
- **Checks before sending:** PDF or Word (.docx) only, not empty, 5 MB at most. Phones that give no
  file type are judged by the file ending. The server checks again and its message is shown if it
  disagrees.
- **States:** no CV, getting ready, uploading with a progress bar and Cancel, saving, saved (name,
  kind, size, date added), and errors. Replace, Download and Remove show once there is a CV.
  Remove asks first. Cancel aborts the send and never confirms.
- **Errors:** field errors from the server (`file`, `content_type`, `size`, `filename`) are shown in
  plain words. A dropped connection or an expired link offers Try again with the same file and a
  fresh link. A 429 says to wait a while.
- **Real mode:** the `PUT` is an `XMLHttpRequest` (fetch cannot report progress) with no cookies
  and no CSRF header, since the link carries its own permission. The link is used once and is
  never stored or logged. The file is held in page memory only.
- **Mock mode:** the mock follows the contract, including the 403 a real bucket gives when the
  type or the byte count differs, 422s, 429 after 10 links an hour, and the CV part of the score.
  Its "download" opens a one-line sample PDF in `public/mock/`. The mock sends the file to a
  pretend `mock-upload://` link, so nothing leaves the machine.
- **Meter:** the hint now asks for the CV, and the 90-point ceiling from slice 2 is gone.
- Saving the profile never sends `cv` or `completeness`. The mock keeps the CV across saves.
- **Tests:** helper checks, 12 mock-contract tests, 12 card tests (upload, progress, wrong type,
  too big, 422, 429, retry, cancel, long file name, download, remove, keep). Playwright: upload,
  reload, replace and remove on a phone-size screen, with an accessibility scan.
- **Not checked:** live mode against the real backend and a real R2 bucket. See
  `CONTRACT-ISSUES.md` for the browser-to-storage questions. Drag and drop was written but only
  tried in unit tests, not by hand. Motion was not judged on a real phone.

## Slice 3b — Public entry redesign

### Item 1 — Login and signup (done)

Built: the login and signup screens as one shell (full-screen photo, pitch on the left, one solid
card on the right) with two tabs that switch without a reload. Real typography with `next/font`.
Details and the per-skill notes are in `DESIGN.md`.

- **Routes:** `/login` and `/signup` moved into an `(auth)` group with one shared layout. The card
  keeps the tab state and updates the address with `history.pushState`. Direct links, back and
  forward, and the guest-only guard all work. `/signup?role=employer` pre-selects the role.
- **Motion:** indicator slides, old form fades out, new form rises in, card height eases. Transitions,
  so a quick second click retargets. Reduced motion swaps with no movement.
- **Form:** login has show/hide password, "Forgot your password?" and one large Sign In. No Remember me
  (question added to `CONTRACT-ISSUES.md`), no Google button, no divider. Signup has a Job seeker /
  Employer segmented control that starts on Job seeker. All old validation and error mapping is kept.
- **Fonts:** Plus Jakarta Sans (headings) and Inter (body), self-hosted by `next/font`. No dependency added.
- **Meta:** `viewport-fit=cover`, `theme-color` from the canvas token (a test keeps them equal).
- **Tests:** form tests updated, 11 tab and card tests, 3 meta tests, 9 Playwright journeys for the auth
  page including axe scans of both tabs at 360 and 1440px.
- **Checked by measurement:** text contrast over the photo from real screenshots (5.0:1 or better at
  six widths), the motion order by sampling the page during a switch.
- **Not checked:** a real phone (keyboard, safe areas, tap feel), live mode. The first build needs the
  network once to fetch the fonts.

### Item 2 — Landing page (done)

Built: `/` as a one-page landing in the same visual language as the auth page. Top bar (Log in,
Sign up, or Open app when signed in), hero with the shared headline and two buttons to
`/signup?role=seeker` and `/signup?role=employer`, "How it works" in two rows of three steps, a
short courses line, a footer. The page moved out of the guest-only group, so a signed-in visitor sees
Open app instead of being redirected.

- **Honest content:** no numbers, logos, testimonials or fake links. Footer links are page anchors,
  login and signup. About, contact, terms and privacy are not there yet.
- **Tests:** 9 component tests (header for each role, links, no digits, footer links), 5 Playwright
  checks (CTA to signup with role, Open app, axe at 360 and 1440px, no sideways scroll, every link
  and button at least 44px).
- **Not checked:** a real phone, and real traffic (speed was not measured, only that the one image
  is optimised and there is no motion).

### Slice 3b proof

Commits on `frontend`: item 1 `3179079`, item 2 `97d8255`. At the end: lint, typecheck, build,
`check:live-bundle`, 181 unit tests (17 files) and 19 Playwright journeys all pass in mock mode. The built
output has no reference to Google Fonts, and 11 font files are served from our own domain. Port 3010
was freed.

## Slice 3c — Landing redesign and page transitions (done)

### Item 1 — Landing page at `/`

Built: a rounded hero card inset from the screen edges with the Kenya photo (`next/image`, priority,
quality 90), pill nav inside it, Instrument Serif headline with an italic accent line, a "What it is
for" section with three glossy-tile cards, "How it works" with numbered steps, the courses band
and a three-column footer. Hero entrance (under 1s), photo settle (1.4s), scroll reveal with a stagger,
hover lift and arrow nudge for pointer devices, reduced motion shows everything at once. New landing-only
tokens in `tokens.css`; no existing token changed. Login and signup untouched.

- **Photo.** The owner's original `hero-kenya.jpg` was not on disk, so the 1456x819 chat copy was
  converted to JPEG (quality 93) and used. It is softer than ideal above about 1400px wide and on
  retina screens: drop the original file in at the same path, no code change needed. The sign in the
  photo reads "GREAT JOBS BRIGHTER FUTURES"; it shows top right on wide screens and the header pills
  sit just over its top edge. The photo is decoration (empty alt).
- **Crop.** No face is cut at 320, 360, 390 or 768 (checked on screenshots). Phones show the two front people.
- **Measured (production build, 390px phone, 2x):** LCP element is the hero photo (IMG, `hero-kenya`),
  LCP 236 to 256 ms on this machine on localhost, CLS 0.
- **Contrast over the photo** (worst pixel behind each text line, from real screenshots, 360, 390, 768,
  1024, 1280, 1440): headline 6.2:1 or better, italic accent 6.1:1 or better, supporting sentence 6.3:1 or
  better, wordmark 5.5:1 or better.
- **Accessibility:** axe, zero violations at 360 and 1440; every link and button 44px or more; the top bar
  at 320px stays on one row.
- **Tests:** landing unit tests updated (anchors, cards, footer columns, role links), Playwright updated
  (axe after scrolling through the page, 44px, 320px bar, reduced motion, LCP and CLS).

### Item 2 — Smooth page transitions

Built: `PageEnter` (200ms fade with a 6px rise, transform and opacity only) used by `template.tsx` in `(app)` and
`(open)`. Enter only: nothing waits. The signed-in header and the wordmark bar are in the layouts, so they do not
move. Focus moves to the new page's `h1` (or `main` until it appears), without scrolling. Reduced motion: none.
Why not View Transitions: see DESIGN.md (the snapshot blocks clicks while it runs).
Page-level `rise-in` classes on five page cards were removed so a page does not animate twice.

- **Measured:** click to new URL about 260 ms in the mock app, all of it routing and Playwright overhead
  (the animation adds no delay by design). After six quick back and forward steps exactly one page is mounted,
  fully opaque, with no animation running.
- **Tests:** 3 `PageEnter` unit tests, 3 Playwright journeys.

### Hero photo fixed at 1280px and up

From 1280px the hero photo is a fixed 96rem x 54rem picture pinned top right, so it does not scale with the
window or browser zoom; the card height follows the window (`clamp(36rem, 100svh - 2rem, 54rem)`) and crops
the bottom. A mask fades the photo's left edge into the solid navy. Headline and supporting text use `clamp()`.
New spec `e2e/hero-photo.spec.ts`: identical size and offset at 1280, 1440, 1920, 2560, 67% and 80% zoom, 1366x768
and 1536x730; no seam at 2560; contrast at four widths; headline and buttons visible without scrolling.
Phone and tablet layouts unchanged. Photo is softer above its native 1456px (see the owner note).

### Slice 3c proof

lint, typecheck, build, `check:live-bundle`, 186 unit tests (18 files) and 25 Playwright journeys pass in mock
mode. Port 3010 was freed at the end. Not checked: a real phone, live mode, a screen reader.

## Slice 3d — Hero side padding and login redesign

### Item 1 — Landing hero side padding (done)

From 1280px the hero card has no width cap: it stays inset 14px from the left, right and top at every width
(1898px wide used to leave about 216px of cream each side). The wordmark, nav, headline, text and buttons sit in a
centred 90rem column (`--container-hero-content`, `heroInner`). The photo keeps its 96rem x 54rem size pinned to the
card's right edge with its left edge faded into the navy; the extra width is navy. The soft shade behind the text
now starts where the 90rem column starts (`.hero-shade`). The card height clamp is unchanged.
Checked with screenshots at 1280, 1440, 1898 and 2560: no seam (largest column-to-column step 0 of 255), no face
covered, text on navy or the soft shade. Text contrast (worst per width, minimum 4.5:1): 1280 7.5, 1440 7.9,
1898 10.0, 2560 11.5. The worst single number is the supporting text at 1280 (7.5:1).
Spec `e2e/hero-photo.spec.ts` updated to widths 1280, 1440, 1898, 2560 and a new test for the 14px inset, the
no-cap card width and the 90rem column.

### Item 2 — Login and signup redesign (done)

New frame in the `(auth)` layout (details and the per-skill table in DESIGN.md, "Login and signup frame"): photo
panel left (55%), white form panel right (45%) in a rounded container on cream from 1024px, a photo banner over the
form on phones and tablets. Photo `public/images/auth-graduates.png`; `auth-background.jpg` is no longer referenced
by any code (the file is left in `public/images`, say if you want it deleted). Forgot-password and reset-password
are in the `(open)` group and were not touched; both open and render.

- **Measured (production build, local):** LCP element is the photo on `/login` and `/signup` at 390 and 1440,
  about 110 to 640 ms (one cold first run at 636 ms, the rest 112 to 296 ms). CLS 0 in all twelve runs.
- **Axe:** zero violations at 360 and 1440 on `/login` and `/signup`.
- **break-ui:** 190-character email, very long unbroken error text and 200% text at 360 and 1440: no sideways
  scroll; button inside the screen.
- **Tests:** unit tests now 190 (new `AuthShell.test.tsx`, AuthCard intro test). Playwright: employer and admin
  demo logins land on `/employer` and `/admin`, forgot-password link, photo stays the same element across
  login, signup and back, the existing seeker login, wrong password, `?role=employer`, and tab journeys.
  The axe scans now wait for animations to finish.
- **Photo softness:** the image in use is the 1456 x 819 PNG (the pasted copy), not the 1672 x 941 original.
  It fills a panel about 870px tall on a 1440 x 900 window, so it is already stretched about 1.06x on a normal
  screen and about 2.1x on a retina screen; on a large or retina screen it looks soft. A 3840 x 2160 original
  (at least 3200 x 1800) would fix it. The 1672 x 941 original is better than what is in the folder now but would
  still be soft on retina.
- **Not checked:** a real phone, live mode, a screen reader, a window taller than wide at 1024px (the crop shows
  the woman fully and may cut the man).

### Slice 3d proof

lint, typecheck, build, `check:live-bundle`, 190 unit tests pass. Playwright: 36 journeys in mock mode; in the
full run `cv.spec.ts` failed once on a slow first load of the profile page and passed when run alone (not touched
by this slice).

## Slice 3e — Signed-in app shell and seeker home

### Item 1 — Signed-in app shell (done)

`AppLayout` is now the frame for every signed-in page and role: floating dark sidebar from 1024px (nav config per
role, "Soon" items as `aria-disabled` rows, user card with Log out), a cream page area (1180px column) with a top
bar (page title, Messages and Notifications round buttons; admins get the bell only), two real panels with honest
empty states and an `items` prop, a phone top bar with an avatar menu and a bottom tab bar (only for roles with more
than one real page), and the restyled amber "Verify your email" card (all behaviour kept). The serif is loaded for
the signed-in routes. The toast and the profile save bar sit above the tab bar. Details, tokens and the per-skill
table: `DESIGN.md`, "Signed-in app shell".

- **Tests:** new `shell.test.tsx` (nav config, initials and first names for one-letter, non-Latin, emoji and empty
  names, sidebar, tab bar, panels), a VerifyNotice wording test, and `e2e/shell.spec.ts`: phone and desktop journeys
  (keyboard open and close of both panels, one open at a time, click outside, close on route change, profile and
  back, log out from the sidebar and from the phone menu, Resend link), and axe at 360 and 1440 on seeker, employer
  and admin pages with each panel open, and on the profile page. The other specs follow the renamed link ("My
  profile"), and `cv.spec.ts` now waits for the profile heading instead of a timeout.
- **Found while testing:** an `aria-label` on the avatar button that left out the initials failed axe's
  label-content-name-mismatch, so its name comes from hidden text; and the sidebar needed an `aside` landmark.
- **Left alone:** landing, login, signup, routes, API code, every existing token and all form copy.
- **Not checked:** a real phone, live mode, a screen reader.

### Item 2 — Seeker home (done)

`/seeker` is now a real home: welcome card with photo and stat strip, "Your profile" ring with the missing list, "Your CV", and three "Soon" cards, with skeleton and retry states. `RoleHome` now serves only employer and admin. Details, contrast numbers and the per-skill table: `DESIGN.md`, "Seeker home".

- **Tests:** `missing.test.ts` (all 256 combinations agree with the mock server's score), `SeekerHome.test.tsx`, `e2e/seeker-home.spec.ts` (journeys, 44px targets, photo text contrast at 360, 768, 1024, 1440). `auth.spec.ts` follows the new heading.
- **Found while testing:** the first gradient gave 4.39:1 behind "Welcome," at 360px; the bottom gradient is now stronger (6.28).
- **Left alone:** landing, login, signup, routes, API code, existing tokens, form copy.
- **Not checked:** a real phone, live mode, a screen reader.

## Slice 3f — Sidebar polish and seeker home polish

### Item 1 — Sidebar and top bar polish (done)

Glossy squircle nav tiles and the lighter-navy active pill, a monogram header with a collapse button, a role group and a COMING SOON group (no per-item chips), a boxless user row with an icon-only Log out, 48px round top bar buttons, and the page area up to 1400px. One pill slides to the active item; items slide in once per load; the sidebar collapses to an 84px rail (width transition, labels fade, tooltips on hover and keyboard focus) and the choice is kept in one boolean in `localStorage`. Details, tokens and the per-skill table: `DESIGN.md`, "Sidebar and top bar polish".

- **Tests:** `shell.test.tsx` (new sidebar tests: groups, pill position, Log out, long role label, toggle), new `AppLayout.test.tsx` (the saved choice, blocked storage), `shell.spec.ts` (pill ends on the right item, collapse with the keyboard, `aria-expanded`, tooltip on focus, reload keeps the rail, panels in the rail, axe in both states).
- **Housekeeping:** commit `7773a50` does not touch `tsconfig.json` in git; the repo already has `eol=lf` and only the working copy flips to CRLF when Next builds, so there was nothing to restore.
- **Left alone:** landing, login, signup, routes, API code, existing tokens, form copy.
- **Not checked:** a real phone, live mode, a screen reader.

### Item 2 — Seeker home polish (done)

The welcome card is a full-photo card (container-query layouts, a left or bottom gradient, a floating navy stat strip with serif values), the profile card has a 130px gradient ring with the list beside it and a dark pill, the CV card has pill actions ("Add your CV", or "View" and "Replace"), and every card tile is a glossy squircle with a soft coloured shadow on a new warm card surface. Details, tokens, contrast numbers and the per-skill table: `DESIGN.md`, "Seeker home polish".

- **Tests:** `SeekerHome.test.tsx` follows the new ring text and CV links; `e2e/seeker-home.spec.ts` measures text contrast over the photo at 360, 390, 768, 1024 and 1440 (now including the stat strip) and checks 44px targets.
- **Found while testing:** the narrow gradient gave 4.52:1 behind "Welcome," at 360px, too close to the limit, so it was strengthened (5.92). Running Prettier over a file with `${...}grid` class strings removed a space and silently dropped the grid; fixed and noted so it is not repeated.
- **Left alone:** landing, login, signup, routes, API code, existing tokens, form copy.
- **Not checked:** a real phone, live mode, a screen reader.

## Slice 4a — Employer company profile and employer home

### Item 1 — Company profile (done)

`/employer/company`: typed `getCompanyProfile` and `saveCompanyProfile` in `lib/api`, a feature folder `features/employer` (zod schema, helper for filled and missing fields, query hook, page, editor), and a mock `/employers/me` that keeps the profile in browser storage and follows the contract (validation, error shapes, 403 for other roles, any approval status). `employer@lily.test` starts with only the company name; new mock employers start empty. The live bundle has no mock code (`check:live-bundle`).

- **Fields that count for the progress:** all six of the contract's fields (company name, industry, company size, location, website, about the company), each the same.
- **Access:** approved employers open everything; pending employers open the company profile only; rejected employers stay on the waiting screen. `employerRedirect` in `routes.ts` decides; the guard uses it.
- **Nav:** employer is Home, Company profile, then Jobs and Find talent as COMING SOON; the phone tab bar now shows for employers.
- **Tests:** `company.test.ts` (helper and schema), `employer.test.ts` (client and mock against the contract), `guards.test.tsx` (access matrix), `CompanyPage.test.tsx` (states, save, errors, break-ui text), `shell.test.tsx` updated, and `e2e/employer.spec.ts` (fill, progress, reload, signup then pending then company profile, rejected, bad website, leave warning, 360 save bar, axe at 360 and 1440 in both sidebar states).
- **Left alone:** landing, login, signup, seeker screens, backend, existing tokens and copy.

### Item 2 — Employer home and waiting screen (done)

`/employer` is a real home (welcome card with the graduates photo and stat strip, "Your company" ring card, "Next step", three Soon cards) and `/pending-approval` is a calm centred card with a link to the company profile while pending. Details, contrast numbers and the per-skill table: `DESIGN.md`, "Employer home and waiting screen".

- **Tests:** `EmployerHome.test.tsx`, `PendingApproval.test.tsx`, and `e2e/employer-home.spec.ts` (demo login lands on the home, fill the profile then the ring and strip update and a reload keeps them, pending and rejected screens, 44px targets, axe at 360 and 1440, photo text contrast at 360, 390, 768, 1024, 1440).
- **Contrast (worst pixel):** 8.48, 8.37, 5.61, 8.33, 5.99.
- **Left alone:** landing, login, signup, seeker screens, backend, existing tokens and copy.
- **Not checked:** a real phone, live mode, a screen reader.

## Slice 4b — Top bar buttons and panels

### Item 1 — The two buttons (done)

Messages and Notifications are 48px domed warm-white buttons with a layered shadow, custom two-tone icons (blue chat bubble with dots, amber bell with clapper), a one-shot bell swing and dot bounce on real hover or keyboard focus, an accent open state that follows `aria-expanded`, and a count badge component (hidden at 0, 1 to 9, "9+", real count in the accessible name, pops once when it goes up). No data exists yet, so no badge shows. Details, tokens, contrast numbers and the per-skill table: `DESIGN.md`, "Top bar buttons".

- **Tests:** `HeaderButtons.test.tsx` (badge input cases, names, `aria-expanded`, admin bell only) and `e2e/header-buttons.spec.ts` (48px, open and close with mouse and keyboard at 360 and 1440, accent fill when open, bell swing on keyboard focus, no motion with reduced motion). The existing `shell.spec.ts` scans (seeker, employer, admin, panels open and closed, 360 and 1440) pass.
- **Found while testing:** the first badge gradient gave 3.4:1 for white text at its lightest; it is now 4.9. A Playwright context created inside a test inherits the Pixel 5 touch setting, so `hover: hover` was false until the context used a desktop device.
- **Left alone:** landing, login, signup, page content, routes, API code, existing tokens, copy.
- **Not checked:** a real phone, a screen reader.

### Item 2 — The panels (done)

Both panels are warm-white 24px cards with a nub toward the button on desktop, a bold title with a matching tinted icon tile, and a composed 96px illustration in the empty state (bell with rings and sparkles; two chat bubbles). Open and close behaviour and copy are unchanged. Phones keep the full-width panel under the top bar, now capped at 70dvh with safe-area offsets. Details and the per-skill table: `DESIGN.md`, "Messages and Notifications panels".

- **Tests:** `HeaderButtons.test.tsx` (illustration and header tile are decorative, no controls in an empty panel), `e2e/header-buttons.spec.ts` (panel stays on screen and under 70dvh on phones), and the existing `shell.spec.ts` axe scans with each panel open at 360 and 1440 for seeker, employer and admin.
- **Left alone:** landing, login, signup, page content, routes, API code, existing tokens, copy.
- **Not checked:** a real phone, a screen reader.

## Slice 5 — Admin area

### Item 1 — Inventory of "Coming soon" (done, nothing built)

Every Soon card, disabled sidebar row and "coming soon" sentence across the three areas, and whether `docs/api-contract.md` on `origin/backend` already has the endpoint. The list is in the slice report. The short version: the backend has already built most of what the Soon items wait for (jobs, applications, candidate search, unlock and payments); only courses, chat and notifications are still "planned" there.

### Item 2 — Admin home and approvals (done)

- `/admin`: four counts (waiting, approved employers, job seekers, contact unlocks) and the five newest waiting employers. Each number loads and fails on its own, with a skeleton, a "Try again", or "Not available yet". No number is invented: outside mock mode the job seeker count says "Not available yet" because the backend has no endpoint for it.
- `/admin/approvals`: Waiting, Approved and Rejected lists (newest first); the open employer's company details beside the list on a wide screen, or one at a time on a phone (`?id=` in the address, so Back works); Approve with a confirm step; Reject with a required reason (1 to 500 characters, sent as `reason`); a toast; the list updating at once; and loading, error and empty states for every list. Keyboard: native buttons, focus goes into the confirm step or the reason box, Escape cancels and puts focus back. A decided employer can be decided the other way (the backend allows it).
- Look: same shell, a different room. `[data-area="admin"]` in `tokens.css` swaps the accent to teal, the sidebar to deep green-black and the page canvas to a cooler paper. The pages use one bordered strip of counts and plain list rows instead of floating photo cards. `AppLayout` sets the attribute for the admin role only.
- Mock: new employers start `pending`. The mock now keeps a signup date and the decision (status, reason, date) per account, and serves `GET /admin/approvals`, `POST /admin/approvals/{id}/approve|reject`, `GET /admin/payments` and an assumed `GET /admin/users`, with the contract's order, paging, 404, 409 and 422. A decision changes what that employer's own session reads from `/auth/me`. Seeded: four waiting employers, one rejected, two more seekers. Browsers that already saved accounts still get them.
- The employer's waiting screen asks the server again when the tab regains focus, so an approval shows without a reload.
- **Tests:** `lib/api/admin.test.ts` (queue order and paging, approve, reject, 403/404/409/422, CSRF, what the employer sees, client paging and cap), `features/admin/Approvals.test.tsx` (list, details, approve and reject flows including Cancel, Escape, empty reason, server refusal, somebody else decided first, network failure), `AdminHome.test.tsx` (counts, five newest, empty, capped, each tile's failure and loading), `PendingApproval.test.tsx` (refresh on focus), `shell.test.tsx` (admin tab bar), and `e2e/admin.spec.ts` (axe on home, list, details, confirm step, reject form and its error, at phone width and 1280; no sideways scroll at 360 and 1280; keyboard; Back; new employer approved then reaches `/employer`; demo employer rejected then sees the rejected screen).
- **Not checked:** live mode against the real backend (the endpoints exist but were not called), a real phone, a screen reader.

## Slice 6 — Find talent and unlock with M-Pesa

- **Find talent** (`/employer/talent`): search by skills, place, start time, minimum years and top pay, from `GET /search/candidates`. Filters live in the address (`?skills=…`), so Back and links work. Results are ranked as the API returns them, each with a score, a word for it ("Strong match"), up to four plain-word reasons built from what matched against what was asked (never from assumed weight maxima), the matched skills highlighted, and a "How this score adds up" list of the points each part gave. "Show more" follows the API's cursor. Loading, empty (with and without filters), error and 429 ("wait N seconds") states.
- **Candidate** (`/employer/talent/[id]`): headline, place, experience, pay, summary, skills, work and education from `GET /candidates/{id}`. The app reads named fields only, so a stray email or phone in that response would never be shown (tested). Contact details come only from `GET /candidates/{id}/contact`, asked for only when the candidate says `unlocked`.
- **Unlock**: price from `GET /payments/unlock-price`; M-Pesa number (Kenyan formats, checked, sent as 254…); a confirm step with the price; `POST /payments/stk`; polling `GET /payments/{id}/status` every 2 s. Handled: 201 new, 200 already running (says so), 409 (the candidate is read again: unlocked shows the contact, otherwise the calm "Payment received, we are checking it" screen), 422 phone, 429 (Retry-After in words), 502 ("could not reach M-Pesa, you have not been charged"), failed with a sentence per `failure_code`, expired, needs_review (never promises an unlock, not styled as an error), success (candidate marked unlocked at once, contact shown, focus moves to it, toast).
- **Waiting limit**: after 90 s the screen says it is taking long and offers Keep waiting or Stop waiting. Stopping never cancels the payment. A late success shows when the candidate is opened again, or when the window gets focus (the candidate is always re-read), so no payment id is stored in the browser.
- **Employer must be approved**: the existing guard sends pending and rejected employers to the waiting screen for both new pages (tested); the API's 403 `not_approved` does the same.
- **Home and sidebar**: "Find talent" is a real nav item and a real home card; the Next step line no longer says search is coming. "Unlocked contacts" stays Soon (and "Your jobs" became real in slice 8): the backend has no endpoint listing a company's unlocked contacts, so that card was not built.
- **Mock** follows the contract: ranking and hard filters, cursor paging, the locked profile without contact fields, 403 `not_unlocked`, per-employer payments that settle by the clock (so a late success unlocks even if nobody asked), 409 for unlocked and for under review, 429 with Retry-After, 502. Demo phones: ends in **0** user cancelled, **4** not enough money, **5** slow (answers after 2.5 minutes), **8** provider unreachable (502), **9** goes to review, anything else succeeds after 3 s. Saved seeker profiles at 60%+ completeness also appear in search. Stored in localStorage so payments survive a reload.
- **Tests:** `lib/api/talent.test.ts` (17: search, ranking, filters, paging, gating, locked profile, every payment outcome, resume, 409, 429, 502, late success), `features/talent/unlock.test.tsx` (18: locked page leaks nothing, price and phone checks, success, failed, insufficient funds, needs_review, 409 under review, 409 unlocked, 200 resume, 429, 502, server error, slow prompt, stop waiting then reopen, window focus), `search.test.tsx` (13: results, paging, empty, error, 429, loading, form, filters, reasons), guards, shell, home, and `e2e/talent.spec.ts` (axe on search, candidate, confirm, waiting, failed, review and unlocked screens at 360 and 1280, no sideways scroll, a pending employer is turned away).
- **Not checked:** the live backend (never called), a real M-Pesa prompt, a real phone, a screen reader.

## Slice 7: The seeker's AI CV helper

- **Where:** sidebar and phone tab bar item "CV helper" (`/seeker/cv-helper`), and a "CV helper" link on the seeker home CV card. One page; `?view=review|improve|write` picks the tool, so Back works.
- **Consent first:** `GET /ai/consent` decides everything. Not agreed: a screen with a plain-words list (what the AI does, contact details are taken out first, nothing is shared with employers by this step, stop any time) and the API's exact wording and version underneath, an unticked box, and "Agree and continue" (the box must be ticked, else a plain message and no request). `POST /ai/consent {agree:true}` records it. `available: false` shows "The CV helper isn't available right now" and nothing else. Agreed to the old wording (`consented` true, `summaries_consented` false): the tools keep working and a notice offers "Read and agree" for the new wording.
- **Review my CV:** needs an uploaded CV (else a link to the profile). Suggestions are cards with the area, what to improve, how to fix it and a priority word (colour plus text), most important first, and how many reviews are left.
- **Improve my CV** and **Write my CV** (react-hook-form + zod: name, jobs, education, skills; checked before sending) end in one shared result view: summary, work experience, education and skills, all editable, with "Check every detail before you use it." Every "[add detail]" is highlighted (amber ring and a note), listed at the top as buttons that jump to it, and **Apply is blocked while any remain** (the button is `aria-disabled`, still reachable; pressing it moves focus to the first gap).
- **Apply to my profile:** a confirm step says exactly what is replaced (summary, jobs, education, skills; headline, place, pay and start time stay), then the existing `PUT /seekers/me`. If the profile refuses a phone number, email, link or handle in the text, the seeker gets a friendly banner, the message on the exact field, focus on it, and the draft is kept. Other failures say nothing was changed.
- **Print / Save as PDF:** a print stylesheet hides the shell and prints a clean CV. Real PDF and Word come later from the backend.
- **States for every call:** a calm wait screen (steps that change every 5 s, a bar that eases toward the end and waits, "still working" after 20 s, no looping spinner; reduced motion gets a still bar), 403 consent, 429 limit (server message with the date plus the wait in words), 429 busy ("One at a time"), 503 off or budget, 502 try again. Wording never blames the seeker; 502 and 503 say the allowance was not used.
- **Mock:** follows the contract's order of checks, monthly allowances (10, 5, 5), 404 with no CV, 422 for a scan, "[add detail]" wherever the source has no detail. The mock profile save now also refuses contact details in free text. **Demo triggers:** a "Demo controls (mock mode only)" panel on the helper page forces each failure on every call; in "Write my CV" a phrase such as `[demo:error]` in the jobs box forces one failure. Not rendered outside mock mode.
- **Tests:** `lib/api/ai.test.ts`, `features/cvhelper/cvhelper.test.tsx` (consent, unavailable, old wording, every failure state, waiting, write form, placeholder block, apply step and its 422, print, date reading), `e2e/cv-helper.spec.ts` (axe at 360 and 1280 on every new screen; no sideways scroll).
- **Not checked:** the live backend, a real model, a real printer or PDF, a screen reader.

## Slice 8: Employer jobs and the AI job draft

- **Where:** sidebar and phone tab bar "Jobs" (`/employer/jobs`, real now), the home card "Your jobs" (no longer Soon), `/employer/jobs/new` and `/employer/jobs/[id]`. Pending and rejected employers still go to the waiting screen from every one of these addresses (the existing employer guard, checked end to end).
- **Your jobs (list):** newest first, a card each: title, status in words (Draft, Published, Closed; the API says `open`), place, created date, pay ceiling, applicant count (not for drafts) and one quick action: Draft has Publish, Published has Close, every job has Edit (View when closed). Publish and Close ask first, in the card (focus goes to the confirm button, Escape cancels and focus goes back). Publish from the list first reads the whole job: no description, or an "[add detail]" left, means it is not published and the card says where to fix it. States: skeleton, empty with a first-job prompt, error with Try again, Show more, and each action's refusal (409 "not published any more", network, 429) said on the card.
- **Job form (react-hook-form + zod):** title, place, description (counter), years, top pay (commas allowed), up to 20 skills with years: exactly the contract's fields and limits, one decimal for years, whole shillings for pay, no duplicate skills. Messages sit under the field; the API's own field errors (422) go under the matching field too. New or draft: Save draft and Publish (asks first). Published: Save changes and Close job (asks first, says it cannot be reopened). Closed: read only, fields disabled, no buttons. The form warns before leaving with unsaved changes. Loading, not found and error states for the edit page.
- **Draft with AI:** a notes form (job, place, duties, must-haves, pay), a calm wait screen (the CV helper's `Progress`, now with a heading level and a wait note), then the form is filled as if typed. **Rules in the UI:** pay, years and skills are taken from the draft only if the notes had a pay or must-have line (a second check on top of the server's). `[add detail]` is highlighted with an amber ring and a note, listed at the top as buttons that jump to each, and **Publish is on hold** while one is left in the title, description or place (button `aria-disabled`; pressing it moves focus to the first gap; a published job cannot be saved with one either; a draft can). Failures follow the CV helper: 429 allowance (server message, the date, wait in words, no retry), 429 busy, 503 off or budget (not available, write it yourself), 503 busy and 502 (Try again, "did not use any of your allowance"), no connection.
- **Mock:** the six jobs routes follow the contract (validation table, 422 fields, 404 for another employer's job, 409 states, 403 not approved, newest first with a cursor), plus `POST /ai/jobs/draft` (20 a month, the seeker helper's failure order but no consent step, nothing invented, `[add detail]` for the place and for working hours when the notes give none). `GET /search/candidates?job_id=` now works (the job's skills with years, minimum years, place and pay are defaults; explicit filters win; an unknown job is 404). Jobs live in localStorage like the other pretend tables. **Demo triggers:** the CV helper's switch is shared and also reaches the job draft (shown in the notes form in mock mode); in "What will they do?" type `[demo:error]`, `[demo:limit]`, `[demo:busy]`, `[demo:disabled]`, `[demo:budget]` or `[demo:unavailable]` to force one failure for that request. None of this is in a live build (`check:live-bundle` has two new markers).
- **Find talent job picker:** "Match to one of your jobs" lists published jobs only. Choosing one and pressing Search puts `job=` in the address and sends `job_id`; filters typed below still override it. Results say "Matched to {title}" and the reasons read in the job's own skills, years, place and pay. No job chosen: exactly as before. Loading (disabled), error (search still works, "Reload my jobs") and no published jobs (a link to publish one) are handled; a job in the address that is no longer published is left out with a note.
- **Tests:** `lib/api/jobs.test.ts` (20: every route, validation, 409s, 403 and 401, another employer's job, the draft's rules and each failure, the 21st draft, search with `job_id`), `features/jobs/schema.test.ts` (9: every limit and message, the request body, placeholders), `features/jobs/jobs.test.tsx` (41: list states and actions with confirm, form validation and save, publish, close, refusals, the placeholder block, pay never invented, every AI failure state), `features/talent/picker.test.tsx` (12), the home and shell tests updated, and `e2e/jobs.spec.ts` (axe and no sideways scroll at 360 and 1280 on the empty list, new job, AI notes, AI wait, drafted form with gaps, publish confirm, failure states, the list with its confirms, closed job, not found, the picker; pending and rejected employers turned away).
- **Not checked:** the live backend (never called), a real model, a real phone, a screen reader.

## Slice 9: Seeker jobs and applications

- **Where:** sidebar and phone tab bar "Jobs" (`/seeker/jobs`) and "Applications" (`/seeker/applications`) are real now (the tab bar has five places; its labels are 12px at that count). A job opens at `/seeker/jobs/[id]`. The home cards "Jobs for you" and "Applications" lost the Soon chip; only Short courses is still Soon.
- **Jobs:** `GET /jobs`, newest first, 20 a page with Show more. The three filters the contract allows: job title (`q`), place (`location`) and one skill (`skill`, whole name). They live in the address (`?q=&location=&skill=`) so Back works, are checked against the contract's limits before sending (100, 100, 80) and combine as the API does. States: skeleton, empty (nothing open, with a link to the profile), empty with filters (Clear filters), error with Try again (a 429 says how long to wait), and a failed Show more keeps what is shown. Jobs already applied for carry the word "Applied".
- **Job detail:** everything `GET /jobs/{id}` returns (title, company, place, pay, experience, date, description, every skill with its years), with plain lines for what the employer left out. A job that is closed, removed or unknown is a 404 and the page says "This job isn’t open any more" with links onward.
- **Apply:** "Apply for this job" opens a confirm step in place (what the employer will see; "Yes, apply" has the focus, Escape or Cancel goes back), then `POST /jobs/{id}/apply`. On 201 the button is replaced at once by "Applied" and the date (the cached list is updated, not waited for). Every answer is said in words and none shows a status number: 409 turns into the Applied state, 404 "This job is closed, nothing was sent" (and the Apply button goes), 429 "wait N seconds", 403 and 422 the server's own sentence, no connection "your application was not sent", and anything else "we couldn’t confirm it was sent; if it did, it shows under Applications". A double press sends one request.
- **Applications:** `GET /seekers/me/applications`, newest first, job, company, date, status as a word and a sentence (Sent / Reviewed / Not selected), a note when the job has closed (a closed job is not a link, because its page is 404). Skeleton, empty (points to Jobs), error, Show more.
- **Home cards:** real counts. Jobs for you shows open jobs from one page of 100 ("100+" if more). Applications shows how many were sent and how many are still waiting, from the same cached list the job page uses, so it changes after applying.
- **Mock:** shared store. Jobs an employer publishes are on the board (company name from their profile); a draft is not; an employer who is no longer approved has no jobs there. Applying adds one to the employer's `applicant_count`. Closing a job makes the board and the job page 404 for the seeker while the application stays, marked closed. The public routes need no login and answer 429 with Retry-After after 60 requests a minute, as the contract says. Six made-up open jobs from made-up employers are always on the board so a first look is not empty; they are read only and have no employer to count applicants. New table `lily_mock_applications` (and a marker in `check-live-bundle`).
- **Also changed:** `devIndicators: false` in `next.config.ts` (the dev-only "N" badge covered the Home tab at five tabs and ate taps in the browser tests).
- **Tests:** `lib/api/board.test.ts` (16: each filter and their AND, validation, paging, 404, 429, apply 201/409/404/403/401, own applications only, and the shared employer-seeker flow end to end), `features/seekerjobs/filters.test.ts` (5), `seekerjobs.test.tsx` (34: every apply response in words, board and detail and applications states, confirm and focus, double press, home cards), `shell` and `SeekerHome` tests updated, and `e2e/seeker-jobs.spec.ts` (axe and no sideways scroll at 360 and 1280 on home, the list, filtered and empty lists, detail, confirm, applied, not-open, applications empty and filled, plus the employer-to-seeker journey and a tab-bar check). 587 unit tests.
- **Not checked:** the live backend (never called), a real phone, a screen reader, the error screens in the browser (unit-tested only: the mock cannot fail on demand).

## Slice 10: Applicants and the AI match summary (employer)

- **Where:** a job's card on `/employer/jobs` and the job page have an "Applicants (N)" link (not for drafts). The list is `/employer/jobs/[id]/applicants`. Each person opens the existing candidate page as `/employer/talent/{id}?job={job}&ctx=applicants`, and Back returns to the applicants.
- **Applicants:** `GET /employers/me/jobs/{id}/applications`, newest first, 20 a page with Show more. Each card: headline (the API has no name), place, years, up to six skills, applied date, and the status as a word (New, Reviewed, Not selected). States: skeleton, empty (a draft says to publish; otherwise a link to Find talent), error with Try again (429 gives the wait), failed Show more keeps the list.
- **Read only, on purpose:** the contract has no route to change an application's status, so no button does. There is no match score on an applicant either (see CONTRACT-ISSUES), so none is shown.
- **Explain this match:** on the candidate page whenever a job is known: from an applicant, or from Find talent with a job chosen (the job is read from the address, or from `from`). A button; nothing is asked until it is pressed. It calls `POST /ai/candidates/{id}/summary` with the job id. The rule-based reasons ("In their favour", "To check") always show, marked "Not written by AI". The AI summary shows only when `ai_summary_available` is true, in its own box with an "AI" tag, the heading "AI-written summary", and the line that it does not change the match score or the order of results. When it is false, only the rule-based part shows, with one quiet line: "An AI summary is not available for this candidate." (the same line for both reasons; nothing says anything was hidden). The answer is kept in the page cache, so coming back shows it at once with no new request; a `cached: true` answer says it used none of the allowance. No input, no contact detail.
- **Failures in words:** 429 limit (the server sentence plus the wait, e.g. "about 22 days"; no retry), 429 busy (wait, Try again), 503 off or budget (the server sentence; no retry), 503 busy and 502 (Try again, "did not use any of your allowance"), 404, no connection.
- **Mock:** applicants are the shared applications table (a seeker applying shows up, count goes up). In the browser a newly published job also gets two made-up applicants (one Reviewed) so a first look is not empty; unit tests leave this off. Summary: always the rule-based reasons; AI part for made-up candidates who agreed and for real seekers who agreed to the current wording in the CV helper; "Delivery rider and logistics coordinator" has not agreed, so that case shows. Repeat answers are cached per employer, candidate and job until the profile or job changes, free and with no wait. 100 a month. The same demo switch as the other AI features (a "Demo controls" box on the card) forces 429 limit or busy, 503 off, budget or busy, 502.
- **Removed Soon text:** none was made obsolete. The only Soon item left in the employer area is "Unlocked contacts" on Home, which is a different feature.
- **Tests:** `lib/api/applicants.test.ts` (24: the list, paging, closed jobs, 404/403/401, no status route, summary with and without AI, unavailable, cache, search order unchanged, every failure, allowance), `features/applicants/applicants.test.tsx` (11), `features/talent/matchExplain.test.tsx` (17), and `e2e/employer-applicants.spec.ts` (axe and no sideways scroll at 360 and 1280 on the jobs list, applicants, empty, job page, candidate with an explanation, the unavailable case and a failure).
- **Not checked:** the live backend (never called); a real phone or screen reader; the real AI's wording (the mock's is written by a template).

## Slice 11: Admin Payments and the AI employer summary

- **Where:** the admin sidebar and phone tab bar "Payments" is real now (`/admin/payments`); only Content is still Soon for an admin. The Approvals details have a "Summarise this employer" section at the bottom. The admin Home has a "Payments to review" row with the count.
- **Payments list:** `GET /admin/payments`, newest first, 20 a page with Show more. Each card: employer name, what it was for ("Unlock of a candidate's contact details" or "Course purchase"), a status word, amount, the masked phone exactly as the API sends it (nine asterisks and three digits; the page never asks for more), start date and time, paid time and receipt when paid, and a plain sentence for a failed one (cancelled, not enough money, timed out...). The contract gives the employer's name and the id of the target, but no candidate name, so no candidate is named.
- **Filters:** Needs review (with its count), All, Paid, Pending, Failed, Expired, in the address as `?status=`. A status that is not one of the API's is ignored. States: skeleton, empty (worded for the filter), error with Try again (429 gives the wait), failed Show more keeps the list.
- **Needs review queue:** a card at the top always shows `needs_review_count` (the API sends the total with every page, whatever the filter) and, when it is above zero, a button that jumps to the queue. Each held row has a boxed block with the reason in a sentence (amount mismatch, missing receipt, invalid receipt, receipt reused), what we expected, what the provider reported (amount, marked "(different)" when it differs, and the receipt), and "Nothing was unlocked".
- **Read only:** the card says "Resolving a payment is not available yet" and there is no button for it. The mock answers nothing on any resolve path either (test).
- **Status word:** the filter uses `paid` and the employer's own route uses `succeeded`. The admin sees "Paid" for either; an unknown status is shown as it came.
- **Summary:** `POST /admin/ai/employers/{id}/summary`, only on a press (every answer counts against the admin's 500 a month, and the contract has no cache for it). It shows the AI-written summary in its own box with an "AI" tag and the heading "AI-written summary, advice only", the flags (each with its title, the server's sentence and who found it: "checked by Lily" for a rule, "noted by AI"), a line that a flag is a reason to look closer and not a finding, and the allowance left. It is given the employer's id and nothing else; it has no access to the approval, so it cannot approve or reject, and the Approve and Reject buttons, the status and the lists are not touched (tests assert no approve or reject call, the same buttons, and unchanged lists). The answer is kept in the page cache for the session. It shows no contact detail: only the summary and the flags are rendered.
- **Failures in words** (each ends with "You can still approve or reject this employer." where it applies): 429 limit (server sentence plus the wait, e.g. "about 22 days"), 429 busy (wait, Try again), 503 off or budget (server sentence), 502 and 503 busy (Try again, "did not use any of your allowance"), 404, no connection.
- **Admin home:** one row, "Payments to review", with the real count from `needs_review_count`, linking to the queue. The four tiles are unchanged.
- **Mock:** the payments list is the shared store: an unlock an employer makes shows here (paid, with a masked phone and a receipt), a phone ending in 9 shows in the review queue (amount mismatch: expected KES 500, reported KES 50), 0 shows as failed and 5 as pending. Seven made-up payments from made-up employers are always there so a first look has every state, one of them held (receipt reused). The summary uses the same demo switch and the same failures as the other AI features (a "Demo controls" box in the section), and flags are worked out from the company profile: personal email domain, no company name, no description, a description under 15 words, no website, a website that shares nothing with the company name, and one AI-style flag.
- **Tests:** `lib/api/adminpayments.test.ts` (24), `features/adminpayments/adminpayments.test.tsx` (13), `features/admin/employerSummary.test.tsx` (17), shell tests updated, and `e2e/admin-payments.spec.ts` (axe and no sideways scroll at 360 and 1280 on the list, filters, queue, empty state, the real employer unlock flow into the queue, the home row, the summary and the switched-off case).
- **Not checked:** the live backend (never called); a real phone or screen reader; the real AI's wording.
