// EN: Describe why a manual address is valid or invalid before trying to connect.
// RU: Показываем до подключения, корректен ли адрес или в чём именно ошибка.
export type AddressValidationReason = "spaces" | "scheme" | "credentials" | "port" | "host"

export type AddressDescription =
  | { state: "empty" }
  | { state: "valid"; normalizedUrl: string }
  | { state: "invalid"; reason: AddressValidationReason }

export function describeQuickConnectionAddress(input: string): AddressDescription {
  const raw = input.trim()
  if (!raw) return { state: "empty" }

  // EN: Refuse whitespace, control characters or backslashes that can alter URL routing.
  // RU: Отклоняем пробелы, управляющие символы и обратные слэши, меняющие разбор адреса.
  if (/[\u0000-\u0020\u007f\\]/.test(raw)) return { state: "invalid", reason: "spaces" }

  // EN: Reject non-HTTP(S) protocols or embedded userinfo before host matching.
  // RU: Запрещаем протоколы кроме HTTP(S) и встроенные логин/пароль до разбора хоста.
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) {
    const schemeOnly = raw.match(/^(?:[a-z0-9.-]+):(\d+)(?:[/?#].*)?$/i)
    if (!schemeOnly) return { state: "invalid", reason: "scheme" }
  }
  if (/^https?:\/[^/]/i.test(raw) || raw.startsWith("//")) return { state: "invalid", reason: "scheme" }

  const explicitScheme = raw.match(/^(https?):\/\//i)?.[1]?.toLowerCase()
  const authority = (explicitScheme ? raw.slice(explicitScheme.length + 3) : raw).split(/[/?#]/, 1)[0]
  if (authority.includes("@") || /%40/i.test(authority)) return { state: "invalid", reason: "credentials" }

  const portCandidate = authority.match(/:([^:]*)$/)?.[1]
  if (portCandidate !== undefined && (!/^\d{1,5}$/.test(portCandidate) || Number(portCandidate) < 1 || Number(portCandidate) > 65535)) {
    return { state: "invalid", reason: "port" }
  }

  const parts = authority.match(/^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.?)(?::(\d+))?$/i)
  if (!parts) return { state: "invalid", reason: "host" }

  const [, host, port] = parts
  const labels = host.replace(/\.$/, "").split(".")
  if (host.length > 254 || labels.some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) {
    return { state: "invalid", reason: "host" }
  }
  if (/^(?:\d+|0x[\da-f]*)$/i.test(labels.at(-1) ?? "")) {
    if (labels.length !== 4 || labels.some(label => !/^(?:0|[1-9]\d{0,2})$/.test(label) || Number(label) > 255)) {
      return { state: "invalid", reason: "host" }
    }
  }
  if (port && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    return { state: "invalid", reason: "port" }
  }

  // EN: Bare hosts use OpenCode's default; a full URL uses its protocol's normal port.
  // RU: Для хоста без схемы берём порт OpenCode, для полного URL — стандартный порт протокола.
  const finalPort = port ? String(Number(port)) : explicitScheme ? "" : "4096"
  return { state: "valid", normalizedUrl: (explicitScheme ?? "http") + "://" + host + (finalPort ? ":" + finalPort : "") }
}

// EN: Parse only a server origin; a copied page's path or query is not part of the address.
// RU: Разбираем только адрес сервера: путь и параметры скопированной страницы не нужны.
export function parseQuickConnectionAddress(input: string): string | null {
  const result = describeQuickConnectionAddress(input)
  return result.state === "valid" ? result.normalizedUrl : null
}
