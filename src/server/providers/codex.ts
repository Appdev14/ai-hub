import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ModelInfo, Usage } from "../../shared/schema.ts"
import { isRecord, num, parseJsonLine, runCli } from "./cli.ts"
import type { Provider, ProviderEvent } from "./types.ts"

const subtract = (total: Usage, previous: Usage | undefined): Usage => ({
  input: Math.max(0, total.input - (previous?.input ?? 0)),
  cached: Math.max(0, total.cached - (previous?.cached ?? 0)),
  output: Math.max(0, total.output - (previous?.output ?? 0))
})

/**
 * Maps one `codex exec --json` line to provider events. `previous` holds the
 * session totals before this turn, because Codex reports cumulative usage.
 */
export const parseCodexLine = (previous: Usage | undefined) => {
  let hasText = false
  return (line: string): ReadonlyArray<ProviderEvent> => {
    const json = parseJsonLine(line)
    if (!json) return []

    if (json.type === "thread.started" && typeof json.thread_id === "string") {
      return [{ type: "session", id: json.thread_id }]
    }
    if (json.type === "turn.started") return [{ type: "activity", activity: "thinking" }]

    if ((json.type === "item.started" || json.type === "item.completed") && isRecord(json.item)) {
      const item = json.item
      if (item.type === "agent_message") {
        if (json.type !== "item.completed" || typeof item.text !== "string") return []
        const text = hasText ? `\n\n${item.text}` : item.text
        hasText = true
        return [{ type: "delta", text }]
      }
      if (item.type === "reasoning") return [{ type: "activity", activity: "thinking" }]
      // `error` items are warnings; the turn can still succeed.
      if (item.type === "error") return []
      return [{ type: "activity", activity: "working" }]
    }

    if (json.type === "turn.completed" && isRecord(json.usage)) {
      const totals: Usage = {
        input: num(json.usage.input_tokens),
        cached: num(json.usage.cached_input_tokens),
        output: num(json.usage.output_tokens)
      }
      return [{ type: "usage", usage: subtract(totals, previous), totals }, { type: "completed" }]
    }

    if (json.type === "turn.failed") {
      const message = isRecord(json.error) && typeof json.error.message === "string"
        ? json.error.message
        : "Codex: tah selhal"
      return [{ type: "error", message }]
    }
    return []
  }
}

export const readCodexModels = (): ReadonlyArray<ModelInfo> => {
  const fallback = [{ id: "default", label: "Výchozí model Codexu" }]
  try {
    const home = process.env.CODEX_HOME ?? join(homedir(), ".codex")
    const cache: unknown = JSON.parse(readFileSync(join(home, "models_cache.json"), "utf8"))
    if (!isRecord(cache) || !Array.isArray(cache.models)) return fallback
    const models = cache.models.flatMap((model: unknown) =>
      isRecord(model) && model.visibility === "list" && typeof model.slug === "string"
        ? [{ id: model.slug, label: String(model.display_name ?? model.slug) }]
        : []
    )
    return models.length > 0 ? models : fallback
  } catch {
    return fallback
  }
}

export const codexProvider = (available: boolean): Provider => ({
  info: { id: "codex", name: "Codex (OpenAI CLI)", available, models: readCodexModels() },
  run: (request) => {
    const isNew = request.resume === undefined
    // `codex exec` has no system prompt flag, so a new session gets it in the first message.
    const prompt = isNew && request.systemPrompt
      ? `<instructions>\n${request.systemPrompt}\n</instructions>\n\n${request.prompt}`
      : request.prompt
    return runCli({
      command: "codex",
      args: [
        "exec",
        ...(isNew ? [] : ["resume"]),
        "--json",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "-c", 'sandbox_mode="read-only"',
        ...(request.model === "default" ? [] : ["-m", request.model]),
        ...(request.resume ? [request.resume.id] : []),
        "-"
      ],
      cwd: request.workdir,
      stdin: prompt,
      parse: parseCodexLine(request.resume?.totals)
    })
  }
})
