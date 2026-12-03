import { getSessionMessages, listSessions, type SessionMessage } from "@anthropic-ai/claude-agent-sdk"
import { randomUUID } from "node:crypto"
import { homedir } from "node:os"
import type { HistorySession, Message, Part, ToolPart, Usage } from "../shared/schema.ts"
import { describeTool, resultText, toUsage } from "./providers/claude.ts"
import { isRecord, str, truncate } from "./providers/util.ts"

/** Old tool output is rarely read, and it all travels to the browser. */
const OUTPUT_LIMIT = 4_000

/** Conversations Claude Code keeps on this machine, from every folder. Read only. */
export const listHistory = async (): Promise<ReadonlyArray<HistorySession>> =>
  (await listSessions()).map((s) => ({
    sessionId: s.sessionId,
    title: (s.customTitle || s.summary || s.firstPrompt || "Bez názvu").split("\n")[0]?.slice(0, 120) ?? "",
    cwd: s.cwd ?? homedir(),
    createdAt: s.createdAt ?? s.lastModified,
    updatedAt: s.lastModified
  }))

/** What the user typed, without the wrappers the CLI stores around it. */
const userText = (raw: string): string => {
  const text = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    // Notes this app itself appends for the model.
    .replace(/(?:^|\n\n)(?:Attached files \(open them to see their content\):|GitHub issues referenced above \()[\s\S]*$/, "")
    .trim()
  const command = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1]?.trim()
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1]?.trim() ?? ""
    return `${command} ${args}`.trim()
  }
  // Output of local commands and notices from background tasks are not the user's words.
  if (/^<(local-command-\w+|task-notification|bash-\w+)/.test(text)) return ""
  if (text.startsWith("This session is being continued")) return "(pokračování po zhutnění konverzace)"
  return text
}

const addUsage = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  cached: a.cached + b.cached,
  output: a.output + b.output
})

interface Reply {
  readonly parts: Array<Part>
  readonly startedAt: number
  endedAt: number
  model: string
  /** One API call is stored as several entries that repeat its usage. */
  readonly usage: Map<string, Usage>
}

/** Turns a stored Claude Code transcript into the messages this app shows. */
export const transcriptMessages = (
  entries: ReadonlyArray<SessionMessage>,
  fallbackTime: number
): ReadonlyArray<Message> => {
  const messages: Array<Message> = []
  const tools = new Map<string, { parts: Array<Part>; at: number }>()
  let reply: Reply | undefined
  let time = fallbackTime

  const closeReply = () => {
    if (!reply) return
    const { endedAt, model, parts, startedAt, usage } = reply
    reply = undefined
    if (parts.length === 0) return
    messages.push({
      id: randomUUID(),
      role: "assistant",
      text: parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n"),
      // A tool with no stored result was cut off.
      parts: parts.map((p) => (p.type === "tool" && p.status === "running" ? { ...p, status: "interrupted" } : p)),
      createdAt: startedAt,
      status: "done",
      provider: "claude",
      model,
      durationMs: Math.max(0, endedAt - startedAt),
      usage: [...usage.values()].reduce(addUsage, { input: 0, cached: 0, output: 0 })
    })
  }

  for (const entry of entries) {
    const stored = entry as SessionMessage & { timestamp?: string }
    time = (stored.timestamp ? Date.parse(stored.timestamp) : NaN) || time
    // Subagents have their own transcripts.
    if (entry.parent_tool_use_id || !isRecord(entry.message)) continue
    const content = entry.message.content
    const blocks: ReadonlyArray<unknown> = typeof content === "string"
      ? [{ type: "text", text: content }]
      : Array.isArray(content) ? content : []

    if (entry.type === "user") {
      const texts: Array<string> = []
      for (const block of blocks) {
        if (!isRecord(block)) continue
        if (block.type === "text") texts.push(userText(str(block.text)))
        if (block.type === "image") texts.push("[obrázek]")
        if (block.type !== "tool_result") continue
        const call = tools.get(str(block.tool_use_id))
        const part = call?.parts[call.at]
        if (call && part?.type === "tool") {
          const status: ToolPart["status"] = block.is_error === true ? "error" : "done"
          const output = resultText(block.content).slice(0, OUTPUT_LIMIT)
          call.parts[call.at] = { ...part, status, output }
        }
        if (reply) reply.endedAt = time
      }
      const text = texts.filter(Boolean).join("\n")
      if (!text) continue
      closeReply()
      messages.push({ id: randomUUID(), role: "user", text: truncate(text), createdAt: time, status: "done" })
      continue
    }

    if (entry.type !== "assistant") continue
    reply ??= { parts: [], startedAt: time, endedAt: time, model: "default", usage: new Map() }
    reply.endedAt = time
    reply.model = str(entry.message.model) || reply.model
    reply.usage.set(str(entry.message.id), toUsage(entry.message.usage))
    for (const block of blocks) {
      if (!isRecord(block)) continue
      if (block.type === "text" && str(block.text).trim()) {
        reply.parts.push({ type: "text", text: str(block.text) })
      }
      if (block.type === "tool_use") {
        tools.set(str(block.id), { parts: reply.parts, at: reply.parts.length })
        const { detail, summary } = describeTool(str(block.name), block.input)
        reply.parts.push({
          type: "tool",
          id: str(block.id),
          name: str(block.name),
          summary,
          detail: detail.slice(0, OUTPUT_LIMIT),
          status: "running"
        })
      }
    }
  }
  closeReply()
  return messages
}

export const readTranscript = async (session: HistorySession): Promise<ReadonlyArray<Message>> =>
  transcriptMessages(await getSessionMessages(session.sessionId, { dir: session.cwd }), session.createdAt)
