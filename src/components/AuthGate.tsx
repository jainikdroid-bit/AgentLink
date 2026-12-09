import { useEffect, type ReactNode } from "react"
import { View, Text, TouchableOpacity, StyleSheet, useColorScheme } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { useAuth } from "../stores/auth"
import { localAuthAction } from "../lib/local-auth-policy"

interface Props {
  children: ReactNode
}

export function AuthGate({ children }: Props) {
  const colorScheme = useColorScheme()
  const isDark = colorScheme === "dark"
  const { t } = useTranslation()

  const { preferencesLoaded, isAuthenticated, settings, hasBiometrics, biometricType, authenticate, error } = useAuth()
  const access = localAuthAction(preferencesLoaded ? settings : null, isAuthenticated, "app")

  // EN: Prompt once on mount when biometrics are available; the manual button can request OS fallback or retry settings.
  // RU: При открытии запускаем биометрию один раз. Кнопка позволяет выбрать системный запасной способ или перечитать настройки.
  useEffect(() => {
    if (access === "prompt" && hasBiometrics) {
      authenticate()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])


  // EN: Do not mount session and workspace screens until the local access policy allows it.
  // RU: Не открываем экраны сессий и проектов, пока политика локального доступа этого не разрешит.
  if (access === "allow") {
    return <>{children}</>
  }

  const iconName =
    biometricType === 1
      ? "finger-print"
      : biometricType === 2
        ? "scan"
        : "lock-closed"

  return (
    <View style={[styles.container, isDark && styles.containerDark]}>
      <View style={styles.content}>
        <Ionicons name={iconName} size={64} color={isDark ? "#ffffff" : "#07080c"} />
        <Text style={[styles.title, isDark && styles.textDark]}>{t("authGate.title")}</Text>
        <Text style={[styles.subtitle, isDark && styles.subtitleDark]}>{t("authGate.subtitle")}</Text>

        {error && <Text style={styles.error}>{error}</Text>}

        <TouchableOpacity style={[styles.button, isDark && styles.buttonDark]} onPress={authenticate}>
          <Ionicons name={iconName} size={24} color={isDark ? "#07080c" : "#ffffff"} />
          <Text style={[styles.buttonText, isDark && styles.buttonTextDark]}>{t("authGate.unlockButton")}</Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#ffffff",
    justifyContent: "center",
    alignItems: "center",
  },
  containerDark: {
    backgroundColor: "#07080c",
  },
  content: {
    alignItems: "center",
    padding: 32,
  },
  title: {
    fontSize: 24,
    fontWeight: "600",
    marginTop: 24,
    color: "#07080c",
  },
  textDark: {
    color: "#ffffff",
  },
  subtitle: {
    fontSize: 16,
    color: "#8a93a8",
    marginTop: 8,
    textAlign: "center",
  },
  subtitleDark: {
    color: "#8a93a8",
  },
  error: {
    color: "#ff4d6d",
    marginTop: 16,
    fontSize: 14,
  },
  button: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#07080c",
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 12,
    marginTop: 32,
    gap: 12,
  },
  buttonDark: {
    backgroundColor: "#22d3ee",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 18,
    fontWeight: "600",
  },
  buttonTextDark: {
    color: "#07080c",
  },
})
