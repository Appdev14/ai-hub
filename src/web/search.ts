import type { Thread } from "../shared/schema.ts"

/** Case and diacritics do not matter: "resit" finds "Řešit". */
export const fold = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()

export interface Hit {
  readonly thread: Thread
  /** Surrounding text when the match is inside a message rather than the title. */
  readonly snippet?: string
}

/** Whether every word of the query appears in one of the texts. */
export const matches = (query: string, ...texts: ReadonlyArray<string>): boolean => {
  const everything = fold(texts.join("\n"))
  return fold(query).split(/\s+/).filter(Boolean).every((word) => everything.includes(word))
}

/** Every word must appear somewhere in the title, the folder path or the messages. */
export const searchThreads = (
  threads: ReadonlyArray<Thread>,
  query: string,
  /** Extra text a thread is found by, e.g. its project name. */
  label: (thread: Thread) => string = () => ""
): ReadonlyArray<Hit> => {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return threads.map((thread) => ({ thread }))
  return threads.flatMap((thread): ReadonlyArray<Hit> => {
    const texts = thread.messages.flatMap((m) => [m.text, ...(m.attachments ?? []).map((a) => a.name)])
    if (!matches(query, thread.title, thread.cwd, label(thread), ...texts)) return []
    const title = fold([thread.title, thread.cwd, label(thread)].join("\n"))
    if (words.every((word) => title.includes(word))) return [{ thread }]
    for (const text of texts) {
      // Precomposed Czech letters fold one to one, so positions line up with the original.
      const original = text.normalize("NFC")
      const at = fold(original).indexOf(words.find((word) => !title.includes(word)) ?? "")
      if (at >= 0) {
        const start = Math.max(0, at - 20)
        return [{ thread, snippet: `${start > 0 ? "…" : ""}${original.slice(start, at + 50).replaceAll("\n", " ")}` }]
      }
    }
    return [{ thread }]
  })
}
