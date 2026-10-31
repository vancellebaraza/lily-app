# Lily

Hiring marketplace for Kenya. This branch (`backend`) holds the API in `apps/api`.

## Quick start

```
scripts/setup           # or scripts/setup.ps1 on Windows
scripts/run-api         # or scripts/run-api.ps1; serves http://localhost:8010
```

Then open http://localhost:8010/api/health. Tests: `cd apps/api && .venv/Scripts/pytest` (use `.venv/bin/pytest` on macOS/Linux).

Docs live in `docs/`. Progress is tracked in `docs/PROGRESS-backend.md`.
