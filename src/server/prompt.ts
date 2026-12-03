import type { Message } from "../shared/schema.ts"

const body = (message: Message): string => {
  if (!message.parts) return message.text
  return message.parts
    .map((part) => part.type === "text" ? part.text : `(tool ${part.name}: ${part.summary} – ${part.status})`)
    .join("\n")
}

/**
 * Builds the prompt for a turn with no resumable CLI session (provider or
 * folder switch, failed turn): earlier history is replayed as text.
 */
export const buildPrompt = (history: ReadonlyArray<Message>, text: string): string => {
  const past = history.flatMap((m) => {
    const content = body(m)
    if (content === "") return []
    const note = m.status === "interrupted" ? " (interrupted by the user)" : ""
    return [`[${m.role}${note}]\n${content}`]
  })
  if (past.length === 0) return text
  return [
    "This is the conversation so far, for context:",
    "<conversation>",
    past.join("\n\n"),
    "</conversation>",
    "",
    "Reply to the new user message:",
    text
  ].join("\n")
}

export const titleFrom = (text: string): string => {
  const line = text.trim().split("\n")[0] ?? ""
  return line.length > 60 ? `${line.slice(0, 57)}…` : line
}
