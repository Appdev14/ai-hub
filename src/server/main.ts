import { existsSync } from "node:fs"
import { createServer } from "node:http"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { NodeHttpServer, NodeRuntime, NodeServices } from "@effect/platform-node"
import { Layer } from "effect"
import { HttpRouter, HttpStaticServer } from "effect/http"
import { ChatLive } from "./chat.ts"
import { ApiRoutes, guard } from "./http.ts"
import { ProvidersLive } from "./providers/index.ts"
import { StoreLive } from "./store.ts"

const port = Number(process.env.PORT ?? 4317)
const dataDir = process.env.AI_HUB_DATA ?? join(homedir(), ".local", "share", "ai-hub")
const webRoot = fileURLToPath(new URL("../../dist/web", import.meta.url))

const Routes = existsSync(webRoot)
  ? Layer.mergeAll(ApiRoutes, HttpStaticServer.layer({ root: webRoot, spa: true }))
  : ApiRoutes

const Services = ChatLive.pipe(Layer.provide(Layer.mergeAll(StoreLive(dataDir), ProvidersLive)))

const Server = HttpRouter.serve(Routes, { middleware: guard, disableLogger: true }).pipe(
  Layer.provide(Services),
  // Loopback only: this server can run AI agents on this machine.
  // Short shutdown timeout: open event streams must not keep answers running after Ctrl+C.
  Layer.provide(NodeHttpServer.layer(createServer, { port, host: "127.0.0.1", gracefulShutdownTimeout: "500 millis" })),
  Layer.provide(NodeServices.layer)
)

NodeRuntime.runMain(Layer.launch(Server))
