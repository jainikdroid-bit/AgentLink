[CmdletBinding(SupportsShouldProcess)]
param()

$ErrorActionPreference = 'Stop'
$name = 'AgentLink Launcher'
$taskPath = '\'
$task = Get-ScheduledTask -TaskName $name -TaskPath $taskPath
$actions = @($task.Actions)
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$stateDir = Join-Path $env:LOCALAPPDATA 'AgentLinkSupervisor'
$wrapper = Join-Path $stateDir 'launch-agentlink-without-window.vbs'
$wrapperArgs = '//B //NoLogo "' + $wrapper + '"'

if ($actions.Count -ne 1) { throw 'Expected a single AgentLink Launcher action.' }
$original = $actions[0]
if ($original.Execute -eq $wscript -and $original.Arguments -eq $wrapperArgs) {
    if (!(Test-Path -LiteralPath $wrapper -PathType Leaf)) { throw 'The windowless launcher script is missing.' }
    Write-Output 'AgentLink Launcher is already configured to start without a console.'
    return
}
if ([IO.Path]::GetFileName($original.Execute.Trim('"')) -ne 'node.exe' -or
    $original.Arguments -notmatch '^\s*(?:"[^"]*[\\/]launcher-supervisor\.cjs"|[^"\s]*launcher-supervisor\.cjs)(?:\s|$)' -or
    $task.Principal.LogonType -ne 'Interactive' -or
    $task.Principal.RunLevel -ne 'Limited' -or
    !($task.Triggers.CimClass.CimClassName -contains 'MSFT_TaskLogonTrigger') -or
    ![IO.Path]::IsPathRooted($original.WorkingDirectory)) {
    throw 'This task does not match the supported AgentLink logon setup. Nothing was changed.'
}
if ($task.State -ne 'Ready') { throw 'The AgentLink Launcher task must be idle and enabled before changing it.' }
if (!(Test-Path -LiteralPath $wscript -PathType Leaf)) { throw 'Windows Script Host is unavailable.' }
if (Test-Path -LiteralPath $wrapper) { throw 'An existing launcher script would be overwritten. Nothing was changed.' }
if (!$PSCmdlet.ShouldProcess($name, 'Configure windowless startup')) { return }

New-Item -Path $stateDir -ItemType Directory -Force | Out-Null
$backup = Join-Path $stateDir ('AgentLink-Launcher.before-no-window.' + (Get-Date -Format 'yyyyMMdd-HHmmssfff') + '.xml')
Export-ScheduledTask -TaskName $name -TaskPath $taskPath |
    Out-File -LiteralPath $backup -Encoding Unicode -NoClobber

$commandLine = '"' + $original.Execute.Trim('"') + '" ' + $original.Arguments
@(
    'Option Explicit'
    'Dim shell, exitCode'
    'Set shell = CreateObject("WScript.Shell")'
    ('shell.CurrentDirectory = "' + $original.WorkingDirectory.Replace('"', '""') + '"')
    ('exitCode = shell.Run("' + $commandLine.Replace('"', '""') + '", 0, True)')
    'WScript.Quit exitCode'
) | Out-File -LiteralPath $wrapper -Encoding Unicode -NoClobber

$action = New-ScheduledTaskAction -Execute $wscript -Argument $wrapperArgs -WorkingDirectory $original.WorkingDirectory
Set-ScheduledTask -TaskName $name -TaskPath $taskPath -Action $action | Out-Null
Write-Output "AgentLink Launcher is configured to start without a console. Task backup: $backup"
