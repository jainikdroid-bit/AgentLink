// EN: Keep one observation per active connection for the mobile status UI; the polling hook owns the schedule.
// RU: Храним последнее состояние активного подключения для мобильного интерфейса. Расписанием управляет хук опроса.
import { create } from "zustand"
import { useConnections } from "./connections"
import { combineProbes, type HealthResult } from "../lib/connection-health"
import { classifyFailure, type FailureKind } from "../lib/failure-kind"
import { canStartFromPhone, type LauncherProbe } from "../lib/launcher"
import { probeLauncher } from "../lib/launcher-api"

// EN: Keep the server check shorter than the polling interval so a stalled request does not dominate repeated checks.
// RU: Тайм-аут сервера короче интервала опроса, чтобы зависший запрос не задерживал последующие проверки.
const HEALTH_TIMEOUT_MS = 6_000

interface HealthState {
  lastHealth: HealthResult | null
  // EN: Record completion time in epoch milliseconds, not when the request started.
  // RU: Храним время завершения проверки в миллисекундах Unix, а не время её запуска.
  checkedAt: number | null
  checking: boolean
  check: () => Promise<void>
  reset: () => void
}

// EN: Share an in-flight check between callers rather than launching overlapping requests.
// RU: При одновременных вызовах используем уже запущенную проверку вместо дублирования запросов.
let inFlight: Promise<void> | null = null

export const useHealth = create<HealthState>((set) => ({
  lastHealth: null,
  checkedAt: null,
  checking: false,

  reset: () => set({ lastHealth: null, checkedAt: null, checking: false }),

  check: async () => {
    if (inFlight) return inFlight
    const { activeConnection, client, clientBase } = useConnections.getState()
    if (!activeConnection || !client) {
      set({ lastHealth: null, checkedAt: null, checking: false })
      return
    }
    const connectionId = activeConnection.id
    inFlight = (async () => {
      set({ checking: true })
      let server: FailureKind | null = null
      try {
        await client.global.health(HEALTH_TIMEOUT_MS)
      } catch (error) {
        server = classifyFailure(error)
      }
      // EN: Ask the launcher only after a failed server check: it distinguishes a stopped service from an unreachable computer.
      // RU: Обращаемся к лаунчеру только после сбоя проверки сервера: так отличаем остановку сервиса от недоступности компьютера.
      let launcher: LauncherProbe | null = null
      if (server !== null && canStartFromPhone(activeConnection)) {
        launcher = await probeLauncher({
          serverUrl: activeConnection.url,
          launcherPort: activeConnection.launcherPort as number,
          auth: clientBase?.auth,
          tunnel: !!activeConnection.tunnelTopic,
        })
      }
      // EN: Ignore a result from a different selected computer; it must not overwrite the current connection status.
      // RU: Игнорируем результат от другого компьютера: он не должен перезаписать статус текущего подключения.
      if (useConnections.getState().activeConnection?.id !== connectionId) {
        set({ checking: false })
        return
      }
      set({ lastHealth: combineProbes(server, launcher), checkedAt: Date.now(), checking: false })
    })().finally(() => {
      inFlight = null
    })
    return inFlight
  },
}))
