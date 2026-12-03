import { homedir } from "node:os"
import { Context, Effect, FileSystem, Layer, Path, Schema, Semaphore } from "effect"
import { AppData, type Settings, type Thread } from "../shared/schema.ts"

export const defaultSettings: Settings = {
  defaultProvider: "claude",
  defaultModel: "default",
  defaultCwd: homedir(),
  defaultMode: "ask",
  systemPrompt: "",
  sendKey: "enter",
  theme: "system"
}

/** The chat-only first version stored this as its whole system prompt. */
const OLD_SYSTEM_PROMPT = "You are a helpful assistant in a chat application. Answer in the user's language."

export const migrate = (data: AppData): { threads: ReadonlyArray<Thread>; settings: Settings } => {
  const settings: Settings = { ...defaultSettings, ...data.settings }
  return {
    threads: data.threads.map((t) => ({ ...t, cwd: t.cwd ?? settings.defaultCwd, mode: t.mode ?? "ask" })),
    settings: settings.systemPrompt === OLD_SYSTEM_PROMPT ? { ...settings, systemPrompt: "" } : settings
  }
}

/** A message still "streaming" on load means the server died mid-answer. */
export const recover = (thread: Thread): Thread => {
  if (!thread.messages.some((m) => m.status === "streaming")) return thread
  const { session: _session, ...rest } = thread
  return {
    ...rest,
    messages: thread.messages.map((m) =>
      m.status === "streaming"
        ? {
          ...m,
          status: "interrupted",
          ...(m.parts
            ? {
              parts: m.parts.map((p) =>
                p.type === "tool" && p.status === "running" ? { ...p, status: "interrupted" as const } : p
              )
            }
            : {})
        }
        : m
    )
  }
}

export class Store extends Context.Service<Store, {
  readonly dataDir: string
  readonly threads: () => ReadonlyArray<Thread>
  readonly thread: (id: string) => Thread | undefined
  readonly putThread: (thread: Thread) => void
  readonly deleteThread: (id: string) => void
  readonly settings: () => Settings
  readonly putSettings: (settings: Settings) => void
  readonly save: Effect.Effect<void>
}>()("ai-hub/Store") {}

export const StoreLive = (dataDir: string) =>
  Layer.effect(
    Store,
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const file = path.join(dataDir, "data.json")
      yield* fs.makeDirectory(dataDir, { recursive: true, mode: 0o700 })

      let initial: AppData = { threads: [], settings: defaultSettings }
      if (yield* fs.exists(file)) {
        const content = yield* fs.readFileString(file)
        initial = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(AppData))(content).pipe(
          // Keep the unreadable file around instead of overwriting the user's history.
          Effect.catch((error) =>
            Effect.gen(function*() {
              const backup = `${file}.${Date.now()}.bak`
              yield* fs.rename(file, backup)
              yield* Effect.logWarning(`Nečitelná data, odložena do ${backup}: ${error.message}`)
              return initial
            })
          )
        )
      }

      const loaded = migrate(initial)
      const threads = new Map(loaded.threads.map((t) => [t.id, recover(t)]))
      let settings = loaded.settings
      const lock = Semaphore.makeUnsafe(1)

      const save = lock.withPermit(
        Effect.suspend(() => {
          const data: AppData = { threads: [...threads.values()], settings }
          const temp = `${file}.tmp`
          return fs.writeFileString(temp, JSON.stringify(data), { mode: 0o600 }).pipe(
            Effect.andThen(fs.rename(temp, file))
          )
        })
      ).pipe(
        Effect.catch((error) => Effect.logError(`Uložení selhalo: ${error.message}`))
      )

      return {
        dataDir,
        threads: () => [...threads.values()],
        thread: (id) => threads.get(id),
        putThread: (thread) => void threads.set(thread.id, thread),
        deleteThread: (id) => void threads.delete(id),
        settings: () => settings,
        putSettings: (next) => {
          settings = next
        },
        save
      }
    })
  )
