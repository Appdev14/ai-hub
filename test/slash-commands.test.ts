import { describe, expect, it } from "vitest"
import { buildPrompt } from "../src/server/prompt.ts"
import { slashCommand } from "../src/server/providers/util.ts"
import { replaceSlashCommand, slashTrigger } from "../src/web/triggers.ts"

describe("slash commands", () => {
  it("finds a command after ordinary text and moves surrounding words into its arguments", () => {
    expect(slashCommand("Ahoj /review focus me")).toEqual({ name: "review", args: "Ahoj focus me" })
    expect(slashCommand("/review focus me")).toEqual({ name: "review", args: "focus me" })
  })

  it("does not mistake an absolute path for a slash command", () => {
    expect(slashCommand("Open /home/me/file")).toBeUndefined()
  })

  it("normalises inline commands before replaying history", () => {
    const history = [{ id: "1", role: "user" as const, text: "older context", createdAt: 0, status: "done" as const }]
    expect(buildPrompt([], "Ahoj /compact")).toBe("/compact Ahoj")
    expect(buildPrompt(history, "Ahoj /review focus me")).toBe("/review Ahoj focus me")
  })

  it("opens the command menu at the caret after ordinary text", () => {
    expect(slashTrigger("Ahoj /rev", 9)).toEqual({ start: 5, query: "rev" })
    expect(slashTrigger("/rev", 4)).toEqual({ start: 0, query: "rev" })
    expect(slashTrigger("Ahoj/rev", 8)).toBeUndefined()
    expect(slashTrigger("Ahoj /rev", 7)).toBeUndefined()
    expect(slashTrigger("Ahoj /rev/path", 9)).toBeUndefined()
  })

  it("completes the slash token without dropping text before or after it", () => {
    const draft = "Před /rev zadní text"
    const trigger = slashTrigger(draft, 9)
    expect(trigger).toEqual({ start: 5, query: "rev" })
    expect(replaceSlashCommand(draft, trigger!.start, 9, "review")).toEqual({
      value: "Před /review zadní text",
      caret: 13
    })
  })

  it("still dispatches a dismissed inline command when the menu is no longer open", () => {
    // Escape only hides the UI menu; sending the unchanged draft still resolves its command.
    expect(buildPrompt([], "Ahoj /review")).toBe("/review Ahoj")
  })
})
