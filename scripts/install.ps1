$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    npm ci
    if ($LASTEXITCODE) { throw 'npm ci failed.' }
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.browser'
    npx playwright install --only-shell chromium
    if ($LASTEXITCODE) { throw 'Chromium installation failed.' }
    npm run build
    if ($LASTEXITCODE) { throw 'Build failed.' }
} finally {
    Pop-Location
}
