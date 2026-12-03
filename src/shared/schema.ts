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

/**
 * - plan: look only
 * - ask: ask before commands and edits
 * - auto-edit: edit files freely, ask for the rest
 * - full: never ask, no sandbox
 */
export const PermissionMode = Schema.Literals(["plan", "ask", "auto-edit", "full"])
export type PermissionMode = typeof PermissionMode.Type

export const TextPart = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })

export const ToolPart = Schema.Struct({
  type: Schema.Literal("tool"),
  id: Schema.String,
  name: Schema.String,
  summary: Schema.String,
  status: Schema.Literals(["running", "done", "error", "denied", "interrupted"]),
  detail: Schema.optionalKey(Schema.String),
  output: Schema.optionalKey(Schema.String)
})
export type ToolPart = typeof ToolPart.Type

export const Part = Schema.Union([TextPart, ToolPart])
export type Part = typeof Part.Type

export const Attachment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mime: Schema.String,
  size: Schema.Number
})
export type Attachment = typeof Attachment.Type

export interface CommandInfo {
  /** Without the leading slash. */
  readonly name: string
  readonly description: string
  readonly argumentHint: string
}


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
  /** Answer as an ordered mix of text and tool calls. `text` holds the text alone. */
  parts: Schema.optionalKey(Schema.Array(Part)),
  error: Schema.optionalKey(Schema.String),
  attachments: Schema.optionalKey(Schema.Array(Attachment))
})
export type Message = typeof Message.Type

/** Native CLI conversation that can be resumed on the next turn. */
export const SessionRef = Schema.Struct({
  provider: ProviderId,
  id: Schema.String,
  /** CLI sessions belong to the folder they were started in. */
  cwd: Schema.optionalKey(Schema.String)
})
export type SessionRef = typeof SessionRef.Type

export const Thread = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["open", "closed"]),
  provider: ProviderId,
  model: Schema.String,
  cwd: Schema.String,
  mode: PermissionMode,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  messages: Schema.Array(Message),
  session: Schema.optionalKey(SessionRef)
})
export type Thread = typeof Thread.Type

export const Settings = Schema.Struct({
  defaultProvider: ProviderId,
  defaultModel: Schema.String,
  defaultCwd: Schema.String,
  defaultMode: PermissionMode,
  /** Appended to the CLI's own system prompt. */
  systemPrompt: Schema.String,
  sendKey: Schema.Literals(["enter", "mod-enter"]),
  theme: Schema.Literals(["system", "dark", "light"])
})
export type Settings = typeof Settings.Type

/** What is on disk. Fields added after the first version are optional here. */
export const AppData = Schema.Struct({
  threads: Schema.Array(
    Schema.Struct({
      ...Thread.fields,
      cwd: Schema.optionalKey(Schema.String),
      mode: Schema.optionalKey(PermissionMode)
    })
  ),
  settings: Schema.Struct({
    ...Settings.fields,
    defaultCwd: Schema.optionalKey(Schema.String),
    defaultMode: Schema.optionalKey(PermissionMode)
  })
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

export interface Question {
  readonly id: string
  readonly question: string
  readonly multiSelect: boolean
  readonly options: ReadonlyArray<{ readonly label: string; readonly description: string }>
}

/** Something the agent is waiting on the user for. Never persisted. */
export interface Approval {
  readonly id: string
  readonly title: string
  readonly detail: string
  /** Whether "allow for this chat" makes sense. */
  readonly canRemember: boolean
  /** Present when the agent asks questions instead of permission. */
  readonly questions?: ReadonlyArray<Question>
}

export type ServerEvent =
  | {
      readonly type: "snapshot"
      readonly threads: ReadonlyArray<Thread>
      readonly settings: Settings
      readonly providers: ReadonlyArray<ProviderInfo>
      readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
    }
  | { readonly type: "approvals"; readonly threadId: string; readonly approvals: ReadonlyArray<Approval> }
  | {
      readonly type: "part"
      readonly threadId: string
      readonly messageId: string
      readonly index: number
      readonly part: Part
    }
  | { readonly type: "thread"; readonly thread: Thread }
  /** `offset` is the text length before the delta, so applying it twice is harmless. */
  | {
      readonly type: "delta"
      readonly threadId: string
      readonly messageId: string
      readonly index: number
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

export const DecisionBody = Schema.Struct({
  behavior: Schema.Literals(["allow", "allow-always", "deny"]),
  answers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
})
export type Decision = typeof DecisionBody.Type

export const UpdateThreadBody = Schema.Struct({
  provider: Schema.optionalKey(ProviderId),
  model: Schema.optionalKey(Schema.String),
  cwd: Schema.optionalKey(Schema.String),
  mode: Schema.optionalKey(PermissionMode),
  status: Schema.optionalKey(Schema.Literals(["open", "closed"]))
})
export type UpdateThreadBody = typeof UpdateThreadBody.Type

export const SendMessageBody = Schema.Struct({
  text: Schema.String,
  attachments: Schema.optionalKey(Schema.Array(Schema.String))
})

export const UploadBody = Schema.Struct({
  name: Schema.String,
  /** File content, base64. */
  data: Schema.String
})
