import { useEffect, useState, type ReactNode } from "react"
import { ArrowUpRight, Bot, Monitor, Network, Plug, RefreshCw, Server } from "lucide-react"
import { t, type Lang } from "../i18n"
import { fetchAcpAgents, type McpServerRow } from "../lib/opencode-client"
import { useAgentNetwork } from "../lib/agent-network-ui"
import "../components/AgentNetwork.css"

type State = "local" | "online" | "offline" | "unknown" | "running" | "installed" | "failed" | "disabled" | "auth"
const statusKeys = {
  online: "mcpConnected", local: "mapThisDevice", offline: "mapOffline", unknown: "mapUnknown",
  running: "mapRunning", installed: "mapInstalled", failed: "mcpFailed",
  disabled: "mcpDisabled", auth: "mcpNeedsAuth",
} as const

function Node({ lang, label, state, icon }: { lang: Lang; label: string; state: State; icon: ReactNode }) {
  return <div className="network-line-node" data-state={state}>
    <span className="network-line-icon">{icon}</span>
    <strong>{label}</strong>
    <span className="network-line-status"><i aria-hidden />{t(lang, statusKeys[state])}</span>
  </div>
}

async function listConnections(directory?: string): Promise<McpServerRow[]> {
  const result = await window.agentLink.api<Record<string, {status?:string}>>({target:"server", path:"/mcp", directory, timeoutMs:8000})
  if (!result.ok || !result.data || typeof result.data !== "object" || Array.isArray(result.data)) throw Error("unavailable")
  return Object.entries(result.data).filter(([,value]) => value && typeof value === "object").slice(0,200)
    .map(([name,value]) => ({name,status:String(value.status || "unknown")}))
}

interface Props {
  lang: Lang
  directory?: string
  launcher: boolean | null
  server: boolean | null
  scopeLabel?: string
  onServer: () => void
  onAgents: () => void
  onConnectors: (tab: "opencode" | "agentlink") => void
}

export function NetworkView({ lang, directory, launcher, server, scopeLabel, onServer, onAgents, onConnectors }: Props) {
  const w = (en: string, ru: string) => lang === "ru" ? ru : en
  const network = useAgentNetwork()
  const [acp, setAcp] = useState<Awaited<ReturnType<typeof fetchAcpAgents>> | null>(null)
  const [mcp, setMcp] = useState<McpServerRow[] | null>(null)
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [showProxyReview, setShowProxyReview] = useState(false)

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    setAcp(null)
    setMcp(null)
    async function refresh() {
      if (!document.hidden) {
        setRefreshing(true)
        await Promise.all([
          launcher ? fetchAcpAgents().then(v => { if (active) setAcp(v) }, () => { if (active) setAcp(null) }) : null,
          server ? listConnections(directory).then(v => { if (active) setMcp(v) }, () => { if (active) setMcp(null) }) : null,
        ])
        if (active) setRefreshing(false)
      }
      if (active && (launcher || server)) timer = setTimeout(refresh, 15000)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [directory, launcher, server, revision])

  const agents = launcher ? acp?.agents.filter(agent => agent.installed) : undefined
  const connectors = server ? mcp : null
  const reach = (value: boolean | null) => value === null ? "unknown" : value ? "online" : "offline"
  const proxy = network.state?.proxy
  const listening = proxy?.listening && typeof proxy.port === "number" && Number.isInteger(proxy.port) && proxy.port > 0 && proxy.port <= 65535
  const proxyText = proxy ? listening ? w("Listening", "Принимает подключения") : proxy.enabled ? w("Enabled, not listening", "Включён, но не слушает порт") : w("Off", "Выключен")
    : network.loading ? w("Checking…", "Проверяю…") : t(lang,"mapUnknown")
  async function toggleProxy(enabled: boolean) {
    if (await network.action(api => api.setProxyEnabled(enabled))) setShowProxyReview(false)
  }

  return <section className="network-page network-monitor" aria-labelledby="network-title">
    <header className="network-heading">
      <div><h1 id="network-title">{t(lang, "navNetwork")}</h1>
        <p>{w("See which services are reachable and which connections are only configured.", "Здесь видно, какие службы отвечают, а какие подключения только настроены.")}</p>
      </div>
      <div className="network-actions">
        <button type="button" className="btn btn-ghost btn-sm" disabled={refreshing} onClick={() => {setRevision(n=>n+1); void network.refresh()}}>
          <RefreshCw size={14} aria-hidden />{t(lang, "refresh")}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onServer}><ArrowUpRight size={14} aria-hidden />{t(lang, "navServer")}</button>
      </div>
    </header>
    <div className="network-topology">
      <div className="network-origin">
        <Node lang={lang} label="AgentLink Desktop" state="local" icon={<Monitor size={17} aria-hidden />} />
        {scopeLabel && <p title={scopeLabel}>{w("Current connection:", "Текущее подключение:")} {scopeLabel}</p>}
      </div>
      <div className="network-lanes">
        <section className="network-lane" aria-label={t(lang, "opencodeLabel")}>
          <div className="network-lane-head">
            <Node lang={lang} label={t(lang, "opencodeLabel")} state={reach(server)} icon={<Server size={16} aria-hidden />} />
          </div>
          <div className="network-lane-body">
            <button type="button" className="network-group-title" onClick={() => onConnectors("opencode")}><Plug size={15} aria-hidden />{w("OpenCode MCP", "MCP в OpenCode")} <ArrowUpRight size={13} aria-hidden /></button>
            {connectors?.map(row => <Node key={row.name} lang={lang} label={row.name} icon={<Plug size={14} aria-hidden />}
              state={row.status === "connected" ? "online" : row.status === "disabled" || row.status === "failed" ? row.status : row.status.startsWith("needs_") ? "auth" : "unknown"} />)}
            {!connectors?.length && <p>{t(lang, connectors ? "mcpEmpty" : "mapUnknown")}</p>}
          </div>
        </section>

        <section className="network-lane" aria-label={t(lang,"launcherLabel")}>
          <div className="network-lane-head">
            <Node lang={lang} label={t(lang,"launcherLabel")} state={reach(launcher)} icon={<Network size={16} aria-hidden />} />
          </div>
          <div className="network-lane-body">
            <button type="button" className="network-group-title" onClick={onAgents}><Bot size={15} aria-hidden />{t(lang,"navAcp")} <ArrowUpRight size={13} aria-hidden /></button>
            {agents?.map(agent => <Node key={agent.id} lang={lang} label={agent.name} icon={<Bot size={14} aria-hidden />}
              state={acp?.running.some(run => run.agent === agent.id && !run.exited) ? "running" : "installed"} />)}
            {!agents?.length && <p>{t(lang, agents ? "mapNoAgents" : "mapUnknown")}</p>}
          </div>
        </section>
      </div>

      <section className="network-proxy" aria-label={w("Local MCP proxy", "Локальный MCP-прокси")}>
        <div className="network-row-heading">
          <h2>{w("Local MCP proxy", "Локальный MCP-прокси")}</h2>
          <span className="network-inline-status" data-on={!!listening}><i aria-hidden />{proxyText}</span>
        </div>
        <p>{w("Only this computer can reach this listener. It does not open a LAN port or add tools to OpenCode automatically.", "Прокси доступен только на этом компьютере. Он не открывает порт в сети и не добавляет инструменты в OpenCode автоматически.")}</p>
        <div className="network-actions">
          {listening && <code className="network-address">127.0.0.1:{proxy?.port}</code>}
          <button type="button" className="btn btn-sm" onClick={() => onConnectors("agentlink")}>
            <Plug size={14} aria-hidden />{w("Manage MCP", "Управление MCP")}
          </button>
          {proxy && !proxy.enabled && !showProxyReview && <button type="button" className="btn btn-primary btn-sm" disabled={network.busy}
            onClick={() => setShowProxyReview(true)}>{w("Enable proxy", "Включить прокси")}</button>}
          {proxy?.enabled && <button type="button" className="btn btn-ghost btn-sm" disabled={network.busy}
            onClick={() => void toggleProxy(false)}>{w("Disable proxy", "Выключить прокси")}</button>}
        </div>
        {showProxyReview && !proxy?.enabled && <div className="network-mcp-review">
          <p>{w("Start a local listener for the servers you add to AgentLink?", "Запустить локальный прокси для серверов, добавленных в AgentLink?")}</p>
          <div className="network-actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={network.busy}
              onClick={() => void toggleProxy(true)}>{w("Confirm enable", "Подтвердить включение")}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={network.busy} onClick={() => setShowProxyReview(false)}>{w("Cancel", "Отмена")}</button>
          </div>
        </div>}
        {network.actionError && <p className="network-error" role="alert">{w("AgentLink could not change the proxy. The previous status is shown.", "Не удалось изменить состояние прокси. Показано прежнее состояние.")}</p>}
        {!!network.state?.installed.length && <ul className="network-proxy-list">
          {network.state.installed.map(row => <Node key={row.id} lang={lang} label={row.title} state="installed" icon={<Plug size={14} aria-hidden />} />)}
        </ul>}
      </section>
    </div>
  </section>
}
