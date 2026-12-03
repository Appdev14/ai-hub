import { randomUUID } from "node:crypto"
import { Cause, Context, Data, Effect, Exit, FiberMap, Layer, PubSub, Semaphore, Stream } from "effect"
import { ChildProcessSpawner } from "effect/process"
import type {
  Message,
  ProviderId,
  ProviderInfo,
  ServerEvent,
  SessionRef,
  Settings,
  Thread,
  Usage,
  UpdateThreadBody
} from "../shared/schema.ts"
import { buildPrompt, titleFrom } from "./prompt.ts"
import { Providers } from "./providers/index.ts"
import type { ProviderEvent } from "./providers/types.ts"
import { Store } from "./store.ts"

export class ChatError extends Data.TaggedError("ChatError")<{
  readonly status: 400 | 404 | 409
  readonly message: string
}> {}

type ChatEffect<A = void> = Effect.Effect<A, ChatError>

export class Chat extends Context.Service<Chat, {
  readonly events: Stream.Stream<ServerEvent>
  readonly createThread: (provider: ProviderId, model: string) => ChatEffect<Thread>
  readonly updateThread: (id: string, patch: UpdateThreadBody) => ChatEffect
  readonly deleteThread: (id: string) => ChatEffect
  readonly send: (id: string, text: string) => ChatEffect
  readonly interrupt: (id: string) => ChatEffect
  readonly updateSettings: (settings: Settings) => ChatEffect
}>()("ai-hub/Chat") {}

export const ChatLive = Layer.effect(
  Chat,
  Effect.gen(function*() {
    const store = yield* Store
    const providers = yield* Providers
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const hub = yield* PubSub.unbounded<ServerEvent>()
    const running = yield* FiberMap.make<string>()
    // Serialises commands so "is it running?" and "start it" cannot interleave.
    const lock = Semaphore.makeUnsafe(1)

    const publish = (event: ServerEvent) => Effect.asVoid(PubSub.publish(hub, event))
    const providerInfos = (): ReadonlyArray<ProviderInfo> => Object.values(providers).map((p) => p.info)

    const putThread = (thread: Thread) =>
      Effect.suspend(() => {
        store.putThread(thread)
        return publish({ type: "thread", thread })
      })

    const requireThread = (id: string): ChatEffect<Thread> =>
      Effect.suspend(() => {
        const thread = store.thread(id)
        return thread
          ? Effect.succeed(thread)
          : Effect.fail(new ChatError({ status: 404, message: "Thread neexistuje" }))
      })

    const requireModel = (provider: ProviderId, model: string): ChatEffect => {
      const info = providers[provider].info
      return info.models.some((m) => m.id === model)
        ? Effect.void
        : Effect.fail(new ChatError({ status: 400, message: `Neznámý model ${model} pro ${info.name}` }))
    }

    const updateMessage = (threadId: string, messageId: string, patch: Partial<Message>) => {
      const thread = store.thread(threadId)
      if (!thread) return
      store.putThread({
        ...thread,
        messages: thread.messages.map((m) => m.id === messageId ? { ...m, ...patch } : m)
      })
    }

    const runTurn = (thread: Thread, reply: Message, prompt: string, resume: SessionRef | undefined) => {
      const provider = providers[thread.provider]
      let text = ""
      let sessionId = resume?.id
      let usage: Usage | undefined
      let totals: Usage | undefined
      let error: string | undefined
      let completed = false

      const onEvent = (event: ProviderEvent) =>
        Effect.suspend(() => {
          switch (event.type) {
            case "session":
              sessionId = event.id
              return Effect.void
            case "activity":
              return publish({ type: "activity", threadId: thread.id, activity: event.activity })
            case "delta": {
              const offset = text.length
              text += event.text
              updateMessage(thread.id, reply.id, { text })
              return publish({ type: "activity", threadId: thread.id, activity: "writing" }).pipe(
                Effect.andThen(
                  publish({ type: "delta", threadId: thread.id, messageId: reply.id, offset, text: event.text })
                )
              )
            }
            case "usage": {
              usage = event.usage
              totals = event.totals
              updateMessage(thread.id, reply.id, { usage })
              const current = store.thread(thread.id)
              return current ? publish({ type: "thread", thread: current }) : Effect.void
            }
            case "error":
              error = event.message
              return Effect.void
            case "completed":
              completed = true
              return Effect.void
          }
        })

      const finish = (exit: Exit.Exit<void, unknown>) =>
        Effect.suspend(() => {
          const current = store.thread(thread.id)
          if (!current) return Effect.void
          const interrupted = Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
          if (Exit.isFailure(exit) && !interrupted) {
            const failure = Cause.squash(exit.cause)
            error ??= failure instanceof Error ? failure.message : String(failure)
          }
          if (!interrupted && !completed) error ??= "Odpověď skončila předčasně."
          const status = interrupted ? "interrupted" : error ? "error" : "done"

          updateMessage(thread.id, reply.id, {
            status,
            durationMs: Date.now() - reply.createdAt,
            ...(usage ? { usage } : {}),
            ...(error && !interrupted ? { error } : {})
          })
          // Only a cleanly finished session is safe to resume. Otherwise the
          // next turn starts fresh and replays the history we hold.
          const { session: _old, ...rest } = store.thread(thread.id) ?? current
          const kept = totals ?? resume?.totals
          const session: SessionRef | undefined = status === "done" && sessionId
            ? { provider: thread.provider, id: sessionId, ...(kept ? { totals: kept } : {}) }
            : undefined
          return putThread({ ...rest, updatedAt: Date.now(), ...(session ? { session } : {}) }).pipe(
            Effect.andThen(store.save)
          )
        })

      return provider
        .run({
          model: thread.model,
          prompt,
          systemPrompt: store.settings().systemPrompt,
          resume,
          workdir: store.workdir
        })
        .pipe(
          Stream.runForEach(onEvent),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.onExit(finish),
          Effect.ignore
        )
    }

    const send = (id: string, text: string) =>
      Effect.gen(function*() {
        const thread = yield* requireThread(id)
        if (text.trim() === "") return yield* new ChatError({ status: 400, message: "Prázdná zpráva" })
        if (thread.status === "closed") {
          return yield* new ChatError({ status: 409, message: "Thread je uzavřený" })
        }
        if (yield* FiberMap.has(running, id)) {
          return yield* new ChatError({ status: 409, message: "AI ještě odpovídá" })
        }
        if (!providers[thread.provider].info.available) {
          return yield* new ChatError({ status: 409, message: `CLI pro ${thread.provider} není dostupné` })
        }
        yield* requireModel(thread.provider, thread.model)

        const resume = thread.session?.provider === thread.provider ? thread.session : undefined
        const prompt = resume ? text : buildPrompt(thread.messages, text)
        const now = Date.now()
        const question: Message = { id: randomUUID(), role: "user", text, createdAt: now, status: "done" }
        const reply: Message = {
          id: randomUUID(),
          role: "assistant",
          text: "",
          createdAt: now,
          status: "streaming",
          provider: thread.provider,
          model: thread.model
        }
        const next: Thread = {
          ...thread,
          title: thread.messages.length === 0 ? titleFrom(text) : thread.title,
          updatedAt: now,
          messages: [...thread.messages, question, reply]
        }
        yield* putThread(next)
        yield* publish({ type: "activity", threadId: id, activity: "waiting" })
        yield* store.save
        // startImmediately: the exit handler is installed before anyone can interrupt.
        yield* FiberMap.run(running, id, runTurn(next, reply, prompt, resume), { startImmediately: true })
      })

    // Removing the fiber interrupts it, which closes the stream and kills the CLI.
    const stop = (id: string) => FiberMap.remove(running, id)

    return {
      // Subscribe before reading the snapshot so nothing falls between the two.
      events: Stream.unwrap(
        Effect.map(PubSub.subscribe(hub), (subscription) =>
          Stream.suspend(() =>
            Stream.make<[ServerEvent]>({
              type: "snapshot",
              threads: store.threads(),
              settings: store.settings(),
              providers: providerInfos()
            })
          ).pipe(Stream.concat(Stream.fromSubscription(subscription))))
      ),

      createThread: (provider, model) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireModel(provider, model)
            const now = Date.now()
            const thread: Thread = {
              id: randomUUID(),
              title: "Nový chat",
              status: "open",
              provider,
              model,
              createdAt: now,
              updatedAt: now,
              messages: []
            }
            yield* putThread(thread)
            yield* store.save
            return thread
          })
        ),

      updateThread: (id, patch) =>
        lock.withPermit(
          Effect.gen(function*() {
            const before = yield* requireThread(id)
            const provider = patch.provider ?? before.provider
            const model = patch.model ?? before.model
            const modelChanged = provider !== before.provider || model !== before.model
            if (modelChanged) {
              yield* requireModel(provider, model)
              if (yield* FiberMap.has(running, id)) {
                return yield* new ChatError({ status: 409, message: "Model nelze měnit během odpovědi" })
              }
            }
            if (patch.status === "closed") yield* stop(id)
            const thread = yield* requireThread(id)
            yield* putThread({
              ...thread,
              provider,
              model,
              status: patch.status ?? thread.status,
              updatedAt: Date.now()
            })
            yield* store.save
          })
        ),

      deleteThread: (id) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireThread(id)
            yield* stop(id)
            store.deleteThread(id)
            yield* publish({ type: "deleted", threadId: id })
            yield* store.save
          })
        ),

      send: (id, text) => lock.withPermit(send(id, text)),

      interrupt: (id) => lock.withPermit(Effect.andThen(requireThread(id), stop(id))),

      updateSettings: (settings) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireModel(settings.defaultProvider, settings.defaultModel)
            store.putSettings(settings)
            yield* publish({ type: "settings", settings })
            yield* store.save
          })
        )
    }
  })
)
