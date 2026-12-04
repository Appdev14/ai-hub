import { useEffect, useState, type DragEvent, type RefObject } from "react"
import type { Activity, Approval, ProjectInfo, Thread, UpdateThreadBody } from "../shared/schema.ts"
import { badgeOf, groupThreads, sectionOf, type Badge, type Section } from "../shared/threads.ts"
import { DuchIcon } from "./DuchIcon.tsx"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, pointAnchor, type Anchor } from "./Popover.tsx"
import { searchThreads } from "./search.ts"
import { SnoozeMenu, when } from "./SnoozeMenu.tsx"

export const folderName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? "/"

const SETTLED_SHOWN = 10

const badgeLabel: Record<Badge, string> = {
  approval: "Čeká na schválení",
  question: "Otázka agenta",
  working: "Pracuje",
  failed: "Selhalo",
  woke: "Woke",
  done: "Dokončeno"
}

type Organize = (thread: Thread, patch: UpdateThreadBody, label: string) => void

interface Props {
  readonly threads: ReadonlyArray<Thread>
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly activity: Readonly<Record<string, Activity>>
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly selectedId: string | undefined
  readonly searchRef: RefObject<HTMLInputElement | null>
  readonly onSelect: (id: string) => void
  readonly onNewThread: (anchor: Anchor) => void
  readonly onOrganize: Organize
  readonly onHide: () => void
  readonly onSettings: () => void
  readonly onResize: (width: number) => void
}

interface RowProps {
  readonly thread: Thread
  readonly section: Section
  readonly project: string
  readonly badge: Badge | undefined
  readonly activity: Activity | undefined
  readonly selected: boolean
  readonly menuOpen: boolean
  readonly dragging: boolean
  readonly marked: boolean
  readonly snippet: string | undefined
  readonly onSelect: () => void
  readonly onSnooze: (anchor: Anchor) => void
  readonly onContext: (anchor: Anchor) => void
  readonly onOrganize: Organize
  readonly onDragStart: () => void
  readonly onDragEnd: () => void
  readonly onDropBefore: (event: DragEvent) => void
  readonly onDragOverRow: () => void
}

function ThreadRow({
  thread,
  section,
  project,
  badge,
  activity,
  selected,
  menuOpen,
  dragging,
  marked,
  snippet,
  onSelect,
  onSnooze,
  onContext,
  onOrganize,
  onDragStart,
  onDragEnd,
  onDropBefore,
  onDragOverRow
}: RowProps) {
  const needs = badge === "approval" || badge === "question" || badge === "failed" || badge === "woke"
  const slot = badge === "working"
    ? <DuchIcon fast={activity === "thinking"} size={14} />
    : badge === "woke"
    ? <span className="pill">Woke</span>
    : badge
    ? <span className={`dot ${badge}`} />
    : null
  const settle = (event: { stopPropagation: () => void }) => {
    event.stopPropagation()
    onOrganize(thread, { settled: true }, "Thread settled")
  }
  return (
    <div
      className={["row", needs && "attn", menuOpen && "menuopen", dragging && "drag", marked && "ins"].filter(Boolean).join(" ")}
      role="button"
      tabIndex={0}
      draggable
      aria-current={selected ? "true" : undefined}
      title={[project, badge && badgeLabel[badge], thread.snoozedUntil ? `do ${when(thread.snoozedUntil)}` : ""]
        .filter(Boolean)
        .join(" · ")}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          onSelect()
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        onContext(pointAnchor(event))
      }}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", thread.id)
        onDragStart()
      }}
      onDragEnd={onDragEnd}
      onDragOver={() => section === "pinned" && onDragOverRow()}
      onDrop={onDropBefore}
    >
      <div className="main">
        <span className="t">{thread.title}</span>
        <span className="pj">{project}</span>
        {snippet && <span className="snippet">{snippet}</span>}
      </div>
      <div className="slot">
        <span className="st-slot">{slot}</span>
        <span className="acts">
          {section === "settled" ? (
            <button
              type="button"
              className="icon-btn"
              title="Un-settle"
              aria-label={`Un-settle: ${thread.title}`}
              onClick={(event) => {
                event.stopPropagation()
                onOrganize(thread, { settled: false }, "Thread un-settled")
              }}
            >
              <Icon name="up" size="s" />
            </button>
          ) : section === "snoozed" ? (
            <button
              type="button"
              className="icon-btn"
              title="Wake thread"
              aria-label={`Wake: ${thread.title}`}
              onClick={(event) => {
                event.stopPropagation()
                onOrganize(thread, { snoozeUntil: null }, "Thread woken")
              }}
            >
              <Icon name="bell" size="s" />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn"
              title="Snooze"
              aria-label={`Snooze: ${thread.title}`}
              onClick={(event) => {
                event.stopPropagation()
                onSnooze(anchorOf(event.currentTarget))
              }}
            >
              <Icon name="clock" size="s" />
            </button>
          )}
          {section !== "settled" && (
            <button
              type="button"
              className="icon-btn"
              title="Settle (Ctrl+Shift+S)"
              aria-label={`Settle: ${thread.title}`}
              onClick={settle}
            >
              <Icon name="check" size="s" />
            </button>
          )}
        </span>
      </div>
    </div>
  )
}

type Menu =
  | { readonly kind: "snooze"; readonly thread: Thread; readonly anchor: Anchor }
  | { readonly kind: "context"; readonly thread: Thread; readonly anchor: Anchor }

const verbFor = (from: Section, to: Section): string | undefined => {
  if (from === to) return to === "pinned" ? "Přeřadit" : undefined
  if (to === "pinned") return "Připnout"
  if (to === "settled") return "Settle"
  if (to === "active") return from === "pinned" ? "Odepnout" : from === "settled" ? "Un-settle" : "Wake"
  return undefined
}

const shelfKey = "ai-hub.shelves"
const readShelves = (): Record<string, boolean> => {
  try {
    return JSON.parse(localStorage.getItem(shelfKey) ?? "{}") as Record<string, boolean>
  } catch {
    return {}
  }
}

/** Follows the pointer horizontally until it is released. */
const trackPointer = (onMove: (x: number) => void) => {
  const move = (e: PointerEvent) => onMove(e.clientX)
  const up = () => {
    window.removeEventListener("pointermove", move)
    window.removeEventListener("pointerup", up)
  }
  window.addEventListener("pointermove", move)
  window.addEventListener("pointerup", up)
}

export function Sidebar({
  threads,
  projects,
  activity,
  approvals,
  selectedId,
  searchRef,
  onSelect,
  onNewThread,
  onOrganize,
  onHide,
  onSettings,
  onResize
}: Props) {
  const [query, setQuery] = useState("")
  const [shelves, setShelves] = useState<Record<string, boolean>>(readShelves)
  const [moreSettled, setMoreSettled] = useState(false)
  const [menu, setMenu] = useState<Menu>()
  const [drag, setDrag] = useState<string>()
  const [over, setOver] = useState<Section | undefined>()
  /** The pinned row a dragged thread would land in front of. */
  const [before, setBefore] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)

  // Sections depend on the clock: a snooze ends without any event for the sidebar.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [])

  const projectName = (thread: Thread) =>
    (thread.projectId ? projects.find((p) => p.id === thread.projectId)?.name : undefined) ?? "bez projektu"

  const searching = query.trim() !== ""
  const hits = searchThreads(threads.filter((t) => t.messages.length > 0), query, projectName)
  const snippets = new Map(hits.map((h) => [h.thread.id, h.snippet]))
  const sections = groupThreads(hits.map((h) => h.thread), now, approvals)
  const total = threads.filter((t) => t.messages.length > 0).length

  const toggleShelf = (key: string) => {
    const next = { ...shelves, [key]: !shelves[key] }
    setShelves(next)
    try {
      localStorage.setItem(shelfKey, JSON.stringify(next))
    } catch {
      // Private mode: the shelves just reset next time.
    }
  }

  const drop = (to: Section, event: DragEvent, beforeId: string | null) => {
    event.preventDefault()
    event.stopPropagation()
    const thread = threads.find((t) => t.id === drag)
    setDrag(undefined)
    setOver(undefined)
    setBefore(null)
    if (!thread) return
    const from = sectionOf(thread, now)
    if (from === to && to !== "pinned") return
    if (to === "pinned") onOrganize(thread, { pinned: true, before: beforeId }, from === "pinned" ? "Pořadí změněno" : "Thread pinned")
    else if (to === "settled") onOrganize(thread, { settled: true }, "Thread settled")
    else if (to === "active") {
      if (from === "pinned") onOrganize(thread, { pinned: false }, "Thread unpinned")
      else if (from === "settled") onOrganize(thread, { settled: false }, "Thread un-settled")
      else if (from === "snoozed") onOrganize(thread, { snoozeUntil: null }, "Thread woken")
    }
  }

  const dragged = drag ? threads.find((t) => t.id === drag) : undefined
  const draggedFrom = dragged ? sectionOf(dragged, now) : undefined

  const rows = (list: ReadonlyArray<Thread>, section: Section) =>
    list.map((thread) => (
      <ThreadRow
        key={thread.id}
        thread={thread}
        section={section}
        project={projectName(thread)}
        badge={badgeOf(thread, approvals[thread.id] ?? [])}
        activity={activity[thread.id]}
        selected={thread.id === selectedId}
        menuOpen={menu?.thread.id === thread.id}
        dragging={drag === thread.id}
        marked={section === "pinned" && drag !== undefined && before === thread.id && drag !== thread.id}
        snippet={snippets.get(thread.id)}
        onSelect={() => onSelect(thread.id)}
        onSnooze={(anchor) => setMenu({ kind: "snooze", thread, anchor })}
        onContext={(anchor) => setMenu({ kind: "context", thread, anchor })}
        onOrganize={onOrganize}
        onDragStart={() => setDrag(thread.id)}
        onDragEnd={() => {
          setDrag(undefined)
          setOver(undefined)
          setBefore(null)
        }}
        onDragOverRow={() => setBefore(thread.id)}
        onDropBefore={(event) => drop("pinned", event, thread.id)}
      />
    ))

  const droppable = (section: Section) => drag !== undefined && section !== "snoozed" && verbFor(draggedFrom ?? section, section) !== undefined

  const dropProps = (section: Section) => ({
    onDragOver: (event: DragEvent) => {
      if (!droppable(section)) return
      event.preventDefault()
      setOver(section)
      if (section === "pinned" && (event.target as HTMLElement).closest(".row") === null) setBefore(null)
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((o) => (o === section ? undefined : o))
    },
    onDrop: (event: DragEvent) => drop(section, event, null)
  })

  const head = (section: Section, title: string, count?: number, shelf?: string) => {
    const verb = over === section && draggedFrom ? verbFor(draggedFrom, section) : undefined
    const inner = (
      <>
        {title}
        {verb && <span className="verb">{verb}</span>}
        {count !== undefined && <span className="n">{count}</span>}
        {shelf && <Icon name="chev-d" size="s" className="chev" />}
      </>
    )
    return shelf ? (
      <button type="button" className="sec-h" aria-expanded={searching || !shelves[shelf]} onClick={() => toggleShelf(shelf)}>
        {inner}
      </button>
    ) : (
      <div className="sec-h">{inner}</div>
    )
  }

  const shelf = (key: "working" | "snoozed" | "settled", title: string, list: ReadonlyArray<Thread>, section: Section) => {
    if (list.length === 0) return null
    const open = searching || shelves[key] === true
    const cut = key === "settled" && !moreSettled && !searching && list.length > SETTLED_SHOWN
    const shown = cut ? list.slice(0, SETTLED_SHOWN) : list
    return (
      <section
        className={["sec shelf", open ? "" : "closed", droppable(section) ? "can" : "", over === section ? "over" : ""].filter(Boolean).join(" ")}
        {...(key === "working" || key === "snoozed" ? {} : dropProps(section))}
      >
        {head(section, title, list.length, key)}
        {open && (
          <div className="rows">
            {rows(shown, section)}
            {cut && (
              <button type="button" className="more" onClick={() => setMoreSettled(true)}>
                Zobrazit další ({list.length - SETTLED_SHOWN})
              </button>
            )}
          </div>
        )}
      </section>
    )
  }

  const nothing = sections.pinned.length + sections.active.length + sections.working.length + sections.snoozed.length + sections.settled.length === 0

  return (
    <aside className="sidebar" aria-label="Thready">
      <div className="sb-head">
        <div className="brand">
          <DuchIcon fast={false} size={18} />
          AI Hub
        </div>
        <button type="button" className="icon-btn" title="Nový thread (Ctrl+N)" aria-label="Nový thread" onClick={(event) => onNewThread(anchorOf(event.currentTarget))}>
          <Icon name="edit" />
        </button>
        <button type="button" className="icon-btn" title="Skrýt sidebar (Ctrl+B)" aria-label="Skrýt sidebar" onClick={onHide}>
          <Icon name="panel" />
        </button>
      </div>
      <label className="search">
        <Icon name="search" size="s" />
        <input
          ref={searchRef}
          type="search"
          aria-label="Hledat v threadech"
          placeholder="Hledat thready… (Ctrl+K)"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.stopPropagation()
            setQuery("")
          }}
        />
      </label>
      <nav className="scroll" aria-label="Pinned a Active">
        {total === 0 ? (
          <p className="empty centered">
            Zatím žádné thready.
            <br />
            Začni novým threadem <kbd>Ctrl N</kbd>
          </p>
        ) : (
          <>
            {(sections.pinned.length > 0 || searching === false) && (
              <section
                className={["sec", droppable("pinned") ? "can" : "", over === "pinned" ? "over" : "", sections.pinned.length === 0 && drag === undefined ? "hidden" : ""].filter(Boolean).join(" ")}
                {...dropProps("pinned")}
              >
                {head("pinned", "Připnuté")}
                <div className="rows">
                  {sections.pinned.length === 0 && drag !== undefined && <div className="drop-ph">Přetáhni sem pro připnutí</div>}
                  {rows(sections.pinned, "pinned")}
                </div>
              </section>
            )}
            <section
              className={["sec", droppable("active") ? "can" : "", over === "active" ? "over" : ""].filter(Boolean).join(" ")}
              {...dropProps("active")}
            >
              {head("active", "Aktivní")}
              <div className="rows">
                {rows(sections.active, "active")}
                {sections.active.length === 0 && !searching && <p className="empty">Nic nečeká. Klid.</p>}
              </div>
            </section>
            {searching && nothing && <p className="empty">Nic nenalezeno pro „{query}“.</p>}
          </>
        )}
      </nav>
      <div className="dock">
        {shelf("working", "Working", sections.working, "active")}
        {shelf("snoozed", "Snoozed", sections.snoozed, "snoozed")}
        {shelf("settled", "Settled", sections.settled, "settled")}
        <button type="button" className="sb-foot" onClick={onSettings}>
          <Icon name="settings" size="s" />
          Nastavení
        </button>
      </div>
      <div
        className="resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Šířka sidebaru"
        onPointerDown={(event) => {
          event.preventDefault()
          trackPointer(onResize)
        }}
      />
      {menu?.kind === "snooze" && (
        <SnoozeMenu
          anchor={menu.anchor}
          onClose={() => setMenu(undefined)}
          onPick={(at) => {
            onOrganize(menu.thread, { snoozeUntil: at }, `Snoozed do ${when(at)}`)
            setMenu(undefined)
          }}
        />
      )}
      {menu?.kind === "context" && (
        <ContextMenu
          thread={menu.thread}
          anchor={menu.anchor}
          onClose={() => setMenu(undefined)}
          onSnooze={(anchor) => setMenu({ kind: "snooze", thread: menu.thread, anchor })}
          onOrganize={onOrganize}
        />
      )}
    </aside>
  )
}

function ContextMenu({
  thread,
  anchor,
  onClose,
  onSnooze,
  onOrganize
}: {
  readonly thread: Thread
  readonly anchor: Anchor
  readonly onClose: () => void
  readonly onSnooze: (anchor: Anchor) => void
  readonly onOrganize: Organize
}) {
  const [now] = useState(Date.now)
  const section = sectionOf(thread, now)
  const run = (patch: UpdateThreadBody, label: string) => {
    onClose()
    onOrganize(thread, patch, label)
  }
  return (
    <Popover anchor={anchor} onClose={onClose} label="Thread">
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
        <button type="button" className="mi" onClick={() => onSnooze(anchor)}>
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
    </Popover>
  )
}

