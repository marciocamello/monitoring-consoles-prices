param([Parameter(Mandatory = $true)][string] $Bun)

$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
New-Item -ItemType Directory -Path data -Force | Out-Null
$log = Join-Path (Get-Location) 'data\monitor.ndjson'
if (Test-Path -LiteralPath $log) {
    Move-Item -LiteralPath $log -Destination "$log.1" -Force
}
$process = Start-Process -FilePath $Bun -ArgumentList 'src/main.ts' -WindowStyle Hidden -PassThru -RedirectStandardOutput $log -RedirectStandardError "$log.stderr"
$process.WaitForExit()
exit $process.ExitCode
