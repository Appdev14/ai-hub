import { useEffect, useRef, useState } from "react"
import type { Thread } from "../shared/schema.ts"
import { searchThreads } from "./search.ts"
import { isRunning } from "./state.ts"

interface Props {
  readonly threads: ReadonlyArray<Thread>
  readonly selectedId: string | undefined
  /** Threads where the agent is blocked on the user. */
  readonly needsAttention: ReadonlySet<string>
  readonly onSelect: (id: string) => void
  readonly onNew: () => void
  readonly onSettings: () => void
}

export function Sidebar({ threads, needsAttention, selectedId, onSelect, onNew, onSettings }: Props) {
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

  const group = (status: Thread["status"], label: string) => {
    const items = hits.filter((hit) => hit.thread.status === status)
    return (
      <section className={`group group-${status}`}>
        <h2>
          {label} <span>{items.length}</span>
        </h2>
        <ul>
          {items.map(({ snippet, thread }) => (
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
          ))}
        </ul>
        {items.length === 0 && <p className="empty">{query ? "Nic nenalezeno." : "Nic tu není."}</p>}
      </section>
    )
  }

  return (
    <aside className="sidebar">
      <button type="button" className="primary" onClick={onNew}>
        + Nový chat
      </button>
      <input
        ref={field}
        type="search"
        aria-label="Hledat v chatech"
        placeholder="Hledat… (Ctrl+K)"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return
          event.stopPropagation()
          setQuery("")
        }}
      />
      <nav aria-label="Thready">
        {group("open", "Otevřené")}
        {group("closed", "Uzavřené")}
      </nav>
      <button type="button" onClick={onSettings}>
        Nastavení
      </button>
    </aside>
  )
}
