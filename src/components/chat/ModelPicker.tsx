import { useTheme, useThemedStyles } from "../../theme/useTheme"
import { useState, useCallback, useMemo } from "react"
import { View, Text, TouchableOpacity, StyleSheet } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import BottomSheet, { BottomSheetBackdrop, BottomSheetSectionList, BottomSheetTextInput } from "@gorhom/bottom-sheet"
import { useTranslation } from "react-i18next"
import { countBySource, type SourceFilter } from "../../lib/model-source"

import { modelSections, selectedModel, type ModelItem, type ModelProvider } from "./model-picker-groups"
interface Props {
  providers: ModelProvider[]
  selected: { providerID: string; modelID: string } | null
  isDark: boolean
  onSelect: (providerID: string, modelID: string) => void
  sheetRef: React.RefObject<BottomSheet | null>
}

export function ModelPicker({ providers, selected, isDark, onSelect, sheetRef }: Props) {
  const palette = useTheme()
  const s = useThemedStyles(baseStyles)
  const { t } = useTranslation()
  const [search, setSearch] = useState("")
  const [source, setSource] = useState<SourceFilter>("all")
  const safeProviders = useMemo(() => Array.isArray(providers) ? providers : [], [providers])
  const counts = useMemo(() => countBySource(safeProviders), [safeProviders])

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const sections = useMemo(() => modelSections(safeProviders, source, search, expanded), [safeProviders, source, search, expanded])
  const activeModel = useMemo(() => selectedModel(safeProviders, selected), [safeProviders, selected])
  const toggle = (id: string) => setExpanded(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const handleSelect = useCallback(
    (providerID: string, modelID: string) => {
      onSelect(providerID, modelID)
      setSearch("")
      sheetRef.current?.close()
    },
    [onSelect, sheetRef],
  )

  return (
    <BottomSheet
      ref={sheetRef}
      index={-1}
      snapPoints={["50%", "80%"]}
      // See DirectoryBrowserSheet.tsx for why this is required alongside
      // static snapPoints (issue #104): without it the sheet can never open.
      enableDynamicSizing={false}
      enablePanDownToClose
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      backgroundStyle={isDark ? s.sheetDark : s.sheet}
      handleIndicatorStyle={{ backgroundColor: isDark ? palette.muted : "#cccccc" }}
      backdropComponent={(props) => (
        <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.5} />
      )}
      onChange={(idx) => {
        if (idx === -1) {
          setSearch("")
          setExpanded(new Set())
        }
      }}
    >
      <View style={s.header}>
        <Text style={[s.title, isDark && s.textWhite]}>{t("chat.modelPicker.title")}</Text>
        {activeModel && <View style={s.current} testID="model-current-selection" accessible accessibilityState={{ selected: true }}>
          <Ionicons name="checkmark-circle" size={18} color={palette.cyan} />
          <View style={s.rowText}>
            <Text style={[s.rowName, isDark && s.textWhite]} numberOfLines={1}>{activeModel.modelName}</Text>
            <Text style={[s.rowProvider, isDark && s.metaDark]} numberOfLines={1}>{activeModel.providerName}</Text>
          </View>
        </View>}
        <View style={s.sourceRow} testID="model-source-filter">
          {(["all", "local", "cloud"] as const).map((key) => (
            <TouchableOpacity
              key={key}
              style={[s.sourceChip, isDark && s.sourceChipDark, source === key && s.sourceChipActive]}
              onPress={() => setSource(key)}
              testID={`model-source-${key}`}
            >
              <Text style={[s.sourceText, isDark && s.textWhite, source === key && s.sourceTextActive]}>
                {t(`chat.modelPicker.source.${key}`)} · {counts[key]}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        <BottomSheetTextInput
          style={[s.search, isDark && s.searchDark]}
          placeholder={t("chat.modelPicker.searchPlaceholder")}
          placeholderTextColor={isDark ? palette.muted : palette.muted}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          autoCapitalize="none"
        />
      </View>
      <BottomSheetSectionList
        sections={sections}
        keyExtractor={(item: ModelItem) => `${item.providerID}/${item.modelID}`}
        renderSectionHeader={({ section }: { section: ReturnType<typeof modelSections>[number] }) => (
          <TouchableOpacity style={[s.sectionHeader, isDark && s.sectionHeaderDark]}
            onPress={() => toggle(section.key)} disabled={!!search.trim()}
            accessibilityRole="button" accessibilityState={{ expanded: section.open, disabled: !!search.trim() }}
            testID={`model-provider-${section.key}`}>
            <Ionicons name={section.open ? "chevron-down" : "chevron-forward"} size={16} color={palette.muted} />
            <Text style={[s.sectionTitle, isDark && s.metaDark]} numberOfLines={1}>{section.title}</Text>
            {section.local ? (
              <View style={s.localBadge}>
                <Ionicons name="hardware-chip-outline" size={12} color="#16a34a" />
                <Text style={s.localBadgeText}>{t("chat.modelPicker.localBadge")}</Text>
              </View>
            ) : null}
            <Text style={[s.rowProvider, isDark && s.metaDark]}>{section.count}</Text>
          </TouchableOpacity>
        )}
        renderItem={({ item }: { item: ModelItem }) => {
          const active = selected?.providerID === item.providerID && selected?.modelID === item.modelID
          return (
            <TouchableOpacity
              style={[s.row, isDark && s.rowDark, active && (isDark ? s.rowSelectedDark : s.rowSelected)]}
              onPress={() => handleSelect(item.providerID, item.modelID)}
              testID={`model-option-${item.providerID}-${item.modelID}`}
            >
              <View style={s.rowText}>
                <Text style={[s.rowName, isDark && s.textWhite]} numberOfLines={1}>
                  {item.modelName || item.modelID}
                </Text>
                <Text style={[s.rowProvider, isDark && s.metaDark]}>{item.providerName || item.providerID}</Text>
              </View>
              {active && <Ionicons name="checkmark-circle" size={20} color={palette.cyan} />}
            </TouchableOpacity>
          )
        }}
        contentContainerStyle={s.content}
        stickySectionHeadersEnabled
      />
    </BottomSheet>
  )
}

const baseStyles = StyleSheet.create({
  sheet: { backgroundColor: "#ffffff" },
  sheetDark: { backgroundColor: "#0d1018" },
  header: { paddingHorizontal: 16, paddingBottom: 12, gap: 10 },
  title: { fontSize: 18, fontWeight: "700", color: "#07080c" },
  textWhite: { color: "#ffffff" },
  search: {
    backgroundColor: "#141926",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    color: "#07080c",
  },
  searchDark: { backgroundColor: "#1c2333", color: "#ffffff" },
  content: { paddingBottom: 40 },
  current: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5 },
  sectionHeader: {
    backgroundColor: "#141926",
    paddingHorizontal: 16,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  localBadge: { flexDirection: "row", alignItems: "center", gap: 3 },
  localBadgeText: { fontSize: 11, fontWeight: "600", color: "#16a34a" },
  sourceRow: { flexDirection: "row", gap: 8 },
  sourceChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1c2333",
  },
  sourceChipDark: { borderColor: "#404040" },
  sourceChipActive: { backgroundColor: "#22d3ee", borderColor: "#22d3ee" },
  sourceText: { fontSize: 13, color: "#525252" },
  sourceTextActive: { color: "#ffffff", fontWeight: "600" },
  sectionHeaderDark: { backgroundColor: "#0a0d14" },
  sectionTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
    color: "#8a93a8",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  metaDark: { color: "#8a93a8" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#1c2333",
  },
  rowDark: { borderBottomColor: "#1c2333" },
  rowSelected: { backgroundColor: "#141926" },
  rowSelectedDark: { backgroundColor: "#0c1a26" },
  rowText: { flex: 1 },
  rowName: { fontSize: 15, fontWeight: "500", color: "#07080c" },
  rowProvider: { fontSize: 12, color: "#8a93a8", marginTop: 1 },
})
