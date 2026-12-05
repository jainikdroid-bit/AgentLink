import { buildRequestHeaders } from "./headers"
import { parseHardwareSnapshot, type HardwareSnapshot } from "./hardware"
import { launcherUrl } from "./launcher"
import type { LauncherTarget } from "./launcher-api"
import { routeUrl } from "./tailnet"

export type HardwareResult =
  | { kind: "ok"; value: HardwareSnapshot }
  | { kind: "unsupported" | "unauthorized" | "unavailable" | "unreachable" }

export async function getHardware(target: LauncherTarget, signal: AbortSignal): Promise<HardwareResult> {
  const base = launcherUrl(target.serverUrl, target.launcherPort, target.tunnel)
  if (!base) return { kind: "unreachable" }
  if (!target.auth) return { kind: "unauthorized" }
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal.aborted) abort()
  else signal.addEventListener("abort", abort, { once: true })
  const timeout = setTimeout(abort, 5000)
  try {
    const url = await routeUrl(`${base}/hardware`)
    if (controller.signal.aborted) return { kind: "unreachable" }
    const response = await fetch(url, { signal: controller.signal, headers: buildRequestHeaders({ auth: target.auth }) })
    if (response.status === 401 || response.status === 403) return { kind: "unauthorized" }
    if (response.status === 404 || response.status === 405) return { kind: "unsupported" }
    if (!response.ok) return { kind: "unavailable" }
    const value = parseHardwareSnapshot(await response.json().catch(() => null))
    return value ? { kind: "ok", value } : { kind: "unavailable" }
  } catch {
    return { kind: "unreachable" }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener("abort", abort)
  }
}
