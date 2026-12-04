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


/** A GitHub issue the user picked with "#". */
export const IssueRef = Schema.Struct({ number: Schema.Number, title: Schema.String, url: Schema.String })
export type IssueRef = typeof IssueRef.Type

export interface Issue extends IssueRef {
  readonly state: "OPEN" | "CLOSED"
}

export interface IssueList {
  readonly issues: ReadonlyArray<Issue>
  /** Why there are none, e.g. the folder has no GitHub repository. */
  readonly reason?: string
}

export interface FolderListing {
  readonly path: string
  readonly parent: string | null
  readonly folders: ReadonlyArray<string>
  readonly isRepo: boolean
}

/** A named link to a folder on disk where agents work. Threads point to it through `projectId`. */
export const Project = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  path: Schema.String,
  createdAt: Schema.Number,
  pinnedAt: Schema.optionalKey(Schema.Number),
  archivedAt: Schema.optionalKey(Schema.Number)
})
export type Project = typeof Project.Type

/** A project as the client sees it; `missing` means the folder is gone from disk. */
export interface ProjectInfo extends Project {
  readonly missing: boolean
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
  attachments: Schema.optionalKey(Schema.Array(Attachment)),
  issues: Schema.optionalKey(Schema.Array(IssueRef)),
  effort: Schema.optionalKey(Schema.String)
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

/**
 * Where a thread sits is not stored. It follows from the timestamps below
 * (see `sectionOf` in threads.ts), so every transition is just a timestamp change.
 */
export const Thread = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  provider: ProviderId,
  model: Schema.String,
  /** Reasoning effort; absent means the CLI's own default. */
  effort: Schema.optionalKey(Schema.String),
  /** Absent: a thread without a project, which works in a folder of its own. */
  projectId: Schema.optionalKey(Schema.String),
  cwd: Schema.String,
  mode: PermissionMode,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  /** When the thread last came back to the user; orders Active. */
  returnedAt: Schema.optionalKey(Schema.Number),
  pinnedAt: Schema.optionalKey(Schema.Number),
  /** Manual position among pinned threads, ascending. */
  pinnedOrder: Schema.optionalKey(Schema.Number),
  settledAt: Schema.optionalKey(Schema.Number),
  snoozedUntil: Schema.optionalKey(Schema.Number),
  snoozedAt: Schema.optionalKey(Schema.Number),
  /** Set when a snooze ended by itself or because the agent needed the user. */
  lastSnoozeWakeAt: Schema.optionalKey(Schema.Number),
  /** When the user last opened the thread; decides what counts as unseen. */
  lastVisitedAt: Schema.optionalKey(Schema.Number),
  messages: Schema.Array(Message),
  session: Schema.optionalKey(SessionRef)
})
export type Thread = typeof Thread.Type

export const Settings = Schema.Struct({
  defaultProvider: ProviderId,
  defaultModel: Schema.String,
  defaultEffort: Schema.optionalKey(Schema.String),
  defaultMode: PermissionMode,
  /** Appended to the CLI's own system prompt. */
  systemPrompt: Schema.String,
  sendKey: Schema.Literals(["enter", "mod-enter"]),
  theme: Schema.Literals(["system", "dark", "light"])
})
export type Settings = typeof Settings.Type

/** Bump when the file changes shape in a way old data cannot be read. Older files are set aside. */
export const DATA_VERSION = 2

export const AppData = Schema.Struct({
  version: Schema.Literal(DATA_VERSION),
  threads: Schema.Array(Thread),
  settings: Settings,
  projects: Schema.Array(Project)
})
export type AppData = typeof AppData.Type

export interface ModelInfo {
  readonly id: string
  readonly label: string
  readonly description?: string
  /** Reasoning efforts the model accepts, weakest first. */
  readonly efforts: ReadonlyArray<string>
  readonly older?: boolean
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
      readonly projects: ReadonlyArray<ProjectInfo>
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
  | { readonly type: "projects"; readonly projects: ReadonlyArray<ProjectInfo> }

export const CreateThreadBody = Schema.Struct({
  /** Absent: no project. */
  projectId: Schema.optionalKey(Schema.String),
  provider: ProviderId,
  model: Schema.String
})

export const CreateProjectBody = Schema.Struct({ path: Schema.String })

export const UpdateProjectBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  pinned: Schema.optionalKey(Schema.Boolean),
  archived: Schema.optionalKey(Schema.Boolean),
  /** Only accepted while the current folder is missing. */
  path: Schema.optionalKey(Schema.String)
})
export type UpdateProjectBody = typeof UpdateProjectBody.Type

export const DecisionBody = Schema.Struct({
  behavior: Schema.Literals(["allow", "allow-always", "deny"]),
  answers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String))
})
export type Decision = typeof DecisionBody.Type

export const UpdateThreadBody = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  provider: Schema.optionalKey(ProviderId),
  model: Schema.optionalKey(Schema.String),
  /** Empty string goes back to the CLI default. */
  effort: Schema.optionalKey(Schema.String),
  mode: Schema.optionalKey(PermissionMode),
  /** Only while the thread has no messages. Empty string means no project. */
  projectId: Schema.optionalKey(Schema.String),
  pinned: Schema.optionalKey(Schema.Boolean),
  /** With `pinned: true`: the pinned thread to land in front of; null puts it last. */
  before: Schema.optionalKey(Schema.NullOr(Schema.String)),
  settled: Schema.optionalKey(Schema.Boolean),
  /** A time to wake at; null wakes the thread now. */
  snoozeUntil: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /** The user opened the thread. */
  visited: Schema.optionalKey(Schema.Boolean),
  /** Puts the organizing timestamps back exactly as they were (Undo); null removes one. */
  restore: Schema.optionalKey(Schema.Struct({
    returnedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    pinnedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    pinnedOrder: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    settledAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    snoozedUntil: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    snoozedAt: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    lastSnoozeWakeAt: Schema.optionalKey(Schema.NullOr(Schema.Number))
  }))
})
export type UpdateThreadBody = typeof UpdateThreadBody.Type

export const SendMessageBody = Schema.Struct({
  text: Schema.String,
  attachments: Schema.optionalKey(Schema.Array(Schema.String)),
  issues: Schema.optionalKey(Schema.Array(IssueRef))
})

export const UploadBody = Schema.Struct({
  name: Schema.String,
  /** File content, base64. */
  data: Schema.String
})
