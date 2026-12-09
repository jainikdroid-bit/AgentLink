// EN: Prefer a confirmed home-network route for the paired computer; otherwise keep the original address. Dependencies are injected for offline tests.
// RU: Предпочитаем подтверждённый домашний маршрут к привязанному компьютеру. Если он не подтверждён, сохраняем исходный адрес. Зависимости передаются извне для офлайн-тестов.

export interface LanRoute {
  // EN: Host from the saved server address, usually the computer's Tailscale address.
  // RU: Хост сохранённого адреса сервера, обычно адрес компьютера в Tailscale.
  remoteHost: string
  // EN: Address of the same computer on the home network.
  // RU: Адрес того же компьютера в домашней сети.
  lanHost: string
  // EN: The launcher answers the route's identity check on this port.
  // RU: На этом порте лаунчер отвечает на проверку подлинности маршрута.
  launcherPort: number
  password: string
}

export interface LanRouterDeps {
  // EN: Return null when the check does not get a reply in time.
  // RU: Возвращаем null, если проверка не получила ответа вовремя.
  fetchJson(url: string, timeoutMs: number): Promise<{ status: number; body: unknown } | null>
  sha256Hex(text: string): Promise<string>
  nonce(): string
  now(): number
}

const PROBE_TIMEOUT_MS = 1_200
// EN: Recheck a confirmed route sooner than an unavailable one: moving between networks can quickly invalidate a positive result.
// RU: Подтверждённый маршрут перепроверяем раньше недоступного: при смене сети положительный результат может быстро устареть.
const REACHABLE_TTL_MS = 30_000
const UNREACHABLE_TTL_MS = 60_000

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/

// EN: Accept only private IPv4 ranges in dotted notation; validate all four octets before accepting the prefix.
// RU: Принимаем только частные диапазоны IPv4 в записи через точки. Прежде чем проверить префикс, проверяем все четыре октета.
export function isPrivateV4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!m || m.slice(1).some((part) => Number(part) > 255)) return false
  return PRIVATE_V4.test(host)
}

// EN: Rewrite only plain HTTP, keeping the original port and suffix. Leave HTTPS hostnames alone so their certificates still match.
// RU: Заменяем хост только для HTTP, сохраняя исходный порт и остаток адреса. Хосты HTTPS не меняем, чтобы сохранить соответствие сертификату.
export function lanRouteFor(url: string, routes: LanRoute[]): { route: LanRoute; url: string } | null {
  const m = /^http:\/\/([^/:?#\s]+)(:\d+)?(.*)$/i.exec(url)
  if (!m) return null
  const host = m[1].toLowerCase()
  const route = routes.find((r) => r.remoteHost.toLowerCase() === host && r.lanHost.toLowerCase() !== host)
  return route ? { route, url: `http://${route.lanHost}${m[2] ?? ""}${m[3]}` } : null
}

const validRoute = (r: LanRoute) =>
  !!r && isPrivateV4(r.lanHost) && !!r.remoteHost && !!r.password && Number.isInteger(r.launcherPort) && r.launcherPort > 0 && r.launcherPort < 65536

export function createLanRouter(deps: LanRouterDeps) {
  let routes: LanRoute[] = []
  let routesKey = ""
  const known = new Map<string, { ok: boolean; at: number }>()
  const pending = new Map<string, Promise<boolean>>()

  // EN: An IP alone does not identify the paired computer. The launcher must prove it knows the pairing secret without sending it.
  // RU: Сам IP не подтверждает, что это привязанный компьютер. Лаунчер должен подтвердить знание секрета привязки, не передавая его.
  async function verify(route: LanRoute): Promise<boolean> {
    const nonce = deps.nonce()
    const reply = await deps.fetchJson(`http://${route.lanHost}:${route.launcherPort}/hello?n=${nonce}`, PROBE_TIMEOUT_MS)
    if (!reply || reply.status !== 200 || !reply.body || typeof reply.body !== "object") return false
    const proof = (reply.body as { proof?: unknown }).proof
    return typeof proof === "string" && proof === (await deps.sha256Hex(`${nonce}:${route.password}`))
  }

  function reachable(route: LanRoute): Promise<boolean> {
    const key = `${route.lanHost}:${route.launcherPort}`
    const seen = known.get(key)
    if (seen && deps.now() - seen.at < (seen.ok ? REACHABLE_TTL_MS : UNREACHABLE_TTL_MS)) return Promise.resolve(seen.ok)
    const running = pending.get(key)
    if (running) return running
    const check = verify(route)
      .catch(() => false)
      .then((ok) => {
        known.set(key, { ok, at: deps.now() })
        pending.delete(key)
        return ok
      })
    pending.set(key, check)
    return check
  }

  return {
    // EN: Install the active connection's valid routes and clear cached checks when the route key changes.
    // RU: Устанавливаем допустимые маршруты активного подключения и очищаем кэш проверок при изменении ключа маршрута.
    setRoutes(list: LanRoute[]) {
      const next = list.filter(validRoute)
      const key = JSON.stringify(next.map((r) => [r.remoteHost, r.lanHost, r.launcherPort, r.password.length]))
      if (key !== routesKey) known.clear()
      routes = next
      routesKey = key
    },
    // EN: Clear cached checks when the network changes or the app returns to the foreground.
    // RU: Очищаем кэш проверок при смене сети или когда приложение возвращается на передний план.
    networkChanged() {
      known.clear()
    },
    // EN: Return a local URL only after a successful check; null keeps the original address.
    // RU: Возвращаем локальный адрес только после успешной проверки. Значение null оставляет исходный адрес.
    async rewrite(url: string): Promise<string | null> {
      const match = lanRouteFor(url, routes)
      if (!match) return null
      return (await reachable(match.route)) ? match.url : null
    },
  }
}
