import { spawn, type ChildProcess } from "node:child_process"
import { accessSync, constants, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import {
  query,
  type CanUseTool,
  type EffortLevel,
  type PermissionMode as SdkMode,
  type Query,
  type SDKUserMessage
} from "@anthropic-ai/claude-agent-sdk"
import type { ModelInfo, PermissionMode, Question, Usage } from "../../shared/schema.ts"
import type { Provider, ProviderEvent, TurnRequest } from "./types.ts"
import { isRecord, killTree, num, str, truncate, withFiles } from "./util.ts"

const sdkModes: Record<PermissionMode, SdkMode> = {
  plan: "plan",
  ask: "default",
  "auto-edit": "acceptEdits",
  full: "bypassPermissions"
}

export const toUsage = (raw: unknown): Usage => {
  const usage = isRecord(raw) ? raw : {}
  const cached = num(usage.cache_read_input_tokens)
  return {
    input: num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + cached,
    cached,
    output: num(usage.output_tokens)
  }
}

/** One line that says what a tool call is about, plus the full input. */
export const describeTool = (name: string, input: unknown) => {
  const args = isRecord(input) ? input : {}
  const main = ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"]
    .map((key) => str(args[key]))
    .find((value) => value !== "")
  let detail: string
  if (name === "Bash") detail = str(args.command)
  else if (name === "Edit") detail = `${str(args.file_path)}\n\n- ${str(args.old_string)}\n+ ${str(args.new_string)}`
  else if (name === "Write") detail = `${str(args.file_path)}\n\n${str(args.content)}`
  else if (name === "ExitPlanMode") detail = str(args.plan)
  else detail = JSON.stringify(args, null, 2)
  return { summary: (main ?? "").split("\n")[0]?.slice(0, 200) ?? "", detail: truncate(detail) }
}

export const resultText = (content: unknown): string => {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.map((block) => (isRecord(block) ? str(block.text) || `[${str(block.type)}]` : "")).join("\n")
}

/**
 * Maps SDK messages to provider events. Stateful: one API call per tool round
 * means usage has to be summed until the final result replaces it.
 */
export const claudeMapper = () => {
  let finished: Usage = { input: 0, cached: 0, output: 0 }
  let current: Usage = { input: 0, cached: 0, output: 0 }
  let messageId = ""
  const streamed = new Set<string>()
  let compacted = false

  const total = (): ProviderEvent => ({
    type: "usage",
    usage: {
      input: finished.input + current.input,
      cached: finished.cached + current.cached,
      output: finished.output + current.output
    }
  })

  return (message: unknown): ReadonlyArray<ProviderEvent> => {
    if (!isRecord(message)) return []
    const nested = typeof message.parent_tool_use_id === "string"

    if (message.type === "system" && message.subtype === "init") {
      return [{ type: "session", id: str(message.session_id) }]
    }

    if (message.type === "stream_event" && isRecord(message.event) && !nested) {
      const event = message.event
      if (event.type === "message_start" && isRecord(event.message)) {
        finished = {
          input: finished.input + current.input,
          cached: finished.cached + current.cached,
          output: finished.output + current.output
        }
        messageId = str(event.message.id)
        streamed.add(messageId)
        current = toUsage(event.message.usage)
        return [total()]
      }
      if (event.type === "message_delta" && isRecord(event.usage)) {
        current = { ...current, output: num(event.usage.output_tokens) }
        return [total()]
      }
      if (event.type === "content_block_start" && isRecord(event.content_block)) {
        const kind = event.content_block.type
        if (kind === "thinking") return [{ type: "activity", activity: "thinking" }]
        if (kind === "tool_use") return [{ type: "activity", activity: "working" }]
        return []
      }
      if (event.type === "content_block_delta" && isRecord(event.delta) && event.delta.type === "text_delta") {
        return [{ type: "delta", block: `${messageId}:${num(event.index)}`, text: str(event.delta.text) }]
      }
      return []
    }

    if (message.type === "system" && message.subtype === "compact_boundary") {
      compacted = true
      return [{ type: "delta", block: "compact", text: "_Konverzace byla zhutněna._" }]
    }

    // Streamed text already arrived as deltas. Output of local commands such as
    // /context is never streamed, so it only exists in the full message.
    if ((message.type === "assistant" || message.type === "user") && isRecord(message.message)) {
      const content = message.message.content
      if (!Array.isArray(content)) return []
      const id = str(message.message.id)
      // After compaction the CLI repeats kept messages; those are not new output.
      const unstreamed = message.type === "assistant" && !nested && !compacted && !streamed.has(id)
      return content.flatMap((block: unknown, index): ReadonlyArray<ProviderEvent> => {
        if (!isRecord(block)) return []
        if (unstreamed && block.type === "text") {
          return [{ type: "delta", block: `${id}:${index}`, text: str(block.text) }]
        }
        if (block.type === "tool_use") {
          const name = str(block.name)
          return [{
            type: "tool",
            tool: {
              id: str(block.id),
              name: nested ? `↳ ${name}` : name,
              status: "running",
              ...describeTool(name, block.input)
            }
          }]
        }
        if (block.type === "tool_result") {
          return [{
            type: "tool",
            tool: {
              id: str(block.tool_use_id),
              status: block.is_error === true ? "error" : "done",
              output: truncate(resultText(block.content))
            }
          }]
        }
        return []
      })
    }

    if (message.type === "result") {
      const events: Array<ProviderEvent> = [{ type: "usage", usage: toUsage(message.usage) }]
      if (message.is_error === true) {
        const errors = Array.isArray(message.errors) ? message.errors.join("\n") : ""
        events.push({
          type: "error",
          message: str(message.result) || errors || `Claude: ${str(message.subtype) || "neznámá chyba"}`
        })
      } else {
        events.push({ type: "completed" })
      }
      return events
    }

    return []
  }
}

const parseQuestions = (input: Record<string, unknown>): ReadonlyArray<Question> =>
  (Array.isArray(input.questions) ? input.questions : []).filter(isRecord).map((q) => ({
    // Claude Code expects answers keyed by the question text.
    id: str(q.question),
    question: str(q.question),
    multiSelect: q.multiSelect === true,
    options: (Array.isArray(q.options) ? q.options : [])
      .filter(isRecord)
      .map((o) => ({ label: str(o.label), description: str(o.description) }))
  }))

const permissionHandler = (request: TurnRequest): CanUseTool => async (toolName, input, options) => {
  if (toolName === "AskUserQuestion") {
    const decision = await request.ask({
      title: "Claude se ptá",
      detail: "",
      canRemember: false,
      questions: parseQuestions(input)
    })
    return decision.behavior === "deny"
      ? { behavior: "deny", message: "The user declined to answer." }
      : { behavior: "allow", updatedInput: { ...input, answers: decision.answers ?? {} } }
  }

  const { detail } = describeTool(toolName, input)
  const decision = await request.ask({
    title: options.title ?? `Claude chce použít ${toolName}`,
    detail,
    canRemember: toolName !== "ExitPlanMode",
    // Commands are remembered exactly; other tools by name.
    rememberKey: toolName === "Bash" ? `Bash:${str(input.command)}` : toolName
  })
  if (decision.behavior === "deny") {
    request.emit({ type: "tool", tool: { id: options.toolUseID, status: "denied" } })
    return { behavior: "deny", message: "The user denied this action." }
  }
  return { behavior: "allow", updatedInput: input }
}

export const findExecutable = (name: string): string | undefined => {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const file = join(dir, name)
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {
      // Not in this directory.
    }
  }
  return undefined
}

const INLINE_IMAGE_LIMIT = 3.5 * 1024 * 1024

/**
 * Images go inline so the model sees them right away. Streaming input has to
 * stay open until the turn ends, or permission replies cannot be delivered.
 */
const promptFor = (request: TurnRequest, ended: Promise<void>): string | AsyncIterable<SDKUserMessage> => {
  const text = withFiles(request.prompt, request.files)
  const images = request.files.filter((f) => f.mime.startsWith("image/") && f.size <= INLINE_IMAGE_LIMIT)
  if (images.length === 0) return text
  return (async function*() {
    yield {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          ...images.map((image) => ({
            type: "image" as const,
            source: {
              type: "base64" as const,
              media_type: image.mime as "image/png",
              data: readFileSync(image.path).toString("base64")
            }
          })),
          { type: "text" as const, text }
        ]
      }
    }
    await ended
  })()
}

/** Starts the CLI only to ask it something; no message is sent, so nothing is billed. */
const inspect = async <A>(cwd: string, ask: (session: Query) => Promise<A>): Promise<A> => {
  const executable = findExecutable("claude")
  if (!executable) throw new Error("Claude Code CLI nebylo nalezeno")
  const idle = Promise.withResolvers<void>()
  const abort = new AbortController()
  const session = query({
    // eslint-disable-next-line require-yield
    prompt: (async function*(): AsyncGenerator<SDKUserMessage> {
      await idle.promise
    })(),
    options: {
      abortController: abort,
      cwd,
      pathToClaudeCodeExecutable: executable,
      settingSources: ["user", "project", "local"]
    }
  })
  try {
    return await Promise.race([
      ask(session),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Claude neodpověděl včas")), 20_000).unref())
    ])
  } finally {
    idle.resolve()
    abort.abort()
  }
}

const commands = (cwd: string) =>
  inspect(cwd, async (session) =>
    (await session.supportedCommands()).map((c) => ({
      name: c.name,
      description: c.description,
      argumentHint: String(c.argumentHint ?? "")
    })))

/** Used when the CLI cannot be asked. */
const fallbackModels: ReadonlyArray<ModelInfo> = [{ id: "default", label: "Podle nastavení CLI", efforts: [] }]

export const readClaudeModels = (): Promise<ReadonlyArray<ModelInfo>> =>
  inspect(homedir(), async (session) =>
    (await session.supportedModels()).map((model) => {
      const extra = model as typeof model & { overflow?: boolean; resolvedModel?: string }
      // "Default" says nothing, so name the model it stands for.
      const resolved = model.value === "default" ? model.description.split(" · ")[0] : undefined
      return {
        id: model.value,
        label: resolved ? `Výchozí (${resolved})` : model.displayName,
        description: model.description,
        efforts: model.supportedEffortLevels ?? [],
        ...(extra.overflow ? { older: true } : {})
      }
    })).catch(() => fallbackModels)

/** Runs one turn through the user's own Claude Code: same tools, settings, MCP servers and CLAUDE.md. */
const run = async (request: TurnRequest): Promise<void> => {
  const executable = findExecutable("claude")
  if (!executable) throw new Error("Claude Code CLI nebylo nalezeno")

  const abort = new AbortController()
  let child: ChildProcess | undefined
  let stopped: Promise<void> | undefined
  const onAbort = () => {
    stopped = child ? killTree(child) : Promise.resolve()
    abort.abort()
  }
  if (request.signal.aborted) return
  request.signal.addEventListener("abort", onAbort, { once: true })

  const map = claudeMapper()
  const ended = Promise.withResolvers<void>()
  let stderr = ""
  try {
    const stream = query({
      prompt: promptFor(request, ended.promise),
      options: {
        // Attachments live outside the project; reading them needs no extra approval.
        ...(request.files[0] ? { additionalDirectories: [dirname(dirname(request.files[0].path))] } : {}),
        abortController: abort,
        cwd: request.cwd,
        ...(request.model === "default" ? {} : { model: request.model }),
        ...(request.resume ? { resume: request.resume } : {}),
        ...(request.effort ? { effort: request.effort as EffortLevel } : {}),
        permissionMode: sdkModes[request.mode],
        allowDangerouslySkipPermissions: request.mode === "full",
        canUseTool: permissionHandler(request),
        includePartialMessages: true,
        settingSources: ["user", "project", "local"],
        tools: { type: "preset", preset: "claude_code" },
        systemPrompt: {
          type: "preset",
          preset: "claude_code",
          ...(request.instructions ? { append: request.instructions } : {})
        },
        pathToClaudeCodeExecutable: executable,
        // Own process group, so an interrupt also takes down running commands.
        spawnClaudeCodeProcess: ({ command, args, cwd, env }) => {
          // Without this the CLI thinks it runs nested when the server is started from Claude Code.
          const { CLAUDECODE: _a, CLAUDE_CODE_ENTRYPOINT: _b, ...clean } = env
          const spawned = spawn(command, args, { cwd, env: clean, detached: true, stdio: ["pipe", "pipe", "pipe"] })
          spawned.stderr.on("data", (chunk) => {
            stderr = (stderr + chunk).slice(-2000)
          })
          child = spawned
          return spawned
        }
      }
    })
    for await (const message of stream) {
      if (request.signal.aborted) break
      for (const event of map(message)) request.emit(event)
      if (message.type === "result") ended.resolve()
    }
  } catch (error) {
    if (!request.signal.aborted) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error([reason, stderr.trim()].filter(Boolean).join("\n"), { cause: error })
    }
  } finally {
    ended.resolve()
    request.signal.removeEventListener("abort", onAbort)
    await stopped
  }
}

export const claudeProvider = (available: boolean, models: ReadonlyArray<ModelInfo>): Provider => ({
  info: { id: "claude", name: "Claude Code", available, models },
  run,
  commands
})
