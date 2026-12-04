import type { ChildProcess } from "node:child_process"
import type { StoredFile } from "./types.ts"

export type JsonRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const str = (value: unknown): string => (typeof value === "string" ? value : "")

export const num = (value: unknown): number => (typeof value === "number" ? value : 0)

const LIMIT = 20_000

export const truncate = (text: string): string =>
  text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… (zkráceno, ${text.length} znaků)` : text

/** Finds a slash command at the start or after whitespace; surrounding text becomes its arguments. */
export const slashCommand = (prompt: string): { name: string; args: string } | undefined => {
  const text = prompt.trim()
  const match = /(?:^|\s)\/([\w:.-]+)(?=\s|$)/.exec(text)
  if (!match?.[1]) return undefined

  const name = match[1]
  const slashAt = match.index + match[0].indexOf("/")
  const before = text.slice(0, slashAt).trim()
  const after = text.slice(slashAt + name.length + 1).trim()
  return { name, args: [before, after].filter(Boolean).join(" ") }
}

/** Tells the agent where the attached files are, so it can open them with its tools. */
export const withFiles = (prompt: string, files: ReadonlyArray<StoredFile>): string => {
  if (files.length === 0) return prompt
  const list = files.map((f) => `- ${f.path}`).join("\n")
  return `${prompt}\n\nAttached files (open them to see their content):\n${list}`.trim()
}

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals) => {
  try {
    // Negative pid targets the whole process group of a detached child.
    if (child.pid !== undefined) process.kill(-child.pid, signal)
  } catch {
    // Already gone.
  }
}

/** SIGTERM first so the CLI can stop its own commands, SIGKILL if it lingers. */
export const killTree = (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) {
    signalGroup(child, "SIGKILL")
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const force = setTimeout(() => signalGroup(child, "SIGKILL"), 2000)
    child.once("exit", () => {
      clearTimeout(force)
      signalGroup(child, "SIGKILL")
      resolve()
    })
    signalGroup(child, "SIGTERM")
  })
}
