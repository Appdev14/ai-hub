import { useEffect, useRef, useState } from "react"
import type { Approval, ProjectInfo, Thread, UpdateThreadBody } from "../shared/schema.ts"
import { badgeOf, sectionOf } from "../shared/threads.ts"
import { formatTokens, sumUsage } from "./format.ts"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"
import { SnoozeMenu, when } from "./SnoozeMenu.tsx"

interface Props {
  /** Absent in a new thread that is still a draft. */
  readonly thread: Thread | undefined
  readonly project: ProjectInfo | undefined
  readonly approvals: ReadonlyArray<Approval>
  readonly onToggleSidebar: () => void
  readonly onRename: (title: string) => void
  readonly onOrganize: (thread: Thread, patch: UpdateThreadBody, label: string) => void
  readonly onDelete: (thread: Thread) => void
}

export function Topbar({ thread, project, approvals, onToggleSidebar, onRename, onOrganize, onDelete }: Props) {
  const [menu, setMenu] = useState<{ kind: "thread" | "snooze"; anchor: Anchor }>()
  const [renaming, setRenaming] = useState(false)
  const [now] = useState(Date.now)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming) field.current?.select()
  }, [renaming])

  const badge = thread && project?.missing
    ? { className: "bs-amber", text: "Adresář nenalezen" }
    : thread
    ? ({
      approval: { className: "bs-approval", text: "Čeká na schválení" },
      question: { className: "bs-question", text: "Otázka agenta" },
      working: { className: "bs-working", text: "Pracuje" },
      failed: { className: "bs-failed", text: "Selhalo" }
    } as const)[(badgeOf(thread, approvals) ?? "") as "approval" | "question" | "working" | "failed"]
    : undefined

  const total = thread ? sumUsage(thread) : undefined
  const section = thread ? sectionOf(thread, now) : undefined
  const run = (patch: UpdateThreadBody, label: string) => {
    if (!thread) return
    setMenu(undefined)
    onOrganize(thread, patch, label)
  }

  return (
    <header className="top">
      <button type="button" className="icon-btn" title="Sidebar (Ctrl+B)" aria-label="Sidebar" onClick={onToggleSidebar}>
        <Icon name="panel" />
      </button>
      <div className="crumb">
        {thread && (
          <>
            <span className="pr">
              <Icon name="folder" size="s" />
              {project?.name ?? "bez projektu"}
            </span>
            <span className="sep">/</span>
          </>
        )}
        {!thread ? (
          <span className="ttl">
            <span style={{ color: "var(--muted)" }}>Nový thread</span>
          </span>
        ) : renaming ? (
          <input
            ref={field}
            className="ttl rename"
            aria-label="Název threadu"
            defaultValue={thread.title}
            onBlur={(event) => {
              setRenaming(false)
              const next = event.target.value.trim()
              if (next && next !== thread.title) onRename(next)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur()
              if (event.key === "Escape") {
                event.stopPropagation()
                event.currentTarget.value = thread.title
                event.currentTarget.blur()
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="ttl"
            aria-haspopup="menu"
            aria-expanded={menu?.kind === "thread"}
            onClick={(event) => setMenu({ kind: "thread", anchor: anchorOf(event.currentTarget) })}
          >
            <span>{thread.title}</span>
            <Icon name="chev-d" size="x" />
          </button>
        )}
      </div>
      {badge && <span className={`badge-state ${badge.className}`}>{badge.text}</span>}
      <span className="grow" />
      {total && total.input + total.output > 0 && (
        <span className="total" title={`z toho z cache: ${formatTokens(total.cached)}`}>
          Σ ↑ {formatTokens(total.input)} · ↓ {formatTokens(total.output)}
        </span>
      )}
      {thread && menu?.kind === "thread" && (
        <Popover anchor={menu.anchor} onClose={() => setMenu(undefined)} label="Thread">
          {section === "pinned" ? (
            <button type="button" className="mi" onClick={() => run({ pinned: false }, "Thread unpinned")}>
              <Icon name="pin" size="s" />
              Odepnout
            </button>
          ) : (
            <button type="button" className="mi" onClick={() => run({ pinned: true }, "Thread pinned")}>
              <Icon name="pin" size="s" />
              Připnout
            </button>
          )}
          {section === "snoozed" ? (
            <button type="button" className="mi" onClick={() => run({ snoozeUntil: null }, "Thread woken")}>
              <Icon name="bell" size="s" />
              Wake thread
            </button>
          ) : (
            <button type="button" className="mi" onClick={() => menu && setMenu({ kind: "snooze", anchor: menu.anchor })}>
              <Icon name="clock" size="s" />
              Snooze…
            </button>
          )}
          {section === "settled" ? (
            <button type="button" className="mi" onClick={() => run({ settled: false }, "Thread un-settled")}>
              <Icon name="up" size="s" />
              Un-settle thread
            </button>
          ) : (
            <button type="button" className="mi" onClick={() => run({ settled: true }, "Thread settled")}>
              <Icon name="check" size="s" />
              Settle thread
              <span className="kb">Ctrl ⇧ S</span>
            </button>
          )}
          <hr />
          <button
            type="button"
            className="mi"
            onClick={() => {
              setMenu(undefined)
              setRenaming(true)
            }}
          >
            <Icon name="edit" size="s" />
            Přejmenovat
          </button>
          <button
            type="button"
            className="mi"
            onClick={() => {
              setMenu(undefined)
              void navigator.clipboard?.writeText(`${location.origin}/#${thread.id}`)
            }}
          >
            <Icon name="copy" size="s" />
            Zkopírovat odkaz
          </button>
          <hr />
          <button
            type="button"
            className="mi danger"
            onClick={() => {
              setMenu(undefined)
              onDelete(thread)
            }}
          >
            <Icon name="trash" size="s" />
            Smazat thread
          </button>
        </Popover>
      )}
      {thread && menu?.kind === "snooze" && (
        <SnoozeMenu
          anchor={menu.anchor}
          onClose={() => setMenu(undefined)}
          onPick={(at) => run({ snoozeUntil: at }, `Snoozed do ${when(at)}`)}
        />
      )}
    </header>
  )
}
