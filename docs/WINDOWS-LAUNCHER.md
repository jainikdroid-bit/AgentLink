# AgentLink Launcher console window at Windows sign-in

The standard AgentLink installer already starts its launcher without a console using the Windows Startup folder. This procedure is only for a separately configured Task Scheduler task called **AgentLink Launcher** that starts `node.exe` with `launcher-supervisor.cjs` at sign-in. It does not create a scheduled task or change the standard installation.

1. Open PowerShell in the repository as the Windows user who owns the scheduled task. The task must be enabled and idle.
2. Run `.\tools\agentlink-task-no-console.ps1 -WhatIf` to validate the existing task without changing it.
3. Run `.\tools\agentlink-task-no-console.ps1` to apply the change. The script keeps the existing trigger, user, permissions, restart settings and launcher arguments. It backs up the task definition before replacing only its action.
4. Sign in again or run the task once from Task Scheduler. Confirm the launcher still works, without a Node.js console window.

To restore the previous action, import the backup XML printed by the script in Task Scheduler and replace the existing task of the same name. The backup and the generated script are machine-specific; do not commit them.
