import { useEffect, useRef, useState } from "react"
import { FolderOpen, RefreshCw, Square } from "lucide-react"
import type { Lang } from "../i18n"
import { executeFlow, fetchFlowAgents, flowLimits } from "../lib/flow-execution"
import type { FlowEvent, FlowGraph } from "../lib/flow-graph"
import FlowGraphView, { type FlowInputs } from "./FlowGraphView"

type Props = {
  lang: Lang
  cwd: string
  launcherReady: boolean
  onPickWorkspace: () => void
}

export function PcWorkflowView({ lang, cwd, launcherReady, onPickWorkspace }: Props) {
  const ru = lang === "ru"
  const w = (en: string, ruText: string) => ru ? ruText : en
  const [agents, setAgents] = useState<Awaited<ReturnType<typeof fetchFlowAgents>>>([])
  const [events, setEvents] = useState<FlowEvent[]>([])
  const [status, setStatus] = useState<"idle" | "running" | "done" | "cancelled" | "error">("idle")
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(false)
  const inFlight = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; inFlight.current?.abort() }
  }, [])

  useEffect(() => {
    let active = true
    setAgents([])
    if (!launcherReady) {
      setLoading(false)
      return
    }
    setLoading(true)
    void fetchFlowAgents().then(
      (next) => { if (active) setAgents(next) },
      () => {},
    ).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [launcherReady, refresh])

  const blocked = !launcherReady
    ? w("Start the local AgentLink launcher to run a flow.", "Для выполнения запусти локальный AgentLink Launcher.")
    : !cwd ? w("Choose a local working folder to run a flow.", "Для выполнения выбери локальную рабочую папку.")
    : !agents.length && !loading ? w("No installed ACP agents were detected.", "Не обнаружены установленные ACP-агенты.")
    : null

  async function run(graph: FlowGraph, execution: FlowInputs) {
    if (inFlight.current) throw new Error(w("A flow is already running.", "Схема уже выполняется."))
    if (blocked) throw new Error(blocked)
    if (graph.nodes.some((node) => node.target !== "local" || node.connectorIds.length > 0 || node.capabilities.some((item) => item !== "model"))) {
      throw new Error(w(
        "This runner supports local model tasks only. Remove remote targets and unsupported connector or tool assignments before running.",
        "Сейчас можно выполнять только локальные задачи для моделей. Убери удалённый запуск, подключения и другие инструменты перед выполнением.",
      ))
    }
    if (!graph.nodes.length || graph.nodes.length > flowLimits.nodes || graph.edges.length > flowLimits.edges) {
      throw new Error(w("Use 1–8 agents and at most 28 links.", "Добавь от одного до восьми агентов и не больше 28 связей."))
    }
    const ids = new Set(agents.map((agent) => agent.id))
    const nodes = graph.nodes.map((node) => {
      const input = execution[node.id]
      if (!input || !ids.has(input.agentId) || !input.prompt.trim() || input.prompt.length > flowLimits.prompt) {
        throw new Error(w("Choose an installed agent and enter a task for every node.", "Выбери установленного агента и опиши задачу для каждого узла."))
      }
      return { id: node.id, target: node.target, agentId: input.agentId, prompt: input.prompt }
    })
    const controller = new AbortController()
    inFlight.current = controller
    setEvents([])
    setStatus("running")
    try {
      await executeFlow({ nodes, edges: graph.edges }, cwd, {
        confirmed: true,
        signal: controller.signal,
        onEvent: ({ runId, kind, nodeId, edgeId }) => {
          if (mounted.current) setEvents((prev) => [...prev, { runId, kind, nodeId, edgeId }])
        },
      })
      if (mounted.current) setStatus("done")
    } catch {
      if (!mounted.current) return
      if (controller.signal.aborted) {
        setStatus("cancelled")
      } else {
        setStatus("error")
        throw new Error(w(
          "The flow stopped. Check the marked node, the local launcher and the agent's login and permissions in ACP Chat.",
          "Выполнение остановилось. Проверь отмеченный узел, локальный запуск и вход и разрешения агента в «ACP-агентах».",
        ))
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = null
    }
  }

  return (
    <section className="pc-workflow">
      <header className="pc-clients-header">
        <div>
          <div className="pc-clients-overline">{w("LOCAL EXECUTION", "ЛОКАЛЬНОЕ ВЫПОЛНЕНИЕ")}</div>
          <h1>{w("Agent workflow", "Схема работы агентов")}</h1>
          <p>{w(
            "Agents run under the same Windows account as the local launcher. This does not isolate files or credentials or switch cloud accounts.",
            "Агенты запускаются от той же учётной записи Windows, что и локальный Launcher. Изоляции файлов и ключей нет, облачные учётные записи не переключаются.",
          )}</p>
        </div>
      </header>
      <div className="pc-workflow-toolbar">
        <button type="button" className="btn btn-ghost" onClick={onPickWorkspace} title={cwd ? w("Change working folder: ", "Изменить рабочую папку: ") + cwd : w("Choose a local working folder", "Выбрать локальную рабочую папку")} disabled={status === "running"}>
          <FolderOpen size={15} /> <span>{cwd || w("Choose working folder", "Выбрать рабочую папку")}</span>
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setRefresh((i) => i + 1)} title={w("Detect installed ACP agents again", "Проверить установленных ACP-агентов ещё раз")} disabled={!launcherReady || loading || status === "running"}>
          <RefreshCw size={14} />{w("Refresh agents", "Обновить список агентов")}
        </button>
        {status === "running" && (
          <button type="button" className="btn btn-ghost" onClick={() => inFlight.current?.abort()} title={w("Cancel this flow; other agent sessions are not affected", "Отменить эту схему, не затрагивая другие сеансы агентов")}>
            <Square size={13} />{w("Cancel run", "Остановить выполнение")}
          </button>
        )}
      </div>
      {blocked && <p className="pc-clients-feedback">{blocked}</p>}
      <p className="pc-clients-feedback" role="status">
        {status === "running" ? w("Running. Leaving this view cancels the flow.", "Выполняется. При выходе из раздела выполнение отменится.")
          : status === "done" ? w("Flow finished.", "Схема выполнена.")
          : status === "cancelled" ? w("Flow cancelled.", "Выполнение отменено.")
          : status === "error" ? w("Flow failed.", "Не удалось выполнить схему.") : ""}
      </p>
      <FlowGraphView syncEnabled={launcherReady} reviewWorkspace={cwd} agents={agents} events={events} run={!blocked && !loading ? run : undefined} />
    </section>
  )
}
