import { useTheme } from "../../src/theme/useTheme"
import { Tabs } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { workflowCopy } from "../../src/i18n/workflow"

export default function TabLayout() {
  const palette = useTheme()
  const { t, i18n } = useTranslation()

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: palette.cyan,
        tabBarInactiveTintColor: palette.muted,
        tabBarLabelStyle: { fontSize: 12, fontWeight: "600" },
        tabBarStyle: { backgroundColor: palette.surface, borderTopColor: palette.border },
        headerStyle: { backgroundColor: palette.bg },
        headerTintColor: palette.cyan,
        headerTitleStyle: { color: palette.text, fontSize: 17, fontWeight: "600" },
        headerShadowVisible: false,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t("nav.sessionsTab"),
          headerShown: false,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name="chatbubbles-outline" size={size} color={typeof color === "string" ? color : focused ? palette.cyan : palette.muted} />,
        }}
      />
      <Tabs.Screen
        name="connections"
        options={{
          title: t("nav.connectionsTab"),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name="server-outline" size={size} color={typeof color === "string" ? color : focused ? palette.cyan : palette.muted} />,
        }}
      />
      <Tabs.Screen
        name="hardware"
        options={{
          title: t("hardware.tab"),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name="pulse-outline" size={size} color={typeof color === "string" ? color : focused ? palette.cyan : palette.muted} />,
        }}
      />
      <Tabs.Screen
        name="workflow"
        options={{
          title: workflowCopy(i18n.language).tab,
          tabBarIcon: ({ color, size, focused }) => <Ionicons name="git-network-outline" size={size} color={typeof color === "string" ? color : focused ? palette.cyan : palette.muted} />,
        }}
      />
      <Tabs.Screen
        name="network"
        options={{
          title: t("network.title"),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name="share-social-outline" size={size} color={typeof color === "string" ? color : focused ? palette.cyan : palette.muted} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: t("nav.settingsTab"),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name="settings-outline" size={size} color={typeof color === "string" ? color : focused ? palette.cyan : palette.muted} />,
        }}
      />
    </Tabs>
  )
}
