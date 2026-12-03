import { spawn, type ChildProcess } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { delimiter, join } from "node:path"
import { query, type CanUseTool, type PermissionMode as SdkMode } from "@anthropic-ai/claude-agent-sdk"
import type { PermissionMode, Question, Usage } from "../../shared/schema.ts"
import type { Provider, ProviderEvent, TurnRequest } from "./types.ts"
import { isRecord, killTree, num, str, truncate } from "./util.ts"

const sdkModes: Record<PermissionMode, SdkMode> = {
  plan: "plan",
  ask: "default",
  "auto-edit": "acceptEdits",
  full: "bypassPermissions"
}

const toUsage = (raw: unknown): Usage => {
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

const resultText = (content: unknown): string => {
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

    // Text already arrived as deltas; full messages are only needed for tools.
    if ((message.type === "assistant" || message.type === "user") && isRecord(message.message)) {
      const content = message.message.content
      if (!Array.isArray(content)) return []
      return content.flatMap((block: unknown): ReadonlyArray<ProviderEvent> => {
        if (!isRecord(block)) return []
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
  let stderr = ""
  try {
    const stream = query({
      prompt: request.prompt,
      options: {
        abortController: abort,
        cwd: request.cwd,
        ...(request.model === "default" ? {} : { model: request.model }),
        ...(request.resume ? { resume: request.resume } : {}),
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
    }
  } catch (error) {
    if (!request.signal.aborted) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error([reason, stderr.trim()].filter(Boolean).join("\n"), { cause: error })
    }
  } finally {
    request.signal.removeEventListener("abort", onAbort)
    await stopped
  }
}

export const claudeProvider = (available: boolean): Provider => ({
  info: {
    id: "claude",
    name: "Claude Code",
    available,
    models: [
      { id: "default", label: "Podle nastavení CLI" },
      { id: "sonnet", label: "Sonnet" },
      { id: "opus", label: "Opus" },
      { id: "haiku", label: "Haiku" },
      { id: "fable", label: "Fable" }
    ]
  },
  run
})
