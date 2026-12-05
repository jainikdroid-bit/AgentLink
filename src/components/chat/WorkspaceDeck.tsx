import { View, Text, StyleSheet, TouchableOpacity } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { useWorkspaceTheme } from "../../theme/workspace"
import { ConnectionStatusChip } from "../ConnectionStatus"

type ActionProps = {
  icon: keyof typeof Ionicons.glyphMap
  label: string
  onPress: () => void
  testID: string
}

function WorkspaceAction({ icon, label, onPress, testID }: ActionProps) {
  const p = useWorkspaceTheme()
  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.65} accessibilityRole="button"
      style={styles.shortcut} testID={testID}>
      <Ionicons name={icon} size={19} color={p.cyan} />
      <Text style={[styles.shortcutText, { color: p.text }]} numberOfLines={1}>{label}</Text>
      <Ionicons name="chevron-forward" size={14} color={p.muted} />
    </TouchableOpacity>
  )
}

export function WorkspaceHeading() {
  const p = useWorkspaceTheme()
  const { t } = useTranslation()
  return (
    <View style={styles.heading}>
      <View style={styles.headingText}>
        <Text style={[styles.wordmark, { color: p.muted }]}>AgentLink</Text>
        <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
          {t("nav.sessionsTab")}
        </Text>
      </View>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={[styles.mark, { borderColor: p.border, backgroundColor: p.surface }]}>
        <Ionicons name="git-network-outline" size={23} color={p.cyan} />
      </View>
    </View>
  )
}

interface Props {
  host: string
  project?: string
  canManage: boolean
  busy: boolean
  onPickProject: () => void
  onConnections: () => void
  onAgents: () => void
  onPhoneModels: () => void
  onCreate: () => void
  onCreateOptions: () => void
}

export function WorkspaceDeck({
  host, project, canManage, busy, onPickProject, onConnections, onAgents, onPhoneModels, onCreate, onCreateOptions,
}: Props) {
  const p = useWorkspaceTheme()
  const { t } = useTranslation()
  return (
    <View style={styles.deck}>
      <View style={[styles.context, { backgroundColor: p.surface, borderColor: p.border }]}>
        <View style={styles.hostRow}>
          <Ionicons name="desktop-outline" size={18} color={p.muted} />
          <Text style={[styles.host, { color: p.text }]} numberOfLines={1}>{host}</Text>
          <View style={styles.status}><ConnectionStatusChip /></View>
        </View>
        <TouchableOpacity accessibilityRole="button" activeOpacity={0.65}
          style={[styles.projectRow, { borderTopColor: p.border }]} onPress={onPickProject}
          onLongPress={onConnections} testID="connection-status-bar">
          <Ionicons name="folder-open-outline" size={19} color={p.cyan} />
          <View style={styles.projectText}>
            <Text style={[styles.contextLabel, { color: p.muted }]}>{t("sessionsList.newSessionModal.currentProjectLabel")}</Text>
            <Text style={[styles.project, { color: p.text }]} numberOfLines={1}>
              {project || t("sessionsList.newSessionModal.serverDefault")}
            </Text>
          </View>
          <Ionicons name="chevron-expand" size={17} color={p.muted} />
        </TouchableOpacity>
      </View>

      <View style={[styles.createBar, { backgroundColor: p.cyan }, busy && styles.disabled]}>
        <TouchableOpacity accessibilityRole="button" style={styles.create} disabled={busy}
          onPress={onCreate} onLongPress={onCreateOptions} delayLongPress={500} testID="new-session-fab">
          <Ionicons name="add" size={23} color={p.bg} />
          <Text style={[styles.createLabel, { color: p.bg }]} numberOfLines={1}>{t("sessionsList.newSessionModal.title")}</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={t("sessionsList.newSessionModal.browseFoldersLabel")}
          style={[styles.createOptions, { borderColor: p.bg + "30" }]}
          disabled={busy} onPress={onCreateOptions} testID="new-session-options">
          <Ionicons name="chevron-down" size={19} color={p.bg} />
        </TouchableOpacity>
      </View>

      <View style={[styles.shortcuts, { borderColor: p.border }]}>
        {canManage && (
          <>
            <WorkspaceAction icon="terminal-outline" label={t("acp.title")} onPress={onAgents} testID="open-agents" />
            <View style={[styles.verticalRule, { backgroundColor: p.border }]} />
          </>
        )}
        <WorkspaceAction icon="swap-horizontal-outline" label={t("nav.connectionsTab")} onPress={onConnections} testID="workspace-connections" />
      </View>
      <View style={[styles.shortcuts, { borderColor: p.border }]}>
        <WorkspaceAction icon="phone-portrait-outline" label={t("workspace.phoneModels")} onPress={onPhoneModels} testID="workspace-phone-models" />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  heading: { flexDirection: "row", alignItems: "flex-end", gap: 12, marginHorizontal: 20, paddingTop: 16, paddingBottom: 17 },
  headingText: { flex: 1 },
  wordmark: { fontWeight: "700", fontSize: 11, letterSpacing: 2, textTransform: "uppercase", marginBottom: 4 },
  title: { fontSize: 34, fontWeight: "700", letterSpacing: -1.3 },
  mark: { height: 45, width: 45, borderWidth: 1, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  deck: { marginHorizontal: 20, gap: 10 },
  context: { borderWidth: 1, borderRadius: 14 },
  hostRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 13, minHeight: 48, gap: 9 },
  host: { flex: 1, fontSize: 14, fontWeight: "600" },
  status: { flexShrink: 1, maxWidth: "48%" },
  projectRow: { borderTopWidth: StyleSheet.hairlineWidth, flexDirection: "row", alignItems: "center", minHeight: 58, paddingHorizontal: 13, paddingVertical: 8, gap: 10 },
  projectText: { flex: 1 },
  contextLabel: { fontSize: 11, marginBottom: 2 },
  project: { fontSize: 15, fontWeight: "700" },
  createBar: { flexDirection: "row", alignItems: "center", borderRadius: 12, overflow: "hidden" },
  create: { flex: 1, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 14, minHeight: 48 },
  createLabel: { flexShrink: 1, fontSize: 15, fontWeight: "700" },
  createOptions: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center", borderLeftWidth: 1 },
  disabled: { opacity: 0.6 },
  shortcuts: { flexDirection: "row", alignItems: "center", borderBottomWidth: StyleSheet.hairlineWidth },
  shortcut: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingHorizontal: 4 },
  shortcutText: { flex: 1, fontSize: 13, fontWeight: "600" },
  verticalRule: { width: StyleSheet.hairlineWidth, height: 24, marginHorizontal: 7 },
})
