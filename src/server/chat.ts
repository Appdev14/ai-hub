import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { basename, isAbsolute, join, resolve } from "node:path"
import { Cause, Context, Data, Effect, Exit, FiberMap, Layer, PubSub, Semaphore, Stream } from "effect"
import {
  type Approval,
  type Attachment,
  type CommandInfo,
  type FolderListing,
  type IssueList,
  type IssueRef,
  type Project,
  type ProjectInfo,
  type Decision,
  type Message,
  type ProviderId,
  type ProviderInfo,
  type ServerEvent,
  type SessionRef,
  type Settings,
  type Thread,
  type Usage,
  type UpdateProjectBody,
  type UpdateThreadBody
} from "../shared/schema.ts"
import { isDraft, organize, resume as resumeThread, wake } from "../shared/threads.ts"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "../shared/limits.ts"
import { attachmentFiles } from "./attachments.ts"
import { listFolders, listIssues } from "./folders.ts"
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
  readonly createThread: (projectId: string | undefined, provider: ProviderId, model: string) => ChatEffect<Thread>
  readonly createProject: (path: string) => ChatEffect<Project>
  readonly updateProject: (id: string, patch: UpdateProjectBody) => ChatEffect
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

/** Folder name for a thread without a project: date, first words of the message, short id. */
const ensureDir = (path: string) => void mkdirSync(path, { recursive: true, mode: 0o700 })

export const workspaceName = (id: string, text: string, now: Date): string => {
  const words = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[a-z0-9]+/g) ?? []
  const slug = words.slice(0, 5).join("-").slice(0, 40)
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-")
  return [date, slug, id.slice(0, 8)].filter(Boolean).join("-")
}

const folderLabel = (path: string) => basename(path) || path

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

    /** A snoozed thread whose agent needs the user does not stay asleep. */
    const wakeEarly = (threadId: string) => {
      const thread = store.thread(threadId)
      if (!thread || thread.snoozedUntil === undefined) return
      const woken = wake(thread, Date.now())
      store.putThread(woken)
      emit({ type: "thread", thread: woken })
    }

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
        wakeEarly(threadId)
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

    const threadsDir = join(store.dataDir, "threads")

    const projectInfos = (): ReadonlyArray<ProjectInfo> =>
      store.projects().map((p) => ({ ...p, missing: !existsSync(p.path) }))
    /** What the clients were last told, so the timer only speaks up when a folder appears or vanishes. */
    let announced = ""
    const publishProjects = () => {
      const infos = projectInfos()
      announced = JSON.stringify(infos.map((p) => p.missing))
      emit({ type: "projects", projects: infos })
    }

    const requireProject = (id: string): ChatEffect<Project> =>
      Effect.suspend(() => {
        const project = store.projects().find((p) => p.id === id)
        return project
          ? Effect.succeed(project)
          : Effect.fail(new ChatError({ status: 404, message: "Projekt neexistuje" }))
      })

    const removeThread = (id: string) =>
      Effect.gen(function*() {
        yield* stop(id)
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
          const now = Date.now()
          const finished = { ...rest, updatedAt: now, returnedAt: now, ...(session ? { session } : {}) }
          return putThread(status === "error" ? wake(finished, now) : finished).pipe(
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
        let thread = yield* requireThread(id)
        if (text.trim() === "" && attachmentIds.length === 0) {
          return yield* new ChatError({ status: 400, message: "Prázdná zpráva" })
        }
        if (attachmentIds.length > MAX_ATTACHMENTS) {
          return yield* new ChatError({ status: 400, message: `Nejvýš ${MAX_ATTACHMENTS} příloh` })
        }
        const attached = yield* Effect.forEach(attachmentIds, (fileId) => requireFile(thread.id, fileId))
        if (yield* FiberMap.has(running, id)) {
          return yield* new ChatError({ status: 409, message: "AI ještě odpovídá" })
        }
        if (!providers[thread.provider].info.available) {
          return yield* new ChatError({ status: 409, message: `CLI pro ${thread.provider} není dostupné` })
        }
        yield* requireModel(thread.provider, thread.model)
        const project = thread.projectId ? store.projects().find((p) => p.id === thread.projectId) : undefined
        if (thread.projectId && !project) {
          return yield* new ChatError({ status: 409, message: "Projekt threadu už neexistuje" })
        }
        if (project && !existsSync(project.path)) {
          return yield* new ChatError({ status: 409, message: `Adresář nenalezen: ${project.path}` })
        }
        // A thread without a project gets its own folder with the first message.
        if (!thread.projectId && isDraft(thread)) {
          const own = join(threadsDir, workspaceName(thread.id, text || (attached[0]?.name ?? ""), new Date()))
          ensureDir(own)
          thread = { ...thread, cwd: own }
        }
        yield* directory(thread.cwd)

        const session = thread.session
        const resume = session?.provider === thread.provider && session.cwd === thread.cwd ? session.id : undefined
        const asked = withIssues(text, issues)
        // Even a resumed CLI session must receive inline slash commands in CLI syntax.
        const prompt = buildPrompt(resume ? [] : thread.messages, asked, (a) => files.find(id, a.id)?.path ?? a.name)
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
          ...resumeThread(thread, now),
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

    /** Wakes snoozes that ran out and tells clients when a project folder appears or vanishes. */
    const tick = Effect.gen(function*() {
      const now = Date.now()
      const due = store.threads().filter((t) => t.snoozedUntil !== undefined && t.snoozedUntil <= now)
      for (const thread of due) yield* putThread(wake(thread, now))
      if (due.length > 0) yield* store.save
      if (JSON.stringify(projectInfos().map((p) => p.missing)) !== announced) publishProjects()
    })
    // Right away (a snooze may have run out while the app was closed), then every few seconds.
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(tick, Effect.sleep("15 seconds"))))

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
              projects: projectInfos(),
              approvals: Object.fromEntries(store.threads().map((t) => [t.id, approvalsFor(t.id)]))
            })
          ).pipe(Stream.concat(Stream.fromSubscription(subscription))))
      ),

      createThread: (projectId, provider, model) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireModel(provider, model)
            const project = projectId ? yield* requireProject(projectId) : undefined
            // A thread nobody wrote to yet is only a draft, so the next "new thread" reuses it.
            const draft = store.threads().filter(isDraft).toSorted((a, b) => b.createdAt - a.createdAt)[0]
            const now = Date.now()
            const settings = store.settings()
            const thread: Thread = {
              id: draft?.id ?? randomUUID(),
              title: "Nový thread",
              provider,
              model,
              ...(settings.defaultEffort && supportsEffort(provider, model, settings.defaultEffort)
                ? { effort: settings.defaultEffort }
                : {}),
              ...(project ? { projectId: project.id } : {}),
              cwd: project?.path ?? threadsDir,
              mode: draft?.mode ?? settings.defaultMode,
              createdAt: draft?.createdAt ?? now,
              updatedAt: now,
              returnedAt: now,
              messages: []
            }
            if (!project) ensureDir(threadsDir)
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
            const title = patch.title?.trim()
            if (patch.title !== undefined && !title) {
              return yield* new ChatError({ status: 400, message: "Název nesmí být prázdný" })
            }
            if (mode !== before.mode) remembered.delete(id)
            const thread = yield* requireThread(id)
            const now = Date.now()

            // The project is chosen in the draft; once a message is sent it stays.
            let where: Pick<Thread, "cwd"> & { projectId?: string } = {
              cwd: thread.cwd,
              ...(thread.projectId ? { projectId: thread.projectId } : {})
            }
            if (patch.projectId !== undefined) {
              if (!isDraft(thread)) {
                return yield* new ChatError({ status: 409, message: "Projekt threadu se po první zprávě nemění" })
              }
              if (patch.projectId === "") {
                ensureDir(threadsDir)
                where = { cwd: threadsDir }
              } else {
                const project = yield* requireProject(patch.projectId)
                where = { cwd: project.path, projectId: project.id }
              }
            }

            const others = store.threads().filter((t) => t.id !== id && t.pinnedAt !== undefined)
            const organized = organize(thread, patch, now, others)
            const { effort: _effort, projectId: _project, ...rest } = organized
            yield* putThread({
              ...rest,
              ...where,
              ...(effort ? { effort } : {}),
              provider,
              model,
              mode,
              ...(title ? { title: title.slice(0, 200) } : {}),
              ...(settingsChanged ? { updatedAt: now } : {})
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

      createProject: (path) =>
        lock.withPermit(
          Effect.gen(function*() {
            const folder = yield* directory(path)
            if (store.projects().some((p) => p.path === folder)) {
              return yield* new ChatError({ status: 409, message: "Tenhle adresář už je projekt" })
            }
            const project: Project = { id: randomUUID(), name: folderLabel(folder), path: folder, createdAt: Date.now() }
            store.putProjects([...store.projects(), project])
            publishProjects()
            yield* store.save
            return project
          })
        ),

      updateProject: (id, patch) =>
        lock.withPermit(
          Effect.gen(function*() {
            const project = yield* requireProject(id)
            const now = Date.now()
            const name = patch.name?.trim()
            if (patch.name !== undefined && !name) {
              return yield* new ChatError({ status: 400, message: "Název nesmí být prázdný" })
            }
            let path = project.path
            if (patch.path !== undefined) {
              if (existsSync(project.path)) {
                return yield* new ChatError({ status: 409, message: "Adresář projektu se po založení nemění" })
              }
              path = yield* directory(patch.path)
              if (store.projects().some((p) => p.id !== id && p.path === path)) {
                return yield* new ChatError({ status: 409, message: "Tenhle adresář už je projekt" })
              }
            }
            const { pinnedAt: _pinned, archivedAt: _archived, ...rest } = project
            const pinnedAt = patch.pinned === undefined ? project.pinnedAt : patch.pinned ? (project.pinnedAt ?? now) : undefined
            const archivedAt = patch.archived === undefined
              ? project.archivedAt
              : patch.archived
              ? (project.archivedAt ?? now)
              : undefined
            const next: Project = {
              ...rest,
              name: name ?? project.name,
              path,
              ...(pinnedAt === undefined ? {} : { pinnedAt }),
              ...(archivedAt === undefined ? {} : { archivedAt })
            }
            store.putProjects(store.projects().map((p) => p.id === id ? next : p))
            // The new folder holds all the project's threads from now on.
            if (path !== project.path) {
              for (const thread of store.threads().filter((t) => t.projectId === id)) {
                yield* putThread({ ...thread, cwd: path })
              }
            }
            publishProjects()
            yield* store.save
          })
        ),

      removeProject: (id) =>
        lock.withPermit(
          Effect.gen(function*() {
            yield* requireProject(id)
            // The record and its threads go; the files on disk stay.
            for (const thread of store.threads().filter((t) => t.projectId === id)) yield* removeThread(thread.id)
            store.putProjects(store.projects().filter((p) => p.id !== id))
            publishProjects()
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
