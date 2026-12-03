import { setTimeout as sleep } from "node:timers/promises"
import type { Provider } from "./types.ts"

/** Offline fake model, so the UI can be tried without spending any tokens. */
export const demoProvider: Provider = {
  info: {
    id: "demo",
    name: "Demo (bez AI)",
    available: true,
    models: [
      { id: "demo-fast", label: "Demo rychlé", efforts: ["low", "high"] },
      { id: "demo-slow", label: "Demo pomalé", efforts: [] }
    ]
  },
  commands: async () => [{ name: "tool", description: "Ukáže schvalování příkazu", argumentHint: "" }],
  run: async ({ ask, emit, mode, model, prompt, signal }) => {
    const slow = model === "demo-slow"
    const lastLine = prompt.trim().split("\n").at(-1) ?? ""
    const words = `Tohle je **demo** odpověď, žádná AI za ní není. Napsal(a) jsi: „${lastLine}“. `
      .repeat(slow ? 8 : 1)
      .split(/(?<= )/)
    emit({ type: "session", id: "demo-session" })
    emit({ type: "activity", activity: "thinking" })
    try {
      // "/tool" shows the approval flow without a real command.
      if (lastLine.startsWith("/tool")) {
        const tool = { id: "demo-tool", name: "Bash", summary: "echo ahoj", detail: "echo ahoj" }
        emit({ type: "tool", tool: { ...tool, status: "running" } })
        const allowed = mode === "full" ||
          (await ask({
            title: "Demo chce spustit příkaz",
            detail: "echo ahoj",
            canRemember: true,
            rememberKey: "demo"
          })).behavior !== "deny"
        if (signal.aborted) return
        emit({ type: "tool", tool: { id: tool.id, status: allowed ? "done" : "denied", output: allowed ? "ahoj" : "" } })
      }
      for (const text of words) {
        await sleep(slow ? 150 : 40, undefined, { signal })
        emit({ type: "delta", block: "text", text })
      }
    } catch (error) {
      if (signal.aborted) return
      throw error
    }
    emit({ type: "usage", usage: { input: Math.ceil(prompt.length / 4), cached: 0, output: words.length } })
    emit({ type: "completed" })
  }
}
