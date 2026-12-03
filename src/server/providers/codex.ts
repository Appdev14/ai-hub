import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { ModelInfo, PermissionMode, Question, ToolPart, Usage } from "../../shared/schema.ts"
import type { Provider, ProviderEvent, TurnRequest } from "./types.ts"
import { isRecord, killTree, num, str, truncate, type JsonRecord } from "./util.ts"

export const codexModes: Record<PermissionMode, { approvalPolicy: string; sandbox: string }> = {
  plan: { approvalPolicy: "never", sandbox: "read-only" },
  ask: { approvalPolicy: "untrusted", sandbox: "workspace-write" },
  "auto-edit": { approvalPolicy: "on-request", sandbox: "workspace-write" },
  full: { approvalPolicy: "never", sandbox: "danger-full-access" }
}

const toolStatus = (item: JsonRecord, finished: boolean): ToolPart["status"] => {
  if (item.status === "declined") return "denied"
  if (item.status === "failed" || (typeof item.exitCode === "number" && item.exitCode !== 0)) return "error"
  return finished ? "done" : "running"
}

const changesText = (changes: unknown) => {
  const list = Array.isArray(changes) ? changes.filter(isRecord) : []
  return {
    summary: list.map((c) => str(c.path)).join(", "),
    detail: truncate(list.map((c) => `${str(c.path)}\n${str(c.diff)}`).join("\n\n"))
  }
}

/** Turns an app-server thread item into a tool call, or nothing for text and bookkeeping. */
export const codexTool = (item: JsonRecord, finished: boolean): ProviderEvent | undefined => {
  const tool = (name: string, summary: string, rest: Partial<ToolPart> = {}): ProviderEvent => ({
    type: "tool",
    tool: { id: str(item.id), name, summary, status: toolStatus(item, finished), ...rest }
  })
  switch (item.type) {
    case "commandExecution":
      return tool("Příkaz", str(item.command).split("\n")[0] ?? "", {
        detail: truncate(str(item.command)),
        ...(typeof item.aggregatedOutput === "string" ? { output: truncate(item.aggregatedOutput) } : {})
      })
    case "fileChange": {
      const { detail, summary } = changesText(item.changes)
      return tool("Úprava souborů", summary, { detail })
    }
    case "mcpToolCall":
      return tool(`${str(item.server)}.${str(item.tool)}`, "", {
        detail: truncate(JSON.stringify(item.arguments, null, 2) ?? ""),
        ...(item.result || item.error
          ? { output: truncate(JSON.stringify(item.error ?? item.result, null, 2)) }
          : {})
      })
    case "webSearch":
      return tool("Hledání na webu", str(item.query))
    case "collabAgentToolCall":
      return tool("Podřízený agent", str(item.tool), { detail: truncate(str(item.prompt)) })
    default:
      return undefined
  }
}

const toUsage = (raw: unknown): Usage => {
  const value = isRecord(raw) ? raw : {}
  return { input: num(value.inputTokens), cached: num(value.cachedInputTokens), output: num(value.outputTokens) }
}

const parseQuestions = (raw: unknown): ReadonlyArray<Question> =>
  (Array.isArray(raw) ? raw : []).filter(isRecord).map((q) => ({
    id: str(q.id),
    question: str(q.question),
    multiSelect: false,
    options: (Array.isArray(q.options) ? q.options : [])
      .filter(isRecord)
      .map((o) => ({ label: str(o.label), description: str(o.description) }))
  }))

/** Answers a request the app-server sends us. Returns undefined for unsupported methods. */
export const answerServerRequest = async (
  method: string,
  params: JsonRecord,
  request: TurnRequest,
  items: ReadonlyMap<string, JsonRecord>
): Promise<unknown> => {
  if (method === "item/commandExecution/requestApproval") {
    const command = str(params.command)
    const decision = await request.ask({
      title: "Codex chce spustit příkaz",
      detail: [command, str(params.cwd) && `ve složce ${str(params.cwd)}`, str(params.reason)]
        .filter(Boolean)
        .join("\n\n"),
      canRemember: command !== "",
      ...(command ? { rememberKey: `cmd:${command}` } : {})
    })
    return { decision: decision.behavior === "deny" ? "decline" : "accept" }
  }
  if (method === "item/fileChange/requestApproval") {
    const item = items.get(str(params.itemId))
    const decision = await request.ask({
      title: "Codex chce upravit soubory",
      detail: [str(params.reason), item ? changesText(item.changes).detail : ""].filter(Boolean).join("\n\n"),
      canRemember: true,
      rememberKey: "fileChange"
    })
    return { decision: decision.behavior === "deny" ? "decline" : "accept" }
  }
  if (method === "item/permissions/requestApproval") {
    const permissions = isRecord(params.permissions) ? params.permissions : {}
    const decision = await request.ask({
      title: "Codex žádá o rozšířená oprávnění",
      detail: [str(params.reason), JSON.stringify(permissions, null, 2)].filter(Boolean).join("\n\n"),
      canRemember: false
    })
    const granted = Object.fromEntries(Object.entries(permissions).filter(([, value]) => value !== null))
    return { permissions: decision.behavior === "deny" ? {} : granted, scope: "turn" }
  }
  if (method === "mcpServer/elicitation/request") {
    const decision = await request.ask({
      title: `MCP server ${str(params.serverName)} žádá potvrzení`,
      detail: [str(params.message), str(params.url)].filter(Boolean).join("\n\n"),
      canRemember: false
    })
    const accepted = decision.behavior !== "deny"
    return { action: accepted ? "accept" : "decline", content: accepted ? {} : null, _meta: null }
  }
  if (method === "item/tool/requestUserInput") {
    const decision = await request.ask({
      title: "Codex se ptá",
      detail: "",
      canRemember: false,
      questions: parseQuestions(params.questions)
    })
    const answers = decision.behavior === "deny" ? {} : (decision.answers ?? {})
    return { answers: Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, { answers: [a] }])) }
  }
  return undefined
}

/**
 * Runs one turn over `codex app-server` (JSON lines over stdio), with the
 * user's own config, MCP servers and AGENTS.md.
 */
const run = (request: TurnRequest): Promise<void> => {
  if (request.signal.aborted) return Promise.resolve()
  const child = spawn("codex", ["app-server"], { cwd: request.cwd, detached: true, stdio: ["pipe", "pipe", "pipe"] })

  let stderr = ""
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2000)
  })
  child.stdin.on("error", () => {})

  const send = (message: unknown) => {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`)
  }
  let nextId = 0
  const pending = new Map<number, { resolve: (value: JsonRecord) => void; reject: (error: Error) => void }>()
  const call = (method: string, params: unknown) =>
    new Promise<JsonRecord>((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      send({ id, method, params })
    })

  let threadId = ""
  let turnId = ""
  let before: Usage | undefined
  const items = new Map<string, JsonRecord>()
  const ended = Promise.withResolvers<void>()
  const turnEnded = ended.promise
  const settle = (error?: Error) => (error ? ended.reject(error) : ended.resolve())
  turnEnded.catch(() => {})

  const onNotification = (method: string, params: JsonRecord) => {
    // Sub-agents report under their own thread ids.
    if (params.threadId !== threadId) return
    if (method === "item/agentMessage/delta") {
      request.emit({ type: "delta", block: str(params.itemId), text: str(params.delta) })
    } else if ((method === "item/started" || method === "item/completed") && isRecord(params.item)) {
      const item = params.item
      items.set(str(item.id), item)
      if (item.type === "reasoning") request.emit({ type: "activity", activity: "thinking" })
      const event = codexTool(item, method === "item/completed")
      if (event) {
        request.emit({ type: "activity", activity: "working" })
        request.emit(event)
      }
    } else if (method === "thread/tokenUsage/updated" && params.turnId === turnId && isRecord(params.tokenUsage)) {
      // Totals are for the whole session: subtract what it was before this turn.
      const total = toUsage(params.tokenUsage.total)
      const last = toUsage(params.tokenUsage.last)
      before ??= { input: total.input - last.input, cached: total.cached - last.cached, output: total.output - last.output }
      request.emit({
        type: "usage",
        usage: {
          input: total.input - before.input,
          cached: total.cached - before.cached,
          output: total.output - before.output
        }
      })
    } else if (method === "turn/completed" && isRecord(params.turn)) {
      const turn = params.turn
      if (turn.status === "completed") request.emit({ type: "completed" })
      else if (turn.status === "failed") {
        request.emit({
          type: "error",
          message: isRecord(turn.error) ? str(turn.error.message) : "Codex: tah selhal"
        })
      }
      settle()
    }
  }

  const onLine = (line: string) => {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(message)) return
    const params = isRecord(message.params) ? message.params : {}
    if (typeof message.method === "string") {
      if (message.id === undefined) return onNotification(message.method, params)
      const id = message.id
      void answerServerRequest(message.method, params, request, items).then(
        (result) =>
          send(result === undefined ? { id, error: { code: -32601, message: "Unsupported" } } : { id, result }),
        () => send({ id, error: { code: -32603, message: "Failed" } })
      )
      return
    }
    const waiting = pending.get(num(message.id))
    if (!waiting) return
    pending.delete(num(message.id))
    if (isRecord(message.error)) waiting.reject(new Error(str(message.error.message)))
    else waiting.resolve(isRecord(message.result) ? message.result : {})
  }
  createInterface({ input: child.stdout }).on("line", onLine)

  const fail = (reason: string) => {
    const error = new Error([reason, stderr.trim()].filter(Boolean).join("\n"))
    for (const waiting of pending.values()) waiting.reject(error)
    pending.clear()
    settle(error)
  }
  child.on("error", (error) => fail(error.message))
  child.on("exit", (code) => fail(`codex app-server skončil (kód ${code})`))

  let stopped: Promise<void> | undefined
  const stop = () => (stopped ??= killTree(child))
  const onAbort = () => {
    // Ask politely first so Codex stops its commands and records the interrupt.
    const polite = turnId ? call("turn/interrupt", { threadId, turnId }).then(() => turnEnded) : Promise.resolve()
    void Promise.race([polite.catch(() => {}), new Promise((r) => setTimeout(r, 1500))]).then(stop)
  }
  request.signal.addEventListener("abort", onAbort, { once: true })

  const main = async () => {
    await call("initialize", {
      clientInfo: { name: "ai-hub", title: "ai-hub", version: "0.1.0" },
      capabilities: null
    })
    send({ method: "initialized" })
    const options = {
      cwd: request.cwd,
      ...codexModes[request.mode],
      approvalsReviewer: "user",
      ...(request.model === "default" ? {} : { model: request.model }),
      ...(request.instructions ? { developerInstructions: request.instructions } : {})
    }
    const opened = request.resume
      ? await call("thread/resume", { threadId: request.resume, ...options })
      : await call("thread/start", options)
    threadId = isRecord(opened.thread) ? str(opened.thread.id) : ""
    request.emit({ type: "session", id: threadId })
    if (request.signal.aborted) return
    const started = await call("turn/start", {
      threadId,
      input: [{ type: "text", text: request.prompt, text_elements: [] }]
    })
    turnId = isRecord(started.turn) ? str(started.turn.id) : ""
    await turnEnded
  }

  return main()
    .catch((error: unknown) => {
      if (!request.signal.aborted) throw error
    })
    .finally(async () => {
      // On interrupt, give the polite path its moment before killing.
      if (request.signal.aborted) await Promise.race([turnEnded.catch(() => {}), new Promise((r) => setTimeout(r, 1500))])
      request.signal.removeEventListener("abort", onAbort)
      await stop()
    })
}

export const readCodexModels = (): ReadonlyArray<ModelInfo> => {
  const configured = { id: "default", label: "Podle nastavení CLI" }
  try {
    const home = process.env.CODEX_HOME ?? join(homedir(), ".codex")
    const cache: unknown = JSON.parse(readFileSync(join(home, "models_cache.json"), "utf8"))
    if (!isRecord(cache) || !Array.isArray(cache.models)) return [configured]
    return [
      configured,
      ...cache.models.flatMap((model: unknown) =>
        isRecord(model) && model.visibility === "list" && typeof model.slug === "string"
          ? [{ id: model.slug, label: String(model.display_name ?? model.slug) }]
          : []
      )
    ]
  } catch {
    return [configured]
  }
}

export const codexProvider = (available: boolean): Provider => ({
  info: { id: "codex", name: "Codex", available, models: readCodexModels() },
  run
})
