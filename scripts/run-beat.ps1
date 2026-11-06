# Starts the Celery beat scheduler (runs the payment sweep and expiry every minute) on Windows.
# Run exactly one beat process, next to the worker (scripts/run-worker.ps1). Stop with Ctrl+C.
$api = Join-Path (Split-Path -Parent $PSScriptRoot) "apps/api"
Set-Location $api
& ".venv/Scripts/python.exe" -m celery -A app.celery_app beat --loglevel=INFO --schedule ".celerybeat-schedule"
