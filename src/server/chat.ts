import { randomUUID } from "node:crypto"
import { statSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, resolve } from "node:path"
import { Cause, Context, Data, Effect, Exit, FiberMap, Layer, PubSub, Semaphore, Stream } from "effect"
import type {
  Approval,
  Decision,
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
import type { ApprovalRequest, ProviderEvent, TurnRequest } from "./providers/types.ts"
import { Store } from "./store.ts"
import { answerBuilder, type PartChange } from "./turn.ts"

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
  readonly decide: (threadId: string, approvalId: string, decision: Decision) => ChatEffect
  readonly updateSettings: (settings: Settings) => ChatEffect
}>()("ai-hub/Chat") {}

interface Waiting {
  readonly threadId: string
  readonly approval: Approval
  readonly rememberKey: string | undefined
  readonly resolve: (decision: Decision) => void
}

/** Expands `~` and requires an existing directory. */
const directory = (input: string): ChatEffect<string> =>
  Effect.suspend(() => {
    const expanded = input.trim().replace(/^~(?=$|\/)/, homedir())
    try {
      if (isAbsolute(expanded) && statSync(expanded).isDirectory()) return Effect.succeed(resolve(expanded))
    } catch {
      // Reported below.
    }
    return Effect.fail(new ChatError({ status: 400, message: `Složka neexistuje: ${input}` }))
  })

export const ChatLive = Layer.effect(
  Chat,
  Effect.gen(function*() {
    const store = yield* Store
    const providers = yield* Providers
    const hub = yield* PubSub.unbounded<ServerEvent>()
    const running = yield* FiberMap.make<string>()
    // Serialises commands so "is it running?" and "start it" cannot interleave.
    const lock = Semaphore.makeUnsafe(1)
    const waiting = new Map<string, Waiting>()
    /** "Allow for this chat" choices; kept in memory only. */
    const remembered = new Map<string, Set<string>>()

    const emit = (event: ServerEvent) => void PubSub.publishUnsafe(hub, event)
    const publish = (event: ServerEvent) => Effect.sync(() => emit(event))
    const providerInfos = (): ReadonlyArray<ProviderInfo> => Object.values(providers).map((p) => p.info)

    const approvalsFor = (threadId: string) =>
      [...waiting.values()].filter((w) => w.threadId === threadId).map((w) => w.approval)
    const publishApprovals = (threadId: string) =>
      emit({ type: "approvals", threadId, approvals: approvalsFor(threadId) })

    const ask = (threadId: string, signal: AbortSignal) => (request: ApprovalRequest): Promise<Decision> => {
      const { rememberKey, ...shown } = request
      if (signal.aborted) return Promise.resolve({ behavior: "deny" })
      if (rememberKey && remembered.get(threadId)?.has(rememberKey)) {
        return Promise.resolve({ behavior: "allow" })
      }
      const id = randomUUID()
      return new Promise((done) => {
        const finish = (decision: Decision) => {
          signal.removeEventListener("abort", onAbort)
          waiting.delete(id)
          publishApprovals(threadId)
          done(decision)
        }
        const onAbort = () => finish({ behavior: "deny" })
        signal.addEventListener("abort", onAbort, { once: true })
        waiting.set(id, { threadId, approval: { id, ...shown }, rememberKey, resolve: finish })
        publishApprovals(threadId)
      })
    }

    const putThread = (thread: Thread) =>
      Effect.sync(() => {
        store.putThread(thread)
        emit({ type: "thread", thread })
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

    const runTurn = (thread: Thread, reply: Message, prompt: string, resume: string | undefined) => {
      const answer = answerBuilder()
      let sessionId = resume
      let usage: Usage | undefined
      let error: string | undefined
      let completed = false
      let aborted = false

      const changed = (change: PartChange) => {
        updateMessage(thread.id, reply.id, answer.snapshot())
        emit({ ...change, threadId: thread.id, messageId: reply.id })
      }

      const onEvent = (event: ProviderEvent) => {
        switch (event.type) {
          case "session":
            sessionId = event.id
            break
          case "activity":
            emit({ type: "activity", threadId: thread.id, activity: event.activity })
            break
          case "delta":
            emit({ type: "activity", threadId: thread.id, activity: "writing" })
            changed(answer.delta(event.block, event.text))
            break
          case "tool":
            // A refusal caused by the interrupt itself is not the user saying no.
            changed(answer.tool(
              aborted && event.tool.status === "denied" ? { ...event.tool, status: "interrupted" } : event.tool
            ))
            break
          case "usage": {
            usage = event.usage
            updateMessage(thread.id, reply.id, { usage })
            const current = store.thread(thread.id)
            if (current) emit({ type: "thread", thread: current })
            break
          }
          case "error":
            error = event.message
            break
          case "completed":
            completed = true
            break
        }
      }

      // Interrupting the fiber aborts the provider and waits until the CLI is gone.
      const provider = Effect.callback<void, Error>((done) => {
        const controller = new AbortController()
        // Registered first, so it runs before pending approvals are auto-denied.
        controller.signal.addEventListener("abort", () => {
          aborted = true
        })
        const request: TurnRequest = {
          model: thread.model,
          prompt,
          instructions: store.settings().systemPrompt,
          resume,
          cwd: thread.cwd,
          mode: thread.mode,
          signal: controller.signal,
          emit: onEvent,
          ask: ask(thread.id, controller.signal)
        }
        const finished = providers[thread.provider].run(request)
        finished.then(
          () => done(Effect.void),
          (cause: unknown) => done(Effect.fail(cause instanceof Error ? cause : new Error(String(cause))))
        )
        return Effect.promise(() => {
          controller.abort()
          return finished.catch(() => {})
        })
      })

      const finish = (exit: Exit.Exit<void, Error>) =>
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

          answer.close()
          updateMessage(thread.id, reply.id, {
            ...answer.snapshot(),
            status,
            durationMs: Date.now() - reply.createdAt,
            ...(usage ? { usage } : {}),
            ...(error && !interrupted ? { error } : {})
          })
          // An interrupted CLI session keeps what the agent did, so resume it too.
          // After an error, start fresh and replay the history we hold.
          const { session: _old, ...rest } = store.thread(thread.id) ?? current
          const session: SessionRef | undefined = status !== "error" && sessionId
            ? { provider: thread.provider, id: sessionId, cwd: thread.cwd }
            : undefined
          return putThread({ ...rest, updatedAt: Date.now(), ...(session ? { session } : {}) }).pipe(
            Effect.andThen(store.save)
          )
        })

      return provider.pipe(Effect.onExit(finish), Effect.ignore)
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
        yield* directory(thread.cwd)

        const session = thread.session
        const resume = session?.provider === thread.provider && session.cwd === thread.cwd ? session.id : undefined
        const prompt = resume ? text : buildPrompt(thread.messages, text)
        const now = Date.now()
        const question: Message = { id: randomUUID(), role: "user", text, createdAt: now, status: "done" }
        const reply: Message = {
          id: randomUUID(),
          role: "assistant",
          text: "",
          parts: [],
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

    // Removing the fiber interrupts it, which stops the CLI.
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
              providers: providerInfos(),
              approvals: Object.fromEntries(store.threads().map((t) => [t.id, approvalsFor(t.id)]))
            })
          ).pipe(Stream.concat(Stream.fromSubscription(subscription))))
      ),

      createThread: (provider, model) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireModel(provider, model)
            const now = Date.now()
            const settings = store.settings()
            const thread: Thread = {
              id: randomUUID(),
              title: "Nový chat",
              status: "open",
              provider,
              model,
              cwd: settings.defaultCwd,
              mode: settings.defaultMode,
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
            const mode = patch.mode ?? before.mode
            const cwd = patch.cwd === undefined ? before.cwd : yield* directory(patch.cwd)
            const modelChanged = provider !== before.provider || model !== before.model
            if (modelChanged) yield* requireModel(provider, model)
            if ((modelChanged || mode !== before.mode || cwd !== before.cwd) && (yield* FiberMap.has(running, id))) {
              return yield* new ChatError({ status: 409, message: "Během odpovědi to nelze měnit" })
            }
            if (patch.status === "closed") yield* stop(id)
            if (mode !== before.mode) remembered.delete(id)
            const thread = yield* requireThread(id)
            yield* putThread({
              ...thread,
              provider,
              model,
              mode,
              cwd,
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
            remembered.delete(id)
            store.deleteThread(id)
            yield* publish({ type: "deleted", threadId: id })
            yield* store.save
          })
        ),

      send: (id, text) => lock.withPermit(send(id, text)),

      interrupt: (id) => lock.withPermit(Effect.andThen(requireThread(id), stop(id))),

      // No lock: a decision must get through while another command waits on the CLI.
      decide: (threadId, approvalId, decision) =>
        Effect.suspend(() => {
          const entry = waiting.get(approvalId)
          if (!entry || entry.threadId !== threadId) {
            return Effect.fail(new ChatError({ status: 404, message: "Žádost už neplatí" }))
          }
          if (decision.behavior === "allow-always" && entry.rememberKey) {
            const keys = remembered.get(threadId) ?? new Set<string>()
            remembered.set(threadId, keys.add(entry.rememberKey))
          }
          entry.resolve(decision)
          return Effect.void
        }),

      updateSettings: (settings) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireModel(settings.defaultProvider, settings.defaultModel)
            const next = { ...settings, defaultCwd: yield* directory(settings.defaultCwd) }
            store.putSettings(next)
            yield* publish({ type: "settings", settings: next })
            yield* store.save
          })
        )
    }
  })
)
