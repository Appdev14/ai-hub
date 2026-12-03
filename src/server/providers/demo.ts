import { Effect, Stream } from "effect"
import type { Provider, ProviderEvent } from "./types.ts"

/** Offline fake model, so the UI can be tried without spending any tokens. */
export const demoProvider: Provider = {
  info: {
    id: "demo",
    name: "Demo (bez AI)",
    available: true,
    models: [
      { id: "demo-fast", label: "Demo rychlé" },
      { id: "demo-slow", label: "Demo pomalé" }
    ]
  },
  run: (request) => {
    const slow = request.model === "demo-slow"
    const lastLine = request.prompt.trim().split("\n").at(-1) ?? ""
    const words = `Tohle je **demo** odpověď, žádná AI za ní není. Napsal(a) jsi: „${lastLine}“. `
      .repeat(slow ? 8 : 1)
      .split(/(?<= )/)
    const head: ReadonlyArray<ProviderEvent> = [
      { type: "session", id: "demo-session" },
      { type: "activity", activity: "thinking" }
    ]
    const tail: ReadonlyArray<ProviderEvent> = [
      {
        type: "usage",
        usage: { input: Math.ceil(request.prompt.length / 4), cached: 0, output: words.length }
      },
      { type: "completed" }
    ]
    return Stream.fromIterable(head).pipe(
      Stream.concat(
        Stream.fromIterable(words).pipe(
          Stream.mapEffect((text) =>
            Effect.as(Effect.sleep(slow ? "150 millis" : "40 millis"), { type: "delta", text } as const)
          )
        )
      ),
      Stream.concat(Stream.fromIterable(tail))
    )
  }
}
