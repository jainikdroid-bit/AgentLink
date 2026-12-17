// EN: Parse only a server origin; a copied page's path or query is not part of the address.
// RU: Разбираем только адрес сервера: путь и параметры скопированной страницы не нужны.
export function parseQuickConnectionAddress(input: string): string | null {
  const raw = input.trim()
  if (!raw || /[\u0000-\u0020\u007f\\]/.test(raw)) return null

  const explicitScheme = raw.match(/^(https?):\/\//i)?.[1]?.toLowerCase()
  const authority = (explicitScheme ? raw.slice(explicitScheme.length + 3) : raw).split(/[/?#]/, 1)[0]
  const parts = authority.match(/^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.?)(?::(\d+))?$/i)
  if (!parts) return null

  const [, host, port] = parts
  const labels = host.replace(/\.$/, "").split(".")
  if (host.length > 254 || labels.some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) return null
  if (/^(?:\d+|0x[\da-f]*)$/i.test(labels.at(-1) ?? "")) {
    if (labels.length !== 4 || labels.some(label => !/^(?:0|[1-9]\d{0,2})$/.test(label) || Number(label) > 255)) return null
  }
  if (port && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) return null

  // EN: Bare hosts use OpenCode's default; a full URL uses its protocol's normal port.
  // RU: Для хоста без схемы берём порт OpenCode, для полного URL — стандартный порт протокола.
  const finalPort = port ? String(Number(port)) : explicitScheme ? "" : "4096"
  return (explicitScheme ?? "http") + "://" + host + (finalPort ? ":" + finalPort : "")
}
