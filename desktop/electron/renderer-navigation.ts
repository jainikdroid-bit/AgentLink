function parse(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

// EN: A packaged app must not replace its local UI with a development address from the environment.
// RU: Установленная сборка не должна подменять локальный интерфейс адресом разработки из окружения.
export function developmentRendererUrl(raw: string | undefined, isPackaged: boolean): string | undefined {
  if (isPackaged || !raw) return undefined
  const url = parse(raw)
  return url && (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
    ? url.href : undefined
}

// EN: Keep the Electron preload bridge in the packaged entry point or on the selected development origin.
// RU: Мост Electron preload доступен только на странице установленного приложения или на выбранном адресе разработки.
export function isTrustedRendererNavigation(raw: string, packagedEntry: URL, devUrl?: string): boolean {
  const target = parse(raw)
  if (!target || target.username || target.password) return false
  if (devUrl) {
    const dev = parse(devUrl)
    return !!dev && (target.protocol === "http:" || target.protocol === "https:") && target.origin === dev.origin
  }
  target.hash = ""
  return target.protocol === "file:" && target.href === packagedEntry.href
}
