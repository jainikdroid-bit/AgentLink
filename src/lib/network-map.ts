/** A session-specified host must never fall back to the globally selected computer. */
export function networkScope(explicitId: string | undefined, activeId: string | undefined, savedIds: readonly string[]) {
  const id = explicitId || activeId
  return id && savedIds.includes(id) ? { id, isActive: id === activeId } : null
}

export function launcherNetworkState(status: number) {
  if (status === 200) return "online"
  if (status === 401 || status === 403) return "denied"
  if (status === 404 || status === 405) return "unsupported"
  if (status === 0) return "offline"
  return "unknown"
}

const en = {
  sessionHostMissing: "This chat’s computer is no longer paired. The map won’t switch to another computer.",
  pair: "Pair or choose a computer",
  current: "Show current computer",
  proxy: "Windows local proxy",
  ownerOnly: "Local to Windows",
  proxyNote: "Manage the proxy, catalog installs and authorizations in AgentLink for Windows. The phone cannot reach that local proxy or verify whether it is running.",
  catalog: "Supported agents not installed",
  installNote: "Install and sign in on the selected computer. Then reopen this map to see available agents.",
  denied: "Launcher sign-in required. Check this computer’s pairing.",
  unsupported: "This launcher does not expose ACP status. Update it on the computer.",
}
const ru: typeof en = {
  sessionHostMissing: "Компьютер этого чата больше не привязан. Карта не переключится на другой компьютер.",
  pair: "Привязать или выбрать компьютер",
  current: "Показать текущий компьютер",
  proxy: "Локальный прокси Windows",
  ownerOnly: "Только на Windows",
  proxyNote: "Прокси, установка из каталога и разрешения настраиваются в AgentLink для Windows. С телефона нельзя подключиться к этому прокси или проверить, запущен ли он.",
  catalog: "Поддерживаемые агенты не установлены",
  installNote: "Установи агента и войди в его аккаунт на выбранном компьютере. Затем открой карту снова, чтобы увидеть доступных агентов.",
  denied: "Требуется вход в лаунчер. Проверь привязку этого компьютера.",
  unsupported: "Лаунчер не сообщает статус ACP. Обнови его на компьютере.",
}
export const networkMapCopy = (language: string) => language?.toLowerCase().startsWith("ru") ? ru : en
