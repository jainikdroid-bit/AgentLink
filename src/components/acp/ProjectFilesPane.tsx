import { useCallback, useEffect, useRef, useState } from "react"
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useTranslation } from "react-i18next"
import type { AcpTarget } from "../../lib/acp/api"
import { readProject } from "../../lib/acp/project-api"
import type { ProjectFailure, ProjectFile, ProjectFiles } from "../../lib/acp/project-shape"
import { cyber } from "../../theme/cyber"
import { useThemedStyles, useTheme } from "../../theme/useTheme"

const en = {
  title: "Project files", close: "Close", back: "Back to files", reload: "Retry",
  readOnly: "Read-only. A file is read only when you open it.",
  empty: "No readable project files were found.", emptyFile: "This file is empty.",
  limit: "Only part of this folder is listed.",
  offline: "Can't reach this chat's computer.",
  access: "The paired launcher denied access to this project folder.",
  missing: "This chat is no longer available, or its launcher needs an update.",
  changed: "The project folder changed or the agent stopped. Reopen this chat and try again.",
  invalid: "That project file is no longer available or has an invalid path.",
  large: "This file is too large to preview.", notText: "This file isn't supported UTF-8 text.",
  failed: "Couldn't load the project files. Try again.",
}
const ru: typeof en = {
  title: "Файлы проекта", close: "Закрыть", back: "К списку файлов", reload: "Повторить",
  readOnly: "Только просмотр. Содержимое загружается, когда открываешь файл.",
  empty: "Нет файлов, доступных для просмотра.", emptyFile: "Файл пуст.",
  limit: "Показана только часть файлов папки.",
  offline: "Не удаётся связаться с компьютером этого чата.",
  access: "Лаунчер не разрешил доступ к папке этого проекта.",
  missing: "Чат больше недоступен или нужно обновить лаунчер на его компьютере.",
  changed: "Папка проекта изменилась или агент остановлен. Открой чат заново и повтори.",
  invalid: "Файл больше недоступен или у него недопустимый путь.",
  large: "Файл слишком большой для просмотра.", notText: "Это не поддерживаемый текстовый файл в UTF-8.",
  failed: "Не удалось загрузить файлы проекта. Попробуй ещё раз.",
}
export const projectFilesCopy = (language: string) => language.toLowerCase().startsWith("ru") ? ru : en

export default function ProjectFilesPane({ target, bridgeId, close }: { target: AcpTarget; bridgeId: string; close: () => void }) {
  const { i18n } = useTranslation()
  const c = projectFilesCopy(i18n.resolvedLanguage ?? i18n.language)
  const s = useThemedStyles(styles)
  const palette = useTheme()
  const safe = useSafeAreaInsets()
  const request = useRef<AbortController | null>(null)
  const [inventory, setInventory] = useState<ProjectFiles | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [file, setFile] = useState<ProjectFile | null>(null)
  const [error, setError] = useState<ProjectFailure | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (name?: string, cwd?: string) => {
    request.current?.abort()
    const active = new AbortController()
    request.current = active
    setError(null)
    setLoading(true)
    try {
      if (name === undefined) {
        const result = await readProject(target, bridgeId, active.signal)
        if (request.current !== active || active.signal.aborted) return
        if (result.kind === "ok") setInventory(result.value)
        else setError(result.kind)
      } else {
        const result = await readProject(target, bridgeId, active.signal, name)
        if (request.current !== active || active.signal.aborted) return
        if (result.kind !== "ok") setError(result.kind)
        else if (result.value.cwd !== cwd) setError("changed")
        else setFile(result.value)
      }
    } finally {
      if (request.current === active) {
        request.current = null
        setLoading(false)
      }
    }
  }, [target, bridgeId])

  useEffect(() => {
    void load()
    return () => { request.current?.abort(); request.current = null }
  }, [load])

  const open = (name: string) => {
    if (!inventory) return
    setFileName(name)
    setFile(null)
    void load(name, inventory.cwd)
  }
  const back = () => {
    request.current?.abort()
    request.current = null
    setFileName(null)
    setFile(null)
    setError(null)
    setLoading(false)
  }
  const onClose = () => {
    request.current?.abort()
    request.current = null
    close()
  }
  return <Modal visible animationType="slide" onRequestClose={fileName === null ? onClose : back}>
    <View testID="acp-project-files" style={[s.screen, { paddingTop: safe.top, paddingBottom: safe.bottom }]} accessibilityViewIsModal>
      <View style={s.header}>
        <Text style={s.title} accessibilityRole="header">{c.title}</Text>
        <Pressable onPress={onClose} accessibilityRole="button" style={s.action}>
          <Text style={s.actionText}>{c.close}</Text>
        </Pressable>
      </View>
      <Text style={s.note}>{c.readOnly}</Text>
      {inventory && <Text style={s.path} selectable>{inventory.cwd}</Text>}
      {fileName !== null && <Pressable onPress={back} accessibilityRole="button" style={s.action}>
        <Text style={s.actionText}>{c.back}</Text>
      </Pressable>}
      {fileName !== null && <Text accessibilityRole="header" style={s.path}>{fileName}</Text>}
      {loading && <ActivityIndicator color={palette.cyan} />}
      {error && <>
        <Text accessibilityLiveRegion="polite" style={s.note}>{c[error]}</Text>
        <Pressable onPress={() => fileName === null ? void load() : open(fileName)} accessibilityRole="button" style={s.action}>
          <Text style={s.actionText}>{c.reload}</Text>
        </Pressable>
      </>}
      {!loading && !error && (fileName !== null
        ? <ScrollView style={s.preview}><Text selectable style={s.code}>{file?.text || c.emptyFile}</Text></ScrollView>
        : inventory && <>
          {inventory.truncated && <Text style={s.note}>{c.limit}</Text>}
          <FlatList data={inventory.files} keyExtractor={path => path}
            ListEmptyComponent={<Text style={s.note}>{c.empty}</Text>}
            renderItem={({ item }) => <Pressable onPress={() => open(item)} accessibilityRole="button" style={s.file}>
              <Text style={s.path}>{item}</Text>
            </Pressable>}/>
        </>)}
    </View>
  </Modal>
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: cyber.bg, paddingHorizontal: 16, gap: 8 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  title: { color: cyber.text, fontSize: 20, fontWeight: "700" },
  note: { color: cyber.muted, fontSize: 14 },
  path: { color: cyber.text, fontFamily: cyber.mono, fontSize: 14 },
  action: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: 8, alignSelf: "flex-start" },
  actionText: { color: cyber.cyan, fontWeight: "600", fontSize: 15 },
  file: { minHeight: 48, justifyContent: "center", paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: cyber.border },
  preview: { flex: 1, padding: 8, backgroundColor: cyber.surface },
  code: { color: cyber.text, fontFamily: cyber.mono, fontSize: 14 },
})
