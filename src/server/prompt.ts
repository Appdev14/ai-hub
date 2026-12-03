import type { Message } from "../shared/schema.ts"

/**
 * Builds the prompt for a turn with no resumable CLI session (first message,
 * provider switch, or after an interrupt): earlier history is replayed as text.
 */
export const buildPrompt = (history: ReadonlyArray<Message>, text: string): string => {
  const past = history
    .filter((m) => m.text !== "")
    .map((m) => {
      const note = m.status === "interrupted" ? " (interrupted by the user)" : ""
      return `[${m.role}${note}]\n${m.text}`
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
