# Renders every email to apps/api/.email-preview/ so you can open them. Sends nothing.
Set-Location (Join-Path (Split-Path -Parent $PSScriptRoot) "apps/api")
& ".venv/Scripts/python.exe" -m scripts.preview_emails @args
