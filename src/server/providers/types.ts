import type {
  Approval,
  Attachment,
  CommandInfo,
  Decision,
  PermissionMode,
  ProviderInfo,
  ToolPart,
  Usage
} from "../../shared/schema.ts"

export type StoredFile = Attachment & { readonly path: string }

export type ProviderEvent =
  | { readonly type: "session"; readonly id: string }
  | { readonly type: "activity"; readonly activity: "thinking" | "writing" | "working" }
  /** Text deltas with the same `block` belong to one paragraph of the answer. */
  | { readonly type: "delta"; readonly block: string; readonly text: string }
  /** Creates or updates the tool call with this id; omitted fields are kept. */
  | { readonly type: "tool"; readonly tool: Pick<ToolPart, "id"> & Partial<ToolPart> }
  | { readonly type: "usage"; readonly usage: Usage }
  | { readonly type: "error"; readonly message: string }
  /** The CLI reported a finished turn. A run without it did not complete. */
  | { readonly type: "completed" }

export type ApprovalRequest = Omit<Approval, "id"> & {
  /** Identical keys are auto-allowed after "allow for this chat". */
  readonly rememberKey?: string
}

export interface TurnRequest {
  readonly model: string
  readonly effort: string | undefined
  readonly prompt: string
  /** Files attached to this message, already saved to disk. */
  readonly files: ReadonlyArray<StoredFile>
  /** Extra instructions on top of the CLI's own system prompt. */
  readonly instructions: string
  readonly resume: string | undefined
  readonly cwd: string
  readonly mode: PermissionMode
  /** Aborted when the user interrupts. `run` must stop the CLI and then settle. */
  readonly signal: AbortSignal
  readonly emit: (event: ProviderEvent) => void
  readonly ask: (request: ApprovalRequest) => Promise<Decision>
}

export interface Provider {
  readonly info: ProviderInfo
  readonly run: (request: TurnRequest) => Promise<void>
  /** Slash commands available in the given folder. */
  readonly commands: (cwd: string) => Promise<ReadonlyArray<CommandInfo>>
}
