import React, { useEffect, useRef, useState } from "react"
import { Activity, Cpu, MemoryStick, Monitor, RefreshCw } from "lucide-react"
import { OfflineModelCatalog } from "../components/OfflineModelCatalog"
import type { Lang } from "../i18n"
import {
  describePcError,
  getPcStartMode,
  pcText,
  readPcHardware,
  readPcModelStatus,
  setPcStartMode,
  writePcIdlePolicy,
  type PcHardware,
  type PcModelStatus,
  type PcStartMode,
} from "../lib/pc-runtime"

interface Props {
  lang: Lang
  launcherOnline: boolean
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n)
const percent = (n: number | null | undefined) => isNumber(n) ? Math.min(100, Math.max(0, n)) : null
const integer = (lang: Lang, n: number) => new Intl.NumberFormat(lang).format(Math.round(n))

function Metric({ lang, title, caption, value }: { lang: Lang; title: string; caption?: string | null; value?: number | null }) {
  const level = percent(value)
  return (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <strong>{title}</strong>
        <span>{level === null ? pcText(lang, "unavailable") : integer(lang, level) + "%"}</span>
      </div>
      {caption && <small style={{ color: "var(--muted)" }}>{caption}</small>}
      {level !== null && <progress aria-label={title} value={level} max={100} style={{ width: "100%", accentColor: "var(--cyan)" }} />}
    </div>
  )
}

function diskStats(lang: Lang, total: number, available: number) {
  if (!isNumber(total) || total <= 0 || !isNumber(available)) return { caption: null, level: null }
  const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 })
  const free = Math.max(0, Math.min(total, available))
  const used = total - free
  const unit = lang === "ru" ? " ГиБ" : " GiB"
  return { caption: format.format(free / 1073741824) + " / " + format.format(total / 1073741824) + unit + (lang === "ru" ? " свободно" : " free"), level: 100 * used / total }
}

export function PcRuntimeView({ lang, launcherOnline, onNotify }: Props) {
  const [refreshing, setRefreshing] = useState(false)
  const refreshHardware = useRef<() => Promise<void>>(async () => {})
  const [hardware, setHardware] = useState<PcHardware | null>(null)
  const [server, setServer] = useState<PcModelStatus | null>(null)
  const [startMode, setStartMode] = useState(getPcStartMode)
  const [minutes, setMinutes] = useState("30")
  const [keep, setKeep] = useState(false)
  const [saving, setSaving] = useState(false)
  const pendingEdit = useRef(false)
  const requestId = useRef(0)
  const w = (key: Parameters<typeof pcText>[1]) => pcText(lang, key)

  useEffect(() => {
    if (!launcherOnline) {
      refreshHardware.current = async () => {}
      setRefreshing(false)
      setHardware(null)
      setServer(null)
      return
    }
    let disposed = false
    let busy = false
    const refresh = async () => {
      if (busy || document.hidden) return
      busy = true
      setRefreshing(true)
      const version = requestId.current
      const [metrics, state] = await Promise.allSettled([readPcHardware(), readPcModelStatus()])
      busy = false
      if (disposed) return
      setRefreshing(false)
      setHardware(metrics.status === "fulfilled" ? metrics.value : null)
      if (version === requestId.current) setServer(state.status === "fulfilled" ? state.value : null)
    }
    refreshHardware.current = refresh
    void refresh()
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener("visibilitychange", onVisible)
    const timer = window.setInterval(() => void refresh(), 3500)
    return () => {
      disposed = true
      document.removeEventListener("visibilitychange", onVisible)
      window.clearInterval(timer)
    }
  }, [launcherOnline])

  useEffect(() => {
    if (pendingEdit.current || server?.idleMinutes === undefined) return
    setKeep(server.idleMinutes === null)
    if (server.idleMinutes !== null) setMinutes(String(server.idleMinutes))
  }, [server?.idleMinutes])

  const save = async () => {
    const value = keep ? null : Number(minutes.trim())
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 1440)) {
      onNotify(w("idleInvalid"), "error")
      return
    }
    setSaving(true)
    requestId.current++
    try {
      const updated = await writePcIdlePolicy(value)
      requestId.current++
      setServer((old) => old ? { ...old, ...updated } : old)
      pendingEdit.current = false
      onNotify(w("saved"), "success")
    } catch (error) {
      onNotify(describePcError(lang, error), "error")
    } finally { setSaving(false) }
  }

  const ram = hardware?.memory ? diskStats(lang, hardware.memory.totalBytes, hardware.memory.availableBytes) : null
  const disk = hardware?.storage ? diskStats(lang, hardware.storage.totalBytes, hardware.storage.availableBytes) : null
  const sampleTime = isNumber(hardware?.at) && hardware.at > 0 && hardware.at <= 8.64e15
    ? new Intl.DateTimeFormat(lang, { timeStyle: "medium" }).format(hardware.at) : null
  const effective = server?.activeIdleMinutes
  const stateLabel = (state: string) => {
    switch (state) {
      case "loaded": return w("modelLoaded")
      case "unloaded": return w("modelUnloaded")
      case "loading": return w("modelLoading")
      case "sleeping": return w("modelSleeping")
      default: return w("statusUnknown")
    }
  }

  return (
    <section className="scroll-area" style={{ minHeight: 0, overflowY: "auto", padding: 18 }} aria-label={w("title")}>
      <div style={{ display: "grid", gap: 14, maxWidth: 1080, margin: "0 auto" }}>
        <header className="view-toolbar pc-runtime-toolbar">
          <div className="card-title-left"><Activity size={19} /><strong>{w("title")}</strong></div>
          <small style={{ color: "var(--muted)" }}>{w("subtitle")}</small>
          <button type="button" className="btn btn-sm" onClick={() => {
            const catalog = document.getElementById("offline-model-catalog")
            catalog?.focus({ preventScroll: true })
            catalog?.scrollIntoView({ block: "start" })
          }}>{lang === "ru" ? "Каталог офлайн-моделей" : "Offline model catalog"}</button>
        </header>
        <div className="card" style={{ display: "grid", gap: 14 }}>
          <div className="card-title">
            <span className="card-title-left"><Cpu size={16} />{lang === "ru" ? "Ресурсы компьютера" : "Host resources"}</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!launcherOnline || refreshing}
              title={lang === "ru" ? "Обновить показатели нагрузки и состояние сервера" : "Refresh the hardware sample and runtime status"}
              onClick={() => void refreshHardware.current()}>
              <RefreshCw size={14} aria-hidden />{lang === "ru" ? "Обновить" : "Refresh"}
            </button>
          </div>
          {sampleTime && <small style={{ color: "var(--muted)" }}>
            {lang === "ru" ? "Последний замер: " : "Last sample: "}{sampleTime}
          </small>}
          {hardware ? <>
            <Metric lang={lang} title={w("cpu")} caption={hardware.cpu?.model} value={hardware.cpu?.percent} />
            <Metric lang={lang} title={lang === "ru" ? "RAM · занято" : "RAM · used"} caption={ram?.caption} value={ram?.level} />
            <Metric lang={lang} title={lang === "ru" ? "Диск · занято" : "Disk · used"} caption={disk?.caption} value={disk?.level} />
          </> : <small style={{ color: "var(--muted)" }}>{w(launcherOnline ? "loadUnavailable" : "hostOffline")}</small>}
        </div>
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div className="card-title"><span className="card-title-left"><MemoryStick size={16} />{w("gpu")}</span></div>
          {hardware?.gpu?.length ? hardware.gpu.map((gpu, index) => {
            const vram = isNumber(gpu.memoryUsedMiB) && isNumber(gpu.memoryTotalMiB)
              ? integer(lang, gpu.memoryUsedMiB) + " / " + integer(lang, gpu.memoryTotalMiB) + " MiB VRAM" : ""
            const temp = isNumber(gpu.temperatureC) ? integer(lang, gpu.temperatureC) + " °C" : ""
            return <Metric key={gpu.name + "-" + index} lang={lang} title={gpu.name} caption={[vram, temp].filter(Boolean).join(" · ")} value={gpu.percent} />
          }) : <small style={{ color: "var(--muted)" }}>
            {hardware && launcherOnline
              ? (lang === "ru" ? "Лаунчер не передал данные GPU. Это не означает, что видеокарты нет." : "The launcher did not report GPU metrics. A GPU may still be present.")
              : w("unavailable")}
          </small>}
        </div>
        <div className="card" style={{ display: "grid", gap: 14 }}>
          <div className="card-title"><span className="card-title-left"><Monitor size={16} />{w("runtimeStatus")}</span>
            <span className={"badge " + (server?.available ? "badge-green" : "")}>
              {w(!launcherOnline || !server ? "statusUnknown" : server.starting ? "statusStarting" : server.available ? "statusReady" : "statusStopped")}
            </span>
          </div>
          <small style={{ color: "var(--muted)" }}>
            {!launcherOnline ? w("hostOffline") : !server ? w("statusUnknown") : server.startupConfigured === undefined ? w("updateLauncher") : w(server.startupConfigured ? "configured" : "notConfigured")}
          </small>
          {server?.models?.map((model) => <div key={model.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><span>{model.id}</span><span className="badge">{stateLabel(model.state)}</span></div>)}
          <label style={{ display: "grid", gap: 5 }}>
            <strong>{w("startPolicy")}</strong>
            <select className="input" value={startMode} onChange={(event) => {
              const next = event.target.value as PcStartMode
              if (setPcStartMode(next)) setStartMode(next)
              else onNotify(w("saveFailed"), "error")
            }}>
              <option value="auto">{w("startAuto")}</option>
              <option value="ask">{w("startAsk")}</option>
              <option value="always">{w("startAlways")}</option>
              <option value="manual">{w("startManual")}</option>
            </select>
            <small style={{ color: "var(--muted)" }}>{w("startNote")}</small>
          </label>
          <form onSubmit={(event) => { event.preventDefault(); void save() }} style={{ display: "grid", gap: 8 }}>
            <strong>{w("idleTitle")}</strong>
            <label><input type="checkbox" checked={keep} disabled={saving || server?.idleMinutes === undefined}
              onChange={(event) => { pendingEdit.current = true; setKeep(event.target.checked) }} /> {w("idleKeep")}</label>
            {!keep && <label style={{ display: "grid", gap: 4 }}>
              <span>{w("idleMinutes")}</span>
              <input className="input" type="number" min={1} max={1440} step={1} value={minutes} disabled={saving || server?.idleMinutes === undefined}
                onChange={(event) => { pendingEdit.current = true; setMinutes(event.target.value) }} />
            </label>}
            <button type="submit" className="btn btn-sm" disabled={saving || server?.idleMinutes === undefined}>{w(saving ? "idleSaving" : "idleSave")}</button>
            <small style={{ color: "var(--muted)" }}>{w("idleExplain")} {w("idleNext")}</small>
            {server?.available && <small style={{ color: "var(--muted)" }}>{server.activePolicyKnown
              ? w("idleActive") + ": " + (effective === null ? w("idleKeep") : String(effective) + (lang === "ru" ? " мин" : " min"))
              : w("idleUnknown")}</small>}
          </form>
        </div>
        <OfflineModelCatalog lang={lang} hardware={hardware} onOpenError={() => onNotify(lang === "ru" ? "Не удалось открыть ссылку" : "Could not open link", "error")} />
      </div>
    </section>
  )
}
