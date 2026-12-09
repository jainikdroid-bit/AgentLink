// EN: Build OpenCode credentials separately from the connection store so the default can be tested without Expo or Metro.
// RU: Собираем учётные данные OpenCode отдельно от хранилища подключений, чтобы проверить значения по умолчанию без Expo и Metro.

export interface BasicAuth {
  username: string
  password: string
}

// EN: Quick Connect asks only for a password. Use OpenCode's default username when none is supplied, so the caller still sends Basic auth.
// RU: Быстрое подключение запрашивает только пароль. Если имя не введено, берём стандартное имя OpenCode, чтобы клиент всё равно отправил заголовок Basic.
// EN: Do not trim the password; spaces may be intentional.
// RU: Не убираем пробелы из пароля: они могут быть его частью.
export function buildAuth(
  username: string | null | undefined,
  password: string | null | undefined,
): BasicAuth | undefined {
  if (!password) return undefined
  return { username: username?.trim() || "opencode", password }
}
