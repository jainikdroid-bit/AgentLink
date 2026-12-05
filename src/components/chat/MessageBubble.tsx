import { useTheme, useThemedStyles } from "../../theme/useTheme"
import { memo, useEffect, useState } from "react"
import { View, Text, Image, StyleSheet, ScrollView, TouchableOpacity, Pressable, Dimensions, Platform } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { Markdown } from "../markdown"
import { ToolCallCard } from "./ToolCallCard"
import { ReasoningBlock } from "./ReasoningBlock"
import type { Message, Part } from "../../lib/sdk"
import { hasSelectableContent } from "../../lib/message-text"
import { stripReplyLanguage } from "../../lib/reply-language"
import * as Speech from "expo-speech"
import { speakableText } from "../../lib/speakable"
import { reasoningSummary } from "../../lib/agent-phase"
import { deviceLocaleTags } from "../../lib/i18n/config"
import { resolveSpeechLang } from "../../lib/speech-lang"
import { useSettings } from "../../stores/settings"
import { ActionsGroup } from "./ActionsGroup"
import { chatColors, getChatColors } from "./chat-palette"

const SCREEN_WIDTH = Dimensions.get("window").width

function isImageMime(mime?: string): boolean {
  return !!mime && mime.startsWith("image/")
}

interface Props {
  message: Message
  parts: Part[]
  isDark: boolean
  // Message actions arrive as buttons in the bubble header (see the header
  // comment in the render). There is deliberately no bubble-wide press or
  // long-press: it competed with horizontal scrolling in code blocks and with
  // text selection, and holding a message no longer pops anything. Handlers are
  // identified by messageID (not a closure over parts) so they stay correct even
  // if the memo below bails on a stale render.
  onSelectText?: (messageID: string) => void
  onEdit?: (messageID: string) => void
}

// TODO: Replace with streamdown-rn once React 19 types PR lands - it has
// built-in block-level memoization that eliminates re-renders for stable blocks
export const MessageBubble = memo(
  function MessageBubble({ message, parts, isDark, onSelectText, onEdit }: Props) {
  const palette = useTheme()
  const s = useThemedStyles(baseStyles)
    const chatColor = getChatColors(isDark)
    const { t } = useTranslation()
    const isUser = message.role === "user"
    const locale = useSettings((st) => st.locale)
    const showActions = useSettings((st) => st.showActions)
    const compactChatMode = useSettings((st) => st.compactChatMode)
    const [compactExpanded, setCompactExpanded] = useState(false)
    const [speaking, setSpeaking] = useState(false)
    const spokenText = isUser ? "" : speakableText(parts)
    // Stop reading if this bubble goes away while it is speaking.
    useEffect(() => () => { if (speaking) Speech.stop() }, [speaking])
    const toggleSpeak = () => {
      if (speaking) {
        Speech.stop()
        setSpeaking(false)
        return
      }
      Speech.stop() // another bubble may be speaking
      setSpeaking(true)
      Speech.speak(spokenText, {
        language: resolveSpeechLang(locale, deviceLocaleTags()),
        onDone: () => setSpeaking(false),
        onStopped: () => setSpeaking(false),
        onError: () => setSpeaking(false),
      })
    }

    const textParts = parts.filter((p) => p.type === "text")
    const reasoningParts = parts.filter((p) => p.type === "reasoning")
    const toolParts = parts.filter((p) => p.type === "tool")
    const fileParts = parts.filter((p) => p.type === "file" && isImageMime(p.mime))
    const joined = textParts.map((p) => p.text).join("\n") || ""
    // v2 servers keep the "reply in my language" line inside the text; the user should not see it.
    const text = isUser ? stripReplyLanguage(joined) : joined
    const reasoning = reasoningParts.map((p) => p.text).join("\n") || ""
    const thinking = reasoningSummary(parts)
    const hasReasoning = reasoning.length > 0 || thinking.streaming
    const hasIntermediate = !isUser && (hasReasoning || toolParts.length > 0)
    const showCompactSummary = compactChatMode && hasIntermediate && !compactExpanded
    const compactBits: string[] = []
    if (hasReasoning) compactBits.push(t("chat.compact.thinking"))
    if (toolParts.length > 0) compactBits.push(t("chat.compact.tools", { count: toolParts.length }))

    return (
      <View
        style={[
          s.bubble,
          isUser ? s.user : s.assistant,
          isUser && isDark && s.userDark,
          !isUser && isDark && s.assistantDark,
        ]}
        testID={`chat-bubble-${message.role}`}
      >
        {/* Role indicator */}
        <View style={s.header}>
          <Ionicons
            name={isUser ? "person-outline" : "terminal-outline"}
            size={14}
            color={isUser ? chatColor.muted : chatColor.accent}
          />
          <Text style={[s.role, isUser && s.roleUser, isDark && s.textWhite]}>{isUser ? "You" : "Assistant"}</Text>
          {message.model && <Text style={[s.modelTag, isDark && s.modelTagDark]} numberOfLines={1}>{message.model.modelID}</Text>}
          {!isUser && message.modelID && <Text style={[s.modelTag, isDark && s.modelTagDark]} numberOfLines={1}>{message.modelID}</Text>}
          {/* Message actions are taps in a right-aligned group at the end of the
              header row — "Select text" sits immediately left of "Edit". Nothing
              here is a bubble-wide gesture: a long-press on the bubble competed
              with horizontal scrolling in code blocks and with text selection.
              Labels are explicitly non-selectable so a tap can't be swallowed. */}
          {(onSelectText || onEdit || spokenText.length > 0) && (
            <View style={s.actions}>
              {spokenText.length > 0 && (
                <TouchableOpacity
                  style={[s.selectChip, isDark && s.selectChipDark]}
                  hitSlop={8}
                  onPress={toggleSpeak}
                  testID={`message-speak-${message.id}`}
                >
                  <Text selectable={false} style={[s.selectChipText, isDark && s.selectChipTextDark]}>
                    {speaking ? "Stop" : "Listen"}
                  </Text>
                </TouchableOpacity>
              )}
              {onSelectText && hasSelectableContent(parts) && (
                <TouchableOpacity
                  style={[s.selectChip, isDark && s.selectChipDark]}
                  hitSlop={8}
                  onPress={() => onSelectText(message.id)}
                  testID={`message-select-text-${message.id}`}
                >
                  <Text selectable={false} style={[s.selectChipText, isDark && s.selectChipTextDark]}>
                    Select text
                  </Text>
                </TouchableOpacity>
              )}
              {isUser && onEdit && (
                <TouchableOpacity
                  style={[s.selectChip, isDark && s.selectChipDark]}
                  hitSlop={8}
                  onPress={() => onEdit(message.id)}
                  testID={`message-edit-${message.id}`}
                >
                  <Text selectable={false} style={[s.selectChipText, isDark && s.selectChipTextDark]}>
                    Edit
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>

        {/* Image attachments */}
        {fileParts.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={s.imageRow}
            style={s.imageScroll}
          >
            {fileParts.map((fp) => (
              <View key={fp.id} style={s.imageWrap}>
                <Image source={{ uri: fp.url }} style={s.attachedImage} resizeMode="cover" />
                {fp.filename && (
                  <Text style={[s.imageLabel, isDark && s.imageLabelDark]} numberOfLines={1}>
                    {fp.filename}
                  </Text>
                )}
              </View>
            ))}
          </ScrollView>
        )}

        {/* Compact Chat Mode: fold intermediate reasoning + tool calls into one tap-to-expand summary */}
        {showCompactSummary ? (
          <Pressable
            style={[s.compactBar, isDark && s.compactBarDark]}
            onPress={() => setCompactExpanded(true)}
            accessibilityRole="button"
            accessibilityState={{ expanded: false }}
            testID="message-compact-summary"
          >
            <Ionicons name="layers-outline" size={14} color={palette.cyan} />
            <Text style={[s.compactText, isDark && s.compactTextDark]} numberOfLines={1}>
              {compactBits.join(" · ")}
            </Text>
            <Ionicons name="chevron-down" size={14} color={palette.muted} />
          </Pressable>
        ) : (
          <>
            {compactChatMode && hasIntermediate && (
              <Pressable
                style={[s.compactBar, isDark && s.compactBarDark]}
                onPress={() => setCompactExpanded(false)}
                accessibilityRole="button"
                accessibilityState={{ expanded: true }}
                testID="message-compact-summary"
              >
                <Ionicons name="layers-outline" size={14} color={palette.cyan} />
                <Text style={[s.compactText, isDark && s.compactTextDark]} numberOfLines={1}>
                  {compactBits.join(" · ")}
                </Text>
                <Ionicons name="chevron-up" size={14} color={palette.muted} />
              </Pressable>
            )}
            {/* Reasoning (collapsible) */}
            {hasReasoning && (
              <ReasoningBlock text={reasoning} isDark={isDark} streaming={thinking.streaming} durationMs={thinking.durationMs} />
            )}
          </>
        )}

        {/* Message text */}
        {text.length > 0 &&
          (isUser ? (
            // Android: inline selection in a list row is unreliable (RN#46999)
            // and competes with the bubble's long-press, so user text selects
            // through the "Select text" sheet. iOS has no such conflict.
            <Text style={[s.messageText, isDark && s.textWhite]} selectable={Platform.OS === "ios"}>
              {text}
            </Text>
          ) : (
            <View style={s.markdownWrap}>
              <Markdown>{text}</Markdown>
            </View>
          ))}

        {/* Tool calls */}
        {!showCompactSummary && toolParts.length > 0 && (
          <ActionsGroup names={toolParts.map((tool) => tool.tool)} testID="message-actions">
            {toolParts.map((tool) => (
              <ToolCallCard key={tool.id} tool={tool} isDark={isDark} defaultExpanded={showActions} />
            ))}
          </ActionsGroup>
        )}

        {/* Run-level failure (assistant message carries `error` when the agent
            errored out — provider failure, aborted stream, etc.). Without this
            an errored run looked identical to a successful one when reading
            history; the live case is covered by the session error banner. */}
        {message.error?.message && (
          <View style={[s.errorBlock, isDark && s.errorBlockDark]}>
            <Text style={[s.errorBlockText, isDark && s.errorBlockTextDark]} selectable={Platform.OS === "ios"}>
              {message.error.message}
            </Text>
          </View>
        )}

        {/* Tokens/cost for assistant messages */}
        {!isUser && message.tokens && (
          <Text style={[s.tokens, isDark && s.tokensDark]}>
            {message.tokens.input + message.tokens.output} tokens
            {message.cost ? ` · $${message.cost.toFixed(4)}` : ""}
          </Text>
        )}
      </View>
    )
  },
  (prev, next) => {
    // Only re-render if message content actually changed
    // This prevents completed messages from re-rendering during streaming.
    // The store replaces changed parts/messages with NEW object references,
    // so a reference-equality sweep over every part catches every real change
    // (including tool parts, which have no `.text`) while still skipping
    // unchanged (completed) messages during other messages' streaming.
    if (prev.message !== next.message) return false
    if (prev.isDark !== next.isDark) return false
    if (prev.onSelectText !== next.onSelectText) return false
    if (prev.onEdit !== next.onEdit) return false
    if (prev.parts.length !== next.parts.length) return false
    for (let i = 0; i < prev.parts.length; i++) {
      if (prev.parts[i] !== next.parts[i]) return false
    }
    return true
  },
)

const baseStyles = StyleSheet.create({
  bubble: { marginBottom: 22, maxWidth: "100%" },
  user: { padding: 12, alignSelf: "flex-end", minWidth: "65%", maxWidth: "92%", borderRadius: 14, backgroundColor: chatColors.light.raised },
  userDark: { backgroundColor: chatColors.dark.raised },
  assistant: { paddingHorizontal: 2, paddingBottom: 2, backgroundColor: "transparent" },
  assistantDark: { backgroundColor: "transparent" },

  header: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6, rowGap: 2, marginBottom: 5 },
  role: { fontSize: 13, fontWeight: "700", color: chatColors.light.ink },
  roleUser: { color: chatColors.light.ink },
  textWhite: { color: chatColors.dark.ink },

  actions: {
    // Pushes the group to the right edge of the header row; the chips inside it
    // stay adjacent in source order (Select text, then Edit).
    marginLeft: "auto",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  selectChip: {
    paddingHorizontal: 8,
    minHeight: 34,
    justifyContent: "center",
    borderRadius: 7,
    borderColor: "transparent",
    flexShrink: 0,
  },
  selectChipDark: { borderColor: "transparent" },
  selectChipText: { fontSize: 11, color: chatColors.light.accent, fontWeight: "600" },
  selectChipTextDark: { color: chatColors.dark.accent },

  modelTag: { fontSize: 11, color: chatColors.light.muted, flexShrink: 1, maxWidth: "50%" },
  modelTagDark: { color: chatColors.dark.muted },

  messageText: { fontSize: 16, lineHeight: 24, color: chatColors.light.ink },
  markdownWrap: { minWidth: 0 },
  compactBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#1c2333",
    backgroundColor: "#101624",
  },
  compactBarDark: { borderColor: "#262f45", backgroundColor: "#0a1420" },
  compactText: { flex: 1, fontSize: 12, fontWeight: "500", color: "#cbd5e1" },
  compactTextDark: { color: "#94a3b8" },

  tokens: { fontSize: 11, color: "#8a93a8", marginTop: 8 },
  tokensDark: { color: "#8a93a8" },

  // Run-level error block inside an assistant bubble
  errorBlock: {
    marginTop: 8,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "#2a0f16",
    borderWidth: 1,
    borderColor: "#fecaca",
  },
  errorBlockDark: { backgroundColor: "#3b1212", borderColor: "#7f1d1d" },
  errorBlockText: { color: "#b91c1c", fontSize: 13 },
  errorBlockTextDark: { color: "#fca5a5" },

  // Images
  imageScroll: { marginBottom: 8 },
  imageRow: { gap: 8 },
  imageWrap: { alignItems: "center" },
  attachedImage: {
    width: Math.min(200, SCREEN_WIDTH * 0.5),
    height: Math.min(200, SCREEN_WIDTH * 0.5),
    borderRadius: 8,
    backgroundColor: "#e5e5e5",
  },
  imageLabel: { fontSize: 10, color: "#8a93a8", marginTop: 2, maxWidth: 200 },
  imageLabelDark: { color: "#8a93a8" },
})
