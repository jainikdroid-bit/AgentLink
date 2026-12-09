// EN: Normalize an optional OpenCode endpoint before the directory browser displays pinned roots. Old servers may not implement the endpoint.
// RU: Подготавливаем ответ необязательного метода OpenCode перед показом закреплённых папок. На старых серверах этого метода может не быть.

export interface FileRoot {
  path: string
  label: string
}

function isPlausibleRoot(value: unknown): value is { path: string; label: unknown } {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.path === "string" && candidate.path.length > 0
}

// EN: Reject entries without a path, keep the first occurrence of each path, and use the path when no display label was supplied. No response means an empty list.
// RU: Отбрасываем записи без пути, сохраняем первое вхождение каждого пути и используем путь вместо отсутствующей подписи. Если ответа нет, возвращаем пустой список.
export function normalizeRoots(raw: unknown): FileRoot[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const roots: FileRoot[] = []
  for (const item of raw) {
    if (!isPlausibleRoot(item)) continue
    if (seen.has(item.path)) continue
    seen.add(item.path)
    const label = typeof item.label === "string" && item.label.trim() ? item.label : item.path
    roots.push({ path: item.path, label })
  }
  return roots
}
