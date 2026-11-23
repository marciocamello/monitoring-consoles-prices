param([ValidateSet('Install','Remove','Run','Stop','Status')][string] $Action = 'Status')

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskName = 'PS5 Stock Monitor Portugal'
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
switch ($Action) {
    'Install' {
        $node = (Get-Command node.exe).Source
        if (-not (Test-Path -LiteralPath (Join-Path $project 'dist/src/main.js'))) { throw 'Run scripts/install.ps1 first.' }
        $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "{0}" "{1}"' -f (Join-Path $PSScriptRoot 'run-monitor.ps1'), $node
        $launch = New-ScheduledTaskAction -Execute $powerShell -Argument $arguments -WorkingDirectory $project
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
        $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2)
        Register-ScheduledTask -TaskName $taskName -Action $launch -Trigger $trigger -Principal $principal -Settings $settings -Force
    }
    'Remove' {
        if ($task.State -eq 'Running') { throw 'Stop the running monitor first.' }
        if ($task) { Unregister-ScheduledTask -TaskName $taskName -Confirm:$false }
    }
    'Run' { Start-ScheduledTask -TaskName $taskName }
    'Stop' {
        Push-Location $project
        try { npm run stop } finally { Pop-Location }
    }
    'Status' {
        if ($task) { $task | Get-ScheduledTaskInfo } else { Write-Output 'Task is not registered.' }
    }
}
