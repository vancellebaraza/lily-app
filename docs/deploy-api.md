# Deploying apps/api, with M-Pesa (Daraja)

## What runs

| Process | Command (in `apps/api`) | How many |
| --- | --- | --- |
| API | `uvicorn app.main:app --host 0.0.0.0 --port <port>` behind an HTTPS proxy | 1 or more |
| Worker (payment checks) | `celery -A app.celery_app worker --loglevel=INFO --concurrency=2` | 1 or more |
| Scheduler (sweep and expiry) | `celery -A app.celery_app beat --loglevel=INFO --schedule .celerybeat-schedule` | **exactly 1** |
| Database migration, before each release | `alembic upgrade head` (uses `MIGRATOR_DATABASE_URL`) | once |

All three long-running processes need the **same environment variables**. Payments do not settle
properly without the worker and the scheduler.

Migrations `0012` and `0013` must be applied before the new code takes callbacks.

The worker sends all email, so without it no verification or reset link arrives.

## Email (Resend)

| Variable | Required | Value |
| --- | --- | --- |
| `EMAIL_PROVIDER` | yes | `resend` (the compose default). `mock` sends nothing |
| `RESEND_API_KEY` | yes with resend | an API key with sending access |
| `EMAIL_FROM` | yes with resend | `Aptitude-Talent <no-reply@your-domain>` |
| `EMAIL_REPLY_TO` | no | where replies go. The rejection email asks people to reply, so set it |
| `APP_BASE_URL` | yes | the website's address; links in emails start with it |
| `LOGO_URL` | no | a public PNG or JPG (Gmail does not show SVG). Empty shows the name |

In production the app refuses to start with `resend` and no key, sender or `APP_BASE_URL`.

Before the first send: add the domain in Resend, put the DNS records it shows (SPF, DKIM, and a
DMARC record) into Cloudflare, and wait until Resend says **Verified**. Until then Resend refuses
the sender and the app gives the email up without retrying (`email refused, not retried`). Then
sign up with a real address and request a password reset.

- A send that fails for a passing reason is retried after 30 s, 1, 2, 5, 10 and 20 minutes, with the
  same idempotency key. A refusal (bad key, unverified domain, used-up quota) is not retried.
- If Redis cannot take the job when the action happens, that email is lost. The action still
  succeeds. The person can ask for another verification or reset link.
- A queued email, including its one-time link, is held in Redis until sent: keep Redis private.
- Alert on `could not queue an email`, `email refused` and `email given up`. A `queueing an email
  is slow` warning alone does not mean it was lost.

## Docker and Coolify

| File | What it is |
| --- | --- |
| `apps/api/Dockerfile` | One image for all roles. Python 3.12 slim, user 10001, `requirements.prod.lock` only |
| `docker-compose.production.yml` | `migrate` (runs once), then `api` (port 8010, not published), `worker`, `scheduler` |
| `.env.production.example` | Every variable, with placeholders |

Postgres 16 and Redis 7 are separate Coolify resources.

The compose file is written for Coolify: `exclude_from_hc` on `migrate` is a Coolify key, and
plain `docker compose` refuses the file because of it. To run it without Coolify, use a copy with
that one line removed.

### 1. Database logins (once)

The migrations expect three logins and a database owned by `lily_migrator`. Connect to the new
Postgres with `psql` as its admin and run this; `\password` asks for each password, so none is
written to a file.

```sql
CREATE ROLE lily_migrator LOGIN;
CREATE ROLE lily_app LOGIN;
CREATE ROLE lily_readonly LOGIN;
\password lily_migrator
\password lily_app
\password lily_readonly
CREATE DATABASE lily OWNER lily_migrator;  -- if it exists: ALTER DATABASE lily OWNER TO lily_migrator;
REVOKE ALL ON DATABASE lily FROM PUBLIC;
GRANT CONNECT ON DATABASE lily TO lily_app, lily_readonly;
\connect lily
ALTER SCHEMA public OWNER TO lily_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO lily_app, lily_readonly;
```

### 2. The application in Coolify

1. New resource from this repository, branch `backend`, build pack **Docker Compose**, base directory
   `/`, compose file `/docker-compose.production.yml`.
2. Enter the variables from `.env.production.example`. `DATABASE_URL` and `MIGRATOR_DATABASE_URL`
   start with `postgresql+asyncpg://`.
3. Turn on **Connect To Predefined Network** so the containers can reach Postgres and Redis, and use
   their internal host names.
4. Give the `api` service the public domain, pointing at port 8010.
5. Deploy. `migrate` must exit successfully before the other three start; if it fails, read its log.
6. First admin, on the server (it needs the table owner's address, which the `api` container does
   not hold). Find the container name with `docker ps`:

   ```sh
   read -rs MIGRATOR_DATABASE_URL && export MIGRATOR_DATABASE_URL
   docker exec -it -e MIGRATOR_DATABASE_URL <api container> python -m scripts.create_admin
   unset MIGRATOR_DATABASE_URL
   ```

Never run a second `scheduler`.

### Healthchecks

| Service | Healthy when |
| --- | --- |
| `api` | `GET /healthz` is 200: database and Redis both answer within 3 seconds (503 otherwise). The body also names `APP_ENV` as `environment` |
| `worker` | it answers `celery inspect ping` through Redis. This does not test the database |
| `scheduler` | it sent a task to Redis in the last 3 minutes. This does not show the task was run |

Docker only marks a container unhealthy; it does not restart it. Alert on it.

### The visitor's IP

Per-IP rate limits (signup, login, reset, job board, bad payment callbacks) need the visitor's
address. The API sees Coolify's Traefik as its direct peer, on a Docker network address, so
`app/ratelimit.py` reads the forwarded headers itself:

1. Only when the direct peer is inside `TRUSTED_PROXY_CIDRS`. From any other peer the headers are
   ignored and the peer's own address is used, so a visitor cannot pick their own bucket.
2. `CF-Connecting-IP`, but only when the address Traefik saw (the rightmost `X-Forwarded-For`
   entry) is inside `CLOUDFLARE_CIDRS`, i.e. the request really came through a Cloudflare edge.
   Without Cloudflare in front, a `CF-Connecting-IP` a visitor sends is ignored.
3. Otherwise the first `X-Forwarded-For` entry, read from the right, that is not a trusted proxy.
4. Anything missing or malformed falls back to the peer's address.

This relies on Traefik replacing, not passing on, a visitor's own `X-Forwarded-For`. Checked
2026-12-06 against Traefik's source (`pkg/middlewares/forwardedheaders/forwarded_header.go`): when
the client is not in the entrypoint's `forwardedHeaders.trustedIPs` and `insecure` is off,
`ServeHTTP` calls `DeleteXForwardedHeaders`, which removes every incoming `X-Forwarded-*` and
`X-Real-Ip` header. Its proxy then adds the peer address it saw. Coolify's generated Traefik
config (`bootstrap/helpers/proxy.php`) sets no `forwardedHeaders` option, so those defaults apply.
Never set `forwardedHeaders.insecure` on Coolify's proxy, and if you add Cloudflare's ranges to
`trustedIPs` there, the rightmost entry is no longer a Cloudflare edge and `CF-Connecting-IP` stops
being used (the visitor's IP still arrives through `X-Forwarded-For`).

| Variable | Default | Value |
| --- | --- | --- |
| `TRUSTED_PROXY_CIDRS` | `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8,::1/128` | Comma-separated IPs or CIDRs of the proxies in front of the API. An invalid entry refuses to start |
| `CLOUDFLARE_CIDRS` | Cloudflare's published ranges, copied 2026-12-06 into `app/config.py` | Comma-separated CIDRs. Empty means the built-in list. Update when <https://www.cloudflare.com/ips> changes. An invalid entry refuses to start |
| `FORWARDED_ALLOW_IPS` | `127.0.0.1` | uvicorn's own setting. **Leave it.** If uvicorn trusts Traefik it replaces the peer address before the app sees it, and `CF-Connecting-IP` is then ignored. Never `*` |

Rules that keep this safe:

- Port 8010 must stay unpublished (`expose`, not `ports`), so only containers on the Docker
  network reach the API. Anything on those private ranges is believed.
- `CF-Connecting-IP` is believed only from a Cloudflare edge, so a visitor who reaches Traefik
  directly cannot set it. Once Cloudflare is in front, still allow ports 80 and 443 only from
  Cloudflare's ranges (or use a Cloudflare Tunnel), so the per-IP limits cannot be bypassed by
  skipping Cloudflare.
- Without Cloudflare, Traefik must not pass on a visitor's own `X-Forwarded-For` unchanged at the
  right-hand end. Its default (forwarded headers from untrusted clients are not trusted) is right.

## Environment variables

### M-Pesa (all read from the environment; never commit or log them)

| Variable | Required | Value |
| --- | --- | --- |
| `PAYMENTS_PROVIDER` | yes | `mpesa` (`mock` is refused in production) |
| `DARAJA_ENV` | yes | `production` (`https://api.safaricom.co.ke`). `sandbox` (`https://sandbox.safaricom.co.ke`) is refused when `APP_ENV=production` |
| `DARAJA_CONSUMER_KEY` | yes | from the production app on the Daraja portal |
| `DARAJA_CONSUMER_SECRET` | yes | from the same app |
| `DARAJA_MODE` | yes | `till` (sends `CustomerBuyGoodsOnline`) or `paybill` (`CustomerPayBillOnline`). Ours: `till` |
| `DARAJA_SHORTCODE` | yes | the Till or Paybill number that receives the money. Ours: `928273` |
| `DARAJA_HEAD_OFFICE_SHORTCODE` | no | Till only: the head office (store) number, if Safaricom gives one. It is then sent as `BusinessShortCode` and signs the password; the Till stays `PartyB` |
| `DARAJA_PASSKEY` | yes | the Lipa na M-Pesa Online passkey Safaricom sends for that shortcode |
| `PAYMENT_CALLBACK_SECRET` | yes | 32 or more random letters, digits, `-` or `_`. Make one: `python -c "import secrets; print(secrets.token_urlsafe(32))"` |
| `DARAJA_CALLBACK_URL` | yes | `https://<public API host>/api/payments/callback/<PAYMENT_CALLBACK_SECRET>` |

With `PAYMENTS_PROVIDER=mpesa` the app, the worker and the scheduler refuse to start if a required
value is missing or malformed. The error names the variable, never its value.

### The rest of a production setup

| Variable | Value |
| --- | --- |
| `APP_ENV` | `production` (`staging` for the test server: see Staging) |
| `UNLOCK_FEE_KES` | the real fee, whole shillings (required; the dev value 500 is a placeholder) |
| `SECRET_KEY` | 32 or more random characters |
| `DATABASE_URL` | the `lily_app` login |
| `MIGRATOR_DATABASE_URL` | the `lily_migrator` login |
| `REDIS_URL` | the production Redis |
| `CORS_ORIGINS` | JSON list with the web address |
| `APP_BASE_URL` and the email variables | see Email above |
| `STORAGE_PROVIDER`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | `r2` and the production bucket (see `R2-SETUP.md`) |
| `AI_ENABLED` | `false`, or the AI variables listed in `backend.md` |

## Staging

`APP_ENV=staging` is for the public test server. It runs every production check (R2 and no `dev`
bucket, `SECRET_KEY`, `PAYMENT_CALLBACK_SECRET`, an explicit `UNLOCK_FEE_KES`, `APP_BASE_URL` with
Resend, the AI key and four prices with `AI_PROVIDER=anthropic`) and every production switch
(secure cookie, no development outbox, `seed_dev` and `check_r2` refuse to run). Only these differ:

| Variable | Staging allows | Production |
| --- | --- | --- |
| `PAYMENTS_PROVIDER` | `mock` or `mpesa` | `mpesa` only |
| `DARAJA_ENV` | `sandbox` only; `production` is refused even with mock payments | `production` only |
| `AI_PROVIDER` | `mock`, or `anthropic` with the key and prices | `anthropic` (or `AI_ENABLED=false`) |

Staging never reaches real money: it refuses to start with `DARAJA_ENV=production`, or with
`PAYMENTS_PROVIDER=mpesa` and any `DARAJA_ENV` but `sandbox`.

It says what it is: `GET /healthz` (and `/api/health`) returns `"environment": "staging"`, and
every email subject starts with `[STAGING] `. Give staging its own database, Redis, R2 bucket (not
the production one, and without `dev` in the name), `SECRET_KEY` and callback secret.

## The callback address

- It must be public HTTPS with a valid certificate. Safaricom cannot reach `localhost`.
- The last part is a secret. **Your proxy and CDN write paths to their access logs**: switch that off
  or mask `/api/payments/callback/*`. The app's own log already shows `[redacted]`.
- Do not put a login, CAPTCHA, bot check or cache in front of it (Cloudflare: add a skip rule for
  this path).
- Safaricom is reported to refuse callback addresses containing words such as `mpesa` or
  `safaricom`. Keep them out of the host name.
- To change the secret, change both variables and restart. Callbacks for payments pushed before the
  change then get 404, and those payments end in review.

## How a payment is decided

1. One attempt is one STK push. It is never retried. Only the OAuth token call is retried.
2. The callback is stored once, only for a request we created, and only queues a job.
3. The job asks Safaricom (STK query). That answer has a result code and **no receipt or amount**.
4. Paid and unlocked only when the query says success **and** the stored callback matches: its
   checkout id, success, amount equal to the fee, a 10 character receipt never used before.
5. The payer phone in the callback never holds a payment. If it is missing, masked, hashed or
   different, the admin list shows `phone_flag` (and `reported_phone`, last 3 digits).
6. Only these push answers allow a retry: the request never left (sign-in or connection failed), or
   Safaricom clearly refused it (HTTP 400, 401, 403, or 404 with code `404.001.03`). **Everything
   else, including every HTTP 500, is unclear**: the payment stays pending (`checking: true`) and no
   second push can start.

| What happened | Payment | `review_reason` or `failure_code` |
| --- | --- | --- |
| Query success, matching callback | `paid` | |
| Cancelled by the user (1032) | `failed` | `user_cancelled` |
| Not enough money (1) | `failed` | `insufficient_funds` |
| Phone unreachable or request expired (1037, 1019) | `failed` | `timeout` |
| Wrong PIN (2001), busy or unsent (1001, 1025, 9999) | `failed` | `failed` |
| Still processing, or a code we do not know | `pending` | |
| Safaricom unreachable before the push | `failed` at once, employer sees 502 | `provider_error` |
| Safaricom unreachable at the query | unchanged, asked again every minute | |
| Push sent but no clear answer, any HTTP 500 included | `pending`, then `needs_review` after 15 minutes | `push_unconfirmed` |
| Success callback stored, query not settled | stays `pending`; after 24 hours `needs_review` | `query_unsettled` |
| Query success, no callback after 10 minutes | `needs_review` | `missing_callback` |
| Callback amount or receipt wrong | `needs_review` | `amount_mismatch`, `missing_receipt`, `invalid_receipt`, `receipt_reused` |
| Callback unreadable | `needs_review` | `invalid_callback` |
| Query and callback disagree | `needs_review` | `callback_conflict` |

## Working the review queue

`GET /api/admin/payments?status=needs_review`, then `POST /api/admin/payments/{id}/resolve`. Check the
M-Pesa statement first. A wrong passkey is reported by Safaricom as an HTTP 500, so it fills this
queue with `push_unconfirmed` instead of failing cleanly: test the passkey before go live and alert
on `payment push not confirmed`. **Confirm needs a receipt from a callback.** A payment with none
(`push_unconfirmed`, or `missing_callback` whose callback never came) can only be rejected; if the
statement shows the money, return it by hand and ask the employer to pay again.

Watch the logs for `callback for an unknown payment request`: it can be the callback of a push we
never got a request id for, so money may have arrived. Also alert on `payment held for review`,
`payment push not confirmed` and `daraja token request failed`.

## Sandbox test

1. On the Daraja portal create a sandbox app; take its key and secret, and the test shortcode and
   passkey shown for M-Pesa Express.
2. In `apps/api/.env` (never commit it): `DARAJA_ENV=sandbox`, `DARAJA_MODE=paybill`,
   `DARAJA_SHORTCODE=<test shortcode, usually 174379>`, the key, secret and passkey, a
   `PAYMENT_CALLBACK_SECRET` and a `DARAJA_CALLBACK_URL` ending in it. `PAYMENTS_PROVIDER` may stay
   `mock`.
3. `scripts\daraja_sandbox_smoke.ps1 --check` (sign in only), then
   `scripts\daraja_sandbox_smoke.ps1 --phone 07XXXXXXXX` (Linux: `scripts/daraja_sandbox_smoke`).

The script refuses anything but the sandbox, sends one push and does not use the database, so it
does not test the callback. To test that, run the whole stack with `PAYMENTS_PROVIDER=mpesa`, the
sandbox values and a public HTTPS address that forwards to the API. The sandbox is reported to
support Paybill only, so Till behaviour can be proven only in production.

## Safaricom Go Live checklist

Compiled from third party guides and general knowledge; Safaricom's own pages could not be read when
this was written. Check each step on the Daraja portal.

- [ ] The business has the Till (928273) active, and an M-Pesa organisation portal login for it with
      an administrator or business manager user.
- [ ] Company documents ready if Safaricom asks: certificate of incorporation or business
      registration, KRA PIN, business permit.
- [ ] Ask Safaricom (`apisupport@safaricom.co.ke` or your account manager) to confirm: that STK push
      is enabled for this **Till**; whether it has a **head office / store number**; which number goes
      in `BusinessShortCode`; and the **passkey**.
- [ ] Sandbox test passed.
- [ ] On the portal, start "Go Live": choose the shortcode type (Buy Goods / Till), enter the number
      Safaricom confirmed, the organisation name and the operator user name, and complete the one time
      code check.
- [ ] Tick the M-Pesa Express (Lipa na M-Pesa Online) product for the production app.
- [ ] Copy the production consumer key and secret; receive the production passkey.
- [ ] Public HTTPS API address live; access logging of the callback path masked; no bot check on it.
- [ ] If your firewall limits who may call in, allow Safaricom's published callback addresses.
- [ ] Set every variable above, run `alembic upgrade head`, start API, worker and one scheduler.
- [ ] Make one real payment of a small fee. Check: the prompt shows the right business name and
      amount; the money is on the Till statement; the payment is `paid`; the receipt equals the
      statement's; the contact unlocks.
- [ ] Look at that payment's `phone_flag`: if Safaricom masks or hashes the payer number, every
      payment will carry it. That is expected then and holds nothing.
- [ ] Repeat with a cancel and with a wrong PIN; check the failure words.
- [ ] Reconcile the Till statement against paid and held payments daily for the first weeks.
