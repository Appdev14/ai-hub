import { Context, Effect, FileSystem, Layer, Option, Path, Schema, Semaphore } from "effect"
import { AppData, DATA_VERSION, type Project, Settings, type Thread } from "../shared/schema.ts"

export const defaultSettings: Settings = {
  defaultProvider: "claude",
  defaultModel: "default",
  defaultMode: "ask",
  systemPrompt: "",
  sendKey: "enter",
  theme: "system"
}

/** The chat-only first version stored this as its whole system prompt. */
const OLD_SYSTEM_PROMPT = "You are a helpful assistant in a chat application. Answer in the user's language."

/**
 * Settings out of a file in an older shape. Threads and folders of that shape are
 * not carried over (the project model changed), but the user's preferences are.
 */
export const salvageSettings = (raw: string): Settings => {
  try {
    const parsed: unknown = JSON.parse(raw)
    const old = typeof parsed === "object" && parsed !== null && "settings" in parsed ? parsed.settings : undefined
    if (typeof old !== "object" || old === null) return defaultSettings
    const merged = { ...defaultSettings, ...old }
    const settings = Option.getOrUndefined(Schema.decodeUnknownOption(Settings)(merged))
    if (!settings) return defaultSettings
    return settings.systemPrompt === OLD_SYSTEM_PROMPT ? { ...settings, systemPrompt: "" } : settings
  } catch {
    return defaultSettings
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
  readonly projects: () => ReadonlyArray<Project>
  readonly putProjects: (projects: ReadonlyArray<Project>) => void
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

      let initial: AppData = { version: DATA_VERSION, threads: [], projects: [], settings: defaultSettings }
      if (yield* fs.exists(file)) {
        const content = yield* fs.readFileString(file)
        initial = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(AppData))(content).pipe(
          // Keep the file we cannot read around instead of overwriting the user's data.
          Effect.catch((error) =>
            Effect.gen(function*() {
              const backup = `${file}.${Date.now()}.bak`
              yield* fs.rename(file, backup)
              yield* Effect.logWarning(`Data v jiném tvaru, odložena do ${backup}: ${error.message}`)
              return { ...initial, settings: salvageSettings(content) }
            })
          )
        )
      }

      // A thread nobody wrote to is a leftover draft.
      const threads = new Map(
        initial.threads.filter((t) => t.messages.length > 0).map((t) => [t.id, recover(t)])
      )
      let settings = initial.settings
      let projects: ReadonlyArray<Project> = initial.projects
      const lock = Semaphore.makeUnsafe(1)

      const save = lock.withPermit(
        Effect.suspend(() => {
          const data: AppData = { version: DATA_VERSION, threads: [...threads.values()], settings, projects }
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
        projects: () => projects,
        putProjects: (next) => {
          projects = next
        },
        putSettings: (next) => {
          settings = next
        },
        save
      }
    })
  )
