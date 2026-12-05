export const THEME_IDS = ["cyber", "aurora", "nebula", "ember"] as const
export type ThemeId = (typeof THEME_IDS)[number]

export interface ThemePalette {
  id: ThemeId
  name: string
  bg: string
  surface: string
  surface2: string
  border: string
  borderGlow: string
  text: string
  muted: string
  cyan: string
  cyanDim: string
  magenta: string
  green: string
  amber: string
  red: string
}

const BASE = {
  bg: "#191b1d",
  surface: "#202224",
  surface2: "#2a2d2f",
  border: "#34383a",
  borderGlow: "#485353",
  text: "#f0eee9",
  muted: "#a4a8a6",
  cyan: "#92cfbc",
  cyanDim: "#5c9f8d",
  magenta: "#b7c1bc",
  green: "#83c5a6",
  amber: "#e5ba76",
  red: "#e88d8e",
}

export const PALETTES: Record<ThemeId, ThemePalette> = {
  cyber: {
    id: "cyber",
    name: "Cyber",
    ...BASE,
  },
  aurora: {
    id: "aurora",
    name: "Aurora",
    ...BASE,
    bg: "#071310",
    surface: "#10221D",
    surface2: "#18332B",
    border: "#2B493E",
    borderGlow: "#285B4B",
    text: "#E6F6ED",
    muted: "#A0BCAF",
    cyan: "#75EBC2",
    cyanDim: "#247D65",
    magenta: "#B8E986",
  },
  nebula: {
    id: "nebula",
    name: "Nebula",
    ...BASE,
    bg: "#100C1D",
    surface: "#1B142D",
    surface2: "#291F40",
    border: "#423455",
    borderGlow: "#53437B",
    text: "#F0EAFE",
    muted: "#B7ABCF",
    cyan: "#BEA5FF",
    cyanDim: "#7652B5",
    magenta: "#F4A6DC",
  },
  ember: {
    id: "ember",
    name: "Ember",
    ...BASE,
    bg: "#17110D",
    surface: "#251B15",
    surface2: "#38271C",
    border: "#513A2A",
    borderGlow: "#754B2C",
    text: "#FFF0DF",
    muted: "#C8B2A1",
    cyan: "#FFC080",
    cyanDim: "#985421",
    magenta: "#F1A28D",
  },
}

export function resolveTheme(value: unknown): ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value)
    ? (value as ThemeId)
    : "cyber"
}

function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace("#", "")
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean
  const num = parseInt(full, 16)
  if (Number.isNaN(num)) return "34, 211, 238"
  return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`
}

export function applyTheme(themeId: ThemeId): ThemePalette {
  const palette = PALETTES[resolveTheme(themeId)]
  const root = document.documentElement
  root.dataset.theme = palette.id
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
