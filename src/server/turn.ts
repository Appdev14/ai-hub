import type { Message, Part, ToolPart } from "../shared/schema.ts"
import type { ProviderEvent } from "./providers/types.ts"

export type PartChange =
  | { readonly type: "delta"; readonly index: number; readonly offset: number; readonly text: string }
  | { readonly type: "part"; readonly index: number; readonly part: Part }

/** Collects the ordered text and tool parts of one answer. */
export const answerBuilder = () => {
  const parts: Array<Part> = []
  const index = new Map<string, number>()

  const place = (key: string, part: Part): number => {
    const existing = index.get(key)
    if (existing !== undefined) return existing
    index.set(key, parts.length)
    return parts.push(part) - 1
  }

  return {
    delta: (block: string, text: string): PartChange => {
      const at = place(`text:${block}`, { type: "text", text: "" })
      const part = parts[at] as Extract<Part, { type: "text" }>
      parts[at] = { type: "text", text: part.text + text }
      return { type: "delta", index: at, offset: part.text.length, text }
    },
    tool: (update: Extract<ProviderEvent, { type: "tool" }>["tool"]): PartChange => {
      const blank: ToolPart = { type: "tool", id: update.id, name: "nástroj", summary: "", status: "running" }
      const at = place(`tool:${update.id}`, blank)
      const before = parts[at] as ToolPart
      // A refusal must not be overwritten by the error result that follows it.
      const status = before.status === "denied" ? "denied" : (update.status ?? before.status)
      const part: ToolPart = { ...before, ...update, type: "tool", status }
      parts[at] = part
      return { type: "part", index: at, part }
    },
    /** Marks tools that never reported back. */
    close: () => {
      parts.forEach((part, at) => {
        if (part.type === "tool" && part.status === "running") parts[at] = { ...part, status: "interrupted" }
      })
    },
    snapshot: (): Pick<Message, "text" | "parts"> => ({
      text: parts.flatMap((p) => p.type === "text" ? [p.text] : []).join("\n\n"),
      parts: [...parts]
    })
  }
}
