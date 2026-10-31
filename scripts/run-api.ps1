# Starts the API on port 8010 (Windows).
$api = Join-Path (Split-Path -Parent $PSScriptRoot) "apps/api"
Set-Location $api
& ".venv/Scripts/python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8010 --reload
