// EN: Show a blocking spinner only when switching to a different session or when no session is loaded. On navigation refocus, refresh the same session in the background so existing messages and live updates stay visible.
// RU: Показываем перекрывающий экран индикатор только при смене беседы или её первой загрузке. При возврате в ту же беседу обновляем её в фоне, чтобы сообщения и новые события оставались видны.
export function isColdSessionLoad(currentSessionID: string | null | undefined, targetSessionID: string): boolean {
  return currentSessionID !== targetSessionID
}

// EN: Apply a live event only when it identifies the currently bound session. Missing IDs never match.
// RU: Применяем событие потока только для текущей беседы. Отсутствующие идентификаторы никогда не считаем совпадением.
export function isLiveEventForSession(
  eventSessionID: string | null | undefined,
  activeSessionID: string | null | undefined,
): boolean {
  return !!eventSessionID && !!activeSessionID && eventSessionID === activeSessionID
}
