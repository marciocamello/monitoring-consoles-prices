$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    bun scripts/require-bun.mjs
    if ($LASTEXITCODE) { throw 'Install or update Bun before running this script.' }
    bun install --frozen-lockfile
    if ($LASTEXITCODE) { throw 'bun install failed.' }
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.browser'
    bun node_modules/playwright/cli.js install --only-shell chromium
    if ($LASTEXITCODE) { throw 'Chromium installation failed.' }
    bun run build
    if ($LASTEXITCODE) { throw 'Build failed.' }
} finally {
    Pop-Location
}
