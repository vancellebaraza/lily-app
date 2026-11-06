# Starts the Celery worker (payment re-checks, sweep, expiry) on Windows.
# Windows cannot use the default prefork pool, so this runs tasks one at a time (--pool=solo).
# Needs lily-redis running. Leave it open in its own terminal; stop it with Ctrl+C.
$api = Join-Path (Split-Path -Parent $PSScriptRoot) "apps/api"
Set-Location $api
& ".venv/Scripts/python.exe" -m celery -A app.celery_app worker --loglevel=INFO --pool=solo
