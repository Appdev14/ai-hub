import { Context, Effect, Layer } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import type { ProviderId } from "../../shared/schema.ts"
import { claudeProvider } from "./claude.ts"
import { codexProvider } from "./codex.ts"
import { demoProvider } from "./demo.ts"
import type { Provider } from "./types.ts"

export class Providers extends Context.Service<Providers, Readonly<Record<ProviderId, Provider>>>()(
  "ai-hub/Providers"
) {}

const isInstalled = (command: string) =>
  Effect.gen(function*() {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const code = yield* spawner.exitCode(
      ChildProcess.make(command, ["--version"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" })
    )
    return code === 0
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed(() => false)
  )

export const ProvidersLive = Layer.effect(
  Providers,
  Effect.gen(function*() {
    const [claude, codex] = yield* Effect.all([isInstalled("claude"), isInstalled("codex")], {
      concurrency: 2
    })
    return { claude: claudeProvider(claude), codex: codexProvider(codex), demo: demoProvider }
  })
)
