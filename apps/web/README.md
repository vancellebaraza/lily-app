# Lily web

The web app for Lily, a hiring marketplace for Kenya. Built with Next.js (App Router),
TypeScript, Tailwind CSS, react-hook-form with zod, and TanStack Query.

## Run it

Needs Node 24 (see `.nvmrc`).

```bash
npm ci
cp .env.example .env.local
npm run dev        # http://localhost:3010
```

By default the app runs in `mock` mode, so it works with no backend.

## Scripts

| Command             | What it does                    |
| ------------------- | ------------------------------- |
| `npm run dev`       | Dev server on port 3010         |
| `npm run build`     | Production build                |
| `npm run lint`      | ESLint                          |
| `npm run typecheck` | TypeScript, strict              |
| `npm test`          | Vitest unit and component tests |
| `npm run e2e`       | Playwright journeys             |
| `npm run check:live-bundle` | Builds twice and checks the mock backend is not in a live build |

## Live mode

Set `NEXT_PUBLIC_API_MODE=live`. Next.js then forwards `/api/*` to `API_BASE_URL`
(default `http://localhost:8010`). In development the chat socket connects to
`ws://localhost:8010/ws/chat`.

## Mock mode demo accounts

Mock mode keeps accounts in the browser. These exist from the start, all with the password
`lily-demo-1234`:

| Email                | Role                |
| -------------------- | ------------------- |
| `seeker@lily.test`   | Job seeker          |
| `employer@lily.test` | Employer (approved) |
| `admin@lily.test`    | Admin               |

New employers start as pending, so they see the "checking your account" screen.

## Trying email verification and password reset in mock mode

The mock accepts any token that starts with `mock-`. Any other token fails with the contract's 422.

| Page                                          | What happens                                                          |
| --------------------------------------------- | --------------------------------------------------------------------- |
| `/verify-email?token=mock-1`                  | Shows "Email verified". If you are signed in, the notice goes away.   |
| `/verify-email?token=nope`                    | Shows "This link doesn't work".                                       |
| `/forgot-password`                            | Always says "If that account exists…". The 4th try for the same email within an hour gives the 429 message. |
| `/reset-password?token=mock-seeker@lily.test` | Sets a new password for that demo account, then goes to login.        |
| `/reset-password?token=mock-1`                | Succeeds without changing any account.                                |

New signups start with an unverified email, so they see the reminder under the header.
The token is removed from the address as soon as the page reads it.
