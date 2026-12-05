import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { getChatColors } from "./chat-palette"

interface Props {
  isDark: boolean
  /** Tapping a suggestion fills the composer without sending it. */
  onPick: (text: string) => void
}

const SUGGESTIONS = [
  ["explain", "book-outline"],
  ["bugs", "search-outline"],
  ["tests", "checkmark-circle-outline"],
  ["changes", "git-compare-outline"],
] as const

/** Quiet, scrollable starting points that leave room for the keyboard. */
export function EmptyState({ isDark, onPick }: Props) {
  const { t } = useTranslation()
  const color = getChatColors(isDark)

  return (
    <View style={s.wrap} pointerEvents="box-none">
      <ScrollView
        contentContainerStyle={s.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={s.content}>
          <View style={[s.marker, { borderColor: color.edge, backgroundColor: color.surface }]} accessible={false}>
            <Ionicons name="chatbox-ellipses-outline" size={20} color={color.accent} />
          </View>
          <Text style={[s.title, { color: color.ink }]} accessibilityRole="header">{t("session.empty.title")}</Text>
          <Text style={[s.hint, { color: color.muted }]}>{t("session.empty.hint")}</Text>
          <View style={[s.suggestions, { borderColor: color.edge }]}>
            {SUGGESTIONS.map(([key, icon]) => {
              const text = t(`session.empty.suggestions.${key}`)
              return (
                <TouchableOpacity
                  key={key}
                  style={[s.suggestion, { borderColor: color.edge }]}
                  onPress={() => onPick(text)}
                  accessibilityRole="button"
                  activeOpacity={0.65}
                  testID={`empty-suggestion-${key}`}
                >
                  <Ionicons name={icon} size={17} color={color.accent} />
                  <Text style={[s.suggestionText, { color: color.ink }]}>{text}</Text>
                  <Ionicons name="arrow-up-outline" size={15} color={color.muted} />
                </TouchableOpacity>
              )
            })}
          </View>
        </View>
      </ScrollView>
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { ...StyleSheet.absoluteFillObject },
  scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 24, paddingVertical: 20 },
  content: { alignSelf: "center", width: "100%", maxWidth: 480 },
  marker: { width: 40, height: 40, borderWidth: 1, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 26, lineHeight: 32, letterSpacing: -0.5, fontWeight: "700", marginTop: 16 },
  hint: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  suggestions: { marginTop: 20, borderTopWidth: StyleSheet.hairlineWidth },
  suggestion: { minHeight: 44, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  suggestionText: { flex: 1, fontSize: 14, lineHeight: 19 },
})
