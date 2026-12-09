import { useTheme, useThemedStyles } from "../../src/theme/useTheme"
import { useEffect, useReducer, useRef, useState, useCallback, useMemo } from "react"
import {
  View,
  Text,
  FlatList,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  useColorScheme,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  AppState,
} from "react-native"
import { decodeReplyHex } from "../../src/lib/reply-link"
import { useLocalSearchParams, Stack, useRouter, useFocusEffect, useNavigation } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useTranslation } from "react-i18next"
import { useIsFocused } from "@react-navigation/native"
import * as ImagePicker from "expo-image-picker"
import { useShare } from "../../src/stores/share"
import * as ImageManipulator from "expo-image-manipulator"
import * as Clipboard from "expo-clipboard"
import type BottomSheet from "@gorhom/bottom-sheet"
import {
  MessageBubble,
  PermissionPrompt,
  QuestionPrompt,
  StatusIndicator,
  SlashPopover,
  ModelPicker,
  VariantPicker,
  ImageAttachments,
  SessionInfo,
  MessageTextSheet,
  type SlashCommand,
  type Attachment,
} from "../../src/components/chat"
import { useSessions } from "../../src/stores/sessions"
import { useEvents, refreshPending } from "../../src/stores/events"
import { useConnections } from "../../src/stores/connections"
import { useAuth } from "../../src/stores/auth"
import { useCatalog } from "../../src/stores/catalog"
import { useSpeech } from "../../src/lib/speech"
import { isSlashPopoverActive, resolveSlashEnter } from "../../src/lib/slash-input"
import { useSettings } from "../../src/stores/settings"
import * as SpeechOut from "expo-speech"
import { speakableText } from "../../src/lib/speakable"
import { voiceReducer, VOICE_OFF, newReplyId, latestAssistant } from "../../src/lib/voice-loop"
import { resolveSpeechLang } from "../../src/lib/speech-lang"
import { deviceLocaleTags } from "../../src/lib/i18n/config"
import { Mascot } from "../../src/components/Mascot"
import { EmptyState } from "../../src/components/chat/EmptyState"
import { messagePartsToSelectableText } from "../../src/lib/message-text"
import { ensurePcModel, getLocalModels } from "../../src/lib/launcher-api"
import { isManagedPcModel, preparePcModel, type PcModelStartupMode } from "../../src/lib/pc-model-startup"
import { chatColors, getChatColors } from "../../src/components/chat/chat-palette"

// --- Builtin slash commands ---
const BUILTIN_COMMANDS: SlashCommand[] = [
  {
    trigger: "new",
    title: "New Session",
    description: "Start a new session",
    icon: "add-circle-outline",
    type: "builtin",
  },
  {
    trigger: "model",
    title: "Switch Model",
    description: "Choose a different model",
    icon: "hardware-chip-outline",
    type: "builtin",
  },
  {
    trigger: "agent",
    title: "Switch Agent",
    description: "Cycle to next agent",
    icon: "person-outline",
    type: "builtin",
  },
]

export default function SessionScreen() {
  const palette = useTheme()
  const s = useThemedStyles(baseStyles)
  const { id, directory, replyHex } = useLocalSearchParams<{ id: string; directory?: string; replyHex?: string }>()
  const router = useRouter()
  const colorScheme = useColorScheme()
  const isDark = colorScheme === "dark"
  const chatColor = getChatColors(isDark)
  const insets = useSafeAreaInsets()
  const { t } = useTranslation()

  const flatListRef = useRef<FlatList>(null)
  const modelSheetRef = useRef<BottomSheet>(null)
  const variantSheetRef = useRef<BottomSheet>(null)
  const [input, setInput] = useState("")
  const [attachments, setAttachments] = useState<Attachment[]>([])
  // Content shared from another app ("Share to OpenCode") is dropped into the composer, not sent automatically.
  useEffect(() => {
    const shared = useShare.getState().take()
    if (!shared) return
    if (shared.text) setInput((prev) => (prev ? `${prev}\n${shared.text}` : shared.text))
    if (shared.attachments.length) setAttachments((prev) => [...prev, ...shared.attachments])
  }, [])
  const [showInfo, setShowInfo] = useState(false)
  // Raw text of the message opened in the full-screen selection sheet
  const [textSheet, setTextSheet] = useState<string | null>(null)

  const {
    currentSession,
    messages,
    parts,
    isLoading,
    loadingMore,
    hasMore,
    error,
    selectSession,
    sendMessage,
    abortSession,
    loadOlderMessages,
    revertToMessage,
    unrevertSession,
  } = useSessions()

  // Derive sending state for this specific session
  const isSending = useSessions((s) => !!(currentSession && s.sending[currentSession.id]))


  const { authenticateForMessage } = useAuth()
  const { client, clientForDirectory, activeConnection } = useConnections()
  const mapSession = useRef<{ id: string; connectionId: string } | null>(null)
  if (mapSession.current?.id !== id && currentSession?.id === id && activeConnection?.id) {
    mapSession.current = { id, connectionId: activeConnection.id }
  }
  const mapConnectionId = mapSession.current?.id === id ? mapSession.current.connectionId : undefined
  const isFocused = useIsFocused()
  const pcModelStartup = useSettings((state) => state.pcModelStartup)

  // Use directory-aware client for sessions that belong to a project other than the active one
  const sessionClient = useMemo(
    () => (currentSession?.directory ? (clientForDirectory(currentSession.directory) ?? client) : client),
    [currentSession?.directory, clientForDirectory, client],
  )

  // Catalog
  const catalog = useCatalog()
  const agents = Array.isArray(catalog.agents) ? catalog.agents : []
  const serverCommands = Array.isArray(catalog.commands) ? catalog.commands : []
  const providers = Array.isArray(catalog.providers) ? catalog.providers : []
  const agent = catalog.agent || ""
  const model = catalog.model
  const setModel = catalog.setModel
  const variant = catalog.variant
  const setVariant = catalog.setVariant
  const cycleAgent = catalog.cycleAgent

  // Permission & question state
  const sessionID = currentSession?.id
  const permissions = useEvents((s) => (sessionID ? s.permissions[sessionID] : undefined)) || []
  const questions = useEvents((s) => (sessionID ? s.questions[sessionID] : undefined)) || []

  const [showScrollButton, setShowScrollButton] = useState(false)

  // SSE reconnect banner
  const reconnectAttempts = useEvents((s) => s.reconnectAttempts)
  const [showConnectedFlash, setShowConnectedFlash] = useState(false)
  const prevReconnecting = useRef(false)

  // --- Live voice conversation: listen -> send -> wait for the reply -> read it aloud -> listen again ---
  const [voice, dispatchVoice] = useReducer(voiceReducer, VOICE_OFF)
  const voiceRef = useRef(voice)
  voiceRef.current = voice
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const partsRef = useRef(parts)
  partsRef.current = parts
  const idBeforeSend = useRef<string | null>(null)
  const spokenText = useRef("")
  const sawBusy = useRef(false)
  const sendVoiceRef = useRef<(text: string) => void>(() => {})

  // Voice input — transcript appends to the text input on completion (or, in voice mode, is sent straight away)
  const speech = useSpeech(
    useCallback((text: string) => {
      if (voiceRef.current.phase === "listening") {
        idBeforeSend.current = latestAssistant(messagesRef.current)?.id ?? null
        dispatchVoice({ type: "heard", text })
        sendVoiceRef.current(text)
        return
      }
      setInput((prev) => (prev ? prev + " " + text : text))
    }, []),
    useCallback(() => dispatchVoice({ type: "silence" }), []),
  )

  const stopVoice = useCallback(() => {
    dispatchVoice({ type: "stop" })
    SpeechOut.stop()
    speech.cancel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // listening: open the microphone for one utterance
  useEffect(() => {
    if (voice.phase !== "listening") return
    const id = setTimeout(() => void speech.start({ once: true }), 350)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.phase, voice.silences])

  // thinking: wait until the agent is done, then pick up the new answer
  useEffect(() => {
    if (voice.phase !== "thinking") {
      sawBusy.current = false
      return
    }
    const finish = () =>
      setTimeout(() => {
        const id = newReplyId(messagesRef.current, idBeforeSend.current)
        spokenText.current = id ? speakableText(partsRef.current[id] || []) : ""
        dispatchVoice({ type: "replyReady", hasText: !!spokenText.current })
      }, 500)
    if (isSending) {
      sawBusy.current = true
      return
    }
    const id = sawBusy.current ? finish() : setTimeout(() => finish(), 10_000)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice.phase, isSending])

  // speaking: read the answer aloud, then listen again
  useEffect(() => {
    if (voice.phase !== "speaking") return
    const done = () => dispatchVoice({ type: "spoken" })
    SpeechOut.speak(spokenText.current, {
      language: resolveSpeechLang(useSettings.getState().locale, deviceLocaleTags()),
      onDone: done,
      onStopped: done,
      onError: done,
    })
    return () => {
      void SpeechOut.stop()
    }
  }, [voice.phase])

  useEffect(
    () => () => {
      void SpeechOut.stop()
    },
    [],
  )
  useEffect(() => {
    if (voice.phase !== "off" && speech.error) dispatchVoice({ type: "fail" })
  }, [voice.phase, speech.error])

  // Surface speech recognition failures (e.g. mic permission denied). Keyed
  // on the error value itself so it only fires once per distinct error, not
  // on every re-render while it remains set.
  useEffect(() => {
    if (!speech.error) return
    Alert.alert(t("session.alerts.speechErrorTitle"), t("session.alerts.speechErrorMessage"))
  }, [speech.error, t])

  // Slash command state
  const slashActive = isSlashPopoverActive(input)
  const slashQuery = slashActive ? input.slice(1) : ""

  const allCommands = useMemo<SlashCommand[]>(() => {
    const custom: SlashCommand[] = serverCommands.map((cmd) => ({
      trigger: cmd.name,
      title: cmd.name,
      description: cmd.description,
      icon: "code-slash-outline",
      type: "custom",
    }))
    return [...custom, ...BUILTIN_COMMANDS]
  }, [serverCommands])

  // While a revert is pending, the reverted message and everything after it
  // still exist server-side (cleanup only runs on the next prompt/unrevert)
  // — hide them client-side so editing feels immediate. Message IDs are
  // lexicographically sortable, same comparison the TUI uses. Optimistic
  // "temp-" IDs (assigned client-side before the server responds, see
  // sendMessage) aren't part of that sort order — always keep them so a
  // message sent concurrently with a revert isn't hidden.
  const revertMessageID = currentSession?.revert?.messageID

  // Inverted FlatList: data is reversed (newest first) so newest renders at bottom
  const messageData = useMemo(
    () =>
      (messages || [])
        .filter((msg) => !revertMessageID || msg.id.startsWith("temp-") || msg.id < revertMessageID)
        .map((msg) => ({
          message: msg,
          parts: (parts && parts[msg.id]) || [],
        }))
        .reverse(),
    [messages, parts, revertMessageID],
  )

  // Tracks the latest composer text without pulling `input` into startEditFlow's
  // deps — kept as a plain ref assignment (not state) so the callback stays
  // referentially stable across keystrokes for MessageBubble's memo comparator.
  const inputRef = useRef(input)
  inputRef.current = input

  const applyRevertResult = useCallback((result: Awaited<ReturnType<typeof revertToMessage>>) => {
    if (!result.ok) {
      if (result.reason === "unsupported") {
        Alert.alert(t("session.alerts.notSupportedTitle"), t("session.alerts.notSupportedMessage"))
      } else if (result.reason === "auth") {
        Alert.alert(t("session.alerts.revertAuthFailedTitle"), t("session.alerts.revertAuthFailedMessage"))
      } else {
        Alert.alert(t("session.alerts.editFailedTitle"), t("session.alerts.editFailedMessage"))
      }
      return
    }
    setInput(result.text)
    // Restore attachments in the same shape the composer's own picker
    // functions (pickFromLibrary/pickFromCamera/pasteFromClipboard) use.
    setAttachments(
      result.files
        .filter((f): f is typeof f & { url: string; mime: string } => !!f.url && !!f.mime)
        .map((f) => ({ uri: f.url, mime: f.mime, filename: f.filename })),
    )
  }, [t])

  // Full-screen selectable view: native text selection can't be trusted inside
  // FlatList rows on Android (react-native#46999), so selection happens in a
  // plain ScrollView outside the list. Reached from the assistant bubble's
  // "Select text" button (a tap — assistant bubbles have no long-press) and
  // from the user bubble's long-press action sheet. Covers the whole message:
  // assistant text, reasoning and tool calls (name/input/result/error), not
  // just text parts. Stable so MessageBubble's memo comparator can bail early.
  const openSelectTextSheet = useCallback(
    (messageID: string) => {
      const messageParts = useSessions.getState().parts[messageID] || []
      setTextSheet(
        messagePartsToSelectableText(messageParts, {
          thinking: t("session.sheet.thinking"),
          tool: t("session.sheet.tool"),
          input: t("session.sheet.input"),
          result: t("session.sheet.result"),
          error: t("session.sheet.error"),
          file: t("session.sheet.file"),
        }),
      )
    },
    [t],
  )

  // Editing a user message reverts the session to it and loads it into the
  // composer. Reached from the user bubble's "Edit" button and from its
  // long-press action sheet. Stable so MessageBubble's memo comparator bails.
  const startEditFlow = useCallback(
    (messageID: string) => {
      const doRevert = async () => {
        const result = await useSessions.getState().revertToMessage(messageID)
        applyRevertResult(result)
      }
      // Editing overwrites the composer — don't silently clobber an
      // in-progress unsent draft.
      if (inputRef.current.trim()) {
        Alert.alert(
          t("session.alerts.replaceDraftTitle"),
          t("session.alerts.replaceDraftMessage"),
          [
            { text: t("common.cancel"), style: "cancel" },
            { text: t("session.actions.replace"), style: "destructive", onPress: doRevert },
          ],
          { cancelable: false },
        )
        return
      }
      doRevert()
    },
    [applyRevertResult, t],
  )

  // Message actions live in the bubble header as buttons (Select text / Edit),
  // so there is no long-press action sheet here any more — holding a message
  // must not pop a menu, because a long-press on the bubble competed with
  // horizontal scrolling in code blocks and with text selection.

  const scrollToBottom = useCallback((animated = true) => {
    flatListRef.current?.scrollToOffset({ offset: 0, animated })
  }, [])

  // Re-select on every focus, not just mount. currentSession/messages/
  // permissions are a single global store, and the native stack keeps screens
  // underneath a pushed one mounted. Without re-selecting on focus, navigating
  // to another session and back would leave this screen bound to the *other*
  // session's data (and its permission/question prompts) — so a user could
  // approve the wrong session's tool call. useFocusEffect re-binds this screen
  // to its own session whenever it becomes visible again.
  useFocusEffect(
    useCallback(() => {
      if (!id) return
      selectSession(id, directory).then(() => {
        // Re-fetch pending permissions/questions from the server to recover from
        // missed SSE events or failed optimistic removals
        const connState = useConnections.getState()
        const c = directory ? (connState.clientForDirectory(directory) ?? connState.client) : connState.client
        if (c) refreshPending(c, id)
      })
    }, [id, directory]),
  )

  // Sync model chip from latest assistant message
  useEffect(() => {
    if (!messages || messages.length === 0) return
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      if (msg.role === "assistant" && msg.providerID && msg.modelID) {
        setModel({ providerID: msg.providerID, modelID: msg.modelID })
        return
      }
      if (msg.role === "user" && msg.model) {
        setModel(msg.model)
        return
      }
    }
  }, [currentSession?.id, messages?.length])

  // Slash command handler
  const handleSlashSelect = useCallback(
    (cmd: SlashCommand) => {
      if (cmd.type === "builtin") {
        switch (cmd.trigger) {
          case "new":
            router.back()
            return
          case "model":
            setInput("")
            modelSheetRef.current?.expand()
            return
          case "agent":
            setInput("")
            cycleAgent()
            return
        }
      }
      setInput(`/${cmd.trigger} `)
    },
    [router, cycleAgent],
  )

  // --- Image picking ---

  // Convert any image (including HEIC/HEIF from iOS) to guaranteed JPEG bytes
  const MAX_DIMENSION = 1568 // Anthropic recommended max
  async function toJpeg(uri: string, width: number, height: number): Promise<Attachment> {
    const actions: ImageManipulator.Action[] = []
    if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
      const scale = MAX_DIMENSION / Math.max(width, height)
      actions.push({ resize: { width: Math.round(width * scale), height: Math.round(height * scale) } })
    }
    const result = await ImageManipulator.manipulateAsync(uri, actions, {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: 0.8,
      base64: true,
    })
    return {
      uri: result.uri,
      mime: "image/jpeg",
      filename: "image.jpg",
      width: result.width,
      height: result.height,
      base64: result.base64 || undefined,
    }
  }

  const pickFromLibrary = useCallback(async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: 10,
      quality: 1, // full quality - we compress in manipulator
    })
    if (result.canceled) return
    const settled = await Promise.allSettled(result.assets.map((a) => toJpeg(a.uri, a.width, a.height)))
    const items = settled.filter((r) => r.status === "fulfilled").map((r) => r.value)
    if (items.length) setAttachments((prev) => [...prev, ...items])
    if (settled.some((r) => r.status === "rejected")) {
      console.error(
        "Failed to process image(s):",
        settled.filter((r) => r.status === "rejected").map((r) => r.reason),
      )
      Alert.alert(t("session.alerts.imageFailedTitle"), t("session.alerts.imageFailedMessage"))
    }
  }, [t])

  const pickFromCamera = useCallback(async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync()
    if (!perm.granted) {
      Alert.alert(t("session.alerts.cameraPermissionTitle"), t("session.alerts.cameraPermissionMessage"))
      return
    }
    const result = await ImagePicker.launchCameraAsync({ quality: 1 })
    if (result.canceled) return
    const a = result.assets[0]
    try {
      const item = await toJpeg(a.uri, a.width, a.height)
      setAttachments((prev) => [...prev, item])
    } catch (err) {
      console.error("Failed to process photo:", err)
      Alert.alert(t("session.alerts.imageFailedTitle"), t("session.alerts.imageFailedMessage"))
    }
  }, [t])

  const pasteFromClipboard = useCallback(async () => {
    // Try image first
    const hasImage = await Clipboard.hasImageAsync()
    if (hasImage) {
      const img = await Clipboard.getImageAsync({ format: "png" })
      if (img?.data) {
        const uri = img.data.startsWith("data:") ? img.data : `data:image/png;base64,${img.data}`
        const item = await toJpeg(uri, img.size.width, img.size.height)
        setAttachments((prev) => [...prev, item])
        return
      }
    }
    // Fall back to text
    const hasText = await Clipboard.hasStringAsync()
    if (hasText) {
      const text = await Clipboard.getStringAsync()
      if (text) {
        setInput((prev) => prev + text)
        return
      }
    }
    Alert.alert(t("session.alerts.emptyClipboardTitle"), t("session.alerts.emptyClipboardMessage"))
  }, [t])

  const removeAttachment = useCallback((index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index))
  }, [])

  const pcModelID = isManagedPcModel(model, providers.find((p) => p.id === model?.providerID)?.local) ? model?.modelID : undefined
  const runtimeScope = isFocused && currentSession?.id === id && activeConnection?.launcherPort && pcModelID
    ? JSON.stringify([id, activeConnection.id, activeConnection.url, pcModelID])
    : ""
  const runtimeScopeRef = useRef(runtimeScope)
  runtimeScopeRef.current = runtimeScope
  useEffect(() => {
    runtimeScopeRef.current = runtimeScope
    return () => { runtimeScopeRef.current = "" }
  }, [runtimeScope])
  const runtimeFlight = useRef<{ scope: string; promise: Promise<boolean> } | null>(null)
  const [startingScope, setStartingScope] = useState("")
  const startingPcModel = !!runtimeScope && startingScope === runtimeScope
  const ensureRuntime = useCallback((mode: PcModelStartupMode, notifyFailure: boolean): Promise<boolean> => {
    if (!pcModelID || !runtimeScope) return Promise.resolve(true)
    if (runtimeFlight.current?.scope === runtimeScope) return runtimeFlight.current.promise
    const { activeConnection: connection, clientBase } = useConnections.getState()
    if (!connection?.launcherPort || connection.id !== activeConnection?.id) return Promise.resolve(false)
    const target = {
      serverUrl: connection.url,
      launcherPort: connection.launcherPort,
      auth: clientBase?.auth,
      tunnel: !!connection.tunnelTopic,
    }
    const stillCurrent = () => {
      const current = useConnections.getState().activeConnection
      const selected = useCatalog.getState().model
      return runtimeScopeRef.current === runtimeScope && useSessions.getState().currentSession?.id === id &&
        current?.id === connection.id && current.url === connection.url && current.launcherPort === connection.launcherPort &&
        selected?.providerID === model?.providerID && selected?.modelID === pcModelID
    }
    if (!stillCurrent()) return Promise.resolve(false)
    const promise: Promise<boolean> = preparePcModel(pcModelID, mode, {
      read: () => getLocalModels(target),
      confirm: () => new Promise<boolean>((resolve) => {
        Alert.alert(t("pcModelStartup.confirmTitle"), t("pcModelStartup.confirmBody"), [
          { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
          { text: t("pcModelStartup.confirm"), onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) })
      }),
      ensure: () => {
        if (stillCurrent()) setStartingScope(runtimeScope)
        return ensurePcModel(target, pcModelID)
      },
      stillCurrent,
    }).then((result) => {
      if (result.kind === "failed" && notifyFailure && stillCurrent()) {
        Alert.alert(t("pcModelStartup.errorTitle"), t(`pcModelStartup.errors.${result.error ?? "failed"}`))
      }
      return result.kind === "ready" && stillCurrent()
    }).catch(() => {
      if (notifyFailure && stillCurrent()) Alert.alert(t("pcModelStartup.errorTitle"), t("pcModelStartup.errors.failed"))
      return false
    }).finally(() => {
      if (runtimeFlight.current?.promise === promise) runtimeFlight.current = null
      setStartingScope((current) => current === runtimeScope ? "" : current)
    })
    runtimeFlight.current = { scope: runtimeScope, promise }
    return promise
  }, [activeConnection?.id, id, model?.providerID, pcModelID, runtimeScope, t])

  const alwaysModeRef = useRef<() => void>(() => {})
  alwaysModeRef.current = () => {
    if (pcModelStartup === "always" && runtimeScope && AppState.currentState === "active") {
      void ensureRuntime("always", true)
    }
  }
  useEffect(() => {
    if (pcModelStartup !== "always" || !runtimeScope) return
    alwaysModeRef.current()
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") alwaysModeRef.current()
    })
    return () => sub.remove()
  }, [pcModelStartup, runtimeScope])

  // A reply typed in the notification shade (Termux direct reply) arrives as ?replyHex=...: send it once,
  // as soon as this screen is bound to its session, then drop the parameter.
  const sentReply = useRef<string | null>(null)
  useEffect(() => {
    const text = decodeReplyHex(replyHex)
    if (!text || !replyHex || sentReply.current === replyHex || currentSession?.id !== id || !isFocused || isLoading || !catalog.loaded) return
    const selected = useCatalog.getState().model
    if (selected?.providerID !== model?.providerID || selected?.modelID !== model?.modelID) return
    sentReply.current = replyHex
    scrollToBottom(true)
    void ensureRuntime(pcModelStartup, true).then((ready) => {
      if (!ready) {
        setInput((prev) => prev ? `${prev}
${text}` : text)
        return
      }
      return sendMessage(text, model || undefined, agent || undefined, [], variant || undefined)
    }).catch((err) => console.error("Notification reply failed:", err))
    router.setParams({ replyHex: undefined })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyHex, currentSession?.id, id, isFocused, isLoading, catalog.loaded, model?.providerID, model?.modelID])

  // --- Send ---
  sendVoiceRef.current = (text: string) => {
    scrollToBottom(true)
    void ensureRuntime(pcModelStartup, true).then((ready) => {
      if (!ready) {
        setInput((prev) => prev ? `${prev}
${text}` : text)
        dispatchVoice({ type: "fail" })
        return
      }
      return sendMessage(text, model || undefined, agent || undefined, [], variant || undefined)
    }).catch((err) => {
      console.error("Voice send failed:", err)
      dispatchVoice({ type: "fail" })
    })
  }

  const preparingMessage = useRef(false)
  const handleSend = async (overrideText?: string) => {
    const raw = typeof overrideText === "string" ? overrideText : input
    if (preparingMessage.current || (!raw.trim() && attachments.length === 0)) return
    preparingMessage.current = true
    try {
      const authenticated = await authenticateForMessage()
      if (!authenticated) {
        Alert.alert(t("session.alerts.authRequiredTitle"), t("session.alerts.authRequiredMessage"))
        return
      }
      if (!(await ensureRuntime(pcModelStartup, true))) return
    } finally {
      preparingMessage.current = false
    }

    const text = raw.trim()
    const files = [...attachments]
    setInput((prev) => prev === input ? "" : prev)
    setAttachments((prev) => prev.filter((file) => !files.includes(file)))
    // Sending always brings the conversation back to the newest message, even when
    // the user had scrolled up — otherwise the reply streams in out of sight.
    scrollToBottom(true)

    // Server slash commands (no attachments for commands)
    if (text.startsWith("/") && files.length === 0) {
      const [cmdName, ...args] = text.split(" ")
      const name = cmdName.slice(1)
      const match = serverCommands.find((c) => c.name === name)
      if (match && sessionClient && currentSession) {
        sessionClient.session
          .command(currentSession.id, {
            command: name,
            arguments: args.join(" "),
            agent,
            model: model ? `${model.providerID}/${model.modelID}` : undefined,
          })
          .catch((err) => console.error("Command failed:", err))
        return
      }
    }

    // Messages are queued server-side when the session is busy.
    // No need to abort - just send and it will be processed after current response.
    try {
      await sendMessage(text, model || undefined, agent || undefined, files, variant || undefined)
      scrollToBottom(true)
    } catch (err) {
      console.error("Send failed:", err)
      // Restore the user's text and attachments so their input isn't lost.
      setInput((prev) => (prev ? prev : text))
      setAttachments((prev) => (prev.length ? prev : files))
      Alert.alert(t("session.alerts.sendFailedTitle"), t("session.alerts.sendFailedMessage"))
    }
  }

  // In inverted mode, offset 0 = bottom. Show scroll button when scrolled away from bottom.
  const handleScroll = useCallback((event: any) => {
    const { contentOffset } = event.nativeEvent
    setShowScrollButton(contentOffset.y > 200)
  }, [])

  // Debounce: onEndReached can fire multiple times during a single scroll gesture
  const loadingTriggered = useRef(false)
  const handleLoadMore = useCallback(() => {
    if (hasMore && !loadingMore && !loadingTriggered.current) {
      loadingTriggered.current = true
      loadOlderMessages()
    }
  }, [hasMore, loadingMore, loadOlderMessages])

  // Reset trigger when loading finishes
  useEffect(() => {
    if (!loadingMore) loadingTriggered.current = false
  }, [loadingMore])

  // Detect reconnecting → stable transition for the "Connected ✓" flash.
  // reconnectAttempts and lastDisconnectAt reset in the same set() call, so we
  // can't use lastDisconnectAt alone; a useRef tracks the prior reconnecting state.
  useEffect(() => {
    const isReconnecting = reconnectAttempts > 0
    if (prevReconnecting.current && !isReconnecting) {
      setShowConnectedFlash(true)
      const t = setTimeout(() => setShowConnectedFlash(false), 2000)
      return () => clearTimeout(t)
    }
    prevReconnecting.current = isReconnecting
  }, [reconnectAttempts])

  const handlePermissionReply = async (requestID: string, reply: "once" | "always" | "reject") => {
    if (!sessionClient || !sessionID) return
    // Snapshot for rollback
    const snapshot = useEvents.getState().permissions[sessionID] || []
    // Optimistically remove from UI
    useEvents.setState((state) => ({
      permissions: {
        ...state.permissions,
        [sessionID]: snapshot.filter((p) => p.id !== requestID),
      },
    }))
    try {
      await sessionClient.permission.reply(requestID, reply)
    } catch (err) {
      console.error("Permission reply failed:", err)
      // Restore the prompt so the user can retry
      useEvents.setState((state) => ({
        permissions: { ...state.permissions, [sessionID]: snapshot },
      }))
      Alert.alert(t("session.alerts.replyFailedTitle"), t("session.alerts.replyFailedMessage"))
    }
  }

  const handleQuestionReply = async (requestID: string, answers: string[][]) => {
    if (!sessionClient || !sessionID) return
    const snapshot = useEvents.getState().questions[sessionID] || []
    useEvents.setState((state) => ({
      questions: {
        ...state.questions,
        [sessionID]: snapshot.filter((q) => q.id !== requestID),
      },
    }))
    try {
      await sessionClient.question.reply(requestID, answers)
    } catch (err) {
      console.error("Question reply failed:", err)
      useEvents.setState((state) => ({
        questions: { ...state.questions, [sessionID]: snapshot },
      }))
      Alert.alert(t("session.alerts.replyFailedTitle"), t("session.alerts.replyFailedMessage"))
    }
  }

  const handleQuestionReject = async (requestID: string) => {
    if (!sessionClient || !sessionID) return
    const snapshot = useEvents.getState().questions[sessionID] || []
    useEvents.setState((state) => ({
      questions: {
        ...state.questions,
        [sessionID]: snapshot.filter((q) => q.id !== requestID),
      },
    }))
    try {
      await sessionClient.question.reject(requestID)
    } catch (err) {
      console.error("Question reject failed:", err)
      useEvents.setState((state) => ({
        questions: { ...state.questions, [sessionID]: snapshot },
      }))
      Alert.alert(t("session.alerts.rejectFailedTitle"), t("session.alerts.rejectFailedMessage"))
    }
  }

  const handleModelSelect = useCallback(
    (providerID: string, modelID: string) => {
      setModel({ providerID, modelID })
    },
    [setModel],
  )

  // Current agent display
  const currentAgent = agents.find((a) => a.name === agent)
  const agentColor = currentAgent?.color || palette.cyan
  const modelLabel = model?.modelID ? model.modelID.split("/").pop() || model.modelID : "default"

  // Variants for current model (for reasoning effort picker)
  const currentModelVariants = useMemo(() => {
    if (!model) return undefined
    const provider = providers.find((p) => p.id === model.providerID)
    const found = provider?.models.find((m) => m.id === model.modelID)
    return found?.variants
  }, [model, providers])

  const navigation = useNavigation()
  const compactChatMode = useSettings((st) => st.compactChatMode)
  const setCompactChatMode = useSettings((st) => st.setCompactChatMode)

  // Header options are set via effect, not inline <Stack.Screen>: this screen
  // re-renders on every streamed message, and inline options pushed a native
  // header-config update each render — the trigger for the react-native-screens
  // "child already has a parent" crash.
  useEffect(() => {
    navigation.setOptions({
      title: currentSession?.title || t("session.titleFallback"),
      headerStyle: { backgroundColor: chatColor.canvas },
      headerTintColor: chatColor.ink,
      headerTitleStyle: { fontWeight: "700" },
      headerTitleAlign: "left",
      headerShadowVisible: false,
      headerRight: () => (
        <View style={s.headerRight}>
          <TouchableOpacity
            onPress={() => void setCompactChatMode(!compactChatMode)}
            style={s.headerButton}
            accessibilityRole="button"
            accessibilityLabel={t("session.header.compactMode")}
            accessibilityState={{ selected: compactChatMode }}
            testID="header-compact-mode"
          >
            <Ionicons
              name={compactChatMode ? "contract" : "contract-outline"}
              size={20}
              color={compactChatMode ? chatColor.accent : chatColor.muted}
            />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push({ pathname: "/files", params: { directory: currentSession?.directory ?? "" } })}
            style={s.headerButton}
            accessibilityRole="button"
            accessibilityLabel={t("files.title")}
            testID="header-files"
          >
            <Ionicons name="folder-open-outline" size={20} color={chatColor.muted} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push({ pathname: "/terminal", params: { directory: currentSession?.directory ?? "" } })}
            style={s.headerButton}
            accessibilityRole="button"
            accessibilityLabel={t("terminal.title")}
            testID="header-terminal"
          >
            <Ionicons name="terminal-outline" size={20} color={chatColor.muted} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setShowInfo((v) => !v)} style={s.headerButton} accessibilityRole="button">
            <Ionicons
              name={showInfo ? "stats-chart" : "stats-chart-outline"}
              size={20}
              color={showInfo ? chatColor.accent : chatColor.muted}
            />
          </TouchableOpacity>
        </View>
      ),
    })
  }, [navigation, currentSession?.title, currentSession?.directory, showInfo, compactChatMode, setCompactChatMode, chatColor, t, router])

  return (
    <>
      <KeyboardAvoidingView
        style={[s.container, isDark && s.containerDark]}
        // "padding" pushes the composer/toolbar above the keyboard. On Android
        // the padding is driven by the native WindowInsets from MainActivity
        // (see #216); on iOS by the keyboard frame events.
        behavior="padding"
        keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}
      >
        {/* Session info pulldown */}
        <SessionInfo
          session={currentSession}
          messages={messages || []}
          providers={providers}
          visible={showInfo}
          isDark={isDark}
          hasMore={hasMore}
          loadingAll={loadingMore}
          onLoadAll={() => {
            if (hasMore && !loadingMore) loadOlderMessages()
          }}
          onScrollToTop={() => {
            flatListRef.current?.scrollToEnd({ animated: true })
          }}
          onClose={() => setShowInfo(false)}
          onOpenNetwork={mapConnectionId ? () => {
            setShowInfo(false)
            router.push({ pathname: "/(tabs)/network", params: { connectionId: mapConnectionId } })
          } : undefined}
        />

        {/* Full-screen selectable text (message action sheet -> "Select text") */}
        <MessageTextSheet visible={textSheet !== null} text={textSheet ?? ""} onClose={() => setTextSheet(null)} />

        {/* Session error (agent run failed) — session.error SSE event sets
            this while the user is viewing the session. Dismissible; also
            cleared by the next send. */}
        {error && (
          <View style={[s.banner, s.bannerError]}>
            <Text style={[s.bannerText, s.bannerErrorText]} selectable>
              {error}
            </Text>
            <TouchableOpacity onPress={() => useSessions.setState({ error: null })} hitSlop={8}>
              <Text style={s.bannerErrorAction}>{t("session.banners.dismiss")}</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* SSE reconnect/connected banner */}
        {reconnectAttempts > 0 && (
          <View style={[s.banner, s.bannerReconnecting]}>
            <Text style={s.bannerText}>{t("session.banners.reconnecting", { attempt: reconnectAttempts })}</Text>
          </View>
        )}
        {showConnectedFlash && reconnectAttempts === 0 && (
          <View style={[s.banner, s.bannerConnected]}>
            <Text style={s.bannerText}>{t("session.banners.connected")}</Text>
          </View>
        )}

        {/* Pending revert (from "Edit message") — offer a way back before it's
            cleaned up by the next prompt. */}
        {revertMessageID && (
          <View style={[s.banner, s.bannerRevert]}>
            <Text style={s.bannerText}>{t("session.banners.reverted")}</Text>
            <TouchableOpacity
              onPress={() => {
                unrevertSession()
                // The composer was prefilled with the reverted message's text/
                // attachments (see applyRevertResult) — clear it so Undo doesn't
                // leave a stale draft that could be sent as a duplicate.
                setInput("")
                setAttachments([])
              }}
              hitSlop={8}
            >
              <Text style={s.bannerAction}>{t("session.banners.undo")}</Text>
            </TouchableOpacity>
          </View>
        )}

        {isLoading ? (
          <View style={s.loading}>
            <ActivityIndicator size="large" color={isDark ? "#ffffff" : palette.bg} />
          </View>
        ) : (
          <View style={s.listWrap}>
            <FlatList
              ref={flatListRef}
              data={messageData}
              inverted
              keyExtractor={(item) => item.message.id}
              renderItem={({ item }) => (
                <MessageBubble
                  message={item.message}
                  parts={item.parts}
                  isDark={isDark}
                  onSelectText={openSelectTextSheet}
                  onEdit={startEditFlow}
                />
              )}
              contentContainerStyle={s.messageList}
              onScroll={handleScroll}
              scrollEventThrottle={100}
              onEndReached={handleLoadMore}
              onEndReachedThreshold={0.5}
              // Prevent jump when older messages are prepended
              maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
              ListFooterComponent={
                loadingMore ? (
                  <View style={s.loadingMore}>
                    <ActivityIndicator size="small" color={chatColor.muted} />
                    <Text style={[s.loadingMoreText, isDark && s.metaDark]}>{t("session.loadingOlder")}</Text>
                  </View>
                ) : hasMore ? (
                  <TouchableOpacity
                    style={[s.loadEarlierBtn, isDark && s.loadEarlierBtnDark]}
                    onPress={handleLoadMore}
                    accessibilityRole="button"
                    testID="load-earlier-button"
                  >
                    <Ionicons name="time-outline" size={14} color={palette.cyan} />
                    <Text style={s.loadEarlierText}>{t("session.loadEarlier")}</Text>
                  </TouchableOpacity>
                ) : null
              }
            />
            {/* Empty state rendered OUTSIDE the inverted list to avoid the
                inverted transform mirroring its text/icon (see #ui-mirror). */}
            {messageData.length === 0 && (
              <EmptyState isDark={isDark} onPick={(text) => setInput(text)} />
            )}
            {showScrollButton && (
              <TouchableOpacity style={[s.scrollBtn, isDark && s.scrollBtnDark]} onPress={() => scrollToBottom(true)}>
                <Ionicons name="chevron-down" size={24} color={isDark ? "#ffffff" : palette.bg} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Status */}
        {currentSession && <StatusIndicator sessionID={currentSession.id} isDark={isDark} />}
        {startingPcModel && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 6 }} testID="pc-model-starting">
            <ActivityIndicator size="small" color={palette.cyan} />
            <Text accessibilityLiveRegion="polite" style={{ color: palette.text }}>{t("pcModelStartup.starting")}</Text>
          </View>
        )}

        {/* Permissions */}
        {permissions.map((perm) => (
          <PermissionPrompt
            key={perm.id}
            permission={perm}
            isDark={isDark}
            onReply={(reply) => handlePermissionReply(perm.id, reply)}
          />
        ))}

        {/* Questions */}
        {questions.map((q) => (
          <QuestionPrompt
            key={q.id}
            request={q}
            isDark={isDark}
            onReply={(answers) => handleQuestionReply(q.id, answers)}
            onReject={() => handleQuestionReject(q.id)}
          />
        ))}

        {/* Slash popover */}
        {slashActive && (
          <SlashPopover query={slashQuery} commands={allCommands} isDark={isDark} onSelect={handleSlashSelect} />
        )}

        {/* Agent/model toolbar */}
        <View style={[s.toolbar, isDark && s.toolbarDark]}>
          <TouchableOpacity
            style={[s.agentChip, isDark && s.toolbarChipDark]}
            onPress={() => cycleAgent()}
            onLongPress={() => cycleAgent(-1)}
            accessibilityRole="button"
          >
            <View style={[s.agentDot, { backgroundColor: agentColor }]} />
            <Text style={[s.agentLabel, isDark && s.textWhite]} numberOfLines={1}>{agent || "build"}</Text>
            <Ionicons name="swap-horizontal-outline" size={12} color={chatColor.muted} />
          </TouchableOpacity>

          <TouchableOpacity
            style={[s.modelChip, isDark && s.modelChipDark]}
            onPress={() => modelSheetRef.current?.expand()}
            accessibilityRole="button"
            accessibilityLabel={t("chat.modelPicker.title") + " · " + modelLabel}
            testID="model-chip"
          >
            <Ionicons name="hardware-chip-outline" size={15} color={chatColor.accent} />
            <Text style={[s.modelLabel, isDark && s.metaDark]} numberOfLines={1}>
              {modelLabel}
            </Text>
            <Ionicons name="chevron-down" size={12} color={chatColor.muted} />
          </TouchableOpacity>

          {currentModelVariants && Object.keys(currentModelVariants).length > 0 && (
            <TouchableOpacity
              style={[s.variantChip, isDark && s.variantChipDark, variant && { borderColor: chatColor.accent }]}
              onPress={() => variantSheetRef.current?.expand()}
              testID="variant-chip"
            >
              <Ionicons name="flash-outline" size={14} color={variant ? palette.cyan : chatColor.muted} />
              <Text style={[s.variantLabel, isDark && s.metaDark, variant && s.variantLabelActive]} numberOfLines={1}>
                {variant ? variant.charAt(0).toUpperCase() + variant.slice(1) : t("session.toolbar.auto")}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Attachment preview */}
        {voice.phase !== "off" ? (
          <View style={s.voiceBar} testID="voice-bar">
            <Mascot state={voice.phase === "listening" ? "idle" : voice.phase === "thinking" ? "thinking" : "writing"} size={44} />
            <Text style={s.voiceText}>{t(`voice.${voice.phase}`)}</Text>
            <TouchableOpacity style={s.voiceStop} onPress={stopVoice} testID="voice-stop">
              <Ionicons name="close" size={16} color="#ffffff" />
              <Text style={s.voiceStopText}>{t("voice.stop")}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        <ImageAttachments attachments={attachments} isDark={isDark} onRemove={removeAttachment} />

        {/* Input */}
        <View
          style={[s.inputContainer, isDark && s.inputContainerDark, { paddingBottom: Math.max(12, insets.bottom) }]}
        >
          <View style={[s.inputFrame, isDark && s.inputFrameDark]}>
            <TextInput
              style={[s.input, isDark && s.inputDark, speech.listening && s.inputListening]}
              placeholder={
                speech.listening
                  ? t("session.input.placeholderListening")
                  : isSending
                    ? t("session.input.placeholderFollowUp")
                    : t("session.input.placeholderDefault")
              }
              placeholderTextColor={speech.listening ? chatColor.danger : chatColor.muted}
              value={speech.listening ? speech.transcript : input}
              onChangeText={
                speech.listening
                  ? undefined
                  : (next) => {
                      // Intercept Enter inserted as a trailing newline while typing a slash command (opencode#67835).
                      if (next.endsWith("\n") && next.length === input.length + 1 && input.startsWith("/") && !input.includes("\n")) {
                        const res = resolveSlashEnter(next, allCommands)
                        if (res.action === "select") {
                          handleSlashSelect(res.command)
                          return
                        }
                        if (res.action === "send") {
                          void handleSend(res.text)
                          return
                        }
                      }
                      setInput(next)
                    }
              }
              onKeyPress={(e) => {
                if (speech.listening || e.nativeEvent.key !== "Enter") return
                const res = resolveSlashEnter(input, allCommands)
                if (res.action === "select") {
                  handleSlashSelect(res.command)
                } else if (res.action === "send") {
                  void handleSend(res.text)
                }
              }}
              editable={!speech.listening}
              multiline
              maxLength={10000}
              testID="chat-message-input"
            />
            <View style={s.inputRow}>
              <View style={s.inputActions}>
                {/* Attach button */}
                <TouchableOpacity style={s.attachBtn} accessibilityRole="button" onPress={pickFromLibrary} onLongPress={pickFromCamera}>
                  <Ionicons name="add" size={22} color={chatColor.muted} />
                </TouchableOpacity>

                {/* Clipboard paste button */}
                <TouchableOpacity style={s.attachBtn} accessibilityRole="button" onPress={pasteFromClipboard}>
                  <Ionicons name="clipboard-outline" size={18} color={chatColor.muted} />
                </TouchableOpacity>
              </View>
              <View style={s.inputActions}>
                {/* Stop button: only when busy and no input */}
                {isSending && !input.trim() && attachments.length === 0 && !speech.listening && (
                  <TouchableOpacity style={[s.stopBtn, isDark && s.stopBtnDark]} accessibilityRole="button" onPress={abortSession}>
                    <Ionicons name="stop" size={18} color={chatColor.danger} />
                  </TouchableOpacity>
                )}
                {/* Mic button: when no input, not sending, and not listening */}
                {!isSending && !input.trim() && attachments.length === 0 && !speech.listening && voice.phase === "off" && (
                  <>
                    <TouchableOpacity style={s.micBtn} accessibilityRole="button" onPress={() => void speech.start()}>
                      <Ionicons name="mic-outline" size={19} color={chatColor.muted} />
                    </TouchableOpacity>
                    <TouchableOpacity style={s.micBtn} accessibilityRole="button" onPress={() => dispatchVoice({ type: "start" })} testID="voice-start">
                      <Ionicons name="headset-outline" size={19} color={chatColor.accent} />
                    </TouchableOpacity>
                  </>
                )}
                {/* Listening indicator: tap to stop */}
                {speech.listening && (
                  <TouchableOpacity style={[s.micBtnActive, isDark && s.stopBtnDark]} accessibilityRole="button" onPress={speech.stop}>
                    <Ionicons name="mic" size={19} color={chatColor.danger} />
                  </TouchableOpacity>
                )}
                {/* Send button: when there's input */}
                {!speech.listening && (input.trim() || attachments.length > 0) && (
                  <TouchableOpacity style={[s.sendBtn, isDark && s.sendBtnDark]} accessibilityRole="button" onPress={() => void handleSend()} testID="chat-send-button">
                    <Ionicons name="arrow-up" size={22} color={chatColor.accentInk} />
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* Model picker bottom sheet */}
      <ModelPicker
        sheetRef={modelSheetRef}
        providers={providers}
        selected={model}
        isDark={isDark}
        onSelect={handleModelSelect}
      />

      {/* Reasoning effort (variant) picker bottom sheet */}
      <VariantPicker
        sheetRef={variantSheetRef}
        variants={currentModelVariants}
        selected={variant}
        isDark={isDark}
        onSelect={setVariant}
      />
    </>
  )
}

const baseStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: chatColors.light.canvas },
  containerDark: { backgroundColor: chatColors.dark.canvas },
  loading: { flex: 1, justifyContent: "center", alignItems: "center" },
  listWrap: { flex: 1, position: "relative" },

  // Messages
  messageList: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, width: "100%", maxWidth: 760, alignSelf: "center" },

  // Scroll button
  scrollBtn: {
    position: "absolute",
    bottom: 16,
    right: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#ffffff",
    justifyContent: "center",
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 4,
  },
  scrollBtnDark: { backgroundColor: "#1c2333" },

  // Loading more (appears at top in inverted list = ListFooterComponent)
  loadingMore: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    paddingVertical: 16,
  },
  loadingMoreText: { fontSize: 13, color: "#8a93a8" },
  loadEarlierBtn: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginVertical: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#1c2333",
    backgroundColor: "#141926",
  },
  loadEarlierBtnDark: { borderColor: "#262f45", backgroundColor: "#0c1a26" },
  loadEarlierText: { fontSize: 12, fontWeight: "600", color: "#22d3ee" },

  // Empty state overlay — sits on top of the (empty) inverted list, untransformed,
  // so its text/icon render upright and un-mirrored on Android.
  emptyOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 64,
  },

  // Empty
  empty: { flex: 1, justifyContent: "center", alignItems: "center", paddingVertical: 64 },
  emptyText: { fontSize: 16, color: "#8a93a8", marginTop: 12 },
  emptyHint: { fontSize: 13, color: "#bbbbbb", marginTop: 4 },
  metaDark: { color: chatColors.dark.muted },
  textWhite: { color: chatColors.dark.ink },

  // One model control strip and one text composer, without nested chip borders.
  toolbar: { width: "100%", maxWidth: 760, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 2, backgroundColor: chatColors.light.canvas },
  toolbarDark: { backgroundColor: chatColors.dark.canvas },
  toolbarChipDark: { backgroundColor: chatColors.dark.surface, borderColor: chatColors.dark.edge },
  agentChip: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "31%", borderWidth: 1, borderColor: chatColors.light.edge, backgroundColor: chatColors.light.surface, borderRadius: 9, paddingHorizontal: 8, minHeight: 40 },
  agentDot: { width: 7, height: 7, borderRadius: 4 },
  agentLabel: { fontSize: 12, fontWeight: "600", color: chatColors.light.ink, flexShrink: 1 },
  modelChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: chatColors.light.surface, borderColor: chatColors.light.edge, borderWidth: 1, borderRadius: 9, paddingHorizontal: 8, minHeight: 40, flex: 1, minWidth: 0 },
  modelChipDark: { backgroundColor: chatColors.dark.surface, borderColor: chatColors.dark.edge },
  modelLabel: { fontSize: 12, color: chatColors.light.ink, flex: 1, fontWeight: "600" },
  variantChip: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "29%", backgroundColor: chatColors.light.surface, borderColor: chatColors.light.edge, borderWidth: 1, borderRadius: 9, paddingHorizontal: 8, minHeight: 40 },
  variantChipDark: { backgroundColor: chatColors.dark.surface, borderColor: chatColors.dark.edge },
  variantLabel: { fontSize: 12, color: chatColors.light.muted, flexShrink: 1 },
  variantLabelActive: { fontWeight: "700" },

  inputContainer: { width: "100%", maxWidth: 760, alignSelf: "center", paddingHorizontal: 12, paddingTop: 6, backgroundColor: chatColors.light.canvas },
  inputContainerDark: { backgroundColor: chatColors.dark.canvas },
  inputFrame: { backgroundColor: chatColors.light.surface, borderWidth: 1, borderColor: chatColors.light.edge, borderRadius: 14, paddingHorizontal: 6, paddingBottom: 3 },
  inputFrameDark: { backgroundColor: chatColors.dark.surface, borderColor: chatColors.dark.edge },
  inputRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  inputActions: { flexDirection: "row", alignItems: "center", gap: 2 },
  attachBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  input: { paddingHorizontal: 8, paddingTop: 10, paddingBottom: 3, fontSize: 16, lineHeight: 22, minHeight: 39, maxHeight: 120, textAlignVertical: "top", color: chatColors.light.ink },
  inputDark: { color: chatColors.dark.ink },
  inputListening: { fontStyle: "italic" },
  sendBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: chatColors.light.accent, justifyContent: "center", alignItems: "center" },
  sendBtnDark: { backgroundColor: chatColors.dark.accent },
  voiceBar: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 12, marginBottom: 6, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: chatColors.dark.edge, backgroundColor: chatColors.dark.surface },
  voiceText: { flex: 1, color: chatColors.dark.ink, fontSize: 14 },
  voiceStop: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: chatColors.dark.dangerSurface, borderRadius: 8, paddingHorizontal: 12, height: 44 },
  voiceStopText: { color: chatColors.dark.danger, fontWeight: "600", fontSize: 13 },
  micBtn: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  micBtnActive: { width: 44, height: 44, borderRadius: 12, backgroundColor: chatColors.light.dangerSurface, justifyContent: "center", alignItems: "center" },
  stopBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: chatColors.light.dangerSurface, justifyContent: "center", alignItems: "center" },
  stopBtnDark: { backgroundColor: chatColors.dark.dangerSurface },

  // Header
  headerRight: { flexDirection: "row", alignItems: "center", gap: 2 },
  headerButton: { width: 40, height: 44, alignItems: "center", justifyContent: "center" },
  dirBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#141926",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  dirBadgeDark: { backgroundColor: "#0d1018" },
  dirText: { fontSize: 12, color: "#8a93a8", fontWeight: "500" },
  dirTextDark: { color: "#8a93a8" },

  // SSE reconnect/connected banner
  banner: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    alignItems: "center",
  },
  bannerReconnecting: { backgroundColor: "#92400e" },
  bannerConnected: { backgroundColor: "#065f46" },
  bannerText: { color: "#ffffff", fontSize: 13, fontWeight: "500" },

  // Session error banner (agent run failed)
  bannerError: {
    backgroundColor: "#30151e",
    borderLeftWidth: 3,
    borderLeftColor: "#ff4d6d",
    marginHorizontal: 12,
    marginVertical: 6,
    borderRadius: 8,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  bannerErrorAction: { color: "#fecaca", fontSize: 13, fontWeight: "700" },
  bannerErrorText: { flex: 1, lineHeight: 19 },

  // Pending revert (edit message) banner
  bannerRevert: {
    backgroundColor: "#1e3a8a",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  bannerAction: { color: "#93c5fd", fontSize: 13, fontWeight: "700" },
})
