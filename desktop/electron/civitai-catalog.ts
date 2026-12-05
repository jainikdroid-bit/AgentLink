import { civitaiModelTypes, type CivitaiModel, type CivitaiModelFilter, type CivitaiSearchResult } from "../shared/ipc-types.ts"

const endpoint = "https://civitai.com/api/v1/models"
const maxBytes = 2 * 1024 * 1024
const displayLimit = 12
const apiLimit = 24

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function clean(value: unknown, length: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, length) : ""
}

export function parseCivitaiItems(body: unknown, type: CivitaiModelFilter): CivitaiModel[] | null {
  const root = record(body)
  if (!Array.isArray(root?.items)) return null
  const models: CivitaiModel[] = []
  const seen = new Set<number>()
  for (const raw of root.items) {
    const item = record(raw)
    if (!item || item.nsfw !== false || item.mode || (item.availability !== undefined && item.availability !== "Public")) continue
    const reportedType = clean(item.type, 55)
    if (!reportedType || (type !== "all" && reportedType.toLowerCase() !== type.toLowerCase())) continue
    if (item.nsfwLevel !== undefined && (typeof item.nsfwLevel !== "number" || !Number.isInteger(item.nsfwLevel) || item.nsfwLevel < 0 || item.nsfwLevel > 3)) continue
    const id = item.id
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1 || seen.has(id)) continue
    const name = clean(item.name, 140)
    if (!name) continue
    const creator = clean(record(item.creator)?.username, 60)
    const version = Array.isArray(item.modelVersions) ? record(item.modelVersions[0]) : null
    const baseModel = clean(version?.baseModel, 70)
    const formats = new Set<string>()
    for (const rawFile of Array.isArray(version?.files) ? version.files.slice(0,24) : []) {
      const file = record(rawFile)
      const kind = clean(record(file?.metadata)?.format,24)
      if (typeof file?.name === "string" && /\.gguf$/i.test(file.name)) formats.add("GGUF")
      if (/^[A-Za-z0-9][A-Za-z0-9 _.+-]*$/.test(kind)) formats.add(kind)
    }
    models.push({ id, name, type: reportedType, creator, baseModel, formats:[...formats].slice(0,5) })
    seen.add(id)
    if (models.length >= displayLimit) break
  }
  return models
}

async function parseBounded(response: Response): Promise<unknown> {
  const header = response.headers.get("content-length")
  if (header !== null && Number(header) > maxBytes) throw new Error("Oversized catalogue")
  const reader = response.body?.getReader()
  if (!reader) throw new Error("Missing catalogue")
  let size = 0
  let text = ""
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return JSON.parse(text + decoder.decode())
      size += value.byteLength
      if (size > maxBytes) {
        void reader.cancel().catch(() => {})
        throw new Error("Oversized catalogue")
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally { reader.releaseLock() }
}

export function createCivitaiSearch(request: typeof fetch = fetch) {
  let active = false
  return async (input: unknown): Promise<CivitaiSearchResult> => {
    const params = record(input)
    const type = params?.type
    const validType = type === "all" || civitaiModelTypes.some((known) => known === type)
    const query = typeof params?.query === "string" ? params.query.trim() : null
    if (!validType || query === null || query.length > 80 || /[\u0000-\u001f\u007f]/.test(query)) return { ok: false, code: "invalid" }
    if (active) return { ok: false, code: "busy" }
    active = true
    try {
      const url = new URL(endpoint)
      url.search = new URLSearchParams({
        nsfw: "false",
        limit: String(apiLimit),
        ...(type !== "all" ? { types: type as string } : {}),
        ...(query ? { query } : {}),
      }).toString()
      const response = await request(url, {
        method: "GET",
        redirect: "error",
        credentials: "omit",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(8500),
      })
      if (response.status === 401 || response.status === 403) return { ok: false, code: "not-public" }
      if (response.status === 429) return { ok: false, code: "rate-limit" }
      if (!response.ok) return { ok: false, code: "service" }
      if (!/\bapplication\/json\b/i.test(response.headers.get("content-type") ?? "")) return { ok: false, code: "response" }
      let parsed: CivitaiModel[] | null
      try { parsed = parseCivitaiItems(await parseBounded(response), type as CivitaiModelFilter) }
      catch { return { ok: false, code: "response" } }
      return parsed ? { ok: true, models: parsed } : { ok: false, code: "response" }
    } catch { return { ok: false, code: "network" } }
    finally { active = false }
  }
}
