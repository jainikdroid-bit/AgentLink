import { paletteFor, PALETTES as CONCRETE_PALETTES, resolveTheme, type ThemeId, type ThemePalette } from "../shared/theme-colors"
export { resolveTheme, THEME_IDS, type ThemeId } from "../shared/theme-colors"

export const PALETTES: Record<ThemeId, ThemePalette> = {
  ...CONCRETE_PALETTES,
  get system() { return paletteFor("system", globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true) },
}

function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace("#", "")
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean
  const num = parseInt(full, 16)
  if (Number.isNaN(num)) return "34, 211, 238"
  return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`
}

let selectedTheme: ThemeId = "system"
let systemPreference: MediaQueryList | undefined

function renderTheme(themeId: ThemeId): ThemePalette {
  const palette = paletteFor(themeId, systemPreference?.matches ?? true)
  const root = document.documentElement
  root.dataset.theme = palette.id
  root.dataset.themePreference = themeId
  root.style.colorScheme = palette.scheme
  root.style.setProperty("--on-accent", palette.onAccent)
  root.style.setProperty("--bg", palette.bg)
  root.style.setProperty("--surface", palette.surface)
  root.style.setProperty("--surface2", palette.surface2)
  root.style.setProperty("--border", palette.border)
  root.style.setProperty("--border-glow", palette.borderGlow)
  root.style.setProperty("--text", palette.text)
  root.style.setProperty("--muted", palette.muted)
  root.style.setProperty("--cyan", palette.cyan)
  root.style.setProperty("--cyan-rgb", hexToRgbTriplet(palette.cyan))
  root.style.setProperty("--cyan-dim", palette.cyanDim)
  root.style.setProperty("--magenta", palette.magenta)
  root.style.setProperty("--magenta-rgb", hexToRgbTriplet(palette.magenta))
  root.style.setProperty("--green", palette.green)
  root.style.setProperty("--amber", palette.amber)
  root.style.setProperty("--red", palette.red)
  document.body.style.backgroundColor = palette.bg
  document.body.style.color = palette.text
  return palette
}

export function applyTheme(themeId: ThemeId): ThemePalette {
  selectedTheme = resolveTheme(themeId)
  if (!systemPreference && typeof globalThis.matchMedia === "function") {
    systemPreference = globalThis.matchMedia("(prefers-color-scheme: dark)")
    systemPreference.addEventListener("change", () => {
      if (selectedTheme === "system") renderTheme(selectedTheme)
    })
  }
  return renderTheme(selectedTheme)
}
