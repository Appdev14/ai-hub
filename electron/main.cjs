// Minimal desktop shell: starts the same server as `npm start` and shows it in a window.
const { spawn } = require("node:child_process")
const { readFileSync } = require("node:fs")
const { homedir } = require("node:os")
const { join, resolve } = require("node:path")
const { app, BrowserWindow, dialog, shell } = require("electron")

const root = resolve(__dirname, "..")
const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const origin = `http://127.0.0.1:${port}`

let server

const reachable = () =>
  fetch(`${origin}/api/ping`).then(
    () => true,
    () => false
  )

/** Reuses a server that is already running, otherwise starts one with the system Node. */
const ensureServer = async () => {
  if (await reachable()) return
  server = spawn("node", ["--import", "tsx", "src/server/main.ts"], { cwd: root, stdio: "inherit" })
  for (let attempt = 0; attempt < 150; attempt++) {
    if (server.exitCode !== null) break
    // The API answers 503 until its services are ready.
    const status = await fetch(`${origin}/api/ping`).then((r) => r.status, () => 0)
    if (status === 200 || status === 401) return
    await new Promise((done) => setTimeout(done, 200))
  }
  throw new Error("Server ai-hub se nespustil.")
}

const openWindow = async () => {
  const window = new BrowserWindow({ width: 1280, height: 840, title: "ai-hub", autoHideMenuBar: true })
  // Links in answers open in the normal browser, never inside the app window.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url) && !url.startsWith(origin)) shell.openExternal(url)
    return { action: url.startsWith(origin) ? "allow" : "deny" }
  })
  window.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin)) event.preventDefault()
  })
  const token = readFileSync(join(dataDir, "token"), "utf8").trim()
  await window.loadURL(`${origin}/api/login?token=${token}`)
}

app
  .whenReady()
  .then(ensureServer)
  .then(openWindow)
  .catch((error) => {
    dialog.showErrorBox("ai-hub", String(error?.message ?? error))
    app.quit()
  })

app.on("window-all-closed", () => app.quit())
app.on("will-quit", () => server?.kill("SIGINT"))
