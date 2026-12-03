import { homedir } from "node:os"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { safeName } from "../src/server/attachments.ts"
import { reject } from "../src/server/guard.ts"
import { slashCommand } from "../src/server/providers/util.ts"
import { parseIssues } from "../src/server/folders.ts"
import { transcriptMessages } from "../src/server/history.ts"
import { previewKind } from "../src/shared/files.ts"
import { issueTrigger, matchCommands, matchIssues, mentioned, splitMentions } from "../src/web/triggers.ts"
import { searchThreads } from "../src/web/search.ts"
import { buildPrompt } from "../src/server/prompt.ts"
import { claudeMapper } from "../src/server/providers/claude.ts"
import { answerServerRequest, codexTool } from "../src/server/providers/codex.ts"
import type { ApprovalRequest, TurnRequest } from "../src/server/providers/types.ts"
import { answerBuilder } from "../src/server/turn.ts"
import { migrate, recover } from "../src/server/store.ts"
import { initialState, reducer } from "../src/web/state.ts"
import { AppData, type Thread } from "../src/shared/schema.ts"

const thread: Thread = {
  id: "t",
  title: "x",
  status: "open",
  provider: "demo",
  model: "demo-fast",
  cwd: "/tmp",
  mode: "ask",
  createdAt: 0,
  updatedAt: 0,
  session: { provider: "demo", id: "s" },
  messages: [
    { id: "m", role: "assistant", text: "ah", parts: [{ type: "text", text: "ah" }], createdAt: 0, status: "streaming" }
  ]
}

const turn = (asked: Array<ApprovalRequest>, behavior: "allow" | "deny"): TurnRequest => ({
  model: "default",
  effort: undefined,
  prompt: "",
  files: [],
  instructions: "",
  resume: undefined,
  cwd: "/tmp",
  mode: "ask",
  signal: new AbortController().signal,
  emit: () => {},
  ask: async (request) => {
    asked.push(request)
    return { behavior }
  }
})

const stream = (event: unknown) => ({ type: "stream_event", parent_tool_use_id: null, event })

describe("claude mapper", () => {
  it("sums usage over tool rounds until the result replaces it", () => {
    const map = claudeMapper()
    const start = (id: string) => stream({ type: "message_start", message: { id, usage: { input_tokens: 10 } } })
    map(start("a"))
    map(stream({ type: "message_delta", usage: { output_tokens: 3 } }))
    expect(map(start("b"))).toEqual([{ type: "usage", usage: { input: 20, cached: 0, output: 3 } }])
  })

  it("reports tool calls and their results", () => {
    const map = claudeMapper()
    const use = { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls -la" } }
    expect(map({ type: "assistant", message: { content: [use] } })[0]).toMatchObject({
      type: "tool",
      tool: { id: "t1", name: "Bash", summary: "ls -la", status: "running" }
    })
    const result = { type: "tool_result", tool_use_id: "t1", content: "total 0", is_error: false }
    expect(map({ type: "user", message: { content: [result] } })[0]).toMatchObject({
      tool: { id: "t1", status: "done", output: "total 0" }
    })
  })
})

describe("codex adapter", () => {
  it("maps a failed command to an error tool", () => {
    const item = { type: "commandExecution", id: "c", command: "false", exitCode: 1, status: "completed" }
    expect(codexTool(item, true)).toMatchObject({ tool: { name: "Příkaz", status: "error" } })
  })

  it("asks the user before approving a command", async () => {
    const asked: Array<ApprovalRequest> = []
    const params = { command: "rm x", cwd: "/tmp" }
    const method = "item/commandExecution/requestApproval"
    expect(await answerServerRequest(method, params, turn(asked, "deny"), new Map())).toEqual({ decision: "decline" })
    expect(await answerServerRequest(method, params, turn(asked, "allow"), new Map())).toEqual({ decision: "accept" })
    expect(asked[0]?.rememberKey).toBe("cmd:rm x")
  })

  it("grants nothing when extra permissions are denied", async () => {
    const params = { permissions: { network: { enabled: true }, fileSystem: null } }
    const result = await answerServerRequest("item/permissions/requestApproval", params, turn([], "deny"), new Map())
    expect(result).toEqual({ permissions: {}, scope: "turn" })
  })
})

describe("answer parts", () => {
  it("keeps text and tools in order and a refusal sticky", () => {
    const answer = answerBuilder()
    answer.delta("a", "Podívám se.")
    answer.tool({ id: "t", name: "Bash", status: "running" })
    answer.tool({ id: "t", status: "denied" })
    answer.tool({ id: "t", status: "error" })
    answer.delta("b", "Nešlo to.")
    const { parts, text } = answer.snapshot()
    expect(parts?.map((p) => p.type)).toEqual(["text", "tool", "text"])
    expect(parts?.[1]).toMatchObject({ status: "denied", name: "Bash" })
    expect(text).toBe("Podívám se.\n\nNešlo to.")
  })
})

const request = (headers: Record<string, string>, url = "/api/threads", method = "POST") =>
  reject(
    {
      method,
      url,
      headers: { host: "127.0.0.1:4317", "content-type": "application/json", cookie: "aihub_token=secret", ...headers }
    },
    "secret"
  )?.status

describe("guard", () => {
  it("accepts same-origin JSON requests with the token", () => {
    expect(request({ origin: "http://127.0.0.1:4317" })).toBeUndefined()
  })

  it("rejects foreign origins, rebound hosts, form posts and missing tokens", () => {
    expect(request({ origin: "http://evil.example" })).toBe(403)
    expect(request({ host: "evil.example" })).toBe(403)
    expect(request({ "content-type": "text/plain" })).toBe(403)
    expect(request({ cookie: "aihub_token=wrong!" })).toBe(401)
    expect(request({ cookie: "" }, "/api/events", "GET")).toBe(401)
    expect(request({ cookie: "" }, "/", "GET")).toBeUndefined()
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
    const delta = { type: "delta", threadId: "t", messageId: "m", index: 0, offset: 2, text: "oj" } as const
    const twice = reducer(reducer(start, delta), delta)
    expect(twice.threads.t?.messages[0]?.parts?.[0]).toEqual({ type: "text", text: "ahoj" })
  })
})

describe("data from the chat-only version", () => {
  it("loads old threads and drops the old default system prompt", () => {
    const old = {
      threads: [{
        id: "t",
        title: "x",
        status: "open",
        provider: "claude",
        model: "sonnet",
        createdAt: 0,
        updatedAt: 0,
        session: { provider: "claude", id: "s", totals: { input: 1, cached: 0, output: 1 } },
        messages: [{ id: "m", role: "assistant", text: "ahoj", createdAt: 0, status: "done" }]
      }],
      settings: {
        defaultProvider: "claude",
        defaultModel: "sonnet",
        systemPrompt: "You are a helpful assistant in a chat application. Answer in the user's language.",
        sendKey: "enter",
        theme: "dark"
      }
    }
    const { projects, settings, threads } = migrate(Schema.decodeUnknownSync(AppData)(old))
    expect(settings).toMatchObject({ systemPrompt: "", defaultMode: "ask", theme: "dark" })
    expect(threads[0]).toMatchObject({ mode: "ask", cwd: homedir() })
    // Old threads get a folder so they stay reachable in the sidebar.
    expect(projects.map((p) => p.path)).toEqual([homedir()])
  })
})

const command = (name: string) => ({ name, description: "", argumentHint: "" })

describe("slash commands", () => {
  it("recognises a command but not an ordinary path", () => {
    expect(slashCommand("/review auth only")).toEqual({ name: "review", args: "auth only" })
    expect(slashCommand("/home/me/file is broken")).toBeUndefined()
    expect(buildPrompt([{ id: "1", role: "user", text: "x", createdAt: 0, status: "done" }], "/compact")).toBe("/compact")
  })

  it("puts prefix matches first", () => {
    const found = matchCommands([command("uncompact"), command("compact"), command("review")], "comp")
    expect(found.map((c) => c.name)).toEqual(["compact", "uncompact"])
  })

  it("shows output of local commands that is never streamed", () => {
    const map = claudeMapper()
    const message = { type: "assistant", message: { id: "x", content: [{ type: "text", text: "## Context" }] } }
    expect(map(message)).toEqual([{ type: "delta", block: "x:0", text: "## Context" }])
  })
})

describe("compaction", () => {
  it("does not repeat messages the CLI replays afterwards", () => {
    const map = claudeMapper()
    map({ type: "system", subtype: "compact_boundary" })
    expect(map({ type: "assistant", message: { id: "old", content: [{ type: "text", text: "again" }] } })).toEqual([])
  })
})

describe("search", () => {
  it("ignores case and diacritics and looks inside messages", () => {
    const base = { ...thread, title: "Nový chat", messages: [{ ...thread.messages[0]!, text: "Řešíme žluťoučkého koně" }] }
    expect(searchThreads([base], "zlutoucky")).toHaveLength(0)
    expect(searchThreads([base], "ZLUTOUCK kone")[0]?.snippet).toContain("žluťoučkého")
    expect(searchThreads([base], "novy")[0]?.snippet).toBeUndefined()
  })
})

describe("attachment names", () => {
  it("cannot leave their folder", () => {
    expect(safeName("../../etc/passwd")).toBe("passwd")
    expect(safeName("..\\..\\a b.png")).toBe("a b.png")
    expect(safeName(".bashrc")).toBe("bashrc")
    expect(safeName("..")).toBe("soubor")
  })
})

describe("issue mentions", () => {
  const issues = parseIssues(JSON.stringify([
    { number: 1, title: "Staré", url: "u1", state: "CLOSED" },
    { number: 12, title: "Řešit přihlášení", url: "u12", state: "OPEN" }
  ]))

  it("triggers on # before the caret but not inside words or headings", () => {
    expect(issueTrigger("fix #1", 6)).toEqual({ start: 4, query: "1" })
    expect(issueTrigger("a#1", 3)).toBeUndefined()
    expect(issueTrigger("# Nadpis", 8)).toBeUndefined()
  })

  it("finds by number or title, open ones first", () => {
    expect(matchIssues(issues, "").map((i) => i.number)).toEqual([12, 1])
    expect(matchIssues(issues, "prihl")[0]?.number).toBe(12)
  })

  it("highlights only picked references that are still intact", () => {
    const picked = [{ number: 1, title: "x", url: "u" }]
    expect(splitMentions("#1 a #12", picked).map((p) => Boolean(p.issue))).toEqual([true, false, false])
    expect(mentioned("#12", picked)).toEqual([])
    expect(mentioned("viz #1.", picked)).toEqual(picked)
  })
})

describe("previews", () => {
  it("chooses a renderer by file name", () => {
    expect(["a.PNG", "a.pdf", "a.docx", "a.ts", "Makefile", "a.zip"].map(previewKind))
      .toEqual(["image", "pdf", "office", "text", "text", "none"])
  })
})

const entry = (type: "user" | "assistant", message: unknown, at: string) =>
  ({ type, uuid: at, session_id: "s", message, parent_tool_use_id: null, timestamp: at }) as never

describe("Claude history", () => {
  it("merges one answer, pairs tool results and drops CLI noise", () => {
    const usage = { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 }
    const messages = transcriptMessages([
      entry("user", { content: "<system-reminder>x</system-reminder>Ahoj\n\nAttached files (open them to see their content):\n- /a" }, "2026-01-01T10:00:00Z"),
      entry("assistant", { id: "a", model: "m", usage, content: [{ type: "thinking" }] }, "2026-01-01T10:00:01Z"),
      entry("assistant", {
        id: "a",
        model: "m",
        usage,
        content: [{ type: "tool_use", id: "t", name: "Bash", input: { command: "ls" } }]
      }, "2026-01-01T10:00:02Z"),
      entry("user", { content: [{ type: "tool_result", tool_use_id: "t", content: "out" }] }, "2026-01-01T10:00:03Z"),
      entry("user", { content: "<task-notification>done</task-notification>" }, "2026-01-01T10:00:03Z"),
      entry("assistant", { id: "b", model: "m", usage, content: [{ type: "text", text: "Hotovo" }] }, "2026-01-01T10:00:05Z"),
      entry("user", { content: "<command-name>/compact</command-name>" }, "2026-01-01T10:01:00Z")
    ], 0)
    expect(messages.map((m) => [m.role, m.text])).toEqual([["user", "Ahoj"], ["assistant", "Hotovo"], ["user", "/compact"]])
    expect(messages[1]?.parts?.[0]).toMatchObject({ type: "tool", status: "done", output: "out" })
    // The repeated entry of call "a" is counted once.
    expect(messages[1]?.usage?.output).toBe(6)
    expect(messages[1]?.durationMs).toBe(4000)
  })
})
