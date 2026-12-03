import { useEffect, useRef, useState } from "react"
import type { Project, Thread } from "../shared/schema.ts"
import { searchThreads, type Hit } from "./search.ts"
import { isRunning } from "./state.ts"

export const folderName = (path: string) => path.split("/").filter(Boolean).at(-1) ?? "/"

interface Props {
  readonly projects: ReadonlyArray<Project>
  readonly threads: ReadonlyArray<Thread>
  readonly selectedId: string | undefined
  /** Threads where the agent is blocked on the user. */
  readonly needsAttention: ReadonlySet<string>
  readonly onSelect: (id: string) => void
  readonly onAddFolder: () => void
  readonly onNewThread: (project: Project) => void
  readonly onRemoveProject: (project: Project) => void
  readonly onSettings: () => void
}

export function Sidebar({
  projects,
  threads,
  selectedId,
  needsAttention,
  onSelect,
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

  const row = ({ snippet, thread }: Hit) => (
    <li key={thread.id}>
      <button
        type="button"
        className="thread"
        aria-current={thread.id === selectedId ? "true" : undefined}
        onClick={() => onSelect(thread.id)}
      >
        <span className="thread-title">{thread.title}</span>
        {snippet && <span className="thread-snippet">{snippet}</span>}
        <span className="thread-meta">
          {isRunning(thread) && <span className="pulse" aria-label="odpovídá" />}
          {thread.provider} · {thread.model}
          {needsAttention.has(thread.id) && <span className="attention">čeká na tebe</span>}
        </span>
      </button>
    </li>
  )

  const group = (items: ReadonlyArray<Hit>, status: Thread["status"], label: string) =>
    items.length > 0 && (
      <div className={`group group-${status}`}>
        <h3>
          {label} <span>{items.length}</span>
        </h3>
        <ul>{items.map(row)}</ul>
      </div>
    )

  const shown = projects
    .toSorted((a, b) => a.createdAt - b.createdAt)
    .map((project) => ({ project, own: hits.filter((hit) => hit.thread.cwd === project.path) }))
    // While searching, folders without a match only add noise.
    .filter(({ own }) => !query.trim() || own.length > 0)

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
        {shown.map(({ project, own }) => (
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
            {group(
              own.filter((h) => h.thread.status === "open"),
              "open",
              "Otevřené"
            )}
            {group(
              own.filter((h) => h.thread.status === "closed"),
              "closed",
              "Uzavřené"
            )}
            {own.length === 0 && <p className="empty">Zatím žádný thread.</p>}
          </section>
        ))}
        {projects.length === 0 && <p className="empty">Přidej složku tlačítkem +.</p>}
        {projects.length > 0 && shown.length === 0 && <p className="empty">Nic nenalezeno.</p>}
      </nav>
      <button type="button" onClick={onSettings}>
        Nastavení
      </button>
    </aside>
  )
}
