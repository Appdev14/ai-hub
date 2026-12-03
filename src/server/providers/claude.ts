import type { Usage } from "../../shared/schema.ts"
import { isRecord, num, parseJsonLine, runCli } from "./cli.ts"
import type { Provider, ProviderEvent } from "./types.ts"

const toUsage = (raw: unknown): Usage | undefined => {
  if (!isRecord(raw)) return undefined
  const cached = num(raw.cache_read_input_tokens)
  return {
    input: num(raw.input_tokens) + num(raw.cache_creation_input_tokens) + cached,
    cached,
    output: num(raw.output_tokens)
  }
}

/** Maps one `--output-format stream-json` line to provider events. */
export const parseClaudeLine = (line: string): ReadonlyArray<ProviderEvent> => {
  const json = parseJsonLine(line)
  if (!json) return []

  if (json.type === "system" && json.subtype === "init" && typeof json.session_id === "string") {
    return [{ type: "session", id: json.session_id }]
  }

  if (json.type === "stream_event" && isRecord(json.event)) {
    const event = json.event
    if (event.type === "message_start" && isRecord(event.message)) {
      const usage = toUsage(event.message.usage)
      return usage ? [{ type: "usage", usage }] : []
    }
    if (event.type === "content_block_start" && isRecord(event.content_block)) {
      return event.content_block.type === "thinking" ? [{ type: "activity", activity: "thinking" }] : []
    }
    if (event.type === "content_block_delta" && isRecord(event.delta)) {
      const delta = event.delta
      return delta.type === "text_delta" && typeof delta.text === "string"
        ? [{ type: "delta", text: delta.text }]
        : []
    }
    return []
  }

  if (json.type === "result") {
    const usage = toUsage(json.usage)
    const events: Array<ProviderEvent> = usage ? [{ type: "usage", usage }] : []
    if (json.is_error === true) {
      const message = typeof json.result === "string" && json.result !== ""
        ? json.result
        : `Claude: ${String(json.subtype ?? "neznámá chyba")}`
      events.push({ type: "error", message })
    } else {
      events.push({ type: "completed" })
    }
    return events
  }

  return []
}

export const claudeProvider = (available: boolean): Provider => ({
  info: {
    id: "claude",
    name: "Claude (Claude Code CLI)",
    available,
    models: [
      { id: "sonnet", label: "Sonnet" },
      { id: "opus", label: "Opus" },
      { id: "haiku", label: "Haiku" },
      { id: "fable", label: "Fable" }
    ]
  },
  run: (request) =>
    runCli({
      command: "claude",
      args: [
        "-p",
        "--output-format", "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--model", request.model,
        // Chat only: no tools, no MCP servers, no user hooks or CLAUDE.md.
        "--tools", "",
        "--safe-mode",
        "--strict-mcp-config",
        "--system-prompt", request.systemPrompt,
        ...(request.resume ? ["--resume", request.resume.id] : [])
      ],
      cwd: request.workdir,
      stdin: request.prompt,
      // Without this the CLI thinks it runs nested when the server is started from Claude Code.
      env: { CLAUDECODE: undefined, CLAUDE_CODE_ENTRYPOINT: undefined },
      parse: parseClaudeLine
    })
})
