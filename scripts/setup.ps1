# Rebuilds the Lily backend environment from scratch (Windows).
# Creates apps/api/.venv, installs pinned dependencies, starts Lily's own containers.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$api = Join-Path $root "apps/api"

if (-not (Test-Path "$api/.venv")) {
    py -3.12 -m venv "$api/.venv"
}
& "$api/.venv/Scripts/python.exe" -m pip install --upgrade pip
& "$api/.venv/Scripts/python.exe" -m pip install -r "$api/requirements-dev.txt"

if (-not (Test-Path "$api/.env")) {
    Copy-Item "$api/.env.example" "$api/.env"
    Write-Host "Created apps/api/.env from .env.example. Fill in the R2_* values yourself."
}

# Project name 'lily' is set inside the file, so only Lily's containers are touched.
docker compose -f "$root/infra/docker-compose.dev.yml" up -d --wait
Write-Host "Done. Start the API with: scripts/run-api.ps1"
