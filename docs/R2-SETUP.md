# Cloudflare R2 setup

Lily stores CVs and course files in Cloudflare R2 through its S3-compatible API.
The app talks to it with boto3 using presigned links, so the browser uploads and
downloads directly and the files stay in a private bucket.

## Environment variables

Set these in `apps/api/.env` (never commit that file):

| Variable | Meaning |
| --- | --- |
| `R2_ACCOUNT_ID` | Your Cloudflare account id. The endpoint is `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com`, region `auto`. |
| `R2_ACCESS_KEY_ID` | R2 API token key id. |
| `R2_SECRET_ACCESS_KEY` | R2 API token secret. |
| `R2_BUCKET` | `lily-dev` in development. |

Create the token in Cloudflare under R2 > Manage API tokens, with Object Read & Write
limited to the single bucket.

## Development and production are separate

- Development uses the bucket `lily-dev`.
- Production uses its own bucket and its own keys.
- The app refuses to start when `APP_ENV=production` and the bucket is `lily-dev` (or any
  name containing `dev`, or empty). This is checked in `app/config.py` and covered by tests.
- `scripts/check_r2` refuses to run against any bucket other than `lily-dev`.

## CORS rule for lily-dev

Browsers upload with a PUT straight to R2, so the bucket needs a CORS rule. In Cloudflare:
R2 > lily-dev > Settings > CORS policy, and paste:

```json
[
  {
    "AllowedOrigins": ["http://localhost:3010", "http://localhost:3000"],
    "AllowedMethods": ["GET", "PUT"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Production gets its own rule listing only the real site origin.

## Check that it works

After the keys are in `apps/api/.env`:

```
scripts/check_r2          # macOS / Linux / Git Bash
scripts/check_r2.ps1      # Windows PowerShell
```

It uploads a small file to `lily-dev`, reads it back through a presigned link, and
deletes it. It prints the steps and `R2 OK`, and never prints your keys.

## Tests

Automated tests use an in-memory fake (`app/integrations/storage/mock.py`) behind the
same interface, so the test suite never calls R2 and passes offline.
