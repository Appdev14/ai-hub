import { useEffect, useRef, useState } from "react"
import type { Activity, HistorySession, Project, Thread } from "../shared/schema.ts"
import { DuchIcon } from "./DuchIcon.tsx"
import { matches, searchThreads, type Hit } from "./search.ts"
import { isRunning } from "./state.ts"

export const folderName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? "/"

const day = new Intl.DateTimeFormat("cs-CZ", { day: "numeric", month: "numeric", year: "2-digit" })

interface Props {
  readonly projects: ReadonlyArray<Project>
  readonly threads: ReadonlyArray<Thread>
  /** Claude Code conversations that have not been opened here yet. */
  readonly sessions: ReadonlyArray<HistorySession>
  readonly activity: Readonly<Record<string, Activity>>
  readonly selectedId: string | undefined
  /** Threads where the agent is blocked on the user. */
  readonly needsAttention: ReadonlySet<string>
  readonly onSelect: (id: string) => void
  readonly onOpenSession: (sessionId: string) => void
  readonly onSettle: (thread: Thread) => void
  readonly onAddFolder: () => void
  readonly onNewThread: (project: Project) => void
  readonly onRemoveProject: (project: Project) => void
  readonly onSettings: () => void
}

type Entry =
  | { readonly at: number; readonly hit: Hit }
  | { readonly at: number; readonly session: HistorySession }

export function Sidebar({
  projects,
  threads,
  sessions,
  activity,
  selectedId,
  needsAttention,
  onSelect,
  onOpenSession,
  onSettle,
  onAddFolder,
  onNewThread,
  onRemoveProject,
  onSettings
}: Props) {
  const [query, setQuery] = useState("")
  const field = useRef<HTMLInputElement>(null)
  const hits = searchThreads(
    threads.toSorted((a, b) => b.updatedAt - a.updatedAt),
    query
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return
      event.preventDefault()
      field.current?.select()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const row = ({ snippet, thread }: Hit, meta: string) => (
    <li key={thread.id} className={thread.status}>
      <button
        type="button"
        className="thread"
        aria-current={thread.id === selectedId ? "true" : undefined}
        onClick={() => onSelect(thread.id)}
      >
        <span className="thread-title">{thread.title}</span>
        {snippet && <span className="thread-snippet">{snippet}</span>}
        <span className="thread-meta">
          {isRunning(thread) && (
            <DuchIcon fast={activity[thread.id] === "thinking"} size={18} label="odpovídá" />
          )}
          {meta}
          {needsAttention.has(thread.id) && <span className="attention">čeká na tebe</span>}
        </span>
      </button>
      {thread.status === "open" && (
        <button
          type="button"
          className="settle"
          aria-label={`Settle: ${thread.title}`}
          title="Settle (přesune do History)"
          onClick={() => onSettle(thread)}
        >
          ✓
        </button>
      )}
    </li>
  )

  const searching = query.trim() !== ""
  const shown = projects
    .toSorted((a, b) => a.createdAt - b.createdAt)
    .map((project) => ({
      project,
      open: hits.filter((hit) => hit.thread.cwd === project.path && hit.thread.status === "open")
    }))
    // While searching, folders without a match only add noise.
    .filter(({ open, project }) => !searching || open.length > 0 || matches(query, project.path))

  const history: ReadonlyArray<Entry> = [
    ...hits.filter((hit) => hit.thread.status === "closed").map((hit) => ({ at: hit.thread.updatedAt, hit })),
    ...sessions
      .filter((s) => matches(query, s.title, s.cwd))
      .map((session) => ({ at: session.updatedAt, session }))
  ].toSorted((a, b) => b.at - a.at)

  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <input
          ref={field}
          type="search"
          aria-label="Hledat v threadech"
          placeholder="Hledat… (Ctrl+K)"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return
            event.stopPropagation()
            setQuery("")
          }}
        />
        <button type="button" className="primary" aria-label="Přidat složku" title="Přidat složku" onClick={onAddFolder}>
          +
        </button>
      </div>
      <nav aria-label="Složky a thready">
        {shown.map(({ open, project }) => (
          <section key={project.id} className="project" aria-label={folderName(project.path)}>
            <header>
              <h2 title={project.path}>📁 {folderName(project.path)}</h2>
              <button
                type="button"
                className="remove"
                aria-label={`Odebrat složku ${folderName(project.path)}`}
                title="Odebrat složku"
                onClick={() => onRemoveProject(project)}
              >
                ×
              </button>
              <button
                type="button"
                aria-label={`Nový thread ve složce ${folderName(project.path)}`}
                title="Nový thread"
                onClick={() => onNewThread(project)}
              >
                +
              </button>
            </header>
            <ul>{open.map((hit) => row(hit, `${hit.thread.provider} · ${hit.thread.model}`))}</ul>
            {open.length === 0 && <p className="empty">Žádný otevřený thread.</p>}
          </section>
        ))}
        {projects.length === 0 && <p className="empty">Přidej složku tlačítkem +.</p>}
        {projects.length > 0 && shown.length === 0 && <p className="empty">Nic nenalezeno.</p>}
      </nav>
      <section className="history" aria-label="History">
        <h2>
          History <span>{history.length}</span>
        </h2>
        <ul>
          {history.map((entry) =>
            "hit" in entry ? (
              row(entry.hit, `📁 ${folderName(entry.hit.thread.cwd)} · ${day.format(entry.at)}`)
            ) : (
              <li key={entry.session.sessionId} className="closed">
                <button type="button" className="thread" onClick={() => onOpenSession(entry.session.sessionId)}>
                  <span className="thread-title">{entry.session.title}</span>
                  <span className="thread-meta" title={entry.session.cwd}>
                    📁 {folderName(entry.session.cwd)} · {day.format(entry.at)}
                  </span>
                </button>
              </li>
            )
          )}
        </ul>
        {history.length === 0 && <p className="empty">{searching ? "Nic nenalezeno." : "Zatím prázdná."}</p>}
      </section>
      <button type="button" onClick={onSettings}>
        Nastavení
      </button>
    </aside>
  )
}
