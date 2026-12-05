import { fetch as expoFetch } from "expo/fetch"
import { buildRequestHeaders } from "../headers"
import { launcherUrl } from "../launcher"
import { routeUrl } from "../tailnet"
import type { AcpTarget } from "./api"
import { parseProject, projectPath, type ProjectFile, type ProjectFiles, type ProjectRead } from "./project-shape"

export function readProject(target: AcpTarget, bridgeId: string, signal: AbortSignal): Promise<ProjectRead<ProjectFiles>>
export function readProject(target: AcpTarget, bridgeId: string, signal: AbortSignal, file: string): Promise<ProjectRead<ProjectFile>>
export async function readProject(target: AcpTarget, bridgeId: string, signal: AbortSignal, file?: string): Promise<ProjectRead> {
  if (!target.auth) return { kind: "access" }
  const base = launcherUrl(target.serverUrl, target.launcherPort, target.tunnel)
  if (!base) return { kind: "offline" }
  const request = new AbortController()
  const abort = () => request.abort()
  if (signal.aborted) abort()
  else signal.addEventListener("abort", abort, { once: true })
  const timer = setTimeout(abort, 8_000)
  try {
    const url = await routeUrl(base + projectPath(bridgeId, file))
    if (request.signal.aborted) return { kind: "offline" }
    const res = await expoFetch(url, { method: "GET", signal: request.signal, redirect: "error", headers: buildRequestHeaders({ auth: target.auth }) })
    const body = res.ok ? await res.json().catch(() => null) : null
    return file === undefined ? parseProject(res.status, body) : parseProject(res.status, body, file)
  } catch {
    return { kind: "offline" }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener("abort", abort)
  }
}
