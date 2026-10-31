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

## P1 Database: done

- One Alembic migration (`0001`) creates all 27 tables with UUID keys, indexed foreign keys and
  CHECK constraints, plus a GIN index on `seeker_profiles.skill_names`.
- Three logins: `lily_migrator` (owns tables, Alembic only), `lily_app` (runtime), `lily_readonly`.
  Roles are created by `infra/postgres-init.sql`; table grants come from the migration.
- Seeker email and phone live only in `seeker_contacts`. `users` keeps just a keyed hash of the
  email (for login) and NULL contact columns for seekers. `lily_app` has no privilege at all on
  `seeker_contacts`; the readonly login cannot read it, password hashes or token tables.
- `get_unlocked_contact(employer_id, seeker_id)` (SECURITY DEFINER) is the only reader. It checks
  the unlock row, allows a user to read their own, and writes the audit row itself.
  `upsert_seeker_contact` is the only writer.
- `fulfil_payment(checkout_request_id, receipt)` runs in one transaction, locks the payment row and
  is idempotent. A trigger blocks any other path from marking a payment paid. `lily_app` cannot
  insert unlocks or enrollments, and the audit log is append-only for it.
- `python -m scripts.seed_dev` fills the dev database (idempotent; refuses production).
- Tests run against a separate `lily_test` database rebuilt from the migrations, never dev data.
- Source-scan tests fail the build if app code names `seeker_contacts`, or calls the SQL functions
  from outside the payment service or contacts repository.
- Verified: 29 tests pass, ruff and mypy clean.

## Not yet verified

- `scripts/check_r2` has not been run against R2 (needs keys in `apps/api/.env`).
