import fs from "node:fs"
import path from "node:path"
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, shell, Tray } from "electron"
import type { ThemeId } from "../shared/ipc-types.ts"
import { DesktopConfigStore, registerIpcHandlers } from "./ipc-handlers.ts"
import { runLocalServerAction } from "./local-control.ts"
import { getTitleBarOverlay, isAllowedExternalUrl } from "./security.ts"

// Single-instance lock: focus existing window if a second instance is launched.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let configStore: DesktopConfigStore | null = null
let cleanupAllSse: (() => void) | null = null
let cleanupAllPty: (() => void) | null = null
let stopScheduler: (() => void) | null = null

function resolveBuildAsset(filename: string): string {
  const candidates = [
    path.join(app.getAppPath(), "build", filename),
    path.resolve(__dirname, "..", "build", filename),
    path.join(process.resourcesPath, "build", filename),
  ]
  for (const file of candidates) {
    if (fs.existsSync(file)) return file
  }
  return candidates[0]
}

function applyTitleBarTheme(win: BrowserWindow | null, theme: ThemeId): void {
  if (!win || win.isDestroyed()) return
  const overlay = getTitleBarOverlay(theme, nativeTheme.shouldUseDarkColors)
  win.setBackgroundColor(overlay.windowBg)
  if (typeof win.setTitleBarOverlay === "function") {
    try {
      win.setTitleBarOverlay({
        color: overlay.color,
        symbolColor: overlay.symbolColor,
        height: overlay.height,
      })
    } catch {
      // Non-Windows or unsupported shell
    }
  }
}

function applyAutostart(enabled: boolean): void {
  try {
    if (process.platform === "win32" || process.platform === "darwin") {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        ...(process.platform === "win32" ? { args: ["--hidden"] } : {}),
      })
    }
  } catch {
    // Ignore login-item errors in dev/portable environments
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  if (tray) return
  const trayPath = resolveBuildAsset("tray.png")
  const iconPath = fs.existsSync(trayPath) ? trayPath : resolveBuildAsset("icon.ico")
  const image = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty()

  tray = new Tray(image)
  tray.setToolTip("AgentLink Desktop")

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Открыть AgentLink",
      click: () => showMainWindow(),
    },
    {
      label: "Перезапустить OpenCode",
      click: () => {
        const overrideDir = configStore?.getStored().localConnectDir || ""
        void runLocalServerAction("restart", overrideDir)
      },
    },
    { type: "separator" },
    {
      label: "Выход",
      click: () => {
        isQuitting = true
        app.quit()
      },
    },
  ])

  tray.setContextMenu(contextMenu)
  tray.on("click", () => showMainWindow())
  tray.on("double-click", () => showMainWindow())
}

function createMainWindow(): void {
  const stored = configStore?.getStored()
  const theme = stored?.theme ?? "system"
  const overlay = getTitleBarOverlay(theme, nativeTheme.shouldUseDarkColors)
  const iconPath = resolveBuildAsset("icon.ico")
  const startHidden = process.argv.includes("--hidden")

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    show: !startHidden,
    backgroundColor: overlay.windowBg,
    title: "AgentLink Desktop",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: overlay.color,
      symbolColor: overlay.symbolColor,
      height: overlay.height,
    },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  // Prevent navigation to external origins; open http/https links in default browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url)
    }
    return { action: "deny" }
  })

  mainWindow.webContents.on("will-navigate", (event, url) => {
    const devServer = process.env.VITE_DEV_SERVER_URL
    if (devServer && url.startsWith(devServer)) return
    if (url.startsWith("file://")) return
    event.preventDefault()
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url)
    }
  })

  mainWindow.on("close", (event) => {
    const minimizeToTray = configStore?.getStored().minimizeToTray ?? true
    if (!isQuitting && minimizeToTray) {
      event.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on("closed", () => {
    mainWindow = null
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    const indexHtml = path.join(app.getAppPath(), "dist", "index.html")
    void mainWindow.loadFile(indexHtml)
  }
}

if (gotLock) {
  app.on("second-instance", () => {
    showMainWindow()
  })

  app.on("before-quit", () => {
    isQuitting = true
    stopScheduler?.()
    cleanupAllSse?.()
    cleanupAllPty?.()
    tray?.destroy()
    tray = null
  })

  app.on("window-all-closed", () => {
    const minimizeToTray = configStore?.getStored().minimizeToTray ?? true
    if (isQuitting || (!minimizeToTray && process.platform !== "darwin")) {
      app.quit()
    }
  })

  app.on("activate", () => {
    showMainWindow()
  })

  void app.whenReady().then(() => {
    app.setAppUserModelId("cc.agentlabs.agentlink.desktop")

    configStore = new DesktopConfigStore(app.getPath("userData"), app.getVersion())
    const handlers = registerIpcHandlers({
      configStore,
      getMainWindow: () => mainWindow,
      showMainWindow,
      resolveIconPath: () => resolveBuildAsset("icon.ico"),
      hooks: {
        onThemeChanged: (theme) => applyTitleBarTheme(mainWindow, theme),
        onAutostartChanged: (enabled) => applyAutostart(enabled),
      },
    })
    cleanupAllSse = handlers.cleanupAllSse
    cleanupAllPty = handlers.cleanupAllPty
    stopScheduler = handlers.stopScheduler

    nativeTheme.on("updated", () => {
      if (configStore?.getStored().theme === "system") applyTitleBarTheme(mainWindow, "system")
    })
    createTray()
    createMainWindow()
  })
}
