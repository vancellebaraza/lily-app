# Uploads a tiny file to the lily-dev R2 bucket, reads it back, deletes it.
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) "apps/api")
& ".venv/Scripts/python.exe" -m scripts.check_r2
