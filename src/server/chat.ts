import { randomUUID } from "node:crypto"
import { statSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, resolve } from "node:path"
import { Cause, Context, Data, Effect, Exit, FiberMap, Layer, PubSub, Semaphore, Stream } from "effect"
import {
  type Approval,
  type Attachment,
  type CommandInfo,
  type FolderListing,
  type HistorySession,
  type IssueList,
  type IssueRef,
  type Project,
  type Decision,
  type Message,
  type ProviderId,
  type ProviderInfo,
  type ServerEvent,
  type SessionRef,
  type Settings,
  type Thread,
  type Usage,
  type UpdateThreadBody
} from "../shared/schema.ts"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "../shared/limits.ts"
import { attachmentFiles } from "./attachments.ts"
import { listFolders, listIssues } from "./folders.ts"
import { listHistory, readTranscript } from "./history.ts"
import { previewPdf } from "./preview.ts"
import { buildPrompt, titleFrom, withIssues } from "./prompt.ts"
import { Providers } from "./providers/index.ts"
import type { ApprovalRequest, ProviderEvent, StoredFile, TurnRequest } from "./providers/types.ts"
import { Store } from "./store.ts"
import { answerBuilder, type PartChange } from "./turn.ts"

export class ChatError extends Data.TaggedError("ChatError")<{
  readonly status: 400 | 404 | 409
  readonly message: string
}> {}

type ChatEffect<A = void> = Effect.Effect<A, ChatError>

export class Chat extends Context.Service<Chat, {
  readonly events: Stream.Stream<ServerEvent>
  readonly createThread: (projectId: string, provider: ProviderId, model: string) => ChatEffect<Thread>
  readonly history: () => ChatEffect<ReadonlyArray<HistorySession>>
  readonly openHistory: (sessionId: string) => ChatEffect<Thread>
  readonly createProject: (path: string) => ChatEffect<Project>
  readonly removeProject: (id: string) => ChatEffect
  readonly folders: (path: string, hidden: boolean) => ChatEffect<FolderListing>
  readonly issues: (cwd: string) => ChatEffect<IssueList>
  readonly preview: (id: string, attachmentId: string) => ChatEffect<string>
  readonly updateThread: (id: string, patch: UpdateThreadBody) => ChatEffect
  readonly deleteThread: (id: string) => ChatEffect
  readonly send: (
    id: string,
    text: string,
    attachments: ReadonlyArray<string>,
    issues: ReadonlyArray<IssueRef>
  ) => ChatEffect
  readonly upload: (id: string, name: string, data: string) => ChatEffect<Attachment>
  readonly attachment: (id: string, attachmentId: string) => ChatEffect<StoredFile>
  readonly commands: (provider: ProviderId, cwd: string) => ChatEffect<ReadonlyArray<CommandInfo>>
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

    const files = attachmentFiles(store.dataDir)
    const commandCache = new Map<string, { at: number; list: Promise<ReadonlyArray<CommandInfo>> }>()
    const requireFile = (threadId: string, id: string): ChatEffect<StoredFile> =>
      Effect.suspend(() => {
        const file = files.find(threadId, id)
        return file
          ? Effect.succeed(file)
          : Effect.fail(new ChatError({ status: 404, message: "Příloha neexistuje" }))
      })

    const emit = (event: ServerEvent) => void PubSub.publishUnsafe(hub, event)
    const publish = (event: ServerEvent) => Effect.sync(() => emit(event))
    // Removing the fiber interrupts it, which stops the CLI.
    const stop = (id: string) => FiberMap.remove(running, id)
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

    const supportsEffort = (provider: ProviderId, model: string, effort: string) =>
      providers[provider].info.models.some((m) => m.id === model && m.efforts.includes(effort))

    const addProject = (path: string) =>
      Effect.gen(function*() {
        const existing = store.projects().find((p) => p.path === path)
        if (existing) return existing
        const project: Project = { id: randomUUID(), path, createdAt: Date.now() }
        store.putProjects([...store.projects(), project])
        yield* publish({ type: "projects", projects: store.projects() })
        return project
      })

    const linked = (sessionId: string) =>
      store.threads().find((t) => t.session?.provider === "claude" && t.session.id === sessionId)

    const claudeSessions = Effect.tryPromise({
      try: () => listHistory(),
      catch: (error) => new ChatError({ status: 409, message: `Historii Claude se nepodařilo načíst: ${String(error)}` })
    })

    const removeThread = (id: string) =>
      Effect.gen(function*() {
        yield* stop(id)
        // Claude keeps its transcript; without this a deleted thread would come back in History.
        const session = store.thread(id)?.session
        if (session?.provider === "claude") store.hide(session.id)
        remembered.delete(id)
        store.deleteThread(id)
        files.removeThread(id)
        yield* publish({ type: "deleted", threadId: id })
      })

    const updateMessage = (threadId: string, messageId: string, patch: Partial<Message>) => {
      const thread = store.thread(threadId)
      if (!thread) return
      store.putThread({
        ...thread,
        messages: thread.messages.map((m) => m.id === messageId ? { ...m, ...patch } : m)
      })
    }

    const runTurn = (
      thread: Thread,
      reply: Message,
      prompt: string,
      attached: ReadonlyArray<StoredFile>,
      resume: string | undefined
    ) => {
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
            // This thread represents the session, so History must not list it again.
            if (thread.provider === "claude") store.hide(event.id)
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
          effort: thread.effort,
          prompt,
          files: attached,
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

    const send = (
      id: string,
      text: string,
      attachmentIds: ReadonlyArray<string>,
      issues: ReadonlyArray<IssueRef>
    ) =>
      Effect.gen(function*() {
        const thread = yield* requireThread(id)
        if (text.trim() === "" && attachmentIds.length === 0) {
          return yield* new ChatError({ status: 400, message: "Prázdná zpráva" })
        }
        if (attachmentIds.length > MAX_ATTACHMENTS) {
          return yield* new ChatError({ status: 400, message: `Nejvýš ${MAX_ATTACHMENTS} příloh` })
        }
        const attached = yield* Effect.forEach(attachmentIds, (fileId) => requireFile(thread.id, fileId))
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
        const asked = withIssues(text, issues)
        const prompt = resume
          ? asked
          : buildPrompt(thread.messages, asked, (a) => files.find(id, a.id)?.path ?? a.name)
        const now = Date.now()
        const question: Message = {
          id: randomUUID(),
          role: "user",
          text,
          createdAt: now,
          status: "done",
          ...(attached.length > 0
            ? { attachments: attached.map(({ path: _path, ...attachment }) => attachment) }
            : {}),
          ...(issues.length > 0 ? { issues } : {})
        }
        const reply: Message = {
          id: randomUUID(),
          role: "assistant",
          text: "",
          parts: [],
          createdAt: now,
          status: "streaming",
          provider: thread.provider,
          model: thread.model,
          ...(thread.effort ? { effort: thread.effort } : {})
        }
        const next: Thread = {
          ...thread,
          title: thread.messages.length === 0 ? titleFrom(text || (attached[0]?.name ?? "")) : thread.title,
          updatedAt: now,
          messages: [...thread.messages, question, reply]
        }
        yield* putThread(next)
        yield* publish({ type: "activity", threadId: id, activity: "waiting" })
        yield* store.save
        // startImmediately: the exit handler is installed before anyone can interrupt.
        yield* FiberMap.run(running, id, runTurn(next, reply, prompt, attached, resume), { startImmediately: true })
      })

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
              projects: store.projects(),
              approvals: Object.fromEntries(store.threads().map((t) => [t.id, approvalsFor(t.id)]))
            })
          ).pipe(Stream.concat(Stream.fromSubscription(subscription))))
      ),

      createThread: (projectId, provider, model) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireModel(provider, model)
            const project = store.projects().find((p) => p.id === projectId)
            if (!project) return yield* new ChatError({ status: 404, message: "Projekt neexistuje" })
            const now = Date.now()
            const settings = store.settings()
            const thread: Thread = {
              id: randomUUID(),
              title: "Nový thread",
              status: "open",
              provider,
              model,
              ...(settings.defaultEffort && supportsEffort(provider, model, settings.defaultEffort)
                ? { effort: settings.defaultEffort }
                : {}),
              cwd: project.path,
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
            const modelChanged = provider !== before.provider || model !== before.model
            const wanted = patch.effort ?? before.effort ?? ""
            const effortOk = wanted !== "" && supportsEffort(provider, model, wanted)
            // A new model may not know the old effort; asking for an unknown one is an error.
            if (patch.effort && !effortOk) {
              return yield* new ChatError({ status: 400, message: `Model ${model} neumí úroveň ${patch.effort}` })
            }
            const effort = effortOk ? wanted : undefined
            if (modelChanged) yield* requireModel(provider, model)
            const settingsChanged = modelChanged || mode !== before.mode || effort !== before.effort
            if (settingsChanged && (yield* FiberMap.has(running, id))) {
              return yield* new ChatError({ status: 409, message: "Během odpovědi to nelze měnit" })
            }
            if (patch.status === "closed") yield* stop(id)
            if (mode !== before.mode) remembered.delete(id)
            const thread = yield* requireThread(id)
            // A reopened thread has to appear under its folder again.
            if (patch.status === "open" && thread.status === "closed") yield* addProject(thread.cwd)
            const { effort: _effort, ...rest } = thread
            yield* putThread({
              ...rest,
              ...(effort ? { effort } : {}),
              provider,
              model,
              mode,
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
            yield* removeThread(id)
            yield* store.save
          })
        ),

      send: (id, text, attachments, issues) => lock.withPermit(send(id, text, attachments, issues)),

      history: () =>
        Effect.map(claudeSessions, (sessions) =>
          sessions.filter((h) => !store.isHidden(h.sessionId) && !linked(h.sessionId))),

      openHistory: (sessionId) =>
        lock.withPermit(
          Effect.gen(function*() {
            const existing = linked(sessionId)
            if (existing) return existing
            const found = (yield* claudeSessions).find((h) => h.sessionId === sessionId)
            if (!found) return yield* new ChatError({ status: 404, message: "Konverzace neexistuje" })
            const messages = yield* Effect.tryPromise({
              try: () => readTranscript(found),
              catch: (error) => new ChatError({ status: 409, message: `Konverzaci nejde načíst: ${String(error)}` })
            })
            const thread: Thread = {
              id: randomUUID(),
              title: found.title,
              status: "closed",
              provider: "claude",
              model: "default",
              cwd: found.cwd,
              mode: store.settings().defaultMode === "full" ? "ask" : store.settings().defaultMode,
              createdAt: found.createdAt,
              updatedAt: found.updatedAt,
              messages,
              // Reopening continues the very same Claude session.
              session: { provider: "claude", id: sessionId, cwd: found.cwd }
            }
            yield* putThread(thread)
            yield* store.save
            return thread
          })
        ),

      createProject: (path) =>
        lock.withPermit(
          Effect.gen(function*() {
            const project = yield* addProject(yield* directory(path))
            yield* store.save
            return project
          })
        ),

      removeProject: (id) =>
        lock.withPermit(
          Effect.gen(function*() {
            const project = store.projects().find((p) => p.id === id)
            if (!project) return yield* new ChatError({ status: 404, message: "Projekt neexistuje" })
            // Nothing is deleted: its threads are settled and stay in History.
            for (const thread of store.threads().filter((t) => t.cwd === project.path && t.status === "open")) {
              yield* stop(thread.id)
              const current = yield* requireThread(thread.id)
              yield* putThread({ ...current, status: "closed", updatedAt: Date.now() })
            }
            store.putProjects(store.projects().filter((p) => p.id !== id))
            yield* publish({ type: "projects", projects: store.projects() })
            yield* store.save
          })
        ),

      folders: (path, hidden) =>
        Effect.gen(function*() {
          const folder = yield* directory(path || homedir())
          return yield* Effect.try({
            try: () => listFolders(folder, hidden),
            catch: () => new ChatError({ status: 400, message: `Složku nejde přečíst: ${folder}` })
          })
        }),

      issues: (cwd) => Effect.flatMap(directory(cwd), (folder) => Effect.promise(() => listIssues(folder))),

      preview: (id, attachmentId) =>
        Effect.gen(function*() {
          yield* requireThread(id)
          const file = yield* requireFile(id, attachmentId)
          return yield* Effect.tryPromise({
            try: () => previewPdf(file),
            catch: (error) => new ChatError({ status: 409, message: `Náhled nejde vytvořit: ${String(error)}` })
          })
        }),

      upload: (id, name, data) =>
        Effect.gen(function*() {
          yield* requireThread(id)
          const bytes = Buffer.from(data, "base64")
          if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) {
            return yield* new ChatError({ status: 400, message: `Soubor ${name} je prázdný nebo větší než 20 MB` })
          }
          return files.save(id, name, bytes)
        }),

      attachment: (id, attachmentId) => Effect.andThen(requireThread(id), requireFile(id, attachmentId)),

      // Listing starts a CLI process, so the result is reused for a minute.
      commands: (provider, cwd) =>
        Effect.gen(function*() {
          const folder = yield* directory(cwd)
          const key = `${provider}\n${folder}`
          let cached = commandCache.get(key)
          if (!cached || Date.now() - cached.at > 60_000) {
            cached = { at: Date.now(), list: providers[provider].commands(folder) }
            commandCache.set(key, cached)
          }
          const list = cached.list
          return yield* Effect.tryPromise({
            try: () => list,
            catch: (error) => {
              commandCache.delete(key)
              return new ChatError({ status: 409, message: `Příkazy se nepodařilo načíst: ${String(error)}` })
            }
          })
        }),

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
            store.putSettings(settings)
            yield* publish({ type: "settings", settings })
            yield* store.save
          })
        )
    }
  })
)
