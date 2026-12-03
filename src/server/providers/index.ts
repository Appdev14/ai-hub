import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { Context, Effect, Layer } from "effect"
import type { ProviderId } from "../../shared/schema.ts"
import { claudeProvider, readClaudeModels } from "./claude.ts"
import { codexProvider, readCodexModels } from "./codex.ts"
import { demoProvider } from "./demo.ts"
import type { Provider } from "./types.ts"

export class Providers extends Context.Service<Providers, Readonly<Record<ProviderId, Provider>>>()(
  "ai-hub/Providers"
) {}

const exec = promisify(execFile)

const isInstalled = (command: string) =>
  Effect.tryPromise(() => exec(command, ["--version"], { timeout: 10_000 })).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false)
  )

export const ProvidersLive = Layer.effect(
  Providers,
  Effect.gen(function*() {
    const [claude, codex] = yield* Effect.all([isInstalled("claude"), isInstalled("codex")], {
      concurrency: 2
    })
    const [claudeModels, codexModels] = yield* Effect.all([
      Effect.promise(() => claude ? readClaudeModels() : Promise.resolve([])),
      Effect.promise(() => codex ? readCodexModels() : Promise.resolve([]))
    ], { concurrency: 2 })
    return {
      claude: claudeProvider(claude, claudeModels),
      codex: codexProvider(codex, codexModels),
      demo: demoProvider
    }
  })
)
