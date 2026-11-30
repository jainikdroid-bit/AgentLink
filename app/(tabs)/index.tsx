import { useTheme, useThemedStyles } from "../../src/theme/useTheme"
import { useCallback, useMemo, useState, useRef, useEffect, useReducer } from "react"
import {
  View,
  Text,
  FlatList,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  useColorScheme,
  RefreshControl,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Linking,
  BackHandler,
} from "react-native"
import { router, useFocusEffect, useNavigation } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { useSessions } from "../../src/stores/sessions"
import { useConnections } from "../../src/stores/connections"
import { useEvents } from "../../src/stores/events"
import { useCatalog } from "../../src/stores/catalog"
import type BottomSheet from "@gorhom/bottom-sheet"
import type { Session, Project } from "../../src/lib/sdk"
import { DirectorySwitcher, DirectoryBrowserSheet } from "../../src/components/chat"
import { groupByDirectory } from "../../src/lib/session-grouping"
import { displaySessionTitle, sessionModelSearchText, isDefaultSessionTitle, type SessionPresentation } from "../../src/lib/session-presentation"
import { UpdateBanner } from "../../src/components/UpdateBanner"
import { nameOf } from "../../src/lib/path-utils"
import { SETUP_GUIDE_URL } from "../../src/lib/links"
import { Mascot } from "../../src/components/Mascot"
import { RunnerGame } from "../../src/components/RunnerGame"
import { filterSessions, splitPinned, togglePin, parsePinned, PINNED_KEY } from "../../src/lib/session-filter"
import { EMPTY_SELECTION, selectionReducer, pruneSelection } from "../../src/lib/session-selection"
import { buildMergePrompt } from "../../src/lib/session-merge"
import { encodeReplyHex } from "../../src/lib/reply-link"
import { StartServerBar } from "../../src/components/StartServerBar"
import { ConnectionStatusChip } from "../../src/components/ConnectionStatus"
import { LocalModelBar } from "../../src/components/LocalModelBar"
import { canStartFromPhone } from "../../src/lib/launcher"
import AsyncStorage from "@react-native-async-storage/async-storage"

function formatTime(timestamp: number, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const date = new Date(timestamp)
  const now = new Date()
  const diff = now.getTime() - date.getTime()

  if (diff < 60000) return t("sessionsList.time.justNow")
  if (diff < 3600000) return t("sessionsList.time.minutesAgo", { count: Math.floor(diff / 60000) })
  if (diff < 86400000) return t("sessionsList.time.hoursAgo", { count: Math.floor(diff / 3600000) })
  if (diff < 604800000) return t("sessionsList.time.daysAgo", { count: Math.floor(diff / 86400000) })

  return date.toLocaleDateString()
}

function SessionItem({
  session,
  presentation,
  isDark,
  pinned,
  selecting,
  selected,
  onToggleSelect,
  onEnterSelect,
  onRename,
}: {
  session: Session
  presentation?: SessionPresentation
  pinned: boolean
  isDark: boolean
  selecting: boolean
  selected: boolean
  onToggleSelect: () => void
  onEnterSelect: () => void
  onRename: () => void
}) {
  const palette = useTheme()
  const styles = useThemedStyles(baseStyles)
  const { t } = useTranslation()

  const onPress = () => {
    if (selecting) {
      onToggleSelect()
      return
    }
    router.push({
      pathname: `/session/[id]`,
      params: { id: session.id, ...(session.directory ? { directory: session.directory } : {}) },
    })
  }

  // Long press starts multi-select; pin / rename / delete live under "More" in the selection bar.
  const onLongPress = () => {
    if (!selecting) onEnterSelect()
  }

  // Extract short directory name from session
  const shortDir = session.directory ? nameOf(session.directory) : null
  const model = presentation?.model
  const modelLabel = model ? [model.modelID, model.providerID].filter(Boolean).join(" · ") : t("sessionsList.modelUnknown", { defaultValue: "Model unknown" })

  return (
    <TouchableOpacity
      style={[styles.sessionItem, isDark && styles.sessionItemDark, selected && styles.sessionItemSelected]}
      onPress={onPress}
      onLongPress={onLongPress}
      testID={`session-item-${session.id}`}
      accessibilityState={selecting ? { checked: selected } : undefined}
    >
      {selecting ? (
        <Ionicons
          name={selected ? "checkbox" : "square-outline"}
          size={24}
          color={selected ? palette.cyan : palette.muted}
          style={{ marginRight: 12 }}
          testID={`session-check-${session.id}`}
        />
      ) : null}
      <View style={styles.sessionContent}>
        <View style={styles.sessionHeader}>
          {pinned ? <Ionicons name="pin" size={13} color={palette.cyan} style={{ marginRight: 6 }} /> : null}
          <Text style={[styles.sessionTitle, isDark && styles.textDark]} numberOfLines={2}>
            {displaySessionTitle(session.title, presentation, t("sessionsList.untitledSession"))}
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 5 }}>
          <Ionicons name="hardware-chip-outline" size={14} color={model ? palette.cyan : palette.muted} />
          <Text style={{ flex: 1, color: model ? palette.cyan : palette.muted, fontSize: 12 }} numberOfLines={2}>
            {model ? (presentation?.requestedOnly ? t("sessionsList.modelRequested", { defaultValue: "Requested: {{model}}", model: modelLabel }) : modelLabel) : modelLabel}
            {!!presentation?.otherModels.length && " · " + t("sessionsList.otherModels", { defaultValue: "+{{count}} other models", count: presentation.otherModels.length })}
          </Text>
        </View>
        <View style={styles.sessionMetaRow}>
          <Text style={[styles.sessionMeta, isDark && styles.metaDark]}>
            {formatTime(session.time.updated, t)}
            {/* summary is always present but files defaults to 0 until the
                server populates it — only show the count when it's meaningful,
                matching the SessionInfo panel's `summary.files > 0` guard (#55) */}
            {session.summary && session.summary.files > 0 &&
              ` · ${t("sessionsList.filesCount", { count: session.summary.files })}`}
          </Text>
          {shortDir && (
            <View style={styles.sessionDirBadge}>
              <Ionicons name="folder-outline" size={12} color={isDark ? palette.muted : palette.muted} />
              <Text numberOfLines={1} style={[styles.sessionDirText, isDark && styles.metaDark, {flexShrink:1}]}>{shortDir}</Text>
            </View>
          )}
        </View>
      </View>
      {!selecting && <TouchableOpacity onPress={e => { e.stopPropagation(); onRename() }} accessibilityLabel={t("sessionsList.selection.rename")} hitSlop={6} style={{padding:10, marginLeft:4}}><Ionicons name="create-outline" size={19} color={palette.muted}/></TouchableOpacity>}
      {selecting ? null : <Ionicons name="chevron-forward" size={17} color={palette.muted} />}
    </TouchableOpacity>
  )
}

// Flattened list row — either a collapsible group header or a session.
// A single flat array keeps FlatList's refresh/empty-state handling as-is
// instead of switching to SectionList.
type ListRow =
  | { type: "header"; directory: string; shortName: string; count: number; collapsed: boolean }
  | { type: "session"; session: Session }
  | { type: "pinned-header"; count: number }

function GroupHeader({
  row,
  isDark,
  onToggle,
}: {
  row: { directory: string; shortName: string; count: number; collapsed: boolean }
  isDark: boolean
  onToggle: () => void
}) {
  const palette = useTheme()
  const styles = useThemedStyles(baseStyles)
  return (
    <TouchableOpacity
      style={[styles.groupHeader, isDark && styles.groupHeaderDark]}
      onPress={onToggle}
      activeOpacity={0.7}
    >
      <Ionicons name="folder-outline" size={16} color={isDark ? palette.cyan : palette.cyanDim} />
      <Text style={[styles.groupHeaderText, isDark && styles.textDark]} numberOfLines={1}>
        {row.shortName}
      </Text>
      <Text style={[styles.groupHeaderCount, isDark && styles.metaDark]}>{row.count}</Text>
      <Ionicons
        name={row.collapsed ? "chevron-forward" : "chevron-down"}
        size={16}
        color={isDark ? palette.muted : palette.muted}
      />
    </TouchableOpacity>
  )
}

// Get short directory name (last folder or project name)
function getShortPath(
  project: { path?: { cwd?: string; root?: string; absolute?: string }; name?: string } | null | undefined,
): string {
  if (!project) return ""
  if (project.name) return project.name
  if (!project.path?.absolute) return ""
  const parts = project.path.absolute.split("/").filter(Boolean)
  return parts[parts.length - 1] || project.path.absolute
}

export default function SessionsScreen() {
  const palette = useTheme()
  const styles = useThemedStyles(baseStyles)
  const colorScheme = useColorScheme()
  const isDark = colorScheme === "dark"
  const { t } = useTranslation()
  const [showNewSession, setShowNewSession] = useState(false)
  // "No connection" mini game (RIG RUN): shown in place of the unplugged mascot.
  const [playOffline, setPlayOffline] = useState(false)
  // Setup guide: opens by itself once for someone with no server who has not skipped it.

  const [customDir, setCustomDir] = useState("")
  const [isCreating, setIsCreating] = useState(false)
  const [renaming, setRenaming] = useState<Session | null>(null)
  const [renameText, setRenameText] = useState("")
  const renamingInFlight = useRef(false)
  // Synchronous re-entrancy guard: `isCreating` state lags by a render, so a
  // fast double-tap on the FAB / "Use this folder" would fire two session
  // creates before the disabled state lands. This blocks the second call.
  const creatingInFlight = useRef(false)
  const [serverProjects, setServerProjects] = useState<Project[]>([])

  const { sessions, sessionPresentation, presentationConnection, isLoading, error, loadSessions, createSession, deleteSession } = useSessions()
  const {
    activeConnection,
    client,
    currentProject,
    serverHome,
    refreshProject,
    clientForDirectory,
    switchDirectory,
    addRecentDirectory,
    recentDirectories,
    clientBase,
  } = useConnections()
  const authError = useEvents((s) => s.authError)
  const reconnect = useEvents((s) => s.connect)
  const loadCatalog = useCatalog((s) => s.load)
  const dirSheetRef = useRef<BottomSheet>(null)
  const browserSheetRef = useRef<BottomSheet>(null)
  const [browseStartDir, setBrowseStartDir] = useState<string | null>(null)
  // Shared folder browser is opened either to pick a directory for a new
  // session, or to switch the active connection's directory.
  const [browseMode, setBrowseMode] = useState<"create" | "switch">("create")
  const [refreshing, setRefreshing] = useState(false)
  // Directories collapsed in the grouped session list. Empty by default —
  // all groups start expanded (#67).
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set())

  const [query, setQuery] = useState("")
  const [pinnedIds, setPinnedIds] = useState<string[]>([])
  useEffect(() => {
    AsyncStorage.getItem(PINNED_KEY)
      .then((raw) => setPinnedIds(parsePinned(raw)))
      .catch(() => {})
  }, [])
  const onTogglePin = useCallback((id: string) => {
    setPinnedIds((prev) => {
      const next = togglePin(prev, id)
      AsyncStorage.setItem(PINNED_KEY, JSON.stringify(next)).catch(() => {})
      return next
    })
  }, [])

  const toggleGroup = useCallback((directory: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(directory)) next.delete(directory)
      else next.add(directory)
      return next
    })
  }, [])

  const presentationFor = useCallback((s: Session) => {
    if (presentationConnection !== activeConnection?.id) return undefined
    const entry = sessionPresentation[s.id]
    return entry?.updated === s.time.updated ? entry : undefined
  }, [sessionPresentation, presentationConnection, activeConnection?.id])

  // Flatten sessions into header+item rows. Skip headers entirely when
  // everything lives in one directory — a lone header adds noise, not clarity.
  const rows = useMemo<ListRow[]>(() => {
    const matching = filterSessions(sessions, query, s => `${displaySessionTitle(s.title, presentationFor(s), "")} ${sessionModelSearchText(presentationFor(s))}`)
    const { pinned, rest } = splitPinned(matching, pinnedIds)
    const out: ListRow[] = []
    if (pinned.length > 0) {
      out.push({ type: "pinned-header", count: pinned.length })
      for (const session of pinned) out.push({ type: "session", session })
    }
    const groups = groupByDirectory(rest)
    if (groups.length <= 1) {
      for (const session of rest) out.push({ type: "session", session })
      return out
    }
    for (const group of groups) {
      const collapsed = collapsedDirs.has(group.directory)
      out.push({
        type: "header",
        directory: group.directory,
        shortName: nameOf(group.directory) || group.directory,
        count: group.items.length,
        collapsed,
      })
      if (!collapsed) {
        for (const session of group.items) out.push({ type: "session", session })
      }
    }
    return out
  }, [sessions, collapsedDirs, query, pinnedIds, presentationFor])

  // Fetch server-known projects when the new session modal opens


  useEffect(() => {
    if (!showNewSession || !client) return
    client.project
      .list()
      .then(setServerProjects)
      .catch(() => setServerProjects([]))
  }, [showNewSession, client])

  const handleSwitchDirectory = useCallback(
    async (dir?: string) => {
      await switchDirectory(dir)
      loadSessions()
      refreshProject()
      loadCatalog()
    },
    [switchDirectory, loadSessions, refreshProject, loadCatalog],
  )

  useFocusEffect(
    useCallback(() => {
      if (client) {
        loadSessions()
        refreshProject()
      }
    }, [client, loadSessions, refreshProject]),
  )

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await Promise.all([loadSessions(), refreshProject()])
    } catch (err) {
      console.error("Refresh failed:", err)
    } finally {
      setRefreshing(false)
    }
  }, [loadSessions, refreshProject])

  const handleRename = useCallback((session: Session) => {
    setRenameText(isDefaultSessionTitle(session.title) ? presentationFor(session)?.title || "" : session.title)
    setRenaming(session)
  }, [presentationFor])

  const submitRename = useCallback(async () => {
    const title = renameText.trim()
    if (!title || !renaming || renamingInFlight.current) return
    const renameClient = renaming.directory ? (clientForDirectory(renaming.directory) ?? client) : client
    if (!renameClient) return
    renamingInFlight.current = true
    try {
      await renameClient.session.update(renaming.id, { title })
      setRenaming(null)
      setRenameText("")
      loadSessions()
    } catch (err) {
      console.error("Rename failed:", err)
      Alert.alert(t("sessionsList.alerts.renameFailedTitle"), t("sessionsList.alerts.renameFailedMessage"))
    } finally {
      renamingInFlight.current = false
    }
  }, [renaming, renameText, client, clientForDirectory, loadSessions, t])

  const handleDelete = useCallback(
    (session: Session) => {
      Alert.alert(
        t("sessionsList.alerts.deleteTitle"),
        t("sessionsList.alerts.deleteMessage", { title: session.title || t("sessionsList.untitledSession") }),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("common.delete"),
            style: "destructive",
            onPress: async () => {
              try {
                await deleteSession(session.id)
              } catch (err) {
                console.error("Delete failed:", err)
                Alert.alert(t("sessionsList.alerts.deleteFailedTitle"), t("sessionsList.alerts.deleteFailedMessage"))
              }
            },
          },
        ],
      )
    },
    [deleteSession, t],
  )

  // ---- multi-select (long press): pin, rename, delete, merge context ----
  const [selection, dispatchSelection] = useReducer(selectionReducer, EMPTY_SELECTION)
  const [merging, setMerging] = useState(false)
  useEffect(() => {
    const pruned = pruneSelection(selection, sessions.map((s) => s.id))
    if (pruned !== selection) dispatchSelection(pruned.active ? { type: "selectAll", ids: pruned.ids } : { type: "clear" })
  }, [sessions, selection])
  useEffect(() => {
    if (!selection.active) return
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      dispatchSelection({ type: "clear" })
      return true
    })
    return () => sub.remove()
  }, [selection.active])
  const selectedSessions = sessions.filter((s) => selection.ids.includes(s.id))

  const deleteSelected = useCallback(() => {
    const picked = sessions.filter((s) => selection.ids.includes(s.id))
    Alert.alert(t("sessionsList.selection.deleteTitle"), t("sessionsList.selection.deleteMessage", { count: picked.length }), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.delete"),
        style: "destructive",
        onPress: async () => {
          let failed = 0
          for (const s of picked) {
            try {
              await deleteSession(s.id)
            } catch {
              failed++
            }
          }
          dispatchSelection({ type: "clear" })
          if (failed) Alert.alert(t("sessionsList.alerts.deleteFailedTitle"), t("sessionsList.selection.deletePartial", { count: failed }))
        },
      },
    ])
  }, [sessions, selection.ids, deleteSession, t])

  const mergeSelected = useCallback(async () => {
    const picked = sessions.filter((s) => selection.ids.includes(s.id))
    const c = useConnections.getState().client
    if (!c || picked.length < 2) return
    setMerging(true)
    try {
      const sources = []
      for (const s of picked) {
        const messages = await c.session.messages(s.id)
        sources.push({ title: s.title, created: s.time?.created, messages: messages as never })
      }
      const { text } = buildMergePrompt(sources, { untitled: t("sessionsList.untitledSession") })
      const session = await createSession()
      if (!session) throw new Error("create failed")
      dispatchSelection({ type: "clear" })
      // The new session sends the context as its first message (same path as a reply from the notification shade).
      router.push({ pathname: `/session/[id]`, params: { id: session.id, replyHex: encodeReplyHex(text), ...(session.directory ? { directory: session.directory } : {}) } })
    } catch (err) {
      console.error("Merge failed:", err)
      Alert.alert(t("common.error"), t("sessionsList.selection.mergeFailed"))
    } finally {
      setMerging(false)
    }
  }, [sessions, selection.ids, createSession, t])

  const onCreateSession = async () => {
    if (creatingInFlight.current) return
    creatingInFlight.current = true
    try {
      const session = await createSession()
      if (session) {
        router.push({
          pathname: `/session/[id]`,
          params: { id: session.id, ...(session.directory ? { directory: session.directory } : {}) },
        })
      } else {
        Alert.alert(t("common.error"), t("sessionsList.alerts.createFailedMessage"))
      }
    } finally {
      creatingInFlight.current = false
    }
  }

  const onCreateInDirectory = async (dir?: string) => {
    if (!activeConnection) return
    if (creatingInFlight.current) return
    creatingInFlight.current = true
    setIsCreating(true)

    try {
      // If a custom directory is specified, use a one-off client for that directory
      // so we don't mutate the connection's default project
      if (dir && dir.trim()) {
        const dirClient = clientForDirectory(dir.trim())
        if (!dirClient) return
        try {
          const session = await dirClient.session.create({})
          addRecentDirectory(dir.trim())
          setShowNewSession(false)
          setCustomDir("")
          if (session) {
            router.push({
              pathname: `/session/[id]`,
              params: { id: session.id, ...(session.directory ? { directory: session.directory } : {}) },
            })
          }
        } catch (error) {
          console.error("Failed to create session in directory:", error)
          Alert.alert(t("common.error"), t("sessionsList.alerts.createFailedMessage"))
        }
        return
      }

      const session = await createSession()
      setShowNewSession(false)
      setCustomDir("")
      if (session) {
        router.push({
          pathname: `/session/[id]`,
          params: { id: session.id, ...(session.directory ? { directory: session.directory } : {}) },
        })
      } else {
        Alert.alert(t("common.error"), t("sessionsList.alerts.createFailedMessage"))
      }
    } finally {
      creatingInFlight.current = false
      setIsCreating(false)
    }
  }

  // The browser sheet is a sibling of the New Session <Modal>. A native RN
  // Modal layers above everything in the React root (including bottom-sheet
  // portals), so the modal must be closed before the sheet is shown; this ref
  // remembers to bring it back if the user cancels without picking a folder.
  const restoreNewSessionOnDismiss = useRef(false)

  const openBrowser = useCallback(
    (startDir: string | null, mode: "create" | "switch") => {
      setBrowseStartDir(startDir || serverHome || null)
      setBrowseMode(mode)
      if (mode === "create" && showNewSession) {
        restoreNewSessionOnDismiss.current = true
        setShowNewSession(false)
      }
      browserSheetRef.current?.expand()
    },
    [serverHome, showNewSession],
  )

  const onBrowserSelect = useCallback(
    (directory: string) => {
      restoreNewSessionOnDismiss.current = false
      if (browseMode === "switch") {
        handleSwitchDirectory(directory)
        dirSheetRef.current?.close()
      } else {
        onCreateInDirectory(directory)
      }
    },
    [browseMode, handleSwitchDirectory, onCreateInDirectory],
  )

  const onBrowserDismiss = useCallback(() => {
    if (restoreNewSessionOnDismiss.current) {
      restoreNewSessionOnDismiss.current = false
      setShowNewSession(true)
    }
  }, [])

  const onFabPress = () => {
    // Quick create in current project
    onCreateSession()
  }

  const onFabLongPress = () => {
    // Show modal with more options
    setCustomDir("")
    setShowNewSession(true)
  }

  if (!activeConnection) {
    return (
      <View style={[styles.emptyContainer, isDark && styles.containerDark]}>
        {playOffline ? (
          <View style={{ width: "100%", paddingHorizontal: 16 }}>
            <RunnerGame />
          </View>
        ) : (
          <TouchableOpacity onPress={() => setPlayOffline(true)} activeOpacity={0.8} testID="offline-mascot">
            <Mascot state="offline" size={120} />
          </TouchableOpacity>
        )}
        <TouchableOpacity style={[styles.addButton,isDark&&styles.addButtonDark,{marginBottom:10}]} onPress={()=>router.push("/phone-agent")}><Text style={[styles.addButtonText,isDark&&styles.addButtonTextDark]}>{t("phone.agentTitle",{defaultValue:"Phone agent"})}</Text></TouchableOpacity>
        <Text style={[styles.emptyTitle, isDark && styles.textDark]}>{t("sessionsList.empty.noConnectionTitle")}</Text>
        <Text style={[styles.emptySubtitle, isDark && styles.metaDark]}>
          {t("sessionsList.empty.noConnectionSubtitle")}
        </Text>
        <TouchableOpacity
          style={[styles.addButton, isDark && styles.addButtonDark, { flexDirection: "row", gap: 8, alignItems: "center", marginBottom: 10 }]}
          onPress={() => router.push("/scan")}
          testID="scan-qr-button"
        >
          <Ionicons name="qr-code-outline" size={20} color={palette.bg} />
          <Text style={[styles.addButtonText, isDark && styles.addButtonTextDark]}>{t("scan.button")}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.setupGuideLink}
          onPress={() => router.push("/connection/add")}
          testID="add-connection-button"
        >
          <Text style={styles.setupGuideLinkText}>{t("sessionsList.empty.addConnectionButton")}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setPlayOffline((v) => !v)} style={styles.setupGuideLink} testID="play-offline-game">
          <Text style={styles.setupGuideLinkText}>{playOffline ? t("game.hide") : t("game.play")}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.setupGuideLink}
          onPress={() => router.push("/guide")}
          testID="setup-guide-link"
        >
          <Text style={styles.setupGuideLinkText}>{t("sessionsList.empty.setupGuideLink")}</Text>
        </TouchableOpacity>
        {/* No-server activation path (retention): a fully offline scripted
            demo, isolated from real connect/session state — see app/demo.tsx. */}
        <TouchableOpacity
          style={[styles.tryDemoButton, isDark && styles.tryDemoButtonDark]}
          onPress={() => router.push("/demo")}
          testID="try-demo-button"
        >
          <Ionicons name="play-circle-outline" size={16} color={isDark ? palette.cyan : palette.cyanDim} />
          <Text style={[styles.tryDemoButtonText, isDark && styles.tryDemoButtonTextDark]}>
            {t("sessionsList.empty.tryDemoButton")}
          </Text>
        </TouchableOpacity>
      </View>
    )
  }

  // The SSE loop stopped retrying because the server rejected our
  // credentials (401/403) — no amount of pull-to-refresh fixes that, so
  // point the user straight at the fix instead of a spinner that never
  // resolves (issue #76).
  if (authError) {
    return (
      <View style={[styles.emptyContainer, isDark && styles.containerDark]}>
        <Ionicons name="lock-closed-outline" size={64} color={isDark ? "#444444" : "#cccccc"} />
        <Text style={[styles.emptyTitle, isDark && styles.textDark]}>{t("sessionsList.empty.authFailedTitle")}</Text>
        <Text style={[styles.emptySubtitle, isDark && styles.metaDark]}>
          {t("sessionsList.empty.authFailedSubtitle", { name: activeConnection.name })}
        </Text>
        <View style={styles.authErrorButtonRow}>
          <TouchableOpacity
            style={[styles.addButton, isDark && styles.addButtonDark]}
            onPress={() => router.push(`/connection/${activeConnection.id}`)}
            testID="fix-connection-button"
          >
            <Text style={[styles.addButtonText, isDark && styles.addButtonTextDark]}>
              {t("sessionsList.empty.checkCredentialsButton")}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.addButton, isDark && styles.addButtonDark]}
            onPress={() => {
              // authError is cleared inside connect() itself once the retry
              // attempt starts (see src/stores/events.ts), so a manual
              // set() here isn't needed — just kick the SSE state machine.
              reconnect()
            }}
            testID="retry-connection-button"
          >
            <Text style={[styles.addButtonText, isDark && styles.addButtonTextDark]}>{t("common.retry")}</Text>
          </TouchableOpacity>
        </View>
      </View>
    )
  }

  const shortPath = getShortPath(currentProject)

  return (
    <View style={[styles.container, isDark && styles.containerDark]}>
      {/* Connection indicator — tap to switch project */}
      <TouchableOpacity
        style={[styles.connectionBar, isDark && styles.connectionBarDark]}
        onPress={() => dirSheetRef.current?.expand()}
        onLongPress={() => router.push("/(tabs)/connections")}
        activeOpacity={0.7}
        testID="connection-status-bar"
      >
        <View style={styles.connectionInfo}>
          <ConnectionStatusChip />
          <Text style={[styles.connectionName, isDark && styles.textDark]} numberOfLines={1}>
            {activeConnection.name}
          </Text>
          {shortPath && (
            <>
              <Ionicons name="folder" size={14} color={isDark ? palette.muted : palette.muted} />
              <Text style={[styles.projectPath, isDark && styles.metaDark]} numberOfLines={1}>
                {shortPath}
              </Text>
            </>
          )}
        </View>
        <Ionicons name="swap-horizontal-outline" size={16} color={isDark ? palette.muted : palette.muted} />
      </TouchableOpacity>

      {/* Other coding agents on the computer (Claude Code, Codex, Gemini CLI, ...) through the launcher */}
      {canStartFromPhone(activeConnection) ? (
        <TouchableOpacity style={styles.agentsRow} onPress={() => router.push("/agents")} activeOpacity={0.7} testID="open-agents">
          <Ionicons name="sparkles-outline" size={16} color={palette.cyan} />
          <Text style={styles.agentsText} numberOfLines={1}>{t("acp.entry")}</Text>
          <Ionicons name="chevron-forward" size={16} color={palette.muted} />
        </TouchableOpacity>
      ) : null}

      {error && (
        <View style={styles.errorBar}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {error && canStartFromPhone(activeConnection) ? (
        <StartServerBar
          target={{ serverUrl: activeConnection.url, launcherPort: activeConnection.launcherPort as number, auth: clientBase?.auth, tunnel: !!activeConnection.tunnelTopic }}
          onStarted={() => {
            reconnect()
            onRefresh()
          }}
        />
      ) : null}

      <UpdateBanner isDark={isDark} />
      <TouchableOpacity style={{marginHorizontal:16,marginTop:8,padding:12,borderRadius:12,backgroundColor:palette.surface,borderWidth:1,borderColor:palette.border,flexDirection:"row",alignItems:"center",gap:8}} onPress={()=>router.push("/phone-agent")}><Ionicons name="phone-portrait-outline" size={18} color={palette.cyan}/><Text style={{flex:1,color:palette.text}}>{t("phone.agentTitle",{defaultValue:"Phone agent"})}</Text><Ionicons name="chevron-forward" size={16} color={palette.muted}/></TouchableOpacity>
      <LocalModelBar />

      {selection.active ? (
        <View style={[styles.selectionBar, isDark && { borderBottomColor: palette.border, backgroundColor: palette.surface }]} testID="selection-bar">
          <TouchableOpacity style={styles.selectionBtn} onPress={() => dispatchSelection({ type: "clear" })} accessibilityLabel={t("common.cancel")}>
            <Ionicons name="close" size={20} color={palette.cyan} />
          </TouchableOpacity>
          <Text style={[styles.selectionCount, isDark && styles.textDark]}>{t("sessionsList.selection.count", { count: selection.ids.length })}</Text>
          <TouchableOpacity style={styles.selectionBtn} onPress={() => dispatchSelection({ type: "selectAll", ids: sessions.map((s) => s.id) })}>
            <Ionicons name="checkmark-done" size={18} color={palette.cyan} />
          </TouchableOpacity>
          {selectedSessions.length === 1 ? (
            <>
              <TouchableOpacity style={styles.selectionBtn} onPress={() => onTogglePin(selectedSessions[0].id)} accessibilityLabel={t("sessionsList.selection.pin")}>
                <Ionicons name="pin" size={18} color={palette.cyan} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.selectionBtn} onPress={() => { const s = selectedSessions[0]; dispatchSelection({ type: "clear" }); handleRename(s) }} accessibilityLabel={t("sessionsList.selection.rename")}>
                <Ionicons name="create-outline" size={18} color={palette.cyan} />
              </TouchableOpacity>
            </>
          ) : null}
          <TouchableOpacity style={[styles.selectionBtn, selection.ids.length < 2 && styles.selectionBtnDisabled]} disabled={selection.ids.length < 2 || merging} onPress={() => void mergeSelected()} testID="selection-merge">
            <Ionicons name="git-merge-outline" size={18} color={palette.cyan} />
            <Text style={styles.selectionBtnText}>{t("sessionsList.selection.merge")}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.selectionBtn} onPress={deleteSelected} testID="selection-delete" accessibilityLabel={t("common.delete")}>
            <Ionicons name="trash-outline" size={18} color="#ff4d6d" />
          </TouchableOpacity>
        </View>
      ) : null}
      {merging ? (
        <View style={styles.mergeOverlay}>
          <ActivityIndicator color={palette.cyan} />
          <Text style={[styles.selectionBtnText, { marginTop: 8 }]}>{t("sessionsList.selection.merging")}</Text>
        </View>
      ) : null}

      <FlatList
        data={rows}
        extraData={selection}
        keyExtractor={(row) => (row.type === "header" ? `dir:${row.directory}` : row.type === "pinned-header" ? "pinned" : row.session.id)}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          sessions.length > 4 || query ? (
            <View style={[styles.searchBox, isDark && styles.searchBoxDark]}>
              <Ionicons name="search" size={16} color={palette.muted} />
              <TextInput
                style={[styles.searchInput, isDark && styles.textDark]}
                value={query}
                onChangeText={setQuery}
                placeholder={t("sessionsList.search")}
                placeholderTextColor={palette.muted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                testID="session-search"
              />
              {query ? (
                <TouchableOpacity onPress={() => setQuery("")} hitSlop={10}>
                  <Ionicons name="close-circle" size={16} color={palette.muted} />
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null
        }
        renderItem={({ item: row }) =>
          row.type === "pinned-header" ? (
            <View style={styles.pinnedHeader}>
              <Ionicons name="pin" size={14} color={palette.cyan} />
              <Text style={[styles.groupHeaderText, isDark && styles.textDark]}>{t("sessionsList.pinned")}</Text>
              <Text style={[styles.groupHeaderCount, isDark && styles.metaDark]}>{row.count}</Text>
            </View>
          ) : row.type === "header" ? (
            <GroupHeader row={row} isDark={isDark} onToggle={() => toggleGroup(row.directory)} />
          ) : (
            <SessionItem
              session={row.session}
              presentation={presentationFor(row.session)}
              isDark={isDark}
              pinned={pinnedIds.includes(row.session.id)}
              selecting={selection.active}
              selected={selection.ids.includes(row.session.id)}
              onToggleSelect={() => dispatchSelection({ type: "toggle", id: row.session.id })}
              onEnterSelect={() => dispatchSelection({ type: "enter", id: row.session.id })}
              onRename={() => handleRename(row.session)}
            />
          )
        }
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={isDark ? "#ffffff" : palette.bg} />
        }
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="large" color={isDark ? "#ffffff" : palette.bg} />
            </View>
          ) : (
            <View style={styles.emptyList}>
              <Text style={[styles.emptyListText, isDark && styles.metaDark]}>{t(query ? "sessionsList.noMatches" : "sessionsList.empty.noSessions")}</Text>
            </View>
          )
        }
        contentContainerStyle={sessions.length === 0 ? styles.emptyContent : undefined}
      />

      {/* FAB to create new session */}
      <TouchableOpacity
        style={[styles.fab, isDark && styles.fabDark]}
        onPress={onFabPress}
        onLongPress={onFabLongPress}
        delayLongPress={500}
        testID="new-session-fab"
      >
        <Ionicons name="add" size={28} color={isDark ? palette.bg : "#ffffff"} />
      </TouchableOpacity>

      {/* New Session Info Modal */}
      <Modal visible={showNewSession} animationType="slide" transparent>
        <KeyboardAvoidingView style={styles.modalOverlay} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <TouchableOpacity style={styles.modalDismiss} activeOpacity={1} onPress={() => setShowNewSession(false)} />
          <View style={[styles.modalContent, isDark && styles.modalContentDark]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, isDark && styles.textDark]}>{t("sessionsList.newSessionModal.title")}</Text>
              <TouchableOpacity onPress={() => setShowNewSession(false)}>
                <Ionicons name="close" size={24} color={isDark ? "#ffffff" : palette.bg} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScrollBody} keyboardShouldPersistTaps="handled">
              {/* Current directory — tapping creates session immediately */}
              <Text style={[styles.modalLabel, isDark && styles.metaDark]}>
                {t("sessionsList.newSessionModal.currentProjectLabel")}
              </Text>
              <TouchableOpacity
                style={[styles.modalDirBox, isDark && styles.modalDirBoxDark]}
                onPress={() => onCreateInDirectory()}
                disabled={isCreating}
              >
                <Ionicons name="folder" size={20} color={isDark ? palette.cyan : palette.cyanDim} />
                <Text style={[styles.modalDirText, isDark && styles.textDark]} numberOfLines={2}>
                  {currentProject?.path?.absolute || activeConnection?.directory || t("sessionsList.newSessionModal.serverDefault")}
                </Text>
                <Ionicons name="arrow-forward-circle" size={20} color={isDark ? palette.cyan : palette.cyanDim} />
              </TouchableOpacity>

              {/* Recent projects */}
              {recentDirectories.length > 0 && (
                <>
                  <Text style={[styles.modalLabel, isDark && styles.metaDark, { marginTop: 16 }]}>
                    {t("sessionsList.newSessionModal.recentProjectsLabel")}
                  </Text>
                  {recentDirectories.map((dir) => {
                    const short = dir.split("/").filter(Boolean).pop() || dir
                    const isCurrent =
                      dir === (currentProject?.path?.absolute || activeConnection?.directory)
                    return (
                      <TouchableOpacity
                        key={dir}
                        style={[
                          styles.projectRow,
                          isDark && styles.projectRowDark,
                          isCurrent && styles.projectRowActive,
                        ]}
                        onPress={() => onCreateInDirectory(dir)}
                        disabled={isCreating}
                      >
                        <Ionicons
                          name="folder-outline"
                          size={18}
                          color={isCurrent ? palette.cyan : isDark ? palette.muted : palette.muted}
                        />
                        <View style={styles.projectRowContent}>
                          <Text
                            style={[
                              styles.projectRowName,
                              isDark && styles.textDark,
                              isCurrent && styles.projectRowNameActive,
                            ]}
                            numberOfLines={1}
                          >
                            {short}
                          </Text>
                          <Text style={[styles.projectRowPath, isDark && styles.metaDark]} numberOfLines={1}>
                            {dir}
                          </Text>
                        </View>
                        {isCurrent && <Ionicons name="checkmark-circle" size={18} color={palette.cyan} />}
                      </TouchableOpacity>
                    )
                  })}
                </>
              )}

              {/* Server-known projects (excluding current) */}
              {serverProjects.filter((p) => p.path?.absolute !== currentProject?.path?.absolute).length > 0 && (
                <>
                  <Text style={[styles.modalLabel, isDark && styles.metaDark, { marginTop: 16 }]}>
                    {t("sessionsList.newSessionModal.serverProjectsLabel")}
                  </Text>
                  {serverProjects
                    .filter((p) => p.path?.absolute !== currentProject?.path?.absolute)
                    .map((p) => {
                      const short = p.name || p.path?.absolute?.split("/").filter(Boolean).pop() || p.id
                      return (
                        <TouchableOpacity
                          key={p.id}
                          style={[styles.projectRow, isDark && styles.projectRowDark]}
                          onPress={() => onCreateInDirectory(p.path?.absolute)}
                          disabled={isCreating}
                        >
                          <Ionicons name="code-slash-outline" size={18} color={isDark ? palette.muted : palette.muted} />
                          <View style={styles.projectRowContent}>
                            <Text style={[styles.projectRowName, isDark && styles.textDark]} numberOfLines={1}>
                              {short}
                            </Text>
                            {p.path?.absolute && (
                              <Text style={[styles.projectRowPath, isDark && styles.metaDark]} numberOfLines={1}>
                                {p.path.absolute}
                              </Text>
                            )}
                          </View>
                        </TouchableOpacity>
                      )
                    })}
                </>
              )}

              {/* Browse the server's filesystem instead of typing a path */}
              <TouchableOpacity
                style={[styles.projectRow, isDark && styles.projectRowDark, { marginTop: 16 }]}
                onPress={() =>
                  openBrowser(currentProject?.path?.absolute || activeConnection?.directory || null, "create")
                }
                disabled={isCreating}
                testID="browse-folders-button"
              >
                <Ionicons name="folder-open-outline" size={18} color={isDark ? palette.cyan : palette.cyanDim} />
                <View style={styles.projectRowContent}>
                  <Text style={[styles.projectRowName, isDark && styles.textDark]}>
                    {t("sessionsList.newSessionModal.browseFoldersLabel")}
                  </Text>
                  <Text style={[styles.projectRowPath, isDark && styles.metaDark]}>
                    {t("sessionsList.newSessionModal.browseFoldersHint")}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={isDark ? palette.muted : palette.muted} />
              </TouchableOpacity>

              {/* Manual path input fallback */}
              <Text style={[styles.modalLabel, isDark && styles.metaDark, { marginTop: 16 }]}>
                {t("sessionsList.newSessionModal.enterPathLabel")}
              </Text>
              <TextInput
                style={[styles.modalInput, isDark && styles.modalInputDark]}
                placeholder={serverHome ? `${serverHome}/...` : "/path/to/project"}
                placeholderTextColor={isDark ? palette.muted : palette.muted}
                value={customDir}
                onChangeText={(text) => {
                  // Expand ~ to server home directory
                  if (serverHome && text.startsWith("~/")) {
                    setCustomDir(serverHome + text.slice(1))
                  } else if (serverHome && text === "~") {
                    setCustomDir(serverHome)
                  } else {
                    setCustomDir(text)
                  }
                }}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {/* Quick path shortcuts */}
              {serverHome && (
                <View style={styles.pathChips}>
                  <TouchableOpacity
                    style={[styles.pathChip, isDark && styles.pathChipDark]}
                    onPress={() => setCustomDir(serverHome)}
                  >
                    <Text style={[styles.pathChipText, isDark && styles.pathChipTextDark]}>~</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.pathChip, isDark && styles.pathChipDark]}
                    onPress={() => setCustomDir(serverHome + "/")}
                  >
                    <Text style={[styles.pathChipText, isDark && styles.pathChipTextDark]}>~/</Text>
                  </TouchableOpacity>
                </View>
              )}
            </ScrollView>

            <View style={styles.modalActions}>
              {customDir.trim() ? (
                <TouchableOpacity
                  style={[
                    styles.modalButton,
                    styles.modalButtonPrimary,
                    isDark && styles.modalButtonPrimaryDark,
                    styles.modalButtonFull,
                  ]}
                  onPress={() => onCreateInDirectory(customDir)}
                  disabled={isCreating}
                >
                  {isCreating ? (
                    <ActivityIndicator size="small" color={isDark ? palette.bg : "#ffffff"} />
                  ) : (
                    <Text style={[styles.modalButtonTextPrimary, isDark && styles.modalButtonTextPrimaryDark]}>
                      {t("sessionsList.newSessionModal.createInButton", {
                        dir: customDir.split("/").filter(Boolean).pop() || customDir,
                      })}
                    </Text>
                  )}
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[
                    styles.modalButton,
                    styles.modalButtonPrimary,
                    isDark && styles.modalButtonPrimaryDark,
                    styles.modalButtonFull,
                  ]}
                  onPress={() => onCreateInDirectory()}
                  disabled={isCreating}
                >
                  {isCreating ? (
                    <ActivityIndicator size="small" color={isDark ? palette.bg : "#ffffff"} />
                  ) : (
                    <Text style={[styles.modalButtonTextPrimary, isDark && styles.modalButtonTextPrimaryDark]}>
                      {t("sessionsList.newSessionModal.createSessionButton")}
                    </Text>
                  )}
                </TouchableOpacity>
              )}
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Rename modal */}
      <Modal visible={!!renaming} animationType="fade" transparent>
        <KeyboardAvoidingView
          style={[styles.modalOverlay, { justifyContent: "center" }]}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <TouchableOpacity style={styles.modalDismiss} activeOpacity={1} onPress={() => setRenaming(null)} />
          <View style={[styles.renameCard, isDark && styles.renameCardDark]}>
            <Text style={[styles.renameTitle, isDark && styles.textDark]}>{t("sessionsList.renameModal.title")}</Text>
            <TextInput
              style={[styles.modalInput, isDark && styles.modalInputDark]}
              value={renameText}
              onChangeText={setRenameText}
              onSubmitEditing={submitRename}
              returnKeyType="done"
              autoFocus
              selectTextOnFocus
              autoCapitalize="sentences"
              autoCorrect={false}
            />
            <View style={styles.renameActions}>
              <TouchableOpacity style={[styles.renameBtn, styles.renameBtnCancel]} onPress={() => setRenaming(null)}>
                <Text style={styles.renameBtnCancelText}>{t("common.cancel")}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.renameBtn, styles.modalButtonPrimary, isDark && styles.modalButtonPrimaryDark]}
                onPress={submitRename}
                disabled={!renameText.trim()}
              >
                <Text style={[styles.modalButtonTextPrimary, isDark && styles.modalButtonTextPrimaryDark]}>
                  {t("common.save")}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
          <TouchableOpacity style={styles.modalDismiss} activeOpacity={1} onPress={() => setRenaming(null)} />
        </KeyboardAvoidingView>
      </Modal>

      {/* Directory switcher bottom sheet */}
      <DirectorySwitcher
        sheetRef={dirSheetRef}
        current={activeConnection?.directory}
        recents={recentDirectories}
        serverHome={serverHome}
        isDark={isDark}
        onSwitch={handleSwitchDirectory}
        onBrowse={() =>
          openBrowser(activeConnection?.directory || currentProject?.path?.absolute || null, "switch")
        }
      />

      {/* Browsable folder picker — used for both "new session in..." and
          "switch project directory" flows (see browseMode). */}
      <DirectoryBrowserSheet
        sheetRef={browserSheetRef}
        startDirectory={browseStartDir}
        clientForDirectory={clientForDirectory}
        isDark={isDark}
        onSelect={onBrowserSelect}
        onDismiss={onBrowserDismiss}
      />
    </View>
  )
}

const baseStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  containerDark: {
    backgroundColor: "#07080c",
  },
  connectionBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#1c2333",
  },
  connectionBarDark: {
    borderBottomColor: "#0d1018",
  },
  agentsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#1c2333",
  },
  agentsText: {
    flex: 1,
    fontSize: 13,
    color: "#22d3ee",
  },
  connectionInfo: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  connectionDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  connectionName: {
    fontSize: 14,
    fontWeight: "600",
    color: "#07080c",
  },
  connectionUrl: {
    fontSize: 12,
    color: "#8a93a8",
  },
  projectPath: {
    fontSize: 13,
    color: "#8a93a8",
    flex: 1,
  },
  errorBar: {
    backgroundColor: "#2a0f16",
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#fecaca",
  },
  errorText: {
    color: "#dc2626",
    fontSize: 14,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 12,
    marginTop: 8,
    marginBottom: 4,
    paddingHorizontal: 12,
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#e5e7eb",
  },
  searchBoxDark: { borderColor: "#1d2433", backgroundColor: "#0d1017" },
  searchInput: { flex: 1, fontSize: 14, color: "#07080c", paddingVertical: 0 },
  pinnedHeader: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: "#141926",
    borderBottomWidth: 1,
    borderBottomColor: "#1c2333",
  },
  groupHeaderDark: {
    backgroundColor: "#0d1018",
    borderBottomColor: "#0d1018",
  },
  groupHeaderText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: "#07080c",
  },
  groupHeaderCount: {
    fontSize: 12,
    color: "#8a93a8",
  },
  sessionItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 13,
    paddingVertical: 12,
    marginHorizontal: 12,
    marginVertical: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#1c2333",
    backgroundColor: "#0d1018",
  },
  sessionItemDark: {
    borderColor: "#1c2333",
  },
  sessionItemSelected: {
    backgroundColor: "rgba(34, 211, 238, 0.12)",
  },
  selectionBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#1c2333",
  },
  selectionCount: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: "#07080c",
    marginLeft: 4,
  },
  selectionBtn: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  selectionBtnText: {
    fontSize: 13,
    color: "#22d3ee",
  },
  selectionBtnDisabled: {
    opacity: 0.35,
  },
  mergeOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(7, 8, 12, 0.75)",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 24,
    zIndex: 20,
  },
  mergeOverlayText: {
    color: "#ffffff",
    fontSize: 15,
    textAlign: "center",
  },
  sessionContent: {
    flex: 1,
  },
  sessionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 2,
  },
  sessionTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
    color: "#07080c",
    marginBottom: 3,
  },
  textDark: {
    color: "#ffffff",
  },
  sessionMeta: {
    fontSize: 13,
    color: "#8a93a8",
  },
  sessionMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sessionDirBadge: {
    maxWidth: "55%",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#141926",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sessionDirText: {
    fontSize: 11,
    color: "#8a93a8",
  },
  metaDark: {
    color: "#8a93a8",
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
    backgroundColor: "#ffffff",
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: "600",
    marginTop: 16,
    color: "#07080c",
  },
  emptySubtitle: {
    fontSize: 14,
    color: "#8a93a8",
    marginTop: 8,
    textAlign: "center",
  },
  addButton: {
    backgroundColor: "#07080c",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
    marginTop: 24,
  },
  authErrorButtonRow: {
    flexDirection: "row",
    gap: 12,
  },
  addButtonDark: {
    backgroundColor: "#22d3ee",
  },
  addButtonText: {
    color: "#ffffff",
    fontWeight: "600",
  },
  addButtonTextDark: {
    color: "#07080c",
  },
  setupGuideLink: {
    marginTop: 16,
  },
  setupGuideLinkText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0891b2",
  },
  tryDemoButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#22d3ee",
  },
  tryDemoButtonDark: {
    borderColor: "#22d3ee",
  },
  tryDemoButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#0891b2",
  },
  tryDemoButtonTextDark: {
    color: "#22d3ee",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 64,
  },
  emptyList: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 64,
  },
  emptyListText: {
    fontSize: 16,
    color: "#8a93a8",
  },
  emptyContent: {
    flex: 1,
  },
  fab: {
    position: "absolute",
    right: 16,
    bottom: 16,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#07080c",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 5,
  },
  fabDark: {
    backgroundColor: "#22d3ee",
  },
  // Modal styles
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
    justifyContent: "flex-end",
  },
  modalDismiss: {
    flex: 1,
  },
  modalContent: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 40,
  },
  modalContentDark: {
    backgroundColor: "#0d1018",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "600",
    color: "#07080c",
  },
  modalBody: {
    marginBottom: 24,
  },
  modalScrollBody: {
    maxHeight: 420,
    marginBottom: 16,
  },
  projectRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 10,
    backgroundColor: "#141926",
    marginBottom: 6,
  },
  projectRowDark: {
    backgroundColor: "#1c2333",
  },
  projectRowActive: {
    backgroundColor: "#141926",
  },
  projectRowContent: {
    flex: 1,
  },
  projectRowName: {
    fontSize: 14,
    fontWeight: "600",
    color: "#07080c",
  },
  projectRowNameActive: {
    color: "#22d3ee",
  },
  projectRowPath: {
    fontSize: 11,
    color: "#8a93a8",
    marginTop: 1,
  },
  modalLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#8a93a8",
    marginBottom: 8,
    textTransform: "uppercase",
  },
  modalDirBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#141926",
    padding: 16,
    borderRadius: 12,
  },
  modalDirBoxDark: {
    backgroundColor: "#1c2333",
  },
  modalDirText: {
    fontSize: 15,
    color: "#07080c",
    flex: 1,
  },
  modalInput: {
    backgroundColor: "#141926",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: "#07080c",
  },
  modalInputDark: {
    backgroundColor: "#1c2333",
    color: "#ffffff",
  },
  pathChips: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  pathChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: "#141926",
    borderRadius: 16,
  },
  pathChipDark: {
    backgroundColor: "#0f2a36",
  },
  pathChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#0891b2",
  },
  pathChipTextDark: {
    color: "#67e8f9",
  },
  modalHint: {
    fontSize: 13,
    color: "#8a93a8",
    marginTop: 12,
  },
  modalActions: {
    flexDirection: "row",
    gap: 12,
  },
  modalButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 16,
    borderRadius: 12,
  },
  modalButtonSecondary: {
    backgroundColor: "#141926",
  },
  modalButtonSecondaryDark: {
    backgroundColor: "#1c2333",
  },
  modalButtonPrimary: {
    backgroundColor: "#07080c",
  },
  modalButtonPrimaryDark: {
    backgroundColor: "#22d3ee",
  },
  modalButtonText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#07080c",
  },
  modalButtonTextPrimary: {
    fontSize: 15,
    fontWeight: "600",
    color: "#ffffff",
  },
  modalButtonTextPrimaryDark: {
    color: "#07080c",
  },
  modalButtonFull: {
    flex: 0,
    width: "100%",
  },
  // Rename modal
  renameCard: {
    backgroundColor: "#ffffff",
    borderRadius: 16,
    padding: 20,
    marginHorizontal: 32,
    gap: 16,
  },
  renameCardDark: {
    backgroundColor: "#0d1018",
  },
  renameTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: "#07080c",
  },
  renameActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
  },
  renameBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  renameBtnCancel: {
    backgroundColor: "transparent",
  },
  renameBtnCancelText: {
    fontSize: 15,
    fontWeight: "600",
    color: "#8a93a8",
  },
})
