import { Schema } from "effect"

export const ProviderId = Schema.Literals(["claude", "codex", "demo"])
export type ProviderId = typeof ProviderId.Type

export const Usage = Schema.Struct({
  input: Schema.Number,
  cached: Schema.Number,
  output: Schema.Number
})
export type Usage = typeof Usage.Type

export const MessageStatus = Schema.Literals(["streaming", "done", "interrupted", "error"])
export type MessageStatus = typeof MessageStatus.Type

export const Message = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  text: Schema.String,
  createdAt: Schema.Number,
  status: MessageStatus,
  provider: Schema.optionalKey(ProviderId),
  model: Schema.optionalKey(Schema.String),
  durationMs: Schema.optionalKey(Schema.Number),
  usage: Schema.optionalKey(Usage),
  error: Schema.optionalKey(Schema.String)
})
export type Message = typeof Message.Type

/** Native CLI conversation that can be resumed on the next turn. */
export const SessionRef = Schema.Struct({
  provider: ProviderId,
  id: Schema.String,
  /** Cumulative usage reported by the CLI so far (Codex reports totals, not per turn). */
  totals: Schema.optionalKey(Usage)
})
export type SessionRef = typeof SessionRef.Type

export const Thread = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["open", "closed"]),
  provider: ProviderId,
  model: Schema.String,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  messages: Schema.Array(Message),
  session: Schema.optionalKey(SessionRef)
})
export type Thread = typeof Thread.Type

export const Settings = Schema.Struct({
  defaultProvider: ProviderId,
  defaultModel: Schema.String,
  systemPrompt: Schema.String,
  sendKey: Schema.Literals(["enter", "mod-enter"]),
  theme: Schema.Literals(["system", "dark", "light"])
})
export type Settings = typeof Settings.Type

export const AppData = Schema.Struct({
  threads: Schema.Array(Thread),
  settings: Settings
})
export type AppData = typeof AppData.Type

export interface ModelInfo {
  readonly id: string
  readonly label: string
}

export interface ProviderInfo {
  readonly id: ProviderId
  readonly name: string
  readonly available: boolean
  readonly models: ReadonlyArray<ModelInfo>
}

export type Activity = "waiting" | "thinking" | "writing" | "working"

export type ServerEvent =
  | {
      readonly type: "snapshot"
      readonly threads: ReadonlyArray<Thread>
      readonly settings: Settings
      readonly providers: ReadonlyArray<ProviderInfo>
    }
  | { readonly type: "thread"; readonly thread: Thread }
  /** `offset` is the text length before the delta, so applying it twice is harmless. */
  | {
      readonly type: "delta"
      readonly threadId: string
      readonly messageId: string
      readonly offset: number
      readonly text: string
    }
  | { readonly type: "activity"; readonly threadId: string; readonly activity: Activity }
  | { readonly type: "deleted"; readonly threadId: string }
  | { readonly type: "settings"; readonly settings: Settings }

export const CreateThreadBody = Schema.Struct({
  provider: ProviderId,
  model: Schema.String
})

export const UpdateThreadBody = Schema.Struct({
  provider: Schema.optionalKey(ProviderId),
  model: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.Literals(["open", "closed"]))
})
export type UpdateThreadBody = typeof UpdateThreadBody.Type

export const SendMessageBody = Schema.Struct({ text: Schema.String })
