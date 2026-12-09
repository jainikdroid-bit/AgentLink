import fs from "node:fs"
import path from "node:path"
import type {
  FetchUrlTextOptions,
  FetchUrlTextResult,
  ProjectRuleFile,
  ProjectRuleFileName,
  ProjectSearchMatch,
  ProjectSearchOptions,
  ProjectSearchResult,
  PromptTemplate,
  ReadProjectRulesOptions,
  ReadProjectRulesResult,
  WriteProjectRulesOptions,
  WriteProjectRulesResult,
} from "../shared/ipc-types.ts"
import { isAllowedExternalUrl, sanitizeText } from "./security.ts"

export const ALLOWED_RULE_FILES: readonly ProjectRuleFileName[] = [
  "AGENTS.md",
  ".agentlink-handoff.md",
  "CLAUDE.md",
  ".cursorrules",
  ".github/copilot-instructions.md",
]

const HANDOFF_FILE = ".agentlink-handoff.md"
const MAX_HANDOFF_BYTES = 8 * 1024

function readHandoff(file: string): string {
  const fd = fs.openSync(file, "r")
  try {
    const bytes = Buffer.alloc(MAX_HANDOFF_BYTES + 1)
    const size = fs.readSync(fd, bytes, 0, bytes.length, 0)
    if (size > MAX_HANDOFF_BYTES) throw new Error("Handoff note exceeds 8 KiB")
    return bytes.toString("utf8", 0, size)
  } finally {
    fs.closeSync(fd)
  }
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "dist-electron",
  "release",
  "build",
  ".next",
  ".expo",
  ".turbo",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  "target",
  ".gradle",
])

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".icns",
  ".exe", ".dll", ".so", ".dylib", ".bin", ".node", ".wasm",
  ".zip", ".tar", ".gz", ".tgz", ".bz2", ".xz", ".7z", ".rar",
  ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".mp3", ".wav", ".ogg", ".flac", ".mp4", ".mov", ".avi", ".mkv", ".webm",
  ".apk", ".aab", ".jar", ".class", ".pyc", ".o", ".obj", ".a", ".lib",
  ".db", ".sqlite", ".sqlite3", ".lockb",
])

const MAX_SEARCH_FILE_BYTES = 1024 * 1024 // 1 MiB
const MAX_SEARCH_RESULTS_CAP = 200
const MAX_SEARCH_FILES_CAP = 8000
const MAX_PREVIEW_CHARS = 240
export const MAX_FETCH_URL_BYTES = 200 * 1024 // 200 KiB
const FETCH_URL_TIMEOUT_MS = 10_000

function isSubPath(rootReal: string, candidate: string): boolean {
  const rel = path.relative(rootReal, candidate)
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)
}

/**
 * Validates that `fileName` is strictly one of the allowlisted project rule files
 * and resolves strictly inside `dir` (blocking path traversal and symlink escapes).
 */
export function resolveRuleFilePath(
  dir: string,
  fileName: string,
): { rootReal: string; targetPath: string; canonicalName: ProjectRuleFileName } {
  const cleanDir = String(dir || "").trim()
  if (!cleanDir) {
    throw new Error("Project directory is required")
  }
  if (!(ALLOWED_RULE_FILES as readonly string[]).includes(fileName)) {
    throw new Error(`Disallowed rule file: ${fileName}`)
  }
  if (!fs.existsSync(cleanDir)) {
    throw new Error("Project directory does not exist")
  }
  const rootStat = fs.statSync(cleanDir)
  if (!rootStat.isDirectory()) {
    throw new Error("Project path is not a directory")
  }
  const rootReal = fs.realpathSync(cleanDir)
  const targetPath = path.resolve(rootReal, fileName)
  if (!isSubPath(rootReal, targetPath)) {
    throw new Error("Path traversal blocked")
  }

  // Verify parent directory (e.g. `.github`) does not escape root via symlink.
  const parentDir = path.dirname(targetPath)
  if (parentDir !== rootReal && fs.existsSync(parentDir)) {
    const parentReal = fs.realpathSync(parentDir)
    if (!isSubPath(rootReal, parentReal)) {
      throw new Error("Symlink escape blocked")
    }
  }

  // Verify existing target file does not escape root via symlink.
  if (fs.existsSync(targetPath)) {
    const targetReal = fs.realpathSync(targetPath)
    if (!isSubPath(rootReal, targetReal)) {
      throw new Error("Symlink escape blocked")
    }
  }

  return { rootReal, targetPath, canonicalName: fileName as ProjectRuleFileName }
}

export function readProjectRules(options: ReadProjectRulesOptions): ReadProjectRulesResult {
  const dir = String(options?.dir || "").trim()
  const names = options?.fileName ? [options.fileName] : ALLOWED_RULE_FILES
  if (!dir || !fs.existsSync(dir)) {
    return {
      ok: false,
      dir,
      files: names.map((fileName) => ({ fileName, exists: false, text: "" })),
      error: "Project directory not found",
    }
  }
  try {
    const files: ProjectRuleFile[] = []
    for (const fileName of names) {
      const { targetPath } = resolveRuleFilePath(dir, fileName)
      if (fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
        const text = options.fileName === HANDOFF_FILE ? readHandoff(targetPath) : fs.readFileSync(targetPath, "utf8")
        files.push({ fileName, exists: true, text })
      } else {
        files.push({ fileName, exists: false, text: "" })
      }
    }
    return { ok: true, dir, files }
  } catch (error) {
    return {
      ok: false,
      dir,
      files: names.map((fileName) => ({ fileName, exists: false, text: "" })),
      error: sanitizeText(error instanceof Error ? error.message : String(error)),
    }
  }
}

export function writeProjectRules(options: WriteProjectRulesOptions): WriteProjectRulesResult {
  const fileName = options?.fileName
  try {
    const { rootReal, targetPath, canonicalName } = resolveRuleFilePath(options?.dir || "", String(fileName || ""))
    const parentDir = path.dirname(targetPath)
    if (parentDir !== rootReal) {
      fs.mkdirSync(parentDir, { recursive: true })
      const parentReal = fs.realpathSync(parentDir)
      if (!isSubPath(rootReal, parentReal)) {
        throw new Error("Symlink escape blocked")
      }
    }
    // Re-check target symlink just before writing.
    if (fs.existsSync(targetPath)) {
      const lstat = fs.lstatSync(targetPath)
      if (lstat.isSymbolicLink()) {
        const targetReal = fs.realpathSync(targetPath)
        if (!isSubPath(rootReal, targetReal)) {
          throw new Error("Symlink escape blocked")
        }
      }
    }
    fs.writeFileSync(targetPath, String(options?.text ?? ""), "utf8")
    return { ok: true, fileName: canonicalName }
  } catch (error) {
    return {
      ok: false,
      fileName: fileName as ProjectRuleFileName,
      error: sanitizeText(error instanceof Error ? error.message : String(error)),
    }
  }
}

function looksBinary(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096)
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

export function searchProjectFiles(options: ProjectSearchOptions): ProjectSearchResult {
  const dir = String(options?.dir || "").trim()
  const query = String(options?.query || "").trim()
  const maxResults = Math.min(Math.max(Number(options?.maxResults) || MAX_SEARCH_RESULTS_CAP, 1), MAX_SEARCH_RESULTS_CAP)

  if (!dir || !fs.existsSync(dir)) {
    return { ok: false, matches: [], truncated: false, scannedFiles: 0, error: "Project directory not found" }
  }
  if (!query) {
    return { ok: true, matches: [], truncated: false, scannedFiles: 0 }
  }

  let rootReal: string
  try {
    rootReal = fs.realpathSync(dir)
  } catch {
    return { ok: false, matches: [], truncated: false, scannedFiles: 0, error: "Cannot access project directory" }
  }

  const needle = query.toLowerCase()
  const matches: ProjectSearchMatch[] = []
  let truncated = false
  let scannedFiles = 0

  const stack: string[] = [rootReal]
  while (stack.length > 0 && !truncated) {
    const current = stack.pop()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const fullPath = path.join(current, entry.name)

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        stack.push(fullPath)
        continue
      }

      if (!entry.isFile()) continue
      const ext = path.extname(entry.name).toLowerCase()
      if (BINARY_EXTENSIONS.has(ext)) continue

      scannedFiles++
      if (scannedFiles > MAX_SEARCH_FILES_CAP) {
        truncated = true
        break
      }

      let buf: Buffer
      try {
        const stat = fs.statSync(fullPath)
        if (stat.size === 0 || stat.size > MAX_SEARCH_FILE_BYTES) continue
        buf = fs.readFileSync(fullPath)
      } catch {
        continue
      }

      if (looksBinary(buf)) continue
      const text = buf.toString("utf8")
      if (!text.toLowerCase().includes(needle)) continue

      const relFile = path.relative(rootReal, fullPath).replace(/\\/g, "/")
      const lines = text.split(/\r?\n/)
      for (let idx = 0; idx < lines.length; idx++) {
        const lineText = lines[idx]
        if (lineText.toLowerCase().includes(needle)) {
          matches.push({
            file: relFile,
            line: idx + 1,
            preview: lineText.trim().slice(0, MAX_PREVIEW_CHARS),
          })
          if (matches.length >= maxResults) {
            truncated = true
            break
          }
        }
      }
      if (truncated) break
    }
  }

  return { ok: true, matches, truncated, scannedFiles }
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&nbsp;": " ",
  }
  return input
    .replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/gi, (m) => named[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
    })
}

export function htmlToReadableText(html: string): { title?: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : undefined

  let text = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, "\n")
    .replace(/<(?:br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|article|main|header|footer|aside|nav|li|tr|h[1-6]|pre|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")

  text = decodeHtmlEntities(text)
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  return { ...(title ? { title } : {}), text }
}

export async function fetchUrlText(
  options: FetchUrlTextOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchUrlTextResult> {
  const rawUrl = String(options?.url || "").trim()
  if (!isAllowedExternalUrl(rawUrl)) {
    return {
      ok: false,
      url: rawUrl,
      text: "",
      truncated: false,
      error: "Only http:// and https:// URLs are allowed",
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_URL_TIMEOUT_MS)

  try {
    const res = await fetchImpl(rawUrl, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": "AgentLink-Desktop/0.27.3",
        Accept: "text/html, text/plain, application/json, text/markdown;q=0.9, */*;q=0.5",
      },
      signal: controller.signal,
    })

    // Re-validate final redirected URL scheme.
    if (res.url && !isAllowedExternalUrl(res.url)) {
      return {
        ok: false,
        url: rawUrl,
        text: "",
        truncated: false,
        status: res.status,
        error: "Redirected to disallowed URL scheme",
      }
    }

    if (!res.ok) {
      return {
        ok: false,
        url: rawUrl,
        text: "",
        truncated: false,
        status: res.status,
        error: `HTTP ${res.status} ${res.statusText}`.trim(),
      }
    }

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    let truncated = false

    if (res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader()
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          if (!value) continue
          const remaining = MAX_FETCH_URL_BYTES - totalBytes
          if (value.byteLength >= remaining) {
            chunks.push(value.subarray(0, remaining))
            totalBytes = MAX_FETCH_URL_BYTES
            truncated = true
            await reader.cancel().catch(() => {})
            break
          }
          chunks.push(value)
          totalBytes += value.byteLength
        }
      } finally {
        reader.releaseLock()
      }
    } else {
      const textBody = await res.text()
      const buf = Buffer.from(textBody, "utf8")
      if (buf.length > MAX_FETCH_URL_BYTES) {
        chunks.push(buf.subarray(0, MAX_FETCH_URL_BYTES))
        truncated = true
      } else {
        chunks.push(buf)
      }
    }

    const rawText = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8")
    const contentType = String(res.headers.get("content-type") || "").toLowerCase()
    const isHtml = contentType.includes("text/html") || contentType.includes("application/xhtml") || /^\s*<(?:!doctype|html|head|body)\b/i.test(rawText)

    if (isHtml) {
      const parsed = htmlToReadableText(rawText)
      return {
        ok: true,
        url: res.url || rawUrl,
        ...(parsed.title ? { title: parsed.title } : {}),
        text: parsed.text,
        truncated,
        status: res.status,
      }
    }

    return {
      ok: true,
      url: res.url || rawUrl,
      text: rawText.trim(),
      truncated,
      status: res.status,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      url: rawUrl,
      text: "",
      truncated: false,
      error: sanitizeText(message),
    }
  } finally {
    clearTimeout(timer)
  }
}

export const DEFAULT_PROMPT_TEMPLATES: readonly PromptTemplate[] = [
  {
    id: "builtin-code-review",
    title: "Ревью кода / Code Review",
    titleEn: "Code Review",
    category: "review",
    builtIn: true,
    text: "Проведи тщательное ревью текущих изменений (@diff). Проверь баги, граничные случаи, безопасность (утечки секретов, инъекции, гонки), производительность и читаемость. Отсортируй замечания по критичности и предложи точечные исправления.",
  },
  {
    id: "builtin-fix-tests",
    title: "Починить тесты / Fix Tests",
    titleEn: "Fix Tests",
    category: "debug",
    builtIn: true,
    text: "Запусти тесты проекта, разберись с первопричиной падений (не подгоняй ассерты под баги), исправь код и убедись, что все тесты и typecheck проходят с 0 ошибок.",
  },
  {
    id: "builtin-refactor",
    title: "Рефакторинг / Refactor",
    titleEn: "Refactor",
    category: "code",
    builtIn: true,
    text: "Упрости и декомпозируй выбранный модуль без изменения внешнего поведения: убери дублирование, улучши типизацию и обработку ошибок, сохрани совместимость всех тестов.",
  },
  {
    id: "builtin-explain-diff",
    title: "Объяснить Diff / Explain Diff",
    titleEn: "Explain Diff",
    category: "review",
    builtIn: true,
    text: "Кратко и структурированно объясни изменения в @diff: что именно поменялось, зачем, какие модули затронуты и есть ли потенциальные риски регрессий.",
  },
  {
    id: "builtin-release-checklist",
    title: "Чеклист релиза / Release Checklist",
    titleEn: "Release Checklist",
    category: "release",
    builtIn: true,
    text: "Проверь готовность к релизу: git status (@status), совпадение версий, прохождение typecheck/сборки/тестов, отсутствие секретов и временных файлов в diff, и составь краткий changelog.",
  },
]

export class PromptTemplateStore {
  private readonly filePath: string

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, "prompts.json")
  }

  list(): PromptTemplate[] {
    try {
      if (!fs.existsSync(this.filePath)) {
        return DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }))
      }
      const raw = fs.readFileSync(this.filePath, "utf8")
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) {
        return DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }))
      }
      return parsed
        .filter((item): item is PromptTemplate => Boolean(item && typeof item === "object" && typeof item.title === "string" && typeof item.text === "string"))
        .map((item) => ({
          id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          title: item.title.trim(),
          ...(typeof item.titleEn === "string" && item.titleEn.trim() ? { titleEn: item.titleEn.trim() } : {}),
          ...(typeof item.category === "string" && item.category.trim() ? { category: item.category.trim() } : {}),
          text: item.text,
          ...(typeof item.builtIn === "boolean" ? { builtIn: item.builtIn } : {}),
        }))
    } catch {
      return DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }))
    }
  }

  save(templates: PromptTemplate[]): PromptTemplate[] {
    const sanitized = (Array.isArray(templates) ? templates : [])
      .filter((item) => item && typeof item.title === "string" && typeof item.text === "string" && item.title.trim().length > 0)
      .slice(0, 200)
      .map((item, idx) => ({
        id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : `prompt-${Date.now()}-${idx}`,
        title: item.title.trim().slice(0, 120),
        ...(typeof item.titleEn === "string" && item.titleEn.trim() ? { titleEn: item.titleEn.trim().slice(0, 120) } : {}),
        ...(typeof item.category === "string" && item.category.trim() ? { category: item.category.trim().slice(0, 40) } : {}),
        text: item.text.slice(0, 20_000),
        ...(typeof item.builtIn === "boolean" ? { builtIn: item.builtIn } : {}),
      }))
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    fs.writeFileSync(this.filePath, JSON.stringify(sanitized, null, 2), "utf8")
    return sanitized
  }
}
