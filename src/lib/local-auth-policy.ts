export interface AuthSettings {
  requireBiometric: boolean
  requireBiometricForMessages: boolean
}

export const DEFAULT_AUTH_SETTINGS: AuthSettings = {
  requireBiometric: false,
  requireBiometricForMessages: false,
}

// EN: New installs have no saved record. An invalid existing record must not disable the lock.
// RU: У новой установки записи ещё нет. Повреждённая существующая запись не должна отключать блокировку.
export function readAuthSettings(raw: string | null): AuthSettings {
  if (raw === null) return { ...DEFAULT_AUTH_SETTINGS }
  const value: unknown = JSON.parse(raw)
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid app lock settings")
  const { requireBiometric, requireBiometricForMessages } = value as Partial<AuthSettings>
  if (typeof requireBiometric !== "boolean" ||
      (requireBiometricForMessages !== undefined && typeof requireBiometricForMessages !== "boolean")) {
    throw new Error("Invalid app lock settings")
  }
  return { requireBiometric, requireBiometricForMessages: requireBiometricForMessages ?? false }
}

// EN: An unavailable sensor is not authorization. If needed, defer verification to the OS prompt.
// RU: Недоступный датчик не означает, что вход разрешён. При необходимости проверку выполняет системный диалог.
export function localAuthAction(
  settings: AuthSettings | null,
  unlocked: boolean,
  scope: "app" | "message",
): "allow" | "prompt" | "deny" {
  if (!settings || (scope === "message" && !unlocked)) return "deny"
  if (!settings.requireBiometric) return "allow"
  if (scope === "app") return unlocked ? "allow" : "prompt"
  return settings.requireBiometricForMessages ? "prompt" : "allow"
}
