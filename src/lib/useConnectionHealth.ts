import { useEffect } from "react"
import { AppState } from "react-native"
import { useConnections } from "../stores/connections"
import { useHealth } from "../stores/health"

const CHECK_EVERY_MS = 15_000

// EN: The root layout polls only in the foreground and only with a selected connection; resuming starts with an immediate check.
// RU: Корневой экран запускает проверки только на переднем плане и при выбранном подключении. При возврате в приложение первая проверка идёт сразу.
export function useConnectionHealth() {
  const connectionId = useConnections((s) => s.activeConnection?.id ?? null)
  useEffect(() => {
    // EN: Clear the previous connection's status before starting checks for the new selection.
    // RU: Сбрасываем статус прежнего подключения, прежде чем проверять новое.
    useHealth.getState().reset()
    if (!connectionId) return
    let timer: ReturnType<typeof setInterval> | null = null
    const start = () => {
      if (timer) return
      void useHealth.getState().check()
      timer = setInterval(() => void useHealth.getState().check(), CHECK_EVERY_MS)
    }
    const stop = () => {
      if (timer) clearInterval(timer)
      timer = null
    }
    if (AppState.currentState === "active") start()
    const sub = AppState.addEventListener("change", (state) => (state === "active" ? start() : stop()))
    return () => {
      stop()
      sub.remove()
    }
  }, [connectionId])
}
