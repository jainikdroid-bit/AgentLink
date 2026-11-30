import { useCallback, useEffect, useRef, useState } from "react"
import { Animated, Easing, Modal, NativeEventEmitter, NativeModules, PixelRatio, Platform, Pressable, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from "react-native"
import { WebView, type WebViewMessageEvent } from "react-native-webview"
import { router, usePathname } from "expo-router"
import { useTheme, useThemedStyles } from "../theme/useTheme"
import { useTranslation } from "react-i18next"
import { cyber } from "../theme/cyber"
import { useSettings } from "../stores/settings"
import { useAvatar } from "../stores/avatar"
import { useOverallStatus } from "../lib/useOverallStatus"
import { AVATAR_ASPECT, AVATAR_OPACITIES, AVATAR_SIZES, avatarMood, clampPosition, pinchWidth, type AvatarSize } from "../lib/avatar-mood"
import { WALK_TURN_MS, walkScreenSpeed } from "../lib/cheri/walk"

const SOURCE = { uri: "file:///android_asset/cheri3d/index.html" }
const COMPANION_SOURCES = { byte: { uri: "file:///android_asset/companions3d/byte.html" }, orbit: { uri: "file:///android_asset/companions3d/orbit.html" } } as const
const CELEBRATE_MS = 6000

// The floating 3D Cheri (three.js + VRM in a transparent WebView, see web/cheri3d). She floats over every
// screen, can be dragged, reacts to what the agent does, and a long press opens her menu.
export function FloatingCheri({ character = "cheri" }: { character?: "cheri" | "byte" | "orbit" }) {
  const s = useThemedStyles(baseStyles)
  const source = character === "cheri" ? SOURCE : COMPANION_SOURCES[character]
  const pathname = usePathname()
  // Keep the companion out of full-screen tools and model selection controls.
  const toolScreen = ["/phone-models", "/phone-agent", "/mcp-catalog", "/mcp-oauth", "/termux-setup", "/files", "/terminal", "/remote-control", "/scan", "/pair-code"].some(route => pathname === route || pathname.startsWith(route + "/"))
  const avatar = useSettings((s) => s.avatar)
  const setAvatar = useSettings((s) => s.setAvatar)
  const activity = useAvatar((s) => s.activity)
  const { info } = useOverallStatus()
  const { width: sw, height: sh } = useWindowDimensions()
  const [liveWidth, setLiveWidth] = useState<number | null>(null)
  const pinchStart = useRef(0)
  const w = liveWidth ?? avatar.width ?? AVATAR_SIZES[avatar.size]
  const h = Math.round(w * AVATAR_ASPECT)

  const [celebrating, setCelebrating] = useState(false)
  const wasBusy = useRef(false)
  const busy = info.status === "online-busy" || !!activity
  useEffect(() => {
    const finished = wasBusy.current && !busy
    wasBusy.current = busy
    if (!finished) return
    setCelebrating(true)
    const timer = setTimeout(() => setCelebrating(false), CELEBRATE_MS)
    return () => clearTimeout(timer)
  }, [busy])
  const mood = avatarMood(info.status, activity, celebrating)

  const web = useRef<WebView>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (ready) web.current?.injectJavaScript(`window.cheri && cheri.setMood(${JSON.stringify(mood)}); true;`)
  }, [mood, ready])

  // Default: bottom-left, above the tab bar, clear of the "+" button on the right.
  const home = () => clampPosition(avatar.pos?.x ?? 4, avatar.pos?.y ?? sh - h - 150, w, h, sw, sh)
  const current = useRef(home())
  const pos = useRef(new Animated.ValueXY(current.current)).current
  useEffect(() => {
    current.current = home()
    pos.setValue(current.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, h, sw, sh, avatar.pos])

  useEffect(() => { if (toolScreen || !avatar.enabled) setReady(false) }, [toolScreen, avatar.enabled])
  const [menu, setMenu] = useState(false)
  const box = useRef<View>(null)
  // Tell Android where she is: taps there pass through, a hold picks her up (CheriTouch.kt).
  const publishRect = useCallback(() => {
    const native = NativeModules.CheriTouch as { setRect?: (x: number, y: number, w: number, h: number, on: boolean) => void } | undefined
    if (!native?.setRect) return
    if (!avatar.enabled || toolScreen) { native.setRect(0, 0, 0, 0, false); return }
    const r = PixelRatio.get()
    box.current?.measureInWindow((x, y, ww, hh) => native.setRect?.(x * r, y * r, ww * r, hh * r, true))
  }, [avatar.enabled, toolScreen])
  useEffect(() => {
    const timer = setTimeout(publishRect, 50)
    return () => clearTimeout(timer)
  }, [publishRect, w, h, sw, sh, avatar.pos, avatar.enabled])
  useEffect(() => () => (NativeModules.CheriTouch as { setRect?: (...a: unknown[]) => void } | undefined)?.setRect?.(0, 0, 0, 0, false), [])

  type Msg = { type?: string; dx?: number; dy?: number; message?: string; scale?: number }
  const handle = (msg: Msg) => {
    if (msg.type === "ready") setReady(true)
    else if (msg.type === "error") console.warn("[cheri3d]", msg.message)
    else if (msg.type === "drag") {
      current.current = clampPosition(current.current.x + (msg.dx ?? 0), current.current.y + (msg.dy ?? 0), w, h, sw, sh)
      pos.setValue(current.current)
    } else if (msg.type === "dragEnd" || msg.type === "drop") {
      void setAvatar({ pos: current.current })
      publishRect()
    } else if (msg.type === "pickUp") {
      stopWalk()
      web.current?.injectJavaScript("window.cheri && cheri.play('giggle'); true;")
    }
    else if (msg.type === "tap") {
      stopWalk()
      web.current?.injectJavaScript("window.cheri && cheri.tap(); true;")
    } else if (msg.type === "menu") setMenu(true)
    else if (msg.type === "pinchStart") pinchStart.current = w
    else if (msg.type === "pinch") setLiveWidth(pinchWidth(pinchStart.current || w, msg.scale ?? 1))
    else if (msg.type === "pinchEnd") {
      const next = pinchWidth(pinchStart.current || w, msg.scale ?? 1)
      setLiveWidth(null)
      void setAvatar({ width: next })
    }
  }
  // ---- wandering: when the agent is idle she takes a stroll along the bottom of the screen ----
  const walkAnim = useRef<Animated.CompositeAnimation | null>(null)
  useEffect(() => () => {
    walkAnim.current?.stop()
    walkAnim.current = null
  }, [])
  const lastTouch = useRef(Date.now())
  const stopWalk = () => {
    lastTouch.current = Date.now()
    if (!walkAnim.current) return
    walkAnim.current.stop()
    walkAnim.current = null
    pos.stopAnimation((v) => {
      current.current = { x: v.x, y: v.y }
    })
    web.current?.injectJavaScript("window.cheri && cheri.walk(0); true;")
  }
  useEffect(() => {
    if (!ready || mood !== "idle" || menu || !avatar.enabled || !avatar.wander || toolScreen) return
    const timer = setTimeout(() => {
      if (walkAnim.current || Date.now() - lastTouch.current < 20_000) return
      const from = current.current
      const span = Math.max(0, sw - w - 8)
      if (span < 60) return
      let x = 4 + Math.random() * span
      if (Math.abs(x - from.x) < 60) x = from.x > 4 + span / 2 ? 4 : 4 + span
      const dir = x > from.x ? 1 : -1
      const ms = (Math.abs(x - from.x) / walkScreenSpeed(h)) * 1000
      const startAt = Date.now() + WALK_TURN_MS
      web.current?.injectJavaScript(`window.cheri && cheri.walk(${dir}, ${startAt}); true;`)
      const anim = Animated.sequence([
        Animated.delay(Math.max(0, startAt - Date.now())),
        Animated.timing(pos, { toValue: { x, y: from.y }, duration: ms, easing: Easing.linear, useNativeDriver: false }),
      ])
      walkAnim.current = anim
      anim.start(({ finished }) => {
        if (!finished) return
        walkAnim.current = null
        current.current = { x, y: from.y }
        web.current?.injectJavaScript("window.cheri && cheri.walk(0); true;")
        void setAvatar({ pos: current.current })
        publishRect()
      })
    }, 25_000 + Math.random() * 25_000)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mood, menu, sw, w, h, avatar.pos, avatar.enabled, avatar.wander, toolScreen])
  useEffect(() => {
    if (mood !== "idle" || menu || !avatar.enabled || !avatar.wander || toolScreen) stopWalk()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mood, menu, avatar.enabled, avatar.wander, toolScreen])

  const handleRef = useRef(handle)
  handleRef.current = handle
  const onMessage = (e: WebViewMessageEvent) => {
    try {
      handleRef.current(JSON.parse(e.nativeEvent.data) as Msg)
    } catch {
      // not ours
    }
  }
  useEffect(() => {
    if (!NativeModules.CheriTouch) return
    const sub = new NativeEventEmitter(NativeModules.CheriTouch).addListener("CheriTouch", (m: Msg) => handleRef.current(m))
    return () => sub.remove()
  }, [])

  if (Platform.OS !== "android" || !avatar.enabled || toolScreen) return null
  return (
    <>
      <Animated.View ref={box} pointerEvents="none" onLayout={publishRect} style={[s.window, { width: w, height: h, opacity: avatar.opacity, transform: pos.getTranslateTransform() }]} testID="floating-cheri">
        <WebView
          ref={web}
          source={source}
          originWhitelist={["*"]}
          allowFileAccess
          allowFileAccessFromFileURLs
          allowUniversalAccessFromFileURLs
          javaScriptEnabled
          scrollEnabled={false}
          overScrollMode="never"
          androidLayerType="hardware"
          onMessage={onMessage}
          style={s.transparent}
          containerStyle={s.transparent}
        />
      </Animated.View>
      <AvatarMenu visible={menu} onClose={() => setMenu(false)} />
    </>
  )
}

/** Long press on Cheri: hide her, make her more see-through, resize, put her back, or open Settings. */
function AvatarMenu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const s = useThemedStyles(baseStyles)
  const palette = useTheme()
  const avatar = useSettings((s) => s.avatar)
  const setAvatar = useSettings((s) => s.setAvatar)
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose}>
        <Pressable style={s.sheet} onPress={() => undefined}>
          <Text style={s.title}>{t("avatar.menuTitle")}</Text>
          <AvatarControls />
          <TouchableOpacity style={s.row} onPress={() => void setAvatar({ pos: null })} testID="avatar-reset">
            <Text style={s.link}>{t("avatar.reset")}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={s.row}
            onPress={() => {
              onClose()
              router.push("/(tabs)/settings")
            }}
          >
            <Text style={s.link}>{t("avatar.openSettings")}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={s.row}
            onPress={() => {
              onClose()
              void setAvatar({ enabled: !avatar.enabled })
            }}
            testID="avatar-hide"
          >
            <Text style={[s.link, { color: palette.red }]}>{t("avatar.hide")}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.row} onPress={onClose}>
            <Text style={s.muted}>{t("common.close")}</Text>
          </TouchableOpacity>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

/** Transparency and size chips, shared by the long-press menu and Settings. */
export function AvatarControls() {
  const { t } = useTranslation()
  const s = useThemedStyles(baseStyles)
  const avatar = useSettings((s) => s.avatar)
  const setAvatar = useSettings((s) => s.setAvatar)
  const sizes: AvatarSize[] = ["s", "m", "l"]
  return (
    <View style={s.controls}>
      <TouchableOpacity style={[s.chip, avatar.wander && s.chipOn]} accessibilityRole="switch" accessibilityState={{checked: avatar.wander}} onPress={() => void setAvatar({ wander: !avatar.wander })}>
        <Text style={[s.chipText, avatar.wander && s.chipTextOn]}>{t("avatar.wander", { defaultValue: "Walk around the screen" })} · {avatar.wander ? "✓" : "—"}</Text>
      </TouchableOpacity>
      <Text style={s.label}>{t("avatar.opacity")}</Text>
      <View style={s.chips}>
        {AVATAR_OPACITIES.map((o) => (
          <TouchableOpacity key={o} style={[s.chip, avatar.opacity === o && s.chipOn]} onPress={() => void setAvatar({ opacity: o })}>
            <Text style={[s.chipText, avatar.opacity === o && s.chipTextOn]}>{Math.round(o * 100)}%</Text>
          </TouchableOpacity>
        ))}
      </View>
      <Text style={s.label}>{t("avatar.size")}</Text>
      <View style={s.chips}>
        {sizes.map((size) => (
          <TouchableOpacity key={size} style={[s.chip, !avatar.width && avatar.size === size && s.chipOn]} onPress={() => void setAvatar({ size, width: null })}>
            <Text style={[s.chipText, !avatar.width && avatar.size === size && s.chipTextOn]}>{t(`avatar.sizes.${size}`)}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  )
}

const baseStyles = StyleSheet.create({
  window: { position: "absolute", left: 0, top: 0, zIndex: 50, elevation: 50 },
  transparent: { backgroundColor: "transparent", flex: 1 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", padding: 24 },
  sheet: { backgroundColor: cyber.surface, borderRadius: 14, borderWidth: 1, borderColor: cyber.border, padding: 16, gap: 4 },
  title: { color: cyber.text, fontSize: 16, fontWeight: "600", marginBottom: 6 },
  row: { paddingVertical: 10 },
  link: { color: cyber.cyan, fontSize: 15 },
  muted: { color: cyber.muted, fontSize: 15 },
  controls: { gap: 6 },
  label: { color: cyber.muted, fontSize: 13, marginTop: 6 },
  chips: { flexDirection: "row", gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: cyber.border },
  chipOn: { borderColor: cyber.cyan, backgroundColor: "rgba(34,211,238,0.12)" },
  chipText: { color: cyber.muted, fontSize: 13 },
  chipTextOn: { color: cyber.cyan },
})
