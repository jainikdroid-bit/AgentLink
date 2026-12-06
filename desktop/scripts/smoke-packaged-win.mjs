import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { once } from "node:events"
import assert from "node:assert/strict"

const exe = resolve(process.argv[2] || "release/win-unpacked/AgentLink.exe")
if (process.platform !== "win32" || !/[\\/]win-unpacked[\\/]AgentLink\.exe$/i.test(exe)) {
  throw Error("Run on Windows and pass win-unpacked/AgentLink.exe, never the setup executable.")
}
const evidence = process.argv[3] ? resolve(process.argv[3]) : null
const tempRoot = await realpath(tmpdir())
const profile = await mkdtemp(join(tempRoot, "AgentLink-Packaged-QA-"))
const workspace = join(profile, "QA Workspace")
const requests = []
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const bytes = 1024 ** 3
const server = createServer((req, res) => {
  const pathname = new URL(req.url, "http://127.0.0.1").pathname
  requests.push({ method:req.method, pathname })
  if (req.method !== "GET") { res.writeHead(405).end(); return }
  if (pathname === "/event" || pathname === "/global/event") {
    res.writeHead(200, { "content-type":"text/event-stream" }).end(": QA heartbeat\n\n")
    return
  }
  if (pathname === "/qa-preview") { res.writeHead(200, { "content-type":"text/html" }).end("<!doctype html><title>QA preview</title><p>Isolated preview fixture</p>"); return }
  const fixture = ({
    "/global/health": { healthy:true },
    "/status": { available:true },
    "/hardware": {
      at:Date.now(), platform:"win32", cpu:{ model:"AgentLink QA CPU", logicalCores:8, percent:31 },
      memory:{ totalBytes:32 * bytes, availableBytes:18 * bytes },
      storage:{ totalBytes:250 * bytes, availableBytes:54 * bytes },
      gpu:[{ name:"AgentLink QA GPU", percent:18, memoryUsedMiB:2048, memoryTotalMiB:12288, temperatureC:42 }],
    },
    "/llm": { available:true, startupConfigured:true, idleMinutes:30, models:[] },
    "/acp/agents": { agents:[], running:[] },
  })[pathname]
  res.writeHead(200, { "content-type":"application/json" }).end(JSON.stringify(fixture ?? []))
})
server.listen(0, "127.0.0.1")
await once(server, "listening")
const base = "http://127.0.0.1:" + server.address().port
await mkdir(workspace)
await writeFile(join(workspace, "state.json"), JSON.stringify({
  port:server.address().port, launcherPort:server.address().port, launcherHost:"127.0.0.1",
}))
await writeFile(join(workspace, "password"), "qa-fixture-not-a-production-credential")
await writeFile(join(profile, "config.json"), JSON.stringify({
  language:"en", theme:"cyber", mode:"remote", workspaceDir:workspace, localConnectDir:workspace,
  remoteServerUrl:base, remoteLauncherUrl:base, launchAtLogin:false, minimizeToTray:false,
}))
let child
let ws
try {
  const env = { ...process.env }
  delete env.VITE_DEV_SERVER_URL
  delete env.ELECTRON_RUN_AS_NODE
  child = spawn(exe, [
    "--user-data-dir=" + profile, "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0", "--disable-background-networking", "--disable-gpu", "--hidden",
  ], { env, windowsHide:true, stdio:"ignore" })
  let launchError
  child.once("error", err => { launchError = err })
  const waitFor = async (label, check) => {
    const end = Date.now() + 24000
    while (Date.now() < end) {
      if (launchError) throw launchError
      if (child.exitCode !== null) throw Error("QA instance exited early: " + child.exitCode)
      let value
      try { value = await check() } catch { /* wait for ready */ }
      if (value) return value
      await sleep(220)
    }
    throw Error("Timed out: " + label)
  }
  const [port] = await waitFor("isolated DevTools port", async () =>
    (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/))
  const target = await waitFor("packaged file renderer", async () =>
    (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).find(x =>
      x.type === "page" && x.url.startsWith("file:///") && x.url.includes("app.asar/dist/index.html")))
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await Promise.race([
    new Promise((ok, fail) => { ws.addEventListener("open", ok, { once:true }); ws.addEventListener("error", fail, { once:true }) }),
    sleep(4000).then(() => { throw Error("Timed out connecting to QA renderer") }),
  ])
  let sequence = 0
  const pending = new Map()
  ws.addEventListener("message", ev => {
    const message = JSON.parse(ev.data)
    const waiter = pending.get(message.id)
    if (!waiter) return
    pending.delete(message.id)
    if (message.error) waiter.fail(Error(message.error.message))
    else waiter.ok(message.result)
  })
  const send = async (method, params = {}) => {
    const id = ++sequence
    const response = new Promise((ok, fail) => pending.set(id, {ok, fail}))
    ws.send(JSON.stringify({ id, method, params }))
    return await Promise.race([response, sleep(6000).then(() => { pending.delete(id); throw Error("QA command timed out: " + method) })])
  }
  const evaluate = async (expression) => {
    const response = await send("Runtime.evaluate", { expression, returnByValue:true, awaitPromise:true })
    if (response.exceptionDetails) throw Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
    return response.result.value
  }
  const config = await waitFor("packaged preload configuration", () => evaluate("window.agentLink?.getConfig()"))
  assert.equal(config.mode, "remote")
  assert.equal(config.workspaceDir.toLowerCase(), workspace.toLowerCase())
  assert.equal(config.remoteServerUrl, base)
  assert.equal(config.launchAtLogin, false)
  assert.match(config.appVersion, /^\d+\.\d+\.\d+/)
  await waitFor("launcher mock online", () => evaluate('Boolean(document.querySelector(".nav-connection .status-dot.online"))'))
  const clickNav = async label => assert.equal(await evaluate(`(() => {
    const btn = document.querySelector('.nav-item[aria-label="${label}"]');
    if (!btn) return false;
    btn.click();
    return true;
  })()`), true)

  await waitFor("right dock toggle", () => evaluate('Boolean(document.querySelector("button[aria-label=\\"Tools panel\\"]"))'))
  await evaluate('document.querySelector("button[aria-label=\\"Tools panel\\"]").click()')
  await waitFor("manual preview idle until user enters URL", () => evaluate('Boolean(document.querySelector("#workspace-tools-panel")) && !document.querySelector("#workspace-tools-panel iframe")'))
  await evaluate(`(() => {
    const field = document.querySelector('#workspace-tools-panel input[aria-label="Page address"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(base + "/qa-preview")})
    field.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  await evaluate(`[...document.querySelectorAll('#workspace-tools-panel button')].find(x => x.textContent.trim() === 'Open').click()`)
  await waitFor("manual browser fixture", () => evaluate(`document.querySelector("#workspace-tools-panel iframe")?.getAttribute("src") === ${JSON.stringify(base + "/qa-preview")}`))
  assert.equal(await evaluate('document.querySelector("#workspace-tools-panel iframe").getAttribute("sandbox")'), "allow-scripts")
  await waitFor("embedded browser reaches only the selected QA URL", async () => requests.some(r => r.pathname === "/qa-preview"))
  await evaluate(`[...document.querySelectorAll('.tools-dock-tab')].find(x => x.textContent.trim() === 'Computer').click()`)
  await waitFor("computer panel reports launcher without suggesting screen access", () => evaluate('document.querySelector(".tools-dock-page")?.textContent.includes("does not grant screen")'))
  assert.match(await evaluate('document.querySelector(".tools-dock-page").textContent'), /Launcher connected/)
  await evaluate(`[...document.querySelectorAll('.tools-dock-tab')].find(x => x.textContent.trim() === 'Files').click()`)
  await waitFor("files tab", () => evaluate('document.querySelector(".tools-dock-page")?.textContent.includes("QA Workspace")'))
  await evaluate(`document.querySelector('button[aria-label="Close tools panel"]').click()`)
  await waitFor("dock closed and focus restored", () => evaluate('!document.querySelector("#workspace-tools-panel") && document.activeElement?.getAttribute("aria-label") === "Tools panel"'))
  assert.ok(requests.some(r => r.pathname === "/qa-preview"))

  // Only process inventory on this host. Never invoke pcClientAction here.
  const inventory = await waitFor("local client inventory", () => evaluate("window.agentLink.pcClientsList()"))
  assert.deepEqual(inventory.map(client => client.id).sort(), ["antigravity", "claude", "codex", "opencode"])
  for (const client of inventory) for (const mode of [client.gui, client.cli]) {
    assert.equal(typeof mode.installed, "boolean")
    assert.ok(["owned", "external", "stopped", "unknown"].includes(mode.running))
    assert.equal(mode.canStop, false, "fresh instance must own no processes")
  }
  await clickNav("PC clients")
  await waitFor("four client cards", () => evaluate('document.querySelectorAll(".pc-client").length === 4'))
  assert.equal(await evaluate('document.querySelectorAll(".pc-client-mode").length'), 8)
  const buttons = await evaluate('[...document.querySelectorAll(".pc-client-mode button")].map(b => b.getAttribute("aria-label"))')
  assert.ok(buttons.every(label => label?.includes("GUI") || label?.includes("CLI")))
  await clickNav("Models & hardware")
  await waitFor("hardware IPC fixture", () => evaluate('document.body.innerText.includes("AgentLink QA CPU") && document.body.innerText.includes("AgentLink QA GPU")'))
  assert.equal(await evaluate('Boolean(document.querySelector("#offline-model-catalog"))'), true)
  assert.ok(requests.some(r => r.method === "GET" && r.pathname === "/hardware"))
  assert.ok(requests.every(r => r.method === "GET"), "smoke test never mutates the mock launcher")

  // Proxy controls use a fresh local profile and never contact registry providers here.
  const network = () => evaluate("window.agentLink.network.list()")
  assert.equal((await network()).proxy.enabled, false)
  await clickNav("Connections map")
  await waitFor("connections topology and proxy controls", () => evaluate('document.querySelectorAll(".network-lane").length === 2 && Boolean(document.querySelector(".network-proxy button"))'))
  const clickText = (selector, label) => evaluate(`(() => {
    const control = [...document.querySelectorAll(${JSON.stringify(selector)})].find(x => x.textContent.trim() === ${JSON.stringify(label)})
    if (!control) return false
    control.click()
    return true
  })()`)
  assert.ok(await clickText(".network-proxy button", "Enable proxy"))
  await waitFor("explicit proxy approval", () => evaluate('Boolean(document.querySelector(".network-mcp-review"))'))
  assert.equal((await network()).proxy.listening, false, "review does not start the proxy")
  assert.ok(await clickText(".network-proxy button", "Confirm enable"))
  const proxy = await waitFor("loopback-only proxy bound", async () => {
    const status = (await network()).proxy
    return status.listening && status.port ? status : null
  })
  await waitFor("loopback address visible", () => evaluate(`document.querySelector(".network-address")?.textContent === "127.0.0.1:${proxy.port}"`))
  assert.ok(await clickText(".network-proxy button", "Disable proxy"))
  await waitFor("local proxy is stopped", async () => !(await network()).proxy.enabled && !(await network()).proxy.listening)

  assert.ok(await clickText(".network-lane-body button", "OpenCode MCP"))
  await waitFor("top-layer MCP dialog", () => evaluate('Boolean(document.querySelector("dialog[open] .mcp-panel-tabs"))'))
  assert.ok(await clickText(".mcp-panel-tabs button", "OpenCode Store"), "published OpenCode Store still present")
  await waitFor("legacy Store search entry", () => evaluate('Boolean(document.querySelector(".mcp-store-controls input[type=search]"))'))
  assert.ok(await clickText(".mcp-panel-tabs button", "Import"), "published import still present")
  assert.ok(await clickText(".mcp-panel-tabs button", "AgentLink & catalog"))
  await waitFor("new AgentLink catalog", () => evaluate('Boolean(document.querySelector("dialog[open] input[type=search]"))'))
  await evaluate('document.querySelector("dialog[open]").dispatchEvent(new Event("cancel", {cancelable:true}))')
  await waitFor("modal closes and retains connection map", () => evaluate('!document.querySelector("dialog[open]") && Boolean(document.querySelector(".network-proxy"))'))
  assert.ok(requests.every(r => r.method === "GET"), "smoke test never mutates the mock launcher")
  const report = {
    ok:true, appVersion:config.appVersion, packagedFile:true, isolatedProfile:true, hardwareFixture:true, toolsDockFixture:true, localMcpProxyFixture:true, mcpTabsVerified:true,
    candidates:inventory.map(c => ({ id:c.id, gui:c.gui.running, cli:c.cli.running })),
    setupInstallerRun:false, realModelStarted:false, workspaceActions:false,
  }
  if (evidence) await writeFile(evidence, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
  await send("Browser.close").catch(() => {})
} finally {
  ws?.close()
  server.closeAllConnections()
  server.close()
  if (child && child.exitCode === null && child.signalCode === null) {
    await Promise.race([once(child, "exit"), sleep(3500)]).catch(() => {})
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
  if (dirname(profile).toLowerCase() === tempRoot.toLowerCase() && basename(profile).startsWith("AgentLink-Packaged-QA-")) {
    await rm(profile, { recursive:true, force:true, maxRetries:3, retryDelay:300 }).catch(() => process.stderr.write("QA profile may need cleanup: " + profile + "\n"))
  }
}
