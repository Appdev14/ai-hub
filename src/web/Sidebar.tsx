import type { Thread } from "../shared/schema.ts"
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
  const sorted = threads.toSorted((a, b) => b.updatedAt - a.updatedAt)
  const group = (status: Thread["status"], label: string) => {
    const items = sorted.filter((t) => t.status === status)
    return (
      <section className={`group group-${status}`}>
        <h2>
          {label} <span>{items.length}</span>
        </h2>
        <ul>
          {items.map((thread) => (
            <li key={thread.id}>
              <button
                type="button"
                className="thread"
                aria-current={thread.id === selectedId ? "true" : undefined}
                onClick={() => onSelect(thread.id)}
              >
                <span className="thread-title">{thread.title}</span>
                <span className="thread-meta">
                  {isRunning(thread) && <span className="pulse" aria-label="odpovídá" />}
                  {thread.provider} · {thread.model}
                  {needsAttention.has(thread.id) && <span className="attention">čeká na tebe</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {items.length === 0 && <p className="empty">Nic tu není.</p>}
      </section>
    )
  }

  return (
    <aside className="sidebar">
      <button type="button" className="primary" onClick={onNew}>
        + Nový chat
      </button>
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
