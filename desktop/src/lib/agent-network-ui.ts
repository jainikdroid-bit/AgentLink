import { useCallback, useEffect, useRef, useState } from "react"
import type { AgentLinkBridge, AgentNetworkActionResult, AgentNetworkState, McpRegistrySearchOptions, McpRegistryServer } from "../../shared/ipc-types"

export type McpCandidate = { id: string; title: string; url: string; transport: "streamable-http"; description?: string }
type NetworkBridge = AgentLinkBridge["network"]
const updateEvent = "agentlink:network-changed"
const bridge = (): NetworkBridge => {
  const api = window.agentLink?.network
  if (!api) throw Error("unavailable")
  return api
}

export function endpointHost(value: string) {
  if (typeof value !== "string" || value.length > 1000 || !/^https:\/\//.test(value) || /[\s\u0000-\u001f%\\{}$?#]/u.test(value)) return null
  try {
    const url = new URL(value)
    if (!url.hostname.includes(".") || url.hostname.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) ||
      /\.(?:local|localhost|test|invalid|lan|home|internal|onion|arpa)$/i.test(url.hostname) ||
      url.username || url.password || url.search || url.hash ||
      url.pathname.split("/").some(part => /^(?:eyj|sk[-_]|gh[pousr]_)/i.test(part) || /^[a-z0-9_=-]{64,}$/i.test(part))) return null
    return url.host
  } catch { return null }
}

export function searchCandidates(servers: readonly McpRegistryServer[]): McpCandidate[] {
  return servers.flatMap((server) => {
    const remotes = server.remotes.filter(r => r.type === "streamable-http" && !r.requiresConfiguration && r.url && endpointHost(r.url))
    const row = { id:server.id, title:server.title, description:server.description, transport:"streamable-http" } as const
    return remotes.length ? [...new Set(remotes.map(r => r.url!))].map(url => ({ ...row,url })) : [{ ...row,url:"" }]
  })
}

export function localMcpEndpoint(state: AgentNetworkState | null, id: string): string | null {
  const port = state?.proxy.port
  return state?.proxy.enabled && state.proxy.listening && typeof port === "number" && Number.isInteger(port) && port > 0 && port <= 65535
    ? "http://127.0.0.1:" + port + "/mcp/" + encodeURIComponent(id) : null
}

export function useAgentNetwork() {
  const [state, setState] = useState<AgentNetworkState | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const token = useRef(0)
  const working = useRef(false)
  const mounted = useRef(false)
  const refresh = useCallback(async () => {
    const id = ++token.current
    setLoading(true)
    try {
      const current = await bridge().list()
      if (id === token.current && mounted.current) setState(current)
    } catch { if (id === token.current && mounted.current) setState(null) }
    finally { if (id === token.current && mounted.current) setLoading(false) }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const changed = () => { if (!working.current) void refresh() }
    window.addEventListener(updateEvent, changed)
    return () => { mounted.current = false; ++token.current; window.removeEventListener(updateEvent, changed) }
  }, [refresh])

  const action = async (call: (api: NetworkBridge) => Promise<AgentNetworkActionResult>) => {
    if (working.current) return false
    working.current = true
    ++token.current
    setBusy(true); setActionError(null); setLoading(false)
    try {
      const result = await call(bridge())
      if (!result.ok) { if (mounted.current) setActionError(result.error || "action-failed"); return false }
      if (mounted.current && result.state) setState(result.state)
      if (mounted.current && !result.state) await refresh()
      window.dispatchEvent(new Event(updateEvent))
      return result
    } catch { if (mounted.current) setActionError("action-failed"); return false }
    finally { working.current = false; if (mounted.current) setBusy(false) }
  }

  return {
    state, loading, busy, actionError, refresh, action,
    async search(args: McpRegistrySearchOptions) {
      const result = await bridge().searchRegistry(args)
      if (!result.ok || !result.servers) throw Error("registry-unavailable")
      return { servers:searchCandidates(result.servers), nextCursor:result.nextCursor }
    },
    async copyDetails(id: string) {
      const expected = localMcpEndpoint(state,id)
      if (!expected) return false
      try {
        const result = await bridge().connection(id)
        if (!result.ok || result.url !== expected || !result.bearer || /[\r\n]/.test(result.bearer)) return false
        // Explicit click only: do not display/store the key in React state.
        return (await window.agentLink.copyText(JSON.stringify({
          url: expected, headers: { Authorization:"Bearer " + result.bearer },
        }, null, 2))).ok
      } catch { return false }
    },
  }
}
