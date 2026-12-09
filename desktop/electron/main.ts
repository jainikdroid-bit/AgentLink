// EN: Own the desktop process lifecycle and the window hosting the privileged IPC bridge.
// RU: Управляем жизненным циклом настольного процесса и окном, через которое интерфейс обращается к IPC.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { app, BrowserWindow, Menu, nativeImage, shell, Tray } from "electron"
import type { ThemeId } from "../shared/ipc-types.ts"
import { DesktopConfigStore, registerIpcHandlers } from "./ipc-handlers.ts"
import { runLocalServerAction } from "./local-control.ts"
import { getTitleBarOverlay, isAllowedExternalUrl } from "./security.ts"
import { developmentRendererUrl, isTrustedRendererNavigation } from "./renderer-navigation.ts"

// EN: Keep one application instance; later launches activate its existing window.
// RU: Оставляем один экземпляр приложения. Повторный запуск активирует существующее окно.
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

// EN: Check development and packaged resource layouts, which do not place assets in the same folder.
// RU: Проверяем расположение ресурсов как при разработке, так и в установленной сборке: пути у них разные.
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
  const overlay = getTitleBarOverlay(theme)
  win.setBackgroundColor(overlay.windowBg)
  if (typeof win.setTitleBarOverlay === "function") {
    try {
      win.setTitleBarOverlay({
        color: overlay.color,
        symbolColor: overlay.symbolColor,
        height: overlay.height,
      })
    } catch {
      // EN: Title-bar customization is optional; unsupported window managers can keep their default.
      // RU: Оформление заголовка необязательно. Если оконная система его не поддерживает, оставляем системный вариант.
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
    // EN: Portable and development builds may not support registration at login.
    // RU: Переносная сборка и сборка для разработки могут не поддерживать автозапуск при входе.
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
  const theme = stored?.theme ?? "cyber"
  const overlay = getTitleBarOverlay(theme)
  const iconPath = resolveBuildAsset("icon.ico")
  const startHidden = process.argv.includes("--hidden")
  const devUrl = developmentRendererUrl(process.env.VITE_DEV_SERVER_URL, app.isPackaged)
  const indexHtml = path.join(app.getAppPath(), "dist", "index.html")
  const packagedEntry = pathToFileURL(indexHtml)
  const trusted = (url: string) => isTrustedRendererNavigation(url, packagedEntry, devUrl)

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
    // EN: Keep Node out of the web page and expose only the preload bridge through an isolated context.
    // RU: Не подключаем Node к веб-странице. Передаём интерфейсу только мост preload через изолированный контекст.
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  // EN: Never create app-controlled popups. Open permitted web links in the system browser instead.
  // RU: Не создаём всплывающие окна внутри приложения. Разрешённые веб-ссылки открываем в системном браузере.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url)
    }
    return { action: "deny" }
  })

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (trusted(url)) return
    event.preventDefault()
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(url)
    }
  })

  // EN: Closing may hide the window instead of quitting. Explicit quit still disposes of streams and background work.
  // RU: Закрытие окна может свернуть приложение в трей. При явном выходе закрываем потоки и завершаем фоновые задачи.
  // EN: A redirect from an allowed page must still stay inside the trusted renderer boundary.
  // RU: Даже перенаправление с разрешённой страницы не должно выводить интерфейс за доверенную границу.
  mainWindow.webContents.on("will-redirect", (event, url) => {
    if (!trusted(url)) event.preventDefault()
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

  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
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

    createTray()
    createMainWindow()
  })
}
