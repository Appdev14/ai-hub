import { Data, type Stream } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import type { ProviderInfo, SessionRef, Usage } from "../../shared/schema.ts"

export interface TurnRequest {
  readonly model: string
  readonly prompt: string
  readonly systemPrompt: string
  readonly resume: SessionRef | undefined
  readonly workdir: string
}

export type ProviderEvent =
  | { readonly type: "session"; readonly id: string }
  | { readonly type: "activity"; readonly activity: "thinking" | "writing" | "working" }
  | { readonly type: "delta"; readonly text: string }
  | { readonly type: "usage"; readonly usage: Usage; readonly totals?: Usage }
  | { readonly type: "error"; readonly message: string }
  /** The CLI reported a finished turn. A stream without it did not complete. */
  | { readonly type: "completed" }

export class ProviderError extends Data.TaggedError("ProviderError")<{ readonly message: string }> {}

export interface Provider {
  readonly info: ProviderInfo
  readonly run: (
    request: TurnRequest
  ) => Stream.Stream<ProviderEvent, ProviderError, ChildProcessSpawner.ChildProcessSpawner>
}
