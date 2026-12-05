import { useState } from "react"
import { BookOpen, Download, ExternalLink, Library, X } from "lucide-react"
import type { Lang } from "../i18n"
import type { PcHardware } from "../lib/pc-runtime"
import { catalogHardware, estimateFit, modelCategories, offlineModels, type CatalogFit, type FreeHardware, type ModelCategory } from "../lib/offline-model-catalog"
import "./OfflineModelCatalog.css"
import { CivitaiModelCatalog } from "./CivitaiModelCatalog"

export function OfflineModelCatalog({ lang, hardware, onOpenError }: {
  lang: Lang
  hardware: PcHardware | null
  onOpenError: () => void
}) {
  const ru = lang === "ru"
  const w = (en: string, local: string) => ru ? local : en
  const [category, setCategory] = useState<ModelCategory>("chat")
  const [comparison, setComparison] = useState<string[]>([])
  const [manual, setManual] = useState<Partial<Record<keyof FreeHardware, string>>>({})
  const recorded = catalogHardware(hardware)
  const free = { ...recorded }
  for (const key of ["ram", "vram", "disk"] as const) {
    const raw = manual[key]
    if (raw?.trim() && Number.isFinite(Number(raw)) && Number(raw) >= 0) free[key] = Number(raw)
  }
  const filters = {
    chat: w("Chat", "Чат"),
    code: w("Code & agents", "Код и агенты"),
    uncensored: w("Fewer refusals", "Меньше отказов"),
    image: w("ComfyUI image", "ComfyUI: изображения"),
    video: w("ComfyUI video", "ComfyUI: видео"),
  }
  const metricNames: Record<keyof FreeHardware, string> = {
    ram: "RAM",
    vram: "VRAM",
    disk: w("Disk", "Диск"),
  }
  const fits: Record<CatalogFit, string> = {
    estimated: w("Likely fits", "Вероятно подойдёт"),
    tight: w("Little headroom", "Мало запаса"),
    low: w("Below estimate", "Ниже оценки"),
    cpu: w("CPU or partial GPU offload", "CPU или частичная выгрузка на GPU"),
    unknown: w("Not enough data", "Недостаточно данных"),
  }
  const reviewed = comparison.flatMap((id) => offlineModels.find((model) => model.id === id) ?? [])
  const value = (amount: number | null) => amount === null ? w("unknown", "неизвестно") : new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(amount) + w(" GiB", " ГиБ")
  const open = async (url: string) => {
    try {
      if (!(await window.agentLink.openExternal(url)).ok) onOpenError()
    } catch { onOpenError() }
  }

  return (
    <section id="offline-model-catalog" tabIndex={-1} className="offline-model-catalog" aria-label={w("Offline model catalog", "Каталог офлайн-моделей")}>
      <div className="offline-model-heading">
        <span><Library size={15} aria-hidden />{w("MODEL LIBRARY", "БИБЛИОТЕКА МОДЕЛЕЙ")}</span>
        <h2>{w("Choose an offline model", "Выбрать офлайн-модель")}</h2>
        <p>{w(
          "Compare memory, storage, and license before downloading. This is a curated starting list, not a leaderboard or speed benchmark.",
          "Сравни память, место и лицензию до скачивания. Это подборка для старта, не рейтинг и не замер скорости.",
        )}</p>
      </div>
      <dl className="offline-model-hardware">
        {(["ram", "vram", "disk"] as const).map((key) => (
          <div key={key}>
            <dt>{metricNames[key]} {w("available", "свободно")}</dt>
            <dd>{value(free[key])}{manual[key]?.trim() && Number(manual[key]) >= 0 && <small>{w(" · manual", " · вручную")}</small>}</dd>
          </div>
        ))}
      </dl>
      <details className="offline-model-details">
        <summary>{w("Adjust available hardware", "Уточнить доступные ресурсы")}</summary>
        <p>{w(
          "The launcher reports its home drive and supported GPUs. VRAM is for one GPU, not combined. Set the free space for your actual model drive, or fill in missing values. Use GiB and leave fields blank to use telemetry.",
          "Launcher показывает диск домашней папки и поддерживаемые GPU. VRAM не суммируется. Укажи свободное место именно на диске моделей или заполни недостающие числа. Единицы: ГиБ. Пустое поле берёт данные из системы.",
        )}</p>
        <div className="offline-model-overrides">
          {(["ram", "vram", "disk"] as const).map((key) => (
            <label key={key}>{metricNames[key]}
              <input className="input" type="number" inputMode="decimal" min="0" step="any"
                value={manual[key] ?? ""} placeholder={value(recorded[key])}
                onChange={(event) => {
                  const input = event.currentTarget.value
                  setManual((old) => ({ ...old, [key]: input }))
                }} />
            </label>
          ))}
        </div>
      </details>
      <div className="offline-model-filters" role="group" aria-label={w("Model category", "Категория модели")}>
        {modelCategories.map((key) => <button key={key} type="button" className="btn btn-sm" aria-pressed={category === key} onClick={() => setCategory(key)}>{filters[key]}</button>)}
      </div>
      <div className="offline-model-cards">
        {offlineModels.filter((model) => model.category === category).map((model) => {
          const fit = estimateFit(model, free)
          const chosen = comparison.includes(model.id)
          return (
            <article key={model.id} className="offline-model-card">
              <header>
                <div><p>{model.author}</p><h3>{model.name}</h3></div>
                <span className="offline-model-fit" data-fit={fit}>{fits[fit]}</span>
              </header>
              <p>{model.summary[ru ? 1 : 0]}</p>
              <p className="offline-model-format">{model.runtime} · {model.format}</p>
              <dl className="offline-model-budget">
                {(["ram", "vram", "disk"] as const).map((key) => <div key={key}>
                  <dt>{metricNames[key]}{key === "vram" && model.runtime === "llama.cpp" ? "¹" : ""}</dt><dd>{value(model[key])}</dd>
                </div>)}
              </dl>
              <p className="offline-model-caveat">{model.caveat[ru ? 1 : 0]}</p>
              <p className="offline-model-license">{w("License", "Лицензия")}: {model.license}</p>
              <div className="offline-model-buttons">
                <button type="button" className="btn btn-sm" aria-pressed={chosen} disabled={!chosen && comparison.length >= 2}
                  onClick={() => setComparison((old) => old.includes(model.id) ? old.filter((id) => id !== model.id) : old.length >= 2 ? old : [...old, model.id])}
                  aria-label={w("Compare", "Сравнить") + ": " + model.name}>{chosen ? w("In comparison", "В сравнении") : w("Compare", "Сравнить")}</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => void open(model.source)} title={model.source}>
                  <BookOpen size={13} aria-hidden />{w("Source", "Источник")}</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => void open(model.files)} title={model.files}>
                  <Download size={13} aria-hidden />{w("Files", "Файлы")}</button>
                {model.setup && <button type="button" className="btn btn-sm btn-ghost" onClick={() => void open(model.setup!)} title={model.setup}>
                  <ExternalLink size={13} aria-hidden />{w("Workflow", "Workflow")}</button>}
              </div>
            </article>
          )
        })}
      </div>
      <p className="offline-model-note">{w(
        "Budgets above are approximate free resources, not exact file sizes or proof of compatibility. ¹ For GGUF, VRAM is a target for acceleration, not a CPU requirement. Driver, context and image dimensions change requirements.",
        "Цифры выше — ориентир по свободным ресурсам, не размер файла и не гарантия совместимости. ¹ Для GGUF VRAM указана для ускорения; для запуска на CPU она не нужна. Контекст, драйвер и размер изображения влияют на расход.",
      )}</p>
      <p className="offline-model-note">{w(
        "Links open the publisher's page in your browser. This catalog downloads and installs nothing. Text models need a local llama.cpp setup; ComfyUI models need a separately installed ComfyUI and a matching workflow.",
        "Ссылки открывают сайт издателя. Каталог ничего не скачивает и не устанавливает. Для текстовых моделей нужна настроенная среда llama.cpp, а для ComfyUI — отдельная установка и подходящий workflow.",
      )}</p>
      {reviewed.length > 0 && <div className="offline-model-compare">
        <h3>{w("Compare models", "Сравнить модели")}</h3>
        <p>{reviewed.length === 1 ? w("Choose a second model, in any category.", "Выбери вторую модель в любой категории.") : w("Compare one workload at a time; model requirements are not additive.", "Сравнивай по одной задаче: требования моделей не суммируются.")}</p>
        <div className="offline-model-table-wrap">
          <table>
            <thead><tr><th scope="col">{w("Measure", "Параметр")}</th>{reviewed.map((model) => <th scope="col" key={model.id}>{model.name}
              <button type="button" className="btn btn-icon btn-ghost" aria-label={w("Remove from comparison:", "Убрать из сравнения:") + " " + model.name}
                onClick={() => setComparison((old) => old.filter((id) => id !== model.id))}><X size={14} aria-hidden /></button>
            </th>)}</tr></thead>
            <tbody>
              {(["ram", "vram", "disk"] as const).map((key) => <tr key={key}><th scope="row">{metricNames[key]}</th>
                {reviewed.map((model) => <td key={model.id}>{value(model[key])}</td>)}
              </tr>)}
              <tr><th scope="row">{w("Fit estimate", "Оценка")}</th>{reviewed.map((model) => <td key={model.id}>{fits[estimateFit(model, free)]}</td>)}</tr>
              <tr><th scope="row">{w("Format", "Формат")}</th>{reviewed.map((model) => <td key={model.id}>{model.runtime} · {model.format}</td>)}</tr>
              <tr><th scope="row">{w("License", "Лицензия")}</th>{reviewed.map((model) => <td key={model.id}>{model.license}</td>)}</tr>
            </tbody>
          </table>
        </div>
      </div>}
      <CivitaiModelCatalog lang={lang} onOpenError={onOpenError} />
    </section>
  )
}
