import { useTheme } from "./useTheme"
import { useSettings } from "../stores/settings"

export function useWorkspaceTheme() {
  const active = useTheme()
  const isDefault = useSettings((state) => state.theme === "cyber")
  return isDefault ? {
    ...active,
    bg: "#171B1C",
    surface: "#202725",
    surface2: "#283230",
    border: "#35413D",
    text: "#F3F0E7",
    muted: "#A9B6AE",
    cyan: "#79D4BD",
  } : active
}
