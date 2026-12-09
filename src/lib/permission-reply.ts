// EN: Translate notification actions and pending requests into UI state without React or native dependencies.
// RU: Преобразуем действия из уведомлений и ожидающие запросы в состояние интерфейса без React и нативных зависимостей.

import type { PendingPermission } from "./permissions"

export type PermissionReply = "once" | "always" | "reject"

export const PERMISSION_CATEGORY_ID = "permission-request"
export const ACTION_ALLOW = "permission-allow"
export const ACTION_DENY = "permission-deny"

// EN: A notification accepts or rejects only the current request. A persistent permission is not offered from there.
// RU: Из уведомления можно разрешить или отклонить только текущий запрос. Постоянное разрешение здесь недоступно.
export function replyFromAction(actionIdentifier: string): PermissionReply | null {
  if (actionIdentifier === ACTION_ALLOW) return "once"
  if (actionIdentifier === ACTION_DENY) return "reject"
  return null
}

// EN: Preserve the provided session order and the arrival order within each session.
// RU: Сохраняем исходный порядок бесед и порядок поступления запросов внутри каждой беседы.
export function flattenPending(pending: Record<string, PendingPermission[]>): PendingPermission[] {
  return Object.values(pending).flat()
}

// EN: Skip the open chat to avoid showing its permission prompt twice; count additional requests from other sessions.
// RU: Не включаем открытую беседу, чтобы не показать её запрос дважды. Считаем оставшиеся запросы из других бесед.
export function bannerState(
  pending: Record<string, PendingPermission[]>,
  openSessionId: string | null,
): { current: PendingPermission; more: number } | null {
  const visible = flattenPending(pending).filter((p) => p.sessionID !== openSessionId)
  return visible.length ? { current: visible[0], more: visible.length - 1 } : null
}

// EN: Read the session ID only from a session route; ignore the rest of the navigation path.
// RU: Извлекаем идентификатор только из маршрута беседы, не учитывая остальную часть пути.
export function sessionIdFromPath(pathname: string): string | null {
  const m = /^\/session\/([^/?#]+)/.exec(pathname)
  return m ? decodeURIComponent(m[1]) : null
}

// EN: Keep the notification summary bounded independently of the server-provided label and patterns.
// RU: Ограничиваем длину текста уведомления независимо от названия и шаблонов, полученных с сервера.
export function describePermission(p: Pick<PendingPermission, "permission" | "patterns">, max = 140): string {
  const text = [p.permission, p.patterns.join(", ")].filter(Boolean).join(": ")
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
