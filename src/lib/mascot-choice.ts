// Which character the app shows in empty states, the status line and the runner game.
// Pure module (no React) so the stored value can be validated in unit tests.

export const MASCOT_KINDS = ["cheri", "rig", "byte", "orbit"] as const
export type MascotKind = (typeof MASCOT_KINDS)[number]

/** Cheri, the cat-eared girl, is the default since 0.16; RIG stays available in Settings. */
export const DEFAULT_MASCOT: MascotKind = "cheri"

export function isMascotKind(value: unknown): value is MascotKind {
  return typeof value === "string" && (MASCOT_KINDS as readonly string[]).includes(value)
}

/** Settings stored by an older or newer build may hold an unknown value: fall back to the default. */
export function resolveMascot(value: unknown): MascotKind {
  return isMascotKind(value) ? value : DEFAULT_MASCOT
}

/** Before unification, the floating character and the inline mascot were saved separately. */
export function resolveStoredMascot(mascot: unknown, legacyAvatar: unknown): MascotKind {
  if (legacyAvatar === "byte" || legacyAvatar === "orbit") return legacyAvatar
  return resolveMascot(mascot)
}

export function floatingCharacter(mascot: MascotKind): Exclude<MascotKind, "rig"> | null {
  return mascot === "rig" ? null : mascot
}

/** Keep small onboarding forms and the camera clear without changing the saved mascot. */
export function allowsFloatingMascot(pathname: string): boolean {
  return pathname !== "/settings" && pathname !== "/pair-code" && pathname !== "/scan" &&
    pathname !== "/connect" && pathname !== "/connection" && !pathname.startsWith("/connection/")
}
