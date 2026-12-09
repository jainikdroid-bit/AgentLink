// EN: Own the active mobile connection and directory clients. Credentials belong to a saved connection, not to the app globally.
// RU: Управляем активным подключением и клиентами для каталогов. Учётные данные привязаны к сохранённому подключению, а не ко всему приложению.
import { create } from "zustand"
import * as SecureStore from "expo-secure-store"
import * as Crypto from "expo-crypto"
import type { ServerConnection, ConnectionType } from "../lib/types"
import { createClient, probeServer, type Client, type Project } from "../lib/sdk"
import type { ServerApi } from "../lib/api-detect"
import { buildAuth } from "../lib/auth"
import { isAuthError } from "../lib/api-error"
import { sameEndpoint, endpointChanged, clearOldRoute } from "../lib/connection-identity"
import { stripTrailingSlash } from "../lib/path-utils"
import { setLanRoutes } from "../lib/tailnet"

// Where a connection test was started from (onboarding form, edit screen Test button, SSE).
export type ConnectionTestSource = "onboarding" | "edit_test" | "sse"

// EN: Persist connection metadata separately from each password. Never put the in-memory auth object in the metadata record.
// RU: Храним настройки подключений отдельно от паролей. Объект авторизации из памяти не должен попадать в запись настроек.
const CONNECTIONS_KEY = "opencode_connections"
const PASSWORDS_PREFIX = "opencode_password_"
const RECENT_DIRS_KEY = "opencode_recent_dirs"
const MAX_RECENT_DIRS = 10
// A bad IP (unreachable host, wrong port) otherwise hangs for the full 30s
// general request timeout before the user sees a "connection failed" error —
// a first-run bounce driver. The interactive connect flow can afford to fail
// faster since a real server responds to /global/health in well under a
// second; this does NOT affect the timeout used for real session traffic.
const CONNECTION_TEST_TIMEOUT_MS = 12_000

// The edit form intentionally never displays the saved password. Testing the
// unchanged endpoint must still use it; never send it to a newly typed URL.
// EN: Reuse the saved password only for the same record and endpoint, unless the user entered a replacement.
// RU: Используем сохранённый пароль только для той же записи и адреса, если пользователь не ввёл другой.
export async function getEditTestPassword(connection: ServerConnection, saved: ServerConnection | undefined, entered?: string): Promise<string | undefined> {
  if (entered) return entered
  if (!saved || saved.id !== connection.id || !sameEndpoint(saved.url, connection.url)) return undefined
  return (await SecureStore.getItemAsync(`${PASSWORDS_PREFIX}${saved.id}`)) || undefined
}


// Explicit host selection for workspace/ACP. Never use the global active
// client's auth for an independently selected connection.
// EN: Read credentials for the selected connection and recheck its identity after the asynchronous lookup.
// RU: Читаем учётные данные выбранного подключения и проверяем, что запись не сменилась за время чтения.
export async function getConnectionTarget(id: string) {
  const saved = useConnections.getState().connections.find(c => c.id === id)
  if (!saved?.launcherPort) return null
  const secret = await SecureStore.getItemAsync(`${PASSWORDS_PREFIX}${id}`)
  const current = useConnections.getState().connections.find(c => c.id === id)
  if (current !== saved || !secret) return null
  return { serverUrl: saved.url, launcherPort: saved.launcherPort, auth: buildAuth(saved.username, secret), tunnel: !!saved.tunnelTopic }
}

// Cached auth so we can create directory-scoped clients without async SecureStore lookups
interface ClientBase {
  baseUrl: string
  auth?: { username: string; password: string }
  api?: ServerApi
}

interface ConnectionsState {
  connections: ServerConnection[]
  activeConnection: ServerConnection | null
  client: Client | null
  clientBase: ClientBase | null
  currentProject: Project | null
  serverHome: string | null // Home directory on the server machine (for ~ expansion)
  recentDirectories: string[]
  isLoading: boolean
  error: string | null

  // Actions
  loadConnections: () => Promise<void>
  addConnection: (connection: Omit<ServerConnection, "id">, password?: string) => Promise<void>
  removeConnection: (id: string) => Promise<void>
  setActiveConnection: (id: string) => Promise<void>
  // `source` distinguishes the activation funnel (onboarding) from the edit
  // screen's Test button (edit_test), or the event stream (sse).
  testConnection: (
    connection: ServerConnection,
    source: ConnectionTestSource,
    password?: string,
  ) => Promise<{ ok: boolean; api?: ServerApi; serverVersion?: string; error?: string; authFailed?: boolean }>
  updateConnection: (id: string, updates: Partial<ServerConnection>, password?: string) => Promise<void>
  refreshProject: () => Promise<void>
  // Create a one-off client pointing at a specific directory (for cross-project operations).
  // Pass undefined to get a directory-less client that queries the server without project scope.
  clientForDirectory: (directory?: string) => Client | null
  // Switch the active connection's directory and reload
  switchDirectory: (directory?: string) => Promise<void>
  // Record a directory as recently used
  addRecentDirectory: (directory: string) => Promise<void>
}

function generateId(): string {
  return Crypto.randomUUID().replace(/-/g, "").slice(0, 16)
}

function buildClient(
  url: string,
  directory?: string,
  auth?: { username: string; password: string },
  api?: ServerApi,
): { client: Client; base: ClientBase } {
  const base: ClientBase = { baseUrl: url, auth, api }
  const client = createClient({ baseUrl: url, directory, auth, api })
  return { client, base }
}

// Decide which transport a connection needs. A recorded probe is reused; a
// connection saved before this existed (or saved while the server was down) is
// probed once here and the answer is written back onto the stored record. When
// the probe cannot classify the server we keep the previous behaviour (v2)
// instead of refusing to load a connection the user can still see and edit.
// EN: Reuse a known API version. If discovery fails, leave it unresolved so the record remains editable.
// RU: Используем уже известную версию API. Если определить её не удалось, оставляем запись доступной для редактирования.
async function resolveApi(
  connection: ServerConnection,
  auth?: { username: string; password: string },
): Promise<{ api?: ServerApi; resolved: boolean }> {
  if (connection.api) return { api: connection.api, resolved: false }
  try {
    const identity = await probeServer({ baseUrl: connection.url, directory: connection.directory, auth })
    connection.api = identity.api
    connection.serverVersion = identity.version
    return { api: identity.api, resolved: true }
  } catch {
    return { api: undefined, resolved: false }
  }
}

export const useConnections = create<ConnectionsState>((set, get) => ({
  connections: [],
  activeConnection: null,
  client: null,
  clientBase: null,
  serverHome: null,
  currentProject: null,
  recentDirectories: [],
  isLoading: true,
  error: null,

  // EN: Restore the saved client before loading optional project and home metadata, and ignore metadata from a superseded client.
  // RU: Восстанавливаем сохранённый клиент до загрузки сведений о проекте и домашнем каталоге. Ответы от заменённого клиента игнорируем.
  loadConnections: async () => {
    try {
      set({ isLoading: true, error: null })
      const [stored, recentRaw] = await Promise.all([
        SecureStore.getItemAsync(CONNECTIONS_KEY),
        SecureStore.getItemAsync(RECENT_DIRS_KEY),
      ])
      const connections: ServerConnection[] = stored ? JSON.parse(stored) : []
      const recentDirectories: string[] = recentRaw ? JSON.parse(recentRaw) : []

      // Find active connection
      const active = connections.find((c) => c.active) || null

      // Create client for active connection
      let client: Client | null = null
      let base: ClientBase | null = null
      if (active) {
        const password = await SecureStore.getItemAsync(`${PASSWORDS_PREFIX}${active.id}`)
        const auth = buildAuth(active.username, password)
        const { api, resolved } = await resolveApi(active, auth)
        const built = buildClient(active.url, active.directory, auth, api)
        client = built.client
        base = built.base
        // Persist a probe that was only just discovered, so the next launch
        // picks the same transport without probing again.
        if (resolved) await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))
      }

      // Publish the client immediately so the SSE stream and catalog load can
      // start without waiting on metadata requests that may hang on a flaky
      // network (#189). Project/home fill in as soon as they arrive.
      set({
        connections,
        activeConnection: active,
        client,
        clientBase: base,
        currentProject: null,
        serverHome: null,
        recentDirectories,
        isLoading: false,
      })

      if (client) {
        const loaded = client
        void Promise.all([
          loaded.project.current().catch(() => null),
          loaded.path.get().catch(() => null),
        ]).then(([proj, paths]) => {
          // Ignore the result if the active client changed in the meantime.
          if (get().client !== loaded) return
          set({ currentProject: proj, serverHome: paths?.home || null })
        })
      }
    } catch (error) {
      set({ error: "Failed to load connections", isLoading: false })
    }
  },

  // EN: Only the first saved connection activates automatically. Store its password separately before building its client.
  // RU: Автоматически активируется только первое подключение. Пароль сохраняем отдельно до создания клиента.
  addConnection: async (connection, password) => {
    const id = generateId()
    const newConnection: ServerConnection = {
      ...connection,
      id,
      active: get().connections.length === 0, // First connection is active
    }

    const connections = [...get().connections, newConnection]

    // Store password separately if provided
    if (password) {
      await SecureStore.setItemAsync(`${PASSWORDS_PREFIX}${id}`, password)
    }

    await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))

    // If this is the first/active connection, create client
    let client = get().client
    let base = get().clientBase
    let activeConnection = get().activeConnection

    let project = get().currentProject
    let serverHome = get().serverHome

    if (newConnection.active) {
      activeConnection = newConnection
      const auth = buildAuth(newConnection.username, password)
      const { api } = await resolveApi(newConnection, auth)
      const built = buildClient(newConnection.url, newConnection.directory, auth, api)
      client = built.client
      base = built.base

      // Fetch server metadata so loadSessions can use clientForDirectory(serverHome)
      // immediately after the connection is added (same as setActiveConnection does).
      try {
        const [proj, paths] = await Promise.all([
          client.project.current().catch(() => null),
          client.path.get().catch(() => null),
        ])
        project = proj
        serverHome = paths?.home || null
      } catch {
        // Server might be unreachable; proceed without metadata
      }
    }

    set({ connections, activeConnection, client, clientBase: base, currentProject: project, serverHome })
  },

  // EN: Delete this connection’s secret and switch to another saved record only if the removed connection was active.
  // RU: Удаляем пароль этого подключения. Переключаемся на другую сохранённую запись, только если удалённая была активна.
  removeConnection: async (id) => {
    const connections = get().connections.filter((c) => c.id !== id)

    // Remove stored password
    await SecureStore.deleteItemAsync(`${PASSWORDS_PREFIX}${id}`)
    await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))

    // If removing active connection, clear client
    const wasActive = get().activeConnection?.id === id
    if (wasActive) {
      const newActive = connections[0] || null
      if (newActive) {
        // Mark new connection as active
        newActive.active = true
        await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))
        const password = await SecureStore.getItemAsync(`${PASSWORDS_PREFIX}${newActive.id}`)
        const auth = buildAuth(newActive.username, password)
        const { api, resolved } = await resolveApi(newActive, auth)
        const built = buildClient(newActive.url, newActive.directory, auth, api)
        if (resolved) await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))
        set({ connections, activeConnection: newActive, client: built.client, clientBase: built.base })
      } else {
        set({ connections, activeConnection: null, client: null, clientBase: null })
      }
    } else {
      set({ connections })
    }
  },

  setActiveConnection: async (id) => {
    const connections = get().connections.map((c) => ({
      ...c,
      active: c.id === id,
    }))

    await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))

    const active = connections.find((c) => c.id === id) || null
    let client: Client | null = null
    let base: ClientBase | null = null
    let project: Project | null = null
    let home: string | null = null

    if (active) {
      const password = await SecureStore.getItemAsync(`${PASSWORDS_PREFIX}${active.id}`)
      const auth = buildAuth(active.username, password)
      const { api } = await resolveApi(active, auth)
      const built = buildClient(active.url, active.directory, auth, api)
      client = built.client
      base = built.base

      try {
        const [proj, paths] = await Promise.all([
          client.project.current().catch(() => null),
          client.path.get().catch(() => null),
        ])
        project = proj
        home = paths?.home || null
      } catch {
        // Server might be offline
      }

      // Update last connected time
      active.lastConnected = Date.now()
      await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))
    }

    set({ connections, activeConnection: active, client, clientBase: base, currentProject: project, serverHome: home })
  },

  // EN: Detect the API before checking health; a web page at an unsupported route is not proof of a working API.
  // RU: Определяем версию API до проверки доступности. Веб-страница вместо ожидаемого ответа не доказывает, что API работает.
  testConnection: async (connection, source, password) => {
    try {
      const auth = buildAuth(connection.username, password)
      // Probe before anything else. Against a v1 server the v2 health route is not
      // a route at all — it falls through to the web SPA and answers 200 with HTML,
      // which used to read as "connected" and then failed on every real request.
      const identity = await probeServer({ baseUrl: connection.url, directory: connection.directory, auth })
      const client = createClient({
        baseUrl: connection.url,
        directory: connection.directory,
        auth,
        api: identity.api,
      })

      await client.global.health(CONNECTION_TEST_TIMEOUT_MS)
      return { ok: true, api: identity.api, serverVersion: identity.version }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, error: message, authFailed: isAuthError(error) || /\b(?:401|403)\b/.test(message) }
    }
  },

  // EN: On an endpoint change, delete the old password before writing the new destination; a failed write must not link the new endpoint to the old secret.
  // RU: При смене адреса удаляем старый пароль до записи нового адреса. Сбой записи не должен привязать новый адрес к старому паролю.
  updateConnection: async (id, updates, password) => {
    const previous = get().connections.find(c => c.id === id)
    if (!previous) return
    const changed = endpointChanged(previous, updates)
    const connections = get().connections.map(c => c.id === id ? clearOldRoute(c, updates) : c)
    const secretKey = `${PASSWORDS_PREFIX}${id}`
    // Clear BEFORE persisting the new address, even for inactive connections.
    // A failed write must not leave a new address paired with the old secret.
    if (changed) await SecureStore.deleteItemAsync(secretKey)
    await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))
    if (password) await SecureStore.setItemAsync(secretKey, password)

    // If updating active connection, recreate client
    if (get().activeConnection?.id === id) {
      const active = connections.find((c) => c.id === id)!
      const password = await SecureStore.getItemAsync(`${PASSWORDS_PREFIX}${id}`)
      const auth = buildAuth(active.username, password)
      const { api, resolved } = await resolveApi(active, auth)
      const built = buildClient(active.url, active.directory, auth, api)
      if (resolved) await SecureStore.setItemAsync(CONNECTIONS_KEY, JSON.stringify(connections))
      try {
        const [project, paths] = await Promise.all([
          built.client.project.current().catch(() => null),
          built.client.path.get().catch(() => null),
        ])
        set({
          connections,
          activeConnection: active,
          client: built.client,
          clientBase: built.base,
          currentProject: project,
          serverHome: paths?.home || null,
        })
      } catch {
        set({
          connections,
          activeConnection: active,
          client: built.client,
          clientBase: built.base,
          currentProject: null,
        })
      }
    } else {
      set({ connections })
    }
  },

  refreshProject: async () => {
    const client = get().client
    if (!client) return

    try {
      const project = await client.project.current()
      set({ currentProject: project })
    } catch {
      set({ currentProject: null })
    }
  },

  // EN: Changing directory scope reuses the active endpoint and its credentials; a directory is not a host selector.
  // RU: При смене каталога используем тот же адрес и его учётные данные. Каталог не выбирает сервер.
  clientForDirectory: (directory) => {
    const base = get().clientBase
    if (!base) return null
    // Reuse current client if directory matches
    const active = get().activeConnection
    if (active?.directory === directory) return get().client
    return createClient({ baseUrl: base.baseUrl, directory, auth: base.auth, api: base.api })
  },

  switchDirectory: async (directory) => {
    const active = get().activeConnection
    if (!active) return
    // Update connection directory and recreate client. Normalize trailing
    // slashes so "/home/user" and "/home/user/" don't diverge (recent-dir
    // duplicates + a mismatched "current directory" highlight).
    const trimmed = directory?.trim()
    const dir = trimmed ? stripTrailingSlash(trimmed) : undefined
    await get().updateConnection(active.id, { directory: dir })
    // Record in recents if it's a real directory
    if (dir) await get().addRecentDirectory(dir)
  },

  addRecentDirectory: async (directory) => {
    const current = get().recentDirectories
    // Normalize trailing slashes so the same dir entered as ".../x" and
    // ".../x/" dedups to one recent-list entry instead of two.
    directory = stripTrailingSlash(directory.trim())
    // Move to front, dedup, cap at MAX
    const updated = [directory, ...current.filter((d) => d !== directory)].slice(0, MAX_RECENT_DIRS)
    set({ recentDirectories: updated })
    await SecureStore.setItemAsync(RECENT_DIRS_KEY, JSON.stringify(updated))
  },
}))
// Home network first: tell the router where the active computer is on its home network (see lan-route.ts).
// EN: Publish a local route only when the active record supplies both a local host and an active password.
// RU: Передаём локальный маршрут, только если у активного подключения есть локальный адрес и пароль.
useConnections.subscribe((state) => {
  const active = state.activeConnection
  const password = state.clientBase?.auth?.password
  const match = active?.lanHost && password ? /^http:\/\/([^/:?#\s]+)(?::(\d+))?/i.exec(active.url) : null
  if (!active || !match || !password) return setLanRoutes([])
  const serverPort = Number(match[2] || 80)
  setLanRoutes([{ remoteHost: match[1], lanHost: active.lanHost!, launcherPort: active.launcherPort ?? serverPort - 1, password }])
})
