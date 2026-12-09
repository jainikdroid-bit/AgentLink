// EN: Filter selected text fields without React Native dependencies.
// RU: Очищаем отдельные текстовые поля без зависимостей от React Native.

// EN: Remove URL user info and known secret query fields; this is not a full privacy filter.
// RU: Скрываем учётные данные в URL и известные секретные параметры. Это не полное обезличивание.
export function scrubUrl(url: string): string {
  return url
    .replace(/\/\/[^@/]+@/, "//<redacted>@")
    .replace(/([?&](?:token|access_token|api_key|key|password|pwd|auth)=)[^&#]*/gi, "$1<redacted>")
}

export function scrubString(s: string): string {
  // EN: Apply the same URL filter to links embedded in free-form text.
  // RU: Применяем тот же фильтр к ссылкам внутри произвольного текста.
  return s.replace(/https?:\/\/\S+/g, (m) => scrubUrl(m))
}

// EN: Remove complete links, known host names and standalone IPv4 addresses.
// RU: Удаляем целиком ссылки, известные имена хостов и отдельно записанные IPv4-адреса.
export function redactHostAndUrls(text: string, hosts?: Array<string | undefined>): string {
  let out = text.replace(/https?:\/\/[^\s)\]}"']+/gi, "<redacted-url>")
  for (const host of hosts ?? []) {
    if (host) out = out.split(host).join("<redacted-host>")
  }
  out = out.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<redacted-ip>")
  return out
}

export function scrubObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string") out[k] = scrubString(v)
    else if (v && typeof v === "object" && !Array.isArray(v)) out[k] = scrubObject(v as Record<string, unknown>)
    else out[k] = v
  }
  return out
}
