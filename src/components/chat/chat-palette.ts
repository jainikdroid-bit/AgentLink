/** Local chat tokens. Graphite surfaces recede; teal marks interactive state. */
const dark = {
  canvas: "#171B1C", surface: "#202725", raised: "#28312E", edge: "#35413D",
  ink: "#F3F0E7", muted: "#A9B6AE", accent: "#79D4BD", accentInk: "#112D26",
  danger: "#F2A5A4", dangerSurface: "#422F31",
} as const

const light = {
  canvas: "#F7F6F0", surface: "#FFFFFF", raised: "#EBEFE9", edge: "#CFD8D0",
  ink: "#212824", muted: "#4F6259", accent: "#216A59", accentInk: "#FFFFFF",
  danger: "#9E4146", dangerSurface: "#FAE8E8",
} as const

export const chatColors = { dark, light } as const
export const getChatColors = (isDark: boolean) => isDark ? dark : light
