# Backend progress

Branch: `backend`. API: http://localhost:8010. Frontend origins allowed: http://localhost:3000 and http://localhost:3010.

## Local ports (chosen to avoid other projects on this machine)

| Service | Container | Host port |
| --- | --- | --- |
| API | (uvicorn) | 8010 |
| Postgres 16 | lily-postgres | 5433 |
| Redis 7 | lily-redis | 6380 |

The compose project is named `lily`; Lily never touches containers from other projects.
File storage is Cloudflare R2 (no local object store). See docs/R2-SETUP.md.

## P0 Skeleton: done

- FastAPI app factory, settings (refuses mock payments or the dev bucket in production),
  JSON logging that masks phones and secrets, one error handler producing the contract shape.
- `GET /api/health` returns database and redis status (200, or 503 when degraded).
- Storage module: R2 through boto3 with presigned PUT/GET, plus an in-memory fake for tests.
- `scripts/setup` and `scripts/setup.ps1` rebuild the venv and containers; `scripts/check_r2`
  is ready and waits for the R2 keys.
- CI: `.github/workflows/backend.yml` runs ruff, mypy and pytest.
- Verified: API started on 8010, `/api/health` returned 200 `{"status":"ok","database":"ok","redis":"ok"}`;
  ruff and mypy clean; 12 tests pass.

## Not yet verified

- `scripts/check_r2` has not been run against R2 (needs keys in `apps/api/.env`).
