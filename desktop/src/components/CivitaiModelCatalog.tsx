import { useState } from "react"
import { ExternalLink, Search, ShieldCheck } from "lucide-react"
import { civitaiModelTypes, type CivitaiModelFilter, type CivitaiSearchResult } from "../../shared/ipc-types"
import type { Lang } from "../i18n"
import "./CivitaiModelCatalog.css"

export function CivitaiModelCatalog({ lang, onOpenError }: { lang: Lang; onOpenError: () => void }) {
  const ru = lang === "ru"
  const w = (en: string, local: string) => ru ? local : en
  const [query, setQuery] = useState("")
  const [type, setType] = useState<CivitaiModelFilter>("all")
  const [result, setResult] = useState<CivitaiSearchResult | null>(null)
  const [loading, setLoading] = useState(false)
  const labels: Record<string, string> = {
    all: w("All model types", "Все типы моделей"),
    Checkpoint: w("Checkpoint", "Чекпойнт"),
    LORA: "LoRA",
    LLM: w("Language model (LLM)", "Языковая модель (LLM)"),
    VisionLanguage: w("Vision-language model", "Модель с поддержкой изображений и текста"),
    TextEncoder: w("Text encoder", "Текстовый кодировщик"),
    Controlnet: "ControlNet",
    ComfyWorkflows: w("ComfyUI workflows", "Схемы ComfyUI"),
  }
  const label = (id: string) => Object.hasOwn(labels, id) ? labels[id] : id
  const failures = {
    invalid: w("Enter a model name of up to 80 characters.", "Введи название модели длиной до 80 символов."),
    busy: w("A search is already running. Try again shortly.", "Поиск уже выполняется. Попробуй чуть позже."),
    "not-public": w("Civitai did not allow anonymous API access from this connection.", "Civitai не разрешил анонимный доступ к API из этого подключения."),
    "rate-limit": w("Civitai limited requests. Try again later.", "Civitai ограничил число запросов. Попробуй позже."),
    service: w("The Civitai API returned an error. Try again later.", "API Civitai вернул ошибку. Попробуй позже."),
    response: w("The Civitai response was not a supported catalog page.", "Ответ Civitai не удалось прочитать как страницу каталога."),
    network: w("Could not reach Civitai. Check the connection and try again.", "Не удалось связаться с Civitai. Проверь подключение и повтори запрос."),
  }

  async function search() {
    if (loading) return
    setLoading(true)
    setResult(null)
    try { setResult(await window.agentLink.searchCivitaiModels({ query: query.trim(), type })) }
    catch { setResult({ ok: false, code: "network" }) }
    finally { setLoading(false) }
  }
  async function open(id: number) {
    if (!Number.isSafeInteger(id) || id < 1) return
    try {
      if (!(await window.agentLink.openExternal("https://civitai.com/models/" + id)).ok) onOpenError()
    } catch { onOpenError() }
  }

  return (
    <details className="civitai-catalog">
      <summary><strong>Civitai</strong><span>{w("Additional online source", "Дополнительный онлайн-источник")}</span></summary>
      <div className="civitai-content">
        <p><ShieldCheck size={15} aria-hidden />{w(
          "Public metadata only. The query goes to Civitai, with SFW filtering. No previews, file downloads, or installation.",
          "Только открытые сведения о моделях. Запрос отправляется в Civitai с фильтром SFW. Без превью, скачивания файлов и установки.",
        )}</p>
        <form className="civitai-search" onSubmit={(event) => { event.preventDefault(); void search() }}>
          <label>{w("Model name", "Название модели")}
            <input className="input" type="search" maxLength={80}
              placeholder={w("For example, Qwen or SDXL", "Например, Qwen или SDXL")}
              value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
          </label>
          <label>{w("Publisher model type", "Тип модели по каталогу")}
            <select className="select" value={type} onChange={(event) => setType(event.currentTarget.value as CivitaiModelFilter)}>
              {(["all" as const, ...civitaiModelTypes]).map((id) => <option key={id} value={id}>{label(id)}</option>)}
            </select>
          </label>
          <button type="submit" className="btn btn-primary" disabled={loading}><Search size={14} aria-hidden />
            {loading ? w("Searching…", "Ищу…") : w("Search Civitai", "Искать в Civitai")}
          </button>
        </form>
        <p>{w(
          "Checkpoint is a full model. LoRA is an add-on and needs a matching base model. The type label does not establish a file format or runtime compatibility.",
          "Чекпойнт — полная модель. LoRA — дополнение, которому нужна подходящая базовая модель. Тип в каталоге не подтверждает формат файла или совместимость со средой запуска.",
        )}</p>
        {loading && <p role="status">{w("Requesting first page…", "Запрашиваю первую страницу…")}</p>}
        {result && !result.ok && <p className="civitai-error" role="alert">{failures[result.code]}</p>}
        {result?.ok && result.models.length === 0 && <p role="status">{w(
          "No results on the first page passed the SFW filter. Try another model name or type.",
          "На первой странице нет результатов, прошедших фильтр SFW. Попробуй другое название или тип.",
        )}</p>}
        {result?.ok && result.models.length > 0 && <>
          <p role="status">{w("SFW results from the first page:", "Результатов первой страницы после фильтра SFW:")} {result.models.length}</p>
          <ul className="civitai-results">{result.models.map((model) => <li key={model.id}>
            <div className="civitai-result-copy">
              <strong>{model.name}</strong>
              <p>{[label(model.type), model.creator, model.baseModel].filter(Boolean).join(" · ")}</p>
              <p>{lang === "ru" ? "Формат по данным Civitai: " : "Format reported by Civitai: "}{model.formats.join(", ") || "—"}</p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={w("Open on Civitai: ", "Открыть в Civitai: ") + model.name}
              title={"https://civitai.com/models/" + model.id} onClick={() => void open(model.id)}>
              <ExternalLink size={14} aria-hidden />{w("Source page", "Источник")}
            </button>
          </li>)}</ul>
        </>}
      </div>
    </details>
  )
}
