import { Effect, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { ProviderError, type ProviderEvent } from "./types.ts"

export type JsonRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const num = (value: unknown): number => (typeof value === "number" ? value : 0)

export const parseJsonLine = (line: string): JsonRecord | undefined => {
  try {
    const value: unknown = JSON.parse(line)
    return isRecord(value) ? value : undefined
  } catch {
    return undefined
  }
}

const STDERR_TAIL = 2000

const fail = (message: string) => new ProviderError({ message })

/**
 * Spawns a CLI, feeds the prompt on stdin and maps each stdout line to events.
 * The process lives exactly as long as the stream: interrupting the consumer
 * kills the whole process group.
 */
export const runCli = (options: {
  readonly command: string
  readonly args: ReadonlyArray<string>
  readonly cwd: string
  readonly stdin: string
  readonly env?: Record<string, string | undefined>
  readonly parse: (line: string) => ReadonlyArray<ProviderEvent>
}): Stream.Stream<ProviderEvent, ProviderError, ChildProcessSpawner.ChildProcessSpawner> => {
  return Stream.unwrap(
    Effect.gen(function*() {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const handle = yield* spawner.spawn(
        ChildProcess.make(options.command, options.args, {
          cwd: options.cwd,
          stdin: Stream.encodeText(Stream.make(options.stdin)),
          env: options.env ?? {},
          extendEnv: true,
          killSignal: "SIGTERM",
          forceKillAfter: "1500 millis"
        })
      )

      // stderr must be drained or a chatty CLI blocks on a full pipe.
      let stderr = ""
      yield* handle.stderr.pipe(
        Stream.decodeText(),
        Stream.runForEach((chunk) =>
          Effect.sync(() => {
            stderr = (stderr + chunk).slice(-STDERR_TAIL)
          })
        ),
        Effect.ignore,
        Effect.forkScoped
      )

      const checkExit = Stream.unwrap(
        Effect.map(handle.exitCode, (code) =>
          code === 0
            ? Stream.empty
            : Stream.fail(fail(`${options.command} skončil s kódem ${code}. ${stderr.trim()}`)))
      )

      return handle.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.map(options.parse),
        Stream.flattenIterable,
        Stream.concat(checkExit)
      )
    })
  ).pipe(
    Stream.catchTag("PlatformError", (error) => Stream.fail(fail(error.message)))
  )
}
