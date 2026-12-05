import { sanitizeGraph } from "../../desktop/src/lib/flow-graph"
import { buildRequestHeaders } from "./headers"
import { launcherUrl } from "./launcher"
import type { LauncherTarget } from "./launcher-api"
import { routeUrl } from "./tailnet"

import { parseWorkflowResult, type WorkflowResult, type WorkflowSnapshot } from "./workflow-state"
export type { WorkflowSnapshot } from "./workflow-state"

export async function syncWorkflow(target: LauncherTarget, signal: AbortSignal, update?: WorkflowSnapshot): Promise<WorkflowResult> {
  if (!target.auth) return { kind: "unauthorized" }
  const base = launcherUrl(target.serverUrl, target.launcherPort, target.tunnel)
  if (!base) return { kind: "offline" }
  const current = new AbortController()
  const abort = () => current.abort()
  if (signal.aborted) abort()
  else signal.addEventListener("abort", abort, { once: true })
  const timer = setTimeout(abort, 8_000)
  try {
    const url = await routeUrl(`${base}/workflow/graph`)
    if (current.signal.aborted) return { kind: "offline" }
    const response = await fetch(url, {
      method: update ? "PUT" : "GET",
      signal: current.signal,
      redirect: "error",
      headers: buildRequestHeaders({ auth: target.auth }),
      // Only a graph's allowlisted display fields cross devices. Credentials are
      // used in the launcher auth header, never included in the graph document.
      body: update ? JSON.stringify({ revision: update.revision, graph: sanitizeGraph(update.graph) }) : undefined,
    })
    return parseWorkflowResult(response.status, await response.json().catch(() => null))
  } catch {
    return { kind: "offline" }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
  }
}
