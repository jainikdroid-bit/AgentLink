// EN: Plan the text and attachments from an incoming share without reading any files; the share screen performs the I/O.
// RU: Составляем список текста и вложений из системного меню, не читая файлы. Содержимое читает экран импорта.

export interface SharedFile {
  path: string
  mimeType?: string | null
  fileName?: string | null
  size?: number | string | null
  width?: number | null
  height?: number | null
}
export interface ShareInput {
  text?: string | null
  webUrl?: string | null
  files?: SharedFile[] | null
}
export interface SharePlan {
  text: string
  images: { uri: string; mime: string; filename: string; width?: number; height?: number }[]
  textFiles: { uri: string; filename: string }[]
  skipped: string[]
}

export const MAX_TEXT_FILE_BYTES = 200_000
const TEXT_EXT = /\.(txt|md|json|ya?ml|toml|ini|cfg|conf|log|csv|tsv|xml|html?|css|js|jsx|ts|tsx|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|sh|bash|ps1|sql|env|gradle|properties|swift|php|lua)$/i

const nameOf = (f: SharedFile) => f.fileName || f.path.split(/[\/]/).pop() || "file"
const asNumber = (v: unknown) => (v === null || v === undefined || v === "" ? undefined : Number(v) || undefined)
export const isTextFile = (f: SharedFile) => (f.mimeType || "").startsWith("text/") || TEXT_EXT.test(nameOf(f)) || f.mimeType === "application/json"

export function planShare(input: ShareInput): SharePlan {
  const plan: SharePlan = { text: "", images: [], textFiles: [], skipped: [] }
  const text = input.text?.trim() ?? ""
  const link = input.webUrl?.trim() ?? ""
  // EN: Android can report the same link in both fields. Add it only if the text does not already contain it.
  // RU: Android может передать одну и ту же ссылку в двух полях. Добавляем её, только если в тексте её ещё нет.
  plan.text = [text, link && !text.includes(link) ? link : ""].filter(Boolean).join("\n")
  for (const f of input.files ?? []) {
    const filename = nameOf(f)
    const uri = f.path.startsWith("/") ? `file://${f.path}` : f.path
    if ((f.mimeType || "").startsWith("image/")) {
      plan.images.push({ uri, mime: f.mimeType as string, filename, width: asNumber(f.width), height: asNumber(f.height) })
    } else if (isTextFile(f)) {
      // EN: This is an early size check based on metadata. It does not impose a read limit when the source omits the size.
      // RU: Это предварительная проверка размера по метаданным. Если размер не передан, она не ограничивает чтение файла.
      const size = asNumber(f.size)
      if (size !== undefined && size > MAX_TEXT_FILE_BYTES) plan.skipped.push(`${filename} (too large)`)
      else plan.textFiles.push({ uri, filename })
    } else {
      plan.skipped.push(`${filename} (unsupported type)`)
    }
  }
  return plan
}

// EN: Label the imported text and use an alternate fence if the usual triple backticks occur in the content.
// RU: Подписываем импортированный текст именем файла и выбираем другой разделитель, если в содержимом есть тройные обратные кавычки.
export function fenceFile(filename: string, content: string): string {
  const fence = content.includes("```") ? "~~~~" : "```"
  return `${filename}:\n${fence}\n${content.replace(/\s+$/, "")}\n${fence}`
}

export const hasShareContent = (plan: SharePlan) => !!plan.text || plan.images.length > 0 || plan.textFiles.length > 0
