import { useEffect, useRef, useState } from "react"
import { AppState, Text, TextInput, TouchableOpacity, View } from "react-native"
import { router } from "expo-router"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { useTranslation } from "react-i18next"
import { useTheme } from "../theme/useTheme"
import { generatePhoneChat } from "../lib/native-local-models"
import type { HfFile } from "../lib/phone-models"
import { MAX_AGENT_REQUEST, parsePhoneDecision, phoneActionCommand, phoneAgentPrompt, phoneGrantKey, validSshAlias, type PhoneAction } from "../lib/phone-local-agent"
import { runInTermux, termuxState } from "../lib/termux"
import { useSpeech } from "../lib/speech"

interface Props {
  model: HfFile
  context: number
  threads: number
  busy: boolean
  runLocked: (fn: () => Promise<void>) => Promise<void>
}
const SSH_PROFILE_KEY = "agentlink-phone-ssh-profile-v1"

export default function PhoneLocalAgent(props: Props) {
  return <PhoneAgentPanel key={props.model.sha256} {...props} />
}

function PhoneAgentPanel({ model, context, threads, busy, runLocked }: Props) {
  const p = useTheme()
  const { i18n } = useTranslation()
  const ru = (i18n.resolvedLanguage ?? i18n.language).startsWith("ru")
  const l = (rus: string, en: string) => ru ? rus : en
  const [request, setRequest] = useState("")
  const [pending, setPending] = useState<PhoneAction | null>(null)
  const [result, setResult] = useState("")
  const [sshAlias, setSshAlias] = useState("")
  const [sshDraft, setSshDraft] = useState("")
  const speech = useSpeech(text => setRequest(text.slice(0, MAX_AGENT_REQUEST)))
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    let active = true
    void AsyncStorage.getItem(SSH_PROFILE_KEY).then(alias => {
      if (active && alias && validSshAlias(alias)) { setSshAlias(alias); setSshDraft(alias) }
    }).catch(() => {})
    return () => { active = false }
  }, [])
  const live = () => mounted.current && AppState.currentState === "active"
  const keyFor = (tool: PhoneAction["tool"]) => phoneGrantKey(model.sha256, tool, sshAlias)
  const description = (action: PhoneAction) => action.tool === "git_status"
    ? l("Показать статус Git в ~/agentlink-workspace", "Read Git status in ~/agentlink-workspace")
    : action.tool === "python_check"
      ? l("Проверить синтаксис Python, не запуская код", "Check Python syntax without running the code")
      : l("Узнать аптайм по SSH: ", "Read uptime over SSH: ") + sshAlias
  const run = (fn: () => Promise<void>) => {
    if (busy || running.current || !live()) return
    running.current = true
    void runLocked(async () => {
      try { await fn() } catch (e) { if (mounted.current) setResult(String(e)) }
    }).finally(() => { running.current = false })
  }
  const execute = async (action: PhoneAction) => {
    if (!live()) return
    const state = await termuxState()
    if (state !== "ready") {
      if (mounted.current) setResult(l("Сначала настрой доступ к Termux.", "Set up Termux access first.") + " (" + state + ")")
      return
    }
    if (!live()) return
    const r = await runInTermux(phoneActionCommand(action, sshAlias), "", "15")
    if (!mounted.current) return
    setResult([description(action), l("Код выхода: ", "Exit code: ") + r.exitCode,
      r.error, r.stdout.slice(0, 3000), r.stderr.slice(0, 2000)].filter(Boolean).join("\n"))
  }
  const propose = () => run(async () => {
    setPending(null)
    setResult("")
    const out = await generatePhoneChat(model, [phoneAgentPrompt(request, !!sshAlias)], context, threads, 512)
    if (out.cancelled || !mounted.current) return
    const decision = parsePhoneDecision(out.text)
    if (!decision) {
      setResult(l("Модель не вернула допустимое действие. Ничего не запущено.", "The model did not return a valid action. Nothing ran."))
      return
    }
    if ("answer" in decision) { setResult(decision.answer); return }
    if (decision.action.tool === "ssh_uptime" && !sshAlias) {
      setResult(l("Сначала выбери SSH-профиль Termux.", "Select a Termux SSH profile first."))
      return
    }
    if (await AsyncStorage.getItem(keyFor(decision.action.tool)).catch(() => null) === "allow" && live()) {
      await execute(decision.action)
    } else if (mounted.current) setPending(decision.action)
  })
  const approve = (always: boolean) => {
    if (!pending) return
    const action = pending
    run(async () => {
      setPending(null)
      if (always) await AsyncStorage.setItem(keyFor(action.tool), "allow")
      await execute(action)
    })
  }
  const revoke = () => run(async () => {
    const marker = phoneGrantKey(model.sha256, "ssh_uptime", "marker").slice(0, -"marker".length)
    const sshKeys = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith(marker))
    await AsyncStorage.multiRemove([keyFor("git_status"), keyFor("python_check"), ...sshKeys])
    setResult(l("Постоянные разрешения этой модели отозваны.", "This model's saved permissions were revoked."))
  })
  const saveSshProfile = () => run(async () => {
    const alias = sshDraft.trim()
    if (alias && !validSshAlias(alias)) throw new Error(l("Введи только имя SSH-профиля.", "Enter only an SSH profile name."))
    if (alias) await AsyncStorage.setItem(SSH_PROFILE_KEY, alias)
    else await AsyncStorage.removeItem(SSH_PROFILE_KEY)
    setSshAlias(alias)
    setSshDraft(alias)
  })
  const button = (label: string, onPress: () => void, disabled = false) =>
    <TouchableOpacity accessibilityRole="button" disabled={busy || disabled} onPress={onPress}
      style={{padding:8,borderRadius:6,borderColor:p.border,borderWidth:1,opacity:busy||disabled?0.5:1}}>
      <Text style={{color:p.cyan}}>{label}</Text>
    </TouchableOpacity>
  return <View style={{gap:8,borderTopWidth:1,borderColor:p.border,paddingTop:12}} testID="phone-local-agent">
    <Text style={{color:p.cyan,fontWeight:"700"}}>{l("Локальный агент · эксперимент", "Phone-local agent · experimental")}</Text>
    <Text style={{color:p.muted}}>{l("Модель работает на телефоне. Через Termux доступны статус Git, проверка синтаксиса Python и аптайм по SSH для выбранного профиля.",
      "The model runs on this phone. Termux can read Git status, check Python syntax, and read uptime via the chosen SSH profile.")}</Text>
    {button(l("Настроить Termux", "Set up Termux"), () => router.push("/termux-setup"))}
    <Text style={{color:p.muted}}>{l("SSH: имя уже настроенного профиля Termux. Оставь пустым, чтобы отключить. Нужен известный ключ сервера; настройки роутера не меняются.",
      "SSH: enter a configured Termux profile name, or leave blank to disable. The host key must already be known; router settings are not changed.")}</Text>
    <TextInput value={sshDraft} onChangeText={setSshDraft} editable={!busy&&!pending} maxLength={63} autoCapitalize="none" autoCorrect={false}
      accessibilityLabel={l("SSH-профиль Termux", "Termux SSH profile")}
      placeholder="myrouter" placeholderTextColor={p.muted} style={{color:p.text,padding:8,borderWidth:1,borderColor:p.border,borderRadius:6}} />
    {button(l("Сохранить SSH-профиль", "Save SSH profile"), saveSshProfile, !!pending || sshDraft===sshAlias)}
    <TextInput value={request} onChangeText={setRequest} editable={!busy} maxLength={MAX_AGENT_REQUEST}
      accessibilityLabel={l("Задача локальному агенту", "Phone-local agent task")}
      placeholder={l("Например: проверь синтаксис Python: print(42)", "For example: check Python syntax: print(42)")}
      placeholderTextColor={p.muted} multiline style={{color:p.text,padding:8,minHeight:65,borderWidth:1,borderColor:p.border,borderRadius:6}} />
    {button(speech.listening ? l("Закончить диктовку", "Finish dictation") : l("Диктовать на устройстве", "Dictate on device"),
      () => speech.listening ? speech.stop() : void speech.start({ once:true, onDevice:true }).catch(e => setResult(String(e))), !!pending)}
    {speech.transcript || speech.error ? <Text style={{color:p.muted}}>{speech.transcript || speech.error}</Text> : null}
    {button(l("Поставить задачу", "Run task"), propose, !request.trim() || !!pending || speech.listening)}
    {pending && <View style={{gap:6}}>
      <Text style={{color:p.text}}>{description(pending)}</Text>
      {pending.tool === "python_check" && <Text selectable style={{color:p.text}}>{pending.source}</Text>}
      {button(l("Разрешить один раз", "Allow once"), () => approve(false))}
      {button(l("Всегда разрешать этой модели для этого инструмента", "Always allow this tool for this model"), () => approve(true))}
      {button(l("Отклонить", "Deny"), () => { setPending(null); setResult(l("Не выполнено.", "Not run.")) })}
    </View>}
    {button(l("Отозвать постоянные разрешения этой модели", "Revoke saved grants for this model"), revoke)}
    {result ? <Text selectable style={{color:p.text}}>{result}</Text> : null}
  </View>
}
