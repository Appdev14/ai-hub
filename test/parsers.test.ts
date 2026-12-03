import { describe, expect, it } from "vitest"
import { rejectReason } from "../src/server/guard.ts"
import { buildPrompt } from "../src/server/prompt.ts"
import { parseClaudeLine } from "../src/server/providers/claude.ts"
import { parseCodexLine } from "../src/server/providers/codex.ts"
import { recover } from "../src/server/store.ts"
import { initialState, reducer } from "../src/web/state.ts"
import type { Thread } from "../src/shared/schema.ts"

const line = (value: unknown) => JSON.stringify(value)

const thread: Thread = {
  id: "t",
  title: "x",
  status: "open",
  provider: "demo",
  model: "demo-fast",
  createdAt: 0,
  updatedAt: 0,
  session: { provider: "demo", id: "s" },
  messages: [{ id: "m", role: "assistant", text: "ah", createdAt: 0, status: "streaming" }]
}

describe("claude parser", () => {
  it("reads text deltas and ignores noise", () => {
    const delta = { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "po" } } }
    expect(parseClaudeLine(line(delta))).toEqual([{ type: "delta", text: "po" }])
    expect(parseClaudeLine("not json")).toEqual([])
  })

  it("counts cached tokens as input", () => {
    const result = {
      type: "result",
      is_error: false,
      usage: { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 4 }
    }
    expect(parseClaudeLine(line(result))).toEqual([
      { type: "usage", usage: { input: 17, cached: 5, output: 4 } },
      { type: "completed" }
    ])
  })
})

describe("codex parser", () => {
  it("turns cumulative usage into per-turn usage", () => {
    const parse = parseCodexLine({ input: 100, cached: 50, output: 10 })
    const events = parse(line({ type: "turn.completed", usage: { input_tokens: 130, cached_input_tokens: 60, output_tokens: 14 } }))
    expect(events[0]).toMatchObject({ type: "usage", usage: { input: 30, cached: 10, output: 4 } })
  })

  it("separates multiple agent messages and skips warning items", () => {
    const parse = parseCodexLine(undefined)
    const message = (text: string) => line({ type: "item.completed", item: { type: "agent_message", text } })
    expect(parse(message("a"))).toEqual([{ type: "delta", text: "a" }])
    expect(parse(message("b"))).toEqual([{ type: "delta", text: "\n\nb" }])
    expect(parse(line({ type: "item.completed", item: { type: "error", message: "warn" } }))).toEqual([])
  })
})

const post = (headers: Record<string, string>) =>
  rejectReason({ method: "POST", headers: { host: "127.0.0.1:4317", "content-type": "application/json", ...headers } })

describe("guard", () => {
  it("accepts same-origin JSON requests", () => {
    expect(post({ origin: "http://127.0.0.1:4317" })).toBeUndefined()
  })

  it("rejects foreign origins, rebound hosts and form posts", () => {
    expect(post({ origin: "http://evil.example" })).toBeDefined()
    expect(post({ origin: "http://localhost:3000" })).toBeDefined()
    expect(post({ host: "evil.example" })).toBeDefined()
    expect(post({ "content-type": "text/plain" })).toBeDefined()
  })
})

describe("history", () => {
  it("replays earlier messages only when there are some", () => {
    expect(buildPrompt([], "hi")).toBe("hi")
    const prompt = buildPrompt([{ id: "1", role: "assistant", text: "part", createdAt: 0, status: "interrupted" }], "go on")
    expect(prompt).toContain("interrupted by the user")
    expect(prompt.endsWith("go on")).toBe(true)
  })

  it("marks half-written answers as interrupted after a restart and drops the session", () => {
    const recovered = recover(thread)
    expect(recovered.messages[0]?.status).toBe("interrupted")
    expect(recovered.session).toBeUndefined()
  })

  it("applies a repeated delta only once", () => {
    const start = reducer(initialState, { type: "thread", thread })
    const delta = { type: "delta", threadId: "t", messageId: "m", offset: 2, text: "oj" } as const
    const twice = reducer(reducer(start, delta), delta)
    expect(twice.threads.t?.messages[0]?.text).toBe("ahoj")
  })
})
