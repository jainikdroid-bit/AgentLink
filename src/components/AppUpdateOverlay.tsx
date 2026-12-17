import { View, Text, TouchableOpacity, StyleSheet, Modal } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { useTheme } from "../theme/useTheme"
import { useAppUpdateStore } from "../stores/app-update"
import { formatApkMegabytes, updateProgressPercent } from "../lib/update-download-state"

// EN: Global minimizable APK updater UI (expanded progress card + compact floating bar pill).
// RU: Глобальное сворачиваемое окно обновления APK (модальный прогресс и компактная плашка).
export function AppUpdateOverlay() {
  const palette = useTheme()
  const { t } = useTranslation()
  const status = useAppUpdateStore((s) => s.status)
  const update = useAppUpdateStore((s) => s.update)
  const received = useAppUpdateStore((s) => s.received)
  const total = useAppUpdateStore((s) => s.total)
  const minimized = useAppUpdateStore((s) => s.minimized)
  const errorMessage = useAppUpdateStore((s) => s.errorMessage)
  const minimize = useAppUpdateStore((s) => s.minimize)
  const expand = useAppUpdateStore((s) => s.expand)
  const cancelUpdate = useAppUpdateStore((s) => s.cancelUpdate)
  const resumeUpdate = useAppUpdateStore((s) => s.resumeUpdate)
  const installReadyUpdate = useAppUpdateStore((s) => s.installReadyUpdate)
  const dismiss = useAppUpdateStore((s) => s.dismiss)

  if (status === "idle" || !update) return null

  const pct = updateProgressPercent(received, total)
  const doneLabel = formatApkMegabytes(received)
  const totalLabel = total > 0 ? formatApkMegabytes(total) : null

  const statusText =
    status === "verifying"
      ? t("update.verifying")
      : status === "ready"
        ? t("update.readyToInstall")
        : status === "interrupted"
          ? t("update.interrupted", { downloaded: doneLabel })
          : status === "error"
            ? (errorMessage || t("update.failed"))
            : totalLabel && pct !== null
              ? t("update.progressDetail", { received: doneLabel, total: totalLabel, percent: pct })
              : t("update.progressUnknown", { received: doneLabel })

  if (minimized) {
    return (
      <TouchableOpacity
        accessibilityRole="button"
        onPress={expand}
        testID="app-update-minimized-pill"
        style={[
          styles.pill,
          { backgroundColor: palette.surface, borderColor: status === "interrupted" ? palette.amber : palette.cyan },
        ]}
      >
        <Ionicons
          name={status === "ready" ? "checkmark-circle" : status === "interrupted" ? "pause-circle" : "cloud-download-outline"}
          size={18}
          color={status === "interrupted" ? palette.amber : palette.cyan}
        />
        <Text style={[styles.pillText, { color: palette.text }]} numberOfLines={1}>
          {`v${update.version} · ${pct !== null ? `${pct}%` : statusText}`}
        </Text>
        <Ionicons name="chevron-up" size={16} color={palette.muted} />
      </TouchableOpacity>
    )
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={minimize}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]} testID="app-update-modal">
          <View style={styles.headerRow}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.title, { color: palette.text }]}>{t("update.modalTitle", { version: update.version })}</Text>
              <Text style={[styles.subtitle, { color: status === "error" ? palette.red : palette.muted }]}>{statusText}</Text>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={minimize}
              hitSlop={10}
              style={styles.iconBtn}
              testID="app-update-minimize"
            >
              <Ionicons name="remove-outline" size={20} color={palette.muted} />
            </TouchableOpacity>
          </View>

          <View style={[styles.track, { backgroundColor: palette.border }]}>
            <View
              style={[
                styles.fill,
                {
                  width: pct !== null ? `${pct}%` : status === "ready" ? "100%" : "25%",
                  backgroundColor: status === "interrupted" ? palette.amber : status === "ready" ? palette.green : palette.cyan,
                },
              ]}
            />
          </View>

          <View style={styles.actions}>
            {status === "downloading" || status === "verifying" ? (
              <>
                <TouchableOpacity
                  style={[styles.btnSecondary, { borderColor: palette.border }]}
                  onPress={minimize}
                  testID="app-update-hide-btn"
                >
                  <Text style={[styles.btnSecondaryText, { color: palette.text }]}>{t("update.minimize")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btnSecondary, { borderColor: palette.amber }]}
                  onPress={() => void cancelUpdate()}
                  testID="app-update-cancel"
                >
                  <Text style={[styles.btnSecondaryText, { color: palette.amber }]}>{t("common.cancel")}</Text>
                </TouchableOpacity>
              </>
            ) : status === "interrupted" || status === "error" ? (
              <>
                <TouchableOpacity
                  style={[styles.btnSecondary, { borderColor: palette.border }]}
                  onPress={status === "interrupted" ? minimize : dismiss}
                  testID="app-update-close"
                >
                  <Text style={[styles.btnSecondaryText, { color: palette.muted }]}>
                    {status === "interrupted" ? t("update.minimize") : t("common.ok")}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btnPrimary, { backgroundColor: palette.cyan }]}
                  onPress={() => void resumeUpdate()}
                  testID="app-update-resume"
                >
                  <Text style={[styles.btnPrimaryText, { color: palette.bg }]}>{t("update.resume")}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.btnSecondary, { borderColor: palette.border }]}
                  onPress={minimize}
                  testID="app-update-later"
                >
                  <Text style={[styles.btnSecondaryText, { color: palette.muted }]}>{t("update.minimize")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btnPrimary, { backgroundColor: palette.cyan }]}
                  onPress={() => void installReadyUpdate()}
                  testID="app-update-install-now"
                >
                  <Text style={[styles.btnPrimaryText, { color: palette.bg }]}>{t("update.install")}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "center",
    padding: 20,
  },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  iconBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 16, fontWeight: "700" },
  subtitle: { fontSize: 13, lineHeight: 18 },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  btnSecondary: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  btnSecondaryText: { fontSize: 14, fontWeight: "600" },
  btnPrimary: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  btnPrimaryText: { fontSize: 14, fontWeight: "700" },
  pill: {
    position: "absolute",
    left: 14,
    right: 14,
    bottom: 70,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    elevation: 6,
  },
  pillText: { flex: 1, fontSize: 13.5, fontWeight: "600" },
})
