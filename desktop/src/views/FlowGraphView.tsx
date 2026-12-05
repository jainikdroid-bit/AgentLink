import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { ArrowDown, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Boxes, CirclePlus, Laptop, Play, Server, Trash2 } from 'lucide-react'
import {
  capabilities, connectorKinds, connectorLabel, connectorCompatibility, edgePath, emptyGraph, linkIssue, loadGraph, nodeName, position, roles, runMark, saveGraph, sanitizeGraph, stage, targets,
  type FlowConnector, type FlowEvent, type FlowGraph, type FlowNode, type VerifyConnector,
} from '../lib/flow-graph'
import './FlowGraphView.css'

export type FlowInputs = Record<string, { agentId: string; prompt: string }>
type Props = {
  run?: (graph: FlowGraph, execution: FlowInputs) => Promise<void>
  agents?: readonly { id: string; name: string }[]
  events?: readonly FlowEvent[]
  verifyConnector?: VerifyConnector
  reviewWorkspace?: string
  syncEnabled?: boolean
}
type DragState = { id: string; pointer: number; pointerX: number; pointerY: number; x: number; y: number }
const unset: readonly FlowEvent[] = []
const connectorDrag = 'application/x-agentlink-connector'
const baselineKey = 'agentlink.flowGraph.pairedBaseline.v1'
function readBaseline() {
  try {
    const saved = localStorage.getItem(baselineKey)
    if (saved) return JSON.stringify(sanitizeGraph(JSON.parse(saved)))
  } catch { /* Treat any nonempty local graph as a draft on failure. */ }
  return JSON.stringify(emptyGraph())
}

export default function FlowGraphView({ run, agents = [], events = unset, verifyConnector, reviewWorkspace, syncEnabled = false }: Props) {
  const ru = document.documentElement.lang === 'ru' || (document.documentElement.lang !== 'en' && navigator.language.startsWith('ru'))
  const t = (en: string, ruText: string) => ru ? ruText : en
  const labels = {
    orchestrator: t('Orchestrator', 'Координатор'), worker: t('Worker', 'Исполнитель'),
    local: t('Local', 'Локально'), remote: t('Remote', 'Удалённо'),
    browser: t('Browser', 'Браузер'), filesystem: t('Files', 'Файлы'),
    terminal: t('Terminal', 'Терминал'), model: t('Model', 'Модель'),
    'computer-use': t('Computer use', 'Управление компьютером'), image: t('Images', 'Изображения'),
    working: t('Running', 'В работе'), finished: t('Completed', 'Готово'), failed: t('Failed', 'Ошибка'),
  }
  const [graph, setGraph] = useState(() => { try { return loadGraph(localStorage) } catch { return emptyGraph() } })
  const [persisted, setPersisted] = useState(true)
  const [baseline, setBaseline] = useState(readBaseline)
  const draftDirty = JSON.stringify(graph) !== baseline
  const autoPull = useRef<() => void>(() => {})
  const inFlight = useRef(false)
  const editor = useRef({ draftDirty, running: false, review: false, syncEnabled })
  const [shared, setShared] = useState<{ revision: number; graph: FlowGraph }>()
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncStatus, setSyncStatus] = useState('')
  const [conflict, setConflict] = useState(false)
  const [selected, select] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [issue, setIssue] = useState('')
  const [connectorKind, setConnectorKind] = useState<FlowConnector['kind']>('ssh')
  const [connectorName, setConnectorName] = useState('')
  const [running, setRunning] = useState(false)
  const [review, setReview] = useState(false)
  const [execution, setExecution] = useState<FlowInputs>({})
  const drag = useRef<DragState | null>(null)
  useEffect(() => { try { setPersisted(saveGraph(localStorage, graph)) } catch { setPersisted(false) } }, [graph])
  const active = graph.nodes.find(n => n.id === selected)
  const mark = runMark(events)
  const ids = useId()
  const keyboardHelp = ids + '-keyboard'
  const arrowId = ids + '-arrow'
  const transferred = t('Handoff sent', 'Передача отправлена')
  const last = events.at(-1)
  const movement = [
    { icon: ArrowLeft, key: 'ArrowLeft', x: -12, y: 0, label: t('Move left', 'Сдвинуть влево') },
    { icon: ArrowRight, key: 'ArrowRight', x: 12, y: 0, label: t('Move right', 'Сдвинуть вправо') },
    { icon: ArrowUp, key: 'ArrowUp', x: 0, y: -12, label: t('Move up', 'Сдвинуть вверх') },
    { icon: ArrowDown, key: 'ArrowDown', x: 0, y: 12, label: t('Move down', 'Сдвинуть вниз') },
  ]
  const executable = graph.nodes.length > 0 && graph.nodes.every(n => n.target === "local" && agents.some(a => a.id === execution[n.id]?.agentId) && execution[n.id]?.prompt.trim())
  const unsupportedTools = graph.nodes.some(n => n.capabilities.some(c => c !== 'model'))
  const requested = graph.nodes.some(n => n.connectorIds.length > 0)
  const requestedStatus = (c: FlowConnector, n: FlowNode) => {
    const status = connectorCompatibility(c, n, verifyConnector)
    if (status === 'unsupported') return t('Unsupported · no access', 'Несовместимо · доступа нет')
    if (status === 'unverified') return t('Unverified request · no access', 'Запрос не проверен · доступа нет')
    return t('Compatible request · no access', 'Совместимый запрос · доступа нет')
  }
  const notConfigured = t('Not configured', 'Не настроен')
  const connectorType = (kind: FlowConnector['kind']) => ({
    ssh: 'SSH', browser: labels.browser, folder: t('Local folder', 'Локальная папка'), github: 'GitHub',
    cloud: t('Cloud', 'Облако'), mcp: t('MCP tool', 'Инструмент MCP'),
    'computer-use': labels['computer-use'], image: labels.image,
  }[kind])
  function toggleConnector(c: FlowConnector, n: FlowNode, attach: boolean) {
    if (!attach) {
      setIssue(''); update(n.id, { connectorIds: n.connectorIds.filter(id => id !== c.id) })
      return
    }
    const compatibility = connectorCompatibility(c, n, verifyConnector)
    if (n.connectorIds.includes(c.id) || running) return
    if (compatibility === 'unsupported') {
      setIssue(t('This connector is incompatible with the selected profile. No link was created.', 'Это подключение несовместимо с выбранным профилем. Связь не создана.'))
      return
    }
    if (compatibility === 'unverified' && !window.confirm(t(
      'Compatibility is unverified. Save a draft request only? This does not grant access and will block running this graph.',
      'Совместимость не подтверждена. Сохранить только черновой запрос? Он не выдаст доступ, а запуск схемы будет отключён.',
    ))) return
    setIssue(''); update(n.id, { connectorIds: [...n.connectorIds, c.id] })
  }
  function addConnector() {
    const label = connectorLabel(connectorName)
    if (!label || graph.connectors.length >= 24) return
    const id = crypto.randomUUID()
    setGraph(g => ({ ...g, connectors: [...g.connectors, { id, kind: connectorKind, label }] }))
    setConnectorName('')
  }
  const names = new Map(graph.nodes.map(n => [n.id, n.name]))
  editor.current = { draftDirty, running, review, syncEnabled }
  autoPull.current = () => {
    const state = editor.current
    if (!document.hidden && document.hasFocus() && !state.draftDirty && !state.running && !state.review) void syncGraph('GET', true)
  }
  useEffect(() => {
    if (!syncEnabled) return
    const refresh = () => autoPull.current()
    // Mounted and visible only; no model invocation and never publishes automatically.
    refresh()
    const timer = window.setInterval(refresh, 15000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [syncEnabled])
  function markPaired(value: FlowGraph) {
    const fingerprint = JSON.stringify(sanitizeGraph(value))
    setBaseline(fingerprint)
    try { localStorage.setItem(baselineKey, fingerprint) } catch { /* In-memory baseline still applies. */ }
  }
  function applyShared(value: FlowGraph) {
    if (JSON.stringify(value) !== JSON.stringify(graph)) {
      setGraph(value); select(''); setFrom(''); setTo(''); setExecution({})
    }
    markPaired(value)
  }
  async function syncGraph(method: 'GET' | 'PUT', automatic = false) {
    if (!syncEnabled || !window.agentLink || inFlight.current || running || (method === 'PUT' && (!shared || conflict))) return
    inFlight.current = true
    setSyncBusy(true); if (!automatic) setSyncStatus('')
    try {
      const result = await window.agentLink.api<{ revision: number; graph: FlowGraph }>({
        target: 'launcher', path: '/workflow/graph', method,
        ...(method === 'PUT' && shared ? { body: { revision: shared.revision, graph: sanitizeGraph(graph) } } : {}),
      })
      if (!editor.current.syncEnabled) return
      const data = result.data
      if (result.status === 409) {
        setConflict(true)
        setSyncStatus(t('The shared graph changed elsewhere. Load its new revision before publishing. Your local draft is intact.', 'Общая схема изменилась в другом месте. Получи новую версию перед публикацией. Локальный черновик сохранён.'))
        return
      }
      if (!result.ok || !data || !Number.isSafeInteger(data.revision)) throw new Error()
      const current = { revision: data.revision, graph: sanitizeGraph(data.graph) }
      setShared(current); setConflict(false)
      if (method === 'PUT') {
        markPaired(current.graph)
        setSyncStatus(t('Published to the paired devices.', 'Схема опубликована для подключённых устройств.'))
      } else if (!editor.current.draftDirty && !editor.current.running && !editor.current.review) {
        applyShared(current.graph)
        if (!automatic || JSON.stringify(current.graph) !== JSON.stringify(graph)) {
          setSyncStatus(t('Shared graph up to date.', 'Общая схема обновлена.'))
        }
      } else if ((!shared || shared.revision !== current.revision) || !automatic) {
        setSyncStatus(t('Shared revision received. Your local draft is intact; apply the shared version or publish your draft deliberately.', 'Общая версия получена. Локальный черновик сохранён. Можно применить общую версию или явно опубликовать черновик.'))
      }
    } catch { if (!automatic) setSyncStatus(t('The paired launcher did not return a workflow graph.', 'Подключённый Launcher не вернул схему.')) }
    finally { inFlight.current = false; setSyncBusy(false) }
  }
  function update(id: string, change: Partial<FlowNode>) {
    setGraph(g => ({ ...g, nodes: g.nodes.map(n => n.id === id ? { ...n, ...change } : n) }))
  }
  function addNode() {
    const id = crypto.randomUUID(), count = graph.nodes.length
    setGraph(g => ({ ...g, nodes: [...g.nodes, {
      id, name: count ? t('Worker', 'Исполнитель') + ' ' + count : t('Orchestrator', 'Координатор'),
      profile: '', role: count ? 'worker' : 'orchestrator', target: 'local', capabilities: [], connectorIds: [],
      ...position(24 + (count % 4) * 205, 24 + Math.floor(count / 4) * 105),
    }] }))
    select(id)
  }
  function addLink() {
    const rejected = linkIssue(graph, from, to)
    if (rejected) {
      setIssue({
        missing: t('Choose two existing agents.', 'Выбери двух агентов.'),
        self: t('An agent cannot link to itself.', 'Нельзя связать агента с самим собой.'),
        duplicate: t('This link already exists.', 'Такая связь уже есть.'),
        cycle: t('This link would create a loop.', 'Эта связь замкнёт цепочку.'),
      }[rejected])
      return
    }
    setIssue('')
    setGraph(g => ({ ...g, edges: [...g.edges, { id: crypto.randomUUID(), from, to }] }))
  }
  function pointerStart(e: PointerEvent<HTMLButtonElement>, n: FlowNode) {
    if (e.button !== 0 || running) return
    drag.current = { id: n.id, pointer: e.pointerId, pointerX: e.clientX, pointerY: e.clientY, x: n.x, y: n.y }
    e.currentTarget.setPointerCapture(e.pointerId)
    select(n.id)
  }
  function pointerMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (running || !d || d.pointer !== e.pointerId) return
    update(d.id, position(d.x + e.clientX - d.pointerX, d.y + e.clientY - d.pointerY))
  }
  const clearPointer = () => { drag.current = null }
  return <section className="flow-editor" aria-label={t('Agent flow editor', 'Схема агентов')}>
    <header className="flow-heading">
      <div className="flow-heading-copy"><span><Boxes size={16} aria-hidden />{t('Control room', 'Центр управления')}</span>
        <h2>{t('Agent flow', 'Схема агентов')}</h2>
        <p>{t('Assign roles, declare connector capabilities, and define the order of handoffs.', 'Назначай роли, указывай нужные инструменты и выстраивай порядок передачи задач.')}</p>
      </div>
      <div className="flow-actions">
        <button type="button" disabled={running || graph.nodes.length >= 32} onClick={addNode}><CirclePlus size={16} />{t('Add agent', 'Добавить агента')}</button>
        {run && <button className="flow-primary" type="button" disabled={running || !executable || requested || unsupportedTools} onClick={() => setReview(true)}><Play size={16} />{t('Review run', 'Проверить запуск')}</button>}
      </div>
    </header>
    {syncEnabled && <div className="flow-sync">
      <span>{shared ? t('Shared revision', 'Общая версия') + ': ' + shared.revision : t('Local draft · shared revision not loaded', 'Локальный черновик · общая версия не загружена')}</span>
      <button type="button" disabled={syncBusy || running} title={t('Refresh shared version without overwriting unsaved edits.', 'Проверить общую версию без замены несохранённых правок.')} onClick={() => void syncGraph('GET')}>{t('Get shared', 'Получить общую')}</button>
      {shared && <>
        <button type="button" disabled={syncBusy || running || conflict} title={t('Replace the local draft with the shared revision.', 'Заменить черновик общей версией.')} onClick={() => {
          if (!window.confirm(t('Replace the local draft with this shared revision?', 'Заменить локальный черновик этой общей версией?'))) return
          applyShared(shared.graph)
          setSyncStatus(t('Shared graph applied.', 'Общая схема применена.'))
        }}>{t('Apply shared', 'Применить общую')}</button>
        <button type="button" disabled={syncBusy || running || conflict} title={t('Publish metadata without task text or credentials.', 'Опубликовать только схему, без задач и данных доступа.')} onClick={() => {
          if (window.confirm(t('Publish this local draft as the new shared revision?', 'Опубликовать локальный черновик как новую общую версию?'))) void syncGraph('PUT')
        }}>{t('Publish draft', 'Опубликовать черновик')}</button>
      </>}
      {draftDirty && <span>{t('Unpublished local edits', 'Есть неопубликованные правки')}</span>}
      {!!syncStatus && <p role="status">{syncStatus}</p>}
    </div>}
    {review && run && <section className="flow-review" aria-label={t('Review run', 'Проверка запуска')}>
      <strong>{t('Run on this computer?', 'Запустить на этом компьютере?')}</strong>
      <p>{t('These agents will use the current desktop account permissions. The flow does not isolate agents or grant connector access.', 'Агенты будут работать с правами текущего пользователя ПК. Схема не изолирует агентов и не выдаёт доступ к подключениям.')}</p>
      {reviewWorkspace && <p>{t('Workspace:', 'Папка проекта:')} <code>{reviewWorkspace}</code></p>}
      <ul>{graph.nodes.map(n => <li key={n.id}>{n.name}{n.profile && ' · ' + n.profile}: {agents.find(a => a.id === execution[n.id]?.agentId)?.name ?? '—'}</li>)}</ul>
      <div className="flow-actions"><button type="button" onClick={() => setReview(false)}>{t('Cancel', 'Отмена')}</button>
      <button className="flow-primary" disabled={running || !executable || requested || unsupportedTools} type="button" onClick={async () => {
          setReview(false)
          setIssue(''); setRunning(true)
          try { await run(graph, execution) } catch { setIssue(t('The run did not complete. Check the execution log.', 'Запуск не завершился. Проверь журнал выполнения.')) }
          finally { setRunning(false) }
        }}><Play size={16} />{t('Confirm and run', 'Подтвердить и запустить')}</button>
      </div>
    </section>}
    {graph.connectors.length > 0 && <div className="flow-bindings" aria-label={t('Connector links', 'Связи подключений')}>
      {graph.connectors.map(c => {
        const attached = graph.nodes.filter(n => n.connectorIds.includes(c.id))
        return <div key={c.id}><strong draggable={!running} tabIndex={0} title={t('Drag this connector onto an agent, or use its checkbox in the inspector.', 'Перетащи подключение к агенту или отметь его в панели.')} onDragStart={event => {
          event.dataTransfer.setData(connectorDrag, c.id)
          event.dataTransfer.effectAllowed = 'link'
        }}>{connectorType(c.kind)} · {c.label}</strong>{attached.length > 0 && <span aria-hidden> ⇢ </span>}
          {attached.map(n => <span key={n.id}>{n.name}{n.profile && ' · ' + n.profile} <small>{requestedStatus(c, n)}</small></span>)}{!attached.length && <small>{notConfigured}</small>}</div>
      })}
    </div>}
    <div className="flow-legend">
      <span>{t('Arrow: planned handoff', 'Стрелка: запланированная передача')}</span>
      <span className="flow-legend-sent">{t('Highlighted line: handoff sent in the last run', 'Выделенная линия: передача отправлена в последнем запуске')}</span>
      <span id={keyboardHelp}>{t('Tab to an agent, Enter to select, Shift + arrow to move.', 'Tab — перейти к агенту, Enter — выбрать, Shift + стрелка — переместить.')}</span>
    </div>
    <div className="flow-sr-only" role="status" aria-atomic="true">
      {last?.nodeId && mark.nodes.has(last.nodeId) ? `${names.get(last.nodeId) ?? ''}: ${labels[mark.nodes.get(last.nodeId)!]}` : last?.edgeId && mark.edges.has(last.edgeId) ? transferred : ''}
    </div>
    <div className="flow-layout">
      <div className="flow-scroll" role="region" aria-label={t('Scrollable canvas', 'Область схемы')}>
        <div className="flow-stage" style={{ width: stage.width, height: stage.height }}>
          {!graph.nodes.length && <div className="flow-empty"><Boxes size={27} aria-hidden /><strong>{t('No agents yet', 'Агентов пока нет')}</strong><span>{t('Add an agent to start the flow.', 'Добавь первого агента, чтобы собрать схему.')}</span></div>}
          <svg width={stage.width} height={stage.height} aria-hidden>
            <defs><marker id={arrowId} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L6,3 L0,6" fill="none" stroke="context-stroke" /></marker></defs>
            {graph.edges.map(e => {
              const a = graph.nodes.find(n => n.id === e.from), b = graph.nodes.find(n => n.id === e.to)
              if (!a || !b) return null
              const path = edgePath(a, b)
              const key = mark.edges.get(e.id)
              const emphasize = selected === e.from || selected === e.to
              return <g key={e.id}>
                <path d={path} className={'flow-link' + (key ? ' flow-link-sent' : '') + (emphasize ? ' flow-link-selected' : '')} markerEnd={`url(#${arrowId})`} />
                {key && <path key={key} d={path} className="flow-transfer" />}
              </g>
            })}
          </svg>
          {graph.nodes.map(n => {
            const status = mark.nodes.get(n.id)
            const roleText = labels[n.role]
            const heading = [n.name, n.profile, roleText, labels[n.target], status && labels[status]].filter(Boolean).join(', ')
            return <button type="button" key={n.id} className={'flow-node flow-role-' + n.role + (selected === n.id ? ' flow-selected' : '') + (status ? ' flow-state-' + status : '')}
              style={{ left: n.x, top: n.y, width: stage.nodeWidth, height: stage.nodeHeight }}
              aria-label={heading} aria-describedby={keyboardHelp}
              aria-pressed={selected === n.id} aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown"
              onClick={() => select(n.id)}
              onDragOver={event => {
                if (!running && event.dataTransfer.types.includes(connectorDrag)) {
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'link'
                }
              }}
              onDrop={event => {
                const c = graph.connectors.find(item => item.id === event.dataTransfer.getData(connectorDrag))
                if (running || !c) return
                event.preventDefault()
                select(n.id)
                toggleConnector(c, n, true)
              }}
              onPointerDown={e => pointerStart(e, n)} onPointerMove={pointerMove}
              onPointerUp={clearPointer} onLostPointerCapture={clearPointer} onPointerCancel={clearPointer}
              onKeyDown={e => {
                if (running || !e.shiftKey) return
                const delta = movement.find(move => move.key === e.key)
                if (delta) { e.preventDefault(); update(n.id, position(n.x + delta.x, n.y + delta.y)) }
              }}>
              <span className="flow-node-type">{n.target === 'local' ? <Laptop size={13} /> : <Server size={13} />}{roleText}</span>
              <strong title={n.name + (n.profile ? ' · ' + n.profile : '')}>{n.name}</strong>
              <span className="flow-node-type">{labels[n.target]}{status && <span className={'flow-node-status ' + status}>{labels[status]}</span>}</span>
              {(n.capabilities.length > 0 || n.connectorIds.length > 0) && <span className="flow-node-badges" title={[...n.capabilities.map(c => labels[c]), ...graph.connectors.filter(c => n.connectorIds.includes(c.id)).map(c => connectorType(c.kind) + ': ' + c.label + ' (' + requestedStatus(c, n) + ')')].join(', ')}>{[...n.capabilities.map(c => labels[c]), ...graph.connectors.filter(c => n.connectorIds.includes(c.id)).map(c => connectorType(c.kind) + ': ' + c.label)].join(' · ')}</span>}
            </button>
          })}
        </div>
      </div>
      <aside className="flow-inspector">
        <fieldset disabled={running}>
          <legend>{t('Selected agent', 'Выбранный агент')}</legend>
          {active ? <>
            <label>{t('Display name', 'Название')}<input maxLength={60} value={active.name} onChange={e => update(active.id, { name: e.target.value })} onBlur={() => {
              const clean = nodeName(active.name)
              if (!clean && active.name.trim()) setIssue(t('Use a display name only; no paths, logins or credentials.', 'Укажи только название, без путей, логинов и данных доступа.'))
              update(active.id, { name: clean || t('Agent', 'Агент') })
            }} /></label>
            <label>{t('Profile label (not a login)', 'Метка профиля (не логин)')}<input maxLength={40} value={active.profile} placeholder={t('Example: lab profile', 'Например: тестовый профиль')} onChange={e => update(active.id, { profile: e.target.value })} onBlur={() => update(active.id, { profile: connectorLabel(active.profile) })} /></label>
            <div className="flow-form-pair">
              <label>{t('Role', 'Роль')}<select value={active.role} onChange={e => update(active.id, { role: e.target.value as FlowNode['role'] })}>{roles.map(r => <option key={r} value={r}>{labels[r]}</option>)}</select></label>
              <label>{t('Where', 'Где')}<select value={active.target} onChange={e => update(active.id, { target: e.target.value as FlowNode['target'] })}>{targets.map(v => <option key={v} value={v}>{labels[v]}</option>)}</select></label>
            </div>
            {run && <>
              <label>{t('Installed agent', 'Установленный агент')}<select value={execution[active.id]?.agentId ?? ''} disabled={active.target !== 'local'} onChange={e => setExecution(all => ({ ...all, [active.id]: { agentId: e.target.value, prompt: all[active.id]?.prompt ?? '' } }))}><option value="">…</option>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
              <label>{t('Task for this run', 'Задача для этого запуска')}<textarea rows={3} maxLength={4000} value={execution[active.id]?.prompt ?? ''} disabled={active.target !== 'local'} onChange={e => setExecution(all => ({ ...all, [active.id]: { agentId: all[active.id]?.agentId ?? '', prompt: e.target.value } }))} /></label>
              <span className="flow-hint">{t('Execution inputs are not saved. Local agents run with current desktop account permissions.', 'Данные запуска не сохраняются. Локальные агенты работают с правами текущего пользователя ПК.')}</span>
            </>}
            <div className="flow-nudge" role="group" aria-label={t('Move selected agent', 'Переместить выбранного агента')}>
              {movement.map(({ icon: Icon, key, x, y, label }) => <button key={key} type="button" aria-label={label} title={label} onClick={() => update(active.id, position(active.x + x, active.y + y))}><Icon size={15} aria-hidden /></button>)}
            </div>
            <span className="flow-hint">{t('Capability labels do not grant access.', 'Метки инструментов не выдают доступ.')}</span>
            <div className="flow-capabilities">{capabilities.map(c => <label key={c}><input type="checkbox" checked={active.capabilities.includes(c)} onChange={e => update(active.id, { capabilities: e.target.checked ? [...active.capabilities, c] : active.capabilities.filter(v => v !== c) })} />{labels[c]}</label>)}</div>
            <button type="button" onClick={() => {
              setGraph(g => ({ ...g, nodes: g.nodes.filter(n => n.id !== active.id), edges: g.edges.filter(e => e.to !== active.id && e.from !== active.id) }))
              select(''); if (from === active.id) setFrom(''); if (to === active.id) setTo('')
            }}><Trash2 size={14} />{t('Remove agent', 'Удалить агента')}</button>
          </> : <p>{t('Select a node to edit it. Drag or use Shift + arrow keys to move it.', 'Выбери узел для редактирования. Перемещай мышью или Shift + стрелками.')}</p>}
        </fieldset>
        <fieldset disabled={running}>
          <legend>{t('Handoffs', 'Передача задач')}</legend>
          <div className="flow-form-pair">
            <label>{t('From', 'От кого')}<select value={from} onChange={e => { setFrom(e.target.value); setIssue('') }}><option value="">…</option>{graph.nodes.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
            <label>{t('To', 'Кому')}<select value={to} onChange={e => { setTo(e.target.value); setIssue('') }}><option value="">…</option>{graph.nodes.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
          </div>
          <button type="button" disabled={!from || !to || graph.edges.length >= 120} onClick={addLink}><ArrowDownRight size={15} />{t('Add link', 'Добавить связь')}</button>
          <ul>{graph.edges.map(e => <li key={e.id}><ArrowUpRight size={14} aria-hidden /><span>{names.get(e.from)} → {names.get(e.to)}{mark.edges.has(e.id) && <small className="flow-handoff-sent">{transferred}</small>}</span>
            <button type="button" aria-label={t('Remove link', 'Удалить связь') + ': ' + names.get(e.from) + ' → ' + names.get(e.to)} onClick={() => setGraph(g => ({ ...g, edges: g.edges.filter(a => a.id !== e.id) }))}><Trash2 size={14} /></button></li>)}</ul>
        </fieldset>
        <fieldset disabled={running}>
          <legend>{t('Connectors', 'Подключения')}</legend>
          <p>{t('Names only. No keys, URLs, credentials or commands. Graph links do not grant or enforce access.', 'Только названия. Без ключей, адресов, паролей и команд. Связи на схеме не выдают и не ограничивают доступ.')}</p>
          <div className="flow-form-pair">
            <label>{t('Type', 'Тип')}<select value={connectorKind} onChange={e => setConnectorKind(e.target.value as FlowConnector['kind'])}>{connectorKinds.map(k => <option key={k} value={k}>{connectorType(k)}</option>)}</select></label>
            <label>{t('Alias', 'Псевдоним')}<input maxLength={40} value={connectorName} onChange={e => setConnectorName(e.target.value)} placeholder={t('Example: test-lab', 'Например: test-lab')} /></label>
          </div>
          <button type="button" disabled={!connectorLabel(connectorName) || graph.connectors.length >= 24} onClick={addConnector}><CirclePlus size={14} />{t('Add connector', 'Добавить подключение')}</button>
          <ul className="flow-connectors">{graph.connectors.map(c => {
            const attached = graph.nodes.filter(n => n.connectorIds.includes(c.id))
            return <li key={c.id}>
                            <div><strong>{connectorType(c.kind)} · {c.label}</strong><small>{attached.length ? t("Draft request(s) · no access", "Черновые запросы · доступа нет") : notConfigured}</small>
                {active && <small>{({
                  compatible: t('Compatible with this profile (access not granted)', 'Совместимо с профилем (доступ не выдан)'),
                  unverified: t('Compatibility not verified', 'Совместимость не подтверждена'),
                  unsupported: t('Not supported by this profile', 'Не поддерживается профилем'),
                })[connectorCompatibility(c, active, verifyConnector)]}</small>}
                {attached.length > 0 && <small>{attached.map(n => n.name).join(' → ')}</small>}
                {active && <label className="flow-attach"><input type="checkbox" checked={active.connectorIds.includes(c.id)} title={t('Request a connection; compatibility is checked first.', 'При запросе связи сначала проверяется совместимость.')} onChange={e => toggleConnector(c, active, e.target.checked)} />{t('Request for', 'Запросить для')}: {active.name}</label>}
              </div>
              <button type="button" aria-label={t('Remove connector', 'Удалить подключение') + ': ' + c.label} onClick={() => setGraph(g => ({
                ...g, connectors: g.connectors.filter(x => x.id !== c.id),
                nodes: g.nodes.map(n => ({ ...n, connectorIds: n.connectorIds.filter(id => id !== c.id) })),
              }))}><Trash2 size={14} /></button>
            </li>
          })}</ul>
          {requested && <p className="flow-issue">{t('Remove connector requests before running. Connector access is not supported.', 'Для запуска сними запросы на подключения: такой доступ пока не поддерживается.')}</p>}
        </fieldset>
        {(issue || !persisted) && <p className="flow-issue" role="status">{issue || t('This graph could not be saved.', 'Не удалось сохранить схему.')}</p>}
        {run && unsupportedTools && <p className="flow-issue">{t('This runner does not grant tool permissions. Remove non-model capability requests before running.', 'Этот запуск не выдаёт права на инструменты. Перед запуском сними запросы на инструменты, кроме модели.')}</p>}
        {run && !executable && <p className="flow-hint">{t('Choose an installed local agent and enter a task for every node to run the flow.', 'Для запуска выбери установленного локального агента и введи задачу для каждого узла.')}</p>}
        {!run && <p className="flow-hint">{t('Editor only. No execution backend is connected here.', 'Только редактор. Выполнение здесь не подключено.')}</p>}
      </aside>
    </div>
  </section>
}
