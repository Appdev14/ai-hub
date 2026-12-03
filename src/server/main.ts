import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpStaticServer } from "effect/http"
import { ChatLive } from "./chat.ts"
import { apiRoutes, guard } from "./http.ts"
import { ProvidersLive } from "./providers/index.ts"
import { StoreLive } from "./store.ts"

const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const webRoot = fileURLToPath(new URL("../../dist/web", import.meta.url))

/** Stays the same across restarts, so the link can be bookmarked. */
const readToken = (): string => {
  const file = join(dataDir, "token")
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  if (!existsSync(file)) writeFileSync(file, randomBytes(24).toString("hex"), { mode: 0o600 })
  return readFileSync(file, "utf8").trim()
}
const token = readToken()

const built = existsSync(webRoot)
const Routes = built
  ? Layer.mergeAll(apiRoutes(token), HttpStaticServer.layer({ root: webRoot, spa: true }))
  : apiRoutes(token)

const Banner = Layer.effectDiscard(
  Effect.sync(() => {
    console.log(`\n  Otevři: http://127.0.0.1:${port}/api/login?token=${token}`)
    console.log(`  Vite dev: http://127.0.0.1:5173/api/login?token=${token}\n`)
  })
)

const Services = ChatLive.pipe(Layer.provide(Layer.mergeAll(StoreLive(dataDir), ProvidersLive)))

const Server = Layer.mergeAll(
  HttpRouter.serve(Routes, { middleware: guard(token), disableLogger: true, disableListenLog: true }),
  Banner
).pipe(
  Layer.provide(Services),
  // Loopback only: this server can run AI agents on this machine.
  // Short shutdown timeout: open event streams must not keep answers running after Ctrl+C.
  Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1", gracefulShutdownTimeout: "500 millis" })),
  Layer.provide(NodeServices.layer)
)

NodeRuntime.runMain(Layer.launch(Server))
