import { useRef, useState, type RefObject } from "react"
import type { Attachment, CommandInfo, ProviderId, Settings } from "../shared/schema.ts"
import { AttachmentList } from "./AttachmentList.tsx"
import { CommandMenu, matchCommands } from "./CommandMenu.tsx"
import { useCommands } from "./useCommands.ts"

interface Props {
  readonly threadId: string
  readonly provider: ProviderId
  readonly cwd: string
  readonly value: string
  readonly attachments: ReadonlyArray<Attachment>
  readonly uploading: number
  readonly running: boolean
  readonly hasQueued: boolean
  readonly sendKey: Settings["sendKey"]
  readonly inputRef: RefObject<HTMLTextAreaElement | null>
  readonly onChange: (value: string) => void
  readonly onFiles: (files: ReadonlyArray<File>) => void
  readonly onRemoveFile: (id: string) => void
  readonly onSend: () => void
  readonly onStop: () => void
  readonly onError: (cause: unknown) => void
}

export function Composer({
  threadId,
  provider,
  cwd,
  value,
  attachments,
  uploading,
  running,
  hasQueued,
  sendKey,
  inputRef,
  onChange,
  onFiles,
  onRemoveFile,
  onSend,
  onStop,
  onError
}: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const [selected, setSelected] = useState(0)
  /** The draft for which the menu was closed with Esc. */
  const [dismissed, setDismissed] = useState<string>()
  const [dragging, setDragging] = useState(false)

  // The menu is open while the command name itself is being typed.
  const typed = /^\/([\w:.-]*)$/.exec(value)?.[1]
  const menuOpen = typed !== undefined && value !== dismissed
  const commands = useCommands(provider, cwd, menuOpen, onError)
  const matches = menuOpen ? matchCommands(commands ?? [], typed) : []
  const index = Math.min(selected, Math.max(0, matches.length - 1))

  const canSend = (value.trim() !== "" || attachments.length > 0) && uploading === 0 && !(running && hasQueued)
  const hint = sendKey === "enter" ? "Enter odešle, Shift+Enter nový řádek" : "Ctrl/⌘+Enter odešle"

  const pick = (command: CommandInfo) => {
    onChange(`/${command.name} `)
    setSelected(0)
    inputRef.current?.focus()
  }

  return (
    <form
      className={`composer column${dragging ? " dragging" : ""}`}
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSend()
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        onFiles([...event.dataTransfer.files])
      }}
    >
      {menuOpen && <CommandMenu commands={commands} matches={matches} selected={index} onPick={pick} />}
      <AttachmentList threadId={threadId} attachments={attachments} onRemove={onRemoveFile} />
      {uploading > 0 && <p className="empty">Nahrávám…</p>}
      <textarea
        ref={inputRef}
        aria-label="Zpráva"
        aria-controls={menuOpen ? "command-menu" : undefined}
        placeholder="Napiš prompt, / pro příkazy…"
        rows={3}
        value={value}
        onChange={(event) => {
          setSelected(0)
          onChange(event.target.value)
        }}
        onPaste={(event) => {
          const files = [...event.clipboardData.files]
          if (files.length === 0) return
          event.preventDefault()
          onFiles(files)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (menuOpen) {
            if (event.key === "Escape") {
              // Closes only the menu, not the running answer.
              event.preventDefault()
              event.stopPropagation()
              setDismissed(value)
              return
            }
            if (matches.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault()
              const step = event.key === "ArrowDown" ? 1 : -1
              setSelected((index + step + matches.length) % matches.length)
              return
            }
            const command = matches[index]
            // A fully typed command without arguments is sent straight away.
            const complete = command?.name === typed && !command.argumentHint
            if (command && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !complete))) {
              event.preventDefault()
              pick(command)
              return
            }
          }
          if (event.key !== "Enter") return
          const send = sendKey === "enter" ? !event.shiftKey : event.ctrlKey || event.metaKey
          if (!send) return
          event.preventDefault()
          if (canSend) onSend()
        }}
      />
      <div className="composer-bar">
        <button type="button" aria-label="Přiložit soubor" onClick={() => picker.current?.click()}>
          📎
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            onFiles([...(event.target.files ?? [])])
            event.target.value = ""
          }}
        />
        <span>
          {hint}
          {running && " · Esc přeruší"}
        </span>
        {running && (
          <button type="button" className="danger" onClick={onStop}>
            ■ Přerušit
          </button>
        )}
        <button type="submit" className="primary" disabled={!canSend}>
          {running ? "Zařadit" : "Odeslat"}
        </button>
      </div>
    </form>
  )
}
