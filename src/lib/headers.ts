// EN: Build OpenCode request headers without the native fetch implementation, so header encoding can be verified in Node.
// RU: Формируем заголовки OpenCode без нативного fetch, чтобы правила кодирования можно было проверить в Node.

export interface HeaderConfig {
  directory?: string
  auth?: { username: string; password: string }
}

// EN: Encode UTF-8 bytes before Base64 so Unicode credentials are not rejected by the Latin-1-only btoa API. ASCII values are unchanged.
// RU: Кодируем байты UTF-8 перед Base64, чтобы btoa с ограничением Latin-1 не отклонял учётные данные с Unicode. Для ASCII результат тот же.
function toBase64Utf8(str: string): string {
  return btoa(unescape(encodeURIComponent(str)))
}

export function buildRequestHeaders(config: HeaderConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Bypass-Tunnel-Reminder": "true",
    "ngrok-skip-browser-warning": "true",
  }

  if (config.directory) {
    // EN: Keep ordinary ASCII paths readable, but percent-encode paths with non-ASCII characters for use in a header.
    // RU: Оставляем ASCII-пути читаемыми, а пути с символами вне ASCII кодируем через проценты для передачи в заголовке.
    const encoded = /[^\x00-\x7F]/.test(config.directory)
      ? encodeURIComponent(config.directory)
      : config.directory
    headers["x-opencode-directory"] = encoded
  }

  if (config.auth) {
    const credentials = toBase64Utf8(`${config.auth.username}:${config.auth.password}`)
    headers["Authorization"] = `Basic ${credentials}`
  }

  return headers
}
