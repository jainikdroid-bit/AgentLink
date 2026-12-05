export const THEME_IDS = ["system", "cyber", "paper", "aurora", "nebula", "ember"] as const
export type ThemeId = (typeof THEME_IDS)[number]

export interface ThemePalette {
  id: ThemeId
  name: string
  scheme: "light" | "dark"
  onAccent: string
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
  scheme: "dark" as const,
  onAccent: "#14221e",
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

export type ConcreteTheme = Exclude<ThemeId, "system">
export const PALETTES: Record<ConcreteTheme, ThemePalette> = {
  cyber: {
    id: "cyber",
    name: "Graphite",
    ...BASE,
  },
  paper: {
    id: "paper",
    name: "Paper",
    scheme: "light",
    onAccent: "#ffffff",
    bg: "#f7f7f5",
    surface: "#ffffff",
    surface2: "#eceeeb",
    border: "#ced3cf",
    borderGlow: "#798780",
    text: "#242925",
    muted: "#545f57",
    cyan: "#15654e",
    cyanDim: "#2b6f5c",
    magenta: "#505b56",
    green: "#206943",
    amber: "#8a500c",
    red: "#a33240",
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
    : "system"
}

export function paletteFor(theme: unknown, systemDark: boolean): ThemePalette {
  const resolved = resolveTheme(theme)
  return PALETTES[resolved === "system" ? (systemDark ? "cyber" : "paper") : resolved]
}
