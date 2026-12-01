# Signs in to the Daraja SANDBOX, sends one test STK push and asks for its result.
# Usage: scripts\daraja_sandbox_smoke.ps1 --check | --phone 0712345678
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) "apps/api")
& ".venv/Scripts/python.exe" -m scripts.daraja_sandbox_smoke @args
exit $LASTEXITCODE
