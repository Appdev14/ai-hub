import { useRef, useState, type ReactNode, type RefObject } from "react"
import type { Attachment, IssueRef, ProviderId, Settings } from "../shared/schema.ts"
import { AttachmentList } from "./AttachmentList.tsx"
import { Icon } from "./Icon.tsx"
import { SuggestMenu, type Suggestion } from "./SuggestMenu.tsx"
import { issueTrigger, matchCommands, matchIssues, slashTrigger, splitMentions } from "./triggers.ts"
import { useCommands } from "./useCommands.ts"
import { useIssues } from "./useIssues.ts"

interface Props {
  readonly threadId: string
  readonly provider: ProviderId
  readonly cwd: string
  readonly value: string
  readonly issues: ReadonlyArray<IssueRef>
  readonly attachments: ReadonlyArray<Attachment>
  readonly uploading: number
  readonly running: boolean
  readonly hasQueued: boolean
  readonly sendKey: Settings["sendKey"]
  /** Model, effort and permission chips, shown in the footer. */
  readonly chips: ReactNode
  readonly placeholder: string
  /** Why writing is not possible right now; the box is then locked. */
  readonly locked: string | undefined
  /** "#" offers issues of the folder's GitHub repository; a thread without a project has none. */
  readonly issuesEnabled: boolean
  readonly inputRef: RefObject<HTMLTextAreaElement | null>
  readonly onChange: (value: string) => void
  readonly onPickIssue: (issue: IssueRef) => void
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
  issues,
  attachments,
  uploading,
  running,
  hasQueued,
  sendKey,
  chips,
  placeholder,
  locked,
  issuesEnabled,
  inputRef,
  onChange,
  onPickIssue,
  onFiles,
  onRemoveFile,
  onSend,
  onStop,
  onError
}: Props) {
  const picker = useRef<HTMLInputElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(0)
  const [caret, setCaret] = useState(value.length)
  /** The draft for which the "/" menu was closed with Esc. */
  const [dismissed, setDismissed] = useState<string>()
  /** Position of a "#" the user closed the menu for; it stays plain text. */
  const [plainHash, setPlainHash] = useState<number>()
  const [dragging, setDragging] = useState(false)

  // "/" can introduce a command anywhere at the caret; dismissal only hides the menu.
  const slash = slashTrigger(value, caret)
  const typed = slash?.query
  const commandOpen = slash !== undefined && value !== dismissed
  const hash = issueTrigger(value, caret)
  const issueOpen = issuesEnabled && !commandOpen && hash !== undefined && hash.start !== plainHash
  const menuOpen = commandOpen || issueOpen

  const commands = useCommands(provider, cwd, commandOpen, onError)
  const issueList = useIssues(cwd, issueOpen)
  const commandMatches = commandOpen ? matchCommands(commands ?? [], typed) : []
  const issueMatches = issueOpen ? matchIssues(issueList?.issues ?? [], hash.query) : []

  const items: ReadonlyArray<Suggestion> = commandOpen
    ? commandMatches.map((c) => ({
      key: c.name,
      primary: `/${c.name}`,
      hint: c.argumentHint,
      description: c.description
    }))
    : issueMatches.map((i) => ({
      key: String(i.number),
      primary: `#${i.number}`,
      ...(i.state === "CLOSED" ? { hint: "uzavřené" } : {}),
      description: i.title
    }))
  const message = commandOpen
    ? commands === undefined
      ? "Načítám příkazy…"
      : items.length === 0 ? "Žádný takový příkaz." : undefined
    : issueList === undefined
    ? "Načítám issues…"
    : issueList.reason ?? (items.length === 0 ? "Žádné takové issue." : undefined)
  const index = Math.min(selected, Math.max(0, items.length - 1))

  const canSend = (value.trim() !== "" || attachments.length > 0) && uploading === 0 && !(running && hasQueued) && !locked
  const hint = sendKey === "enter" ? "Enter odešle · Shift+Enter nový řádek" : "Ctrl/⌘+Enter odešle"

  const pick = (key: string) => {
    setSelected(0)
    if (commandOpen && slash) {
      const inserted = "/" + key + " "
      const suffix = value.slice(caret).replace(/^ /, "")
      const nextValue = value.slice(0, slash.start) + inserted + suffix
      onChange(nextValue)
      const next = slash.start + inserted.length
      setCaret(next)
      setDismissed(undefined)
      // The controlled value is applied first, then the caret can move behind the reference.
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(next, next))
    } else {
      const issue = issueMatches.find((i) => String(i.number) === key)
      if (!issue || !hash) return
      const inserted = `#${issue.number} `
      onChange(value.slice(0, hash.start) + inserted + value.slice(caret).replace(/^ /, ""))
      onPickIssue({ number: issue.number, title: issue.title, url: issue.url })
      const next = hash.start + inserted.length
      setCaret(next)
      // The controlled value is applied first, then the caret can move behind the reference.
      requestAnimationFrame(() => inputRef.current?.setSelectionRange(next, next))
    }
    inputRef.current?.focus()
  }

  return (
    <form
      className={`composer${dragging ? " dragging" : ""}${locked ? " locked" : ""}`}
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
      {menuOpen && (
        <SuggestMenu
          label={commandOpen ? "Příkazy" : "Issues"}
          items={items}
          message={message}
          selected={index}
          onPick={pick}
        />
      )}
      <AttachmentList threadId={threadId} attachments={attachments} onRemove={onRemoveFile} />
      {uploading > 0 && <p className="empty" style={{ margin: "0 0 4px" }}>Nahrávám…</p>}
      <div className="editor">
        {/* A textarea cannot style parts of its text, so this copy behind it paints the highlights. */}
        <div ref={mirror} className="editor-mirror" aria-hidden="true">
          {splitMentions(value, issues).map((segment, at) =>
            segment.issue ? (
              // oxlint-disable-next-line react/no-array-index-key
              <mark key={at}>{segment.text}</mark>
            ) : (
              // oxlint-disable-next-line react/no-array-index-key
              <span key={at}>{segment.text}</span>
            )
          )}
          {"\n"}
        </div>
        <textarea
          ref={inputRef}
          aria-label="Zpráva"
          aria-controls={menuOpen ? "suggest-menu" : undefined}
          placeholder={locked ?? placeholder}
          disabled={locked !== undefined}
          rows={2}
          value={value}
          onChange={(event) => {
            setSelected(0)
            setCaret(event.target.selectionStart)
            // Deleting the dismissed "#" forgets the dismissal.
            if (plainHash !== undefined && event.target.value[plainHash] !== "#") setPlainHash(undefined)
            onChange(event.target.value)
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onScroll={(event) => {
            if (mirror.current) mirror.current.scrollTop = event.currentTarget.scrollTop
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
                if (commandOpen) setDismissed(value)
                else setPlainHash(hash?.start)
                return
              }
              if (items.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault()
                const step = event.key === "ArrowDown" ? 1 : -1
                setSelected((index + step + items.length) % items.length)
                return
              }
              const item = items[index]
              // A fully typed command without arguments is sent straight away.
              const complete = commandOpen && item?.key === typed && !item.hint
              if (item && (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !complete))) {
                event.preventDefault()
                pick(item.key)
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
      </div>
      <div className="cf">
        <button type="button" className="icon-btn" aria-label="Přiložit soubor" title="Přiložit soubor" disabled={locked !== undefined} onClick={() => picker.current?.click()}>
          <Icon name="clip" />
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
        {chips}
        <span className="grow" />
        <span className="note">{running ? "Esc přeruší · " : ""}{hint}</span>
        {running && (
          <button type="button" className="send stop" aria-label="Přerušit" title="Přerušit (Esc)" onClick={onStop}>
            <Icon name="stop" size="s" />
          </button>
        )}
        <button type="submit" className="send" aria-label={running ? "Zařadit" : "Odeslat"} title={running ? "Zařadit do fronty" : "Odeslat"} disabled={!canSend}>
          <Icon name="up" />
        </button>
      </div>
    </form>
  )
}
