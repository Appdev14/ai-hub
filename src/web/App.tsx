import { useCallback, useEffect, useRef, useState } from "react"
import type { Thread } from "../shared/schema.ts"
import { api } from "./api.ts"
import { Composer } from "./Composer.tsx"
import { formatTokens, sumUsage } from "./format.ts"
import { Messages } from "./Messages.tsx"
import { ModelPicker } from "./ModelPicker.tsx"
import { SettingsDialog } from "./SettingsDialog.tsx"
import { Sidebar } from "./Sidebar.tsx"
import { isRunning, useServerState } from "./state.ts"

type ByThread = Readonly<Record<string, string | undefined>>

export function App() {
  const state = useServerState()
  const [selectedId, setSelectedId] = useState(() => location.hash.slice(1) || undefined)
  const [drafts, setDrafts] = useState<ByThread>({})
  const [queued, setQueued] = useState<ByThread>({})
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)

  const { settings, providers } = state
  const thread: Thread | undefined = selectedId ? state.threads[selectedId] : undefined
  const running = thread ? isRunning(thread) : false

  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause))
  }, [])

  const select = (id: string | undefined) => {
    setSelectedId(id)
    setError(undefined)
    history.replaceState(null, "", id ? `#${id}` : location.pathname)
  }

  const newThread = () => {
    if (!settings) return
    const usable = providers.find((p) => p.id === settings.defaultProvider && p.available)
    const fallback = providers.find((p) => p.available)
    const provider = usable ?? fallback
    const model = usable ? settings.defaultModel : provider?.models[0]?.id
    if (!provider || !model) return
    api.createThread(provider.id, model).then((created) => {
      select(created.id)
      setTimeout(() => input.current?.focus(), 50)
    }, report)
  }

  /** Puts the queued message back into the composer instead of sending it. */
  const unqueue = useCallback((id: string) => {
    setQueued((all) => {
      const text = all[id]
      if (text !== undefined) {
        setDrafts((d) => ({ ...d, [id]: [text, d[id]].filter(Boolean).join("\n") }))
      }
      return { ...all, [id]: undefined }
    })
  }, [])

  const deliver = useCallback(
    (id: string, text: string) => {
      setError(undefined)
      api.send(id, text).catch((cause: unknown) => {
        // Never lose what the user typed.
        setDrafts((d) => ({ ...d, [id]: d[id] || text }))
        report(cause)
      })
    },
    [report]
  )

  const stop = useCallback(
    (id: string) => {
      unqueue(id)
      api.interrupt(id).catch(report)
      input.current?.focus()
    },
    [report, unqueue]
  )

  const send = () => {
    if (!thread) return
    const text = (drafts[thread.id] ?? "").trim()
    if (!text) return
    setDrafts((d) => ({ ...d, [thread.id]: "" }))
    if (running) setQueued((q) => ({ ...q, [thread.id]: text }))
    else deliver(thread.id, text)
  }

  // Send queued messages once their answer finishes, even for threads in the background.
  useEffect(() => {
    // Deferred so the effect never sets state synchronously; the cleanup
    // guarantees one send even if dependencies change in between.
    const timer = setTimeout(() => {
      for (const [id, text] of Object.entries(queued)) {
        const target = state.threads[id]
        if (text === undefined || !target || isRunning(target)) continue
        if (target.status === "open" && target.messages.at(-1)?.status === "done") {
          setQueued((q) => ({ ...q, [id]: undefined }))
          deliver(id, text)
        } else {
          unqueue(id)
        }
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [state.threads, queued, deliver, unqueue])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || settingsOpen) return
      if (thread && running) {
        event.preventDefault()
        stop(thread.id)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [thread, running, settingsOpen, stop])

  useEffect(() => {
    const root = document.documentElement
    if (!settings || settings.theme === "system") delete root.dataset.theme
    else root.dataset.theme = settings.theme
  }, [settings])

  if (!state.loaded || !settings) {
    return <p className="loading">Připojuji se k serveru…</p>
  }

  const total = thread ? sumUsage(thread) : undefined

  return (
    <div className="layout">
      <Sidebar
        threads={Object.values(state.threads)}
        selectedId={thread?.id}
        onSelect={select}
        onNew={newThread}
        onSettings={() => setSettingsOpen(true)}
      />
      <main>
        {!state.connected && <p className="banner">Spojení se serverem vypadlo, zkouším znovu…</p>}
        {error && (
          <p className="banner" role="alert">
            {error}{" "}
            <button type="button" className="link" onClick={() => setError(undefined)}>
              zavřít
            </button>
          </p>
        )}
        {thread ? (
          <>
            <header className="topbar">
              <h1>{thread.title}</h1>
              <ModelPicker
                providers={providers}
                provider={thread.provider}
                model={thread.model}
                disabled={running || thread.status === "closed"}
                onChange={(provider, model) => api.updateThread(thread.id, { provider, model }).catch(report)}
              />
              {total && (
                <span className="total" title={`z toho z cache: ${formatTokens(total.cached)}`}>
                  Σ ↑ {formatTokens(total.input)} · ↓ {formatTokens(total.output)}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  const status = thread.status === "open" ? "closed" : "open"
                  if (status === "closed") unqueue(thread.id)
                  api.updateThread(thread.id, { status }).catch(report)
                }}
              >
                {thread.status === "open" ? "✓ Settle" : "Znovu otevřít"}
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  if (!confirm(`Smazat „${thread.title}“? Nejde to vrátit.`)) return
                  api.deleteThread(thread.id).then(() => select(undefined), report)
                }}
              >
                Smazat
              </button>
            </header>
            <Messages
              key={thread.id}
              messages={thread.messages}
              activity={state.activity[thread.id]}
              queued={queued[thread.id]}
              onCancelQueued={() => unqueue(thread.id)}
            />
            {thread.status === "open" ? (
              <Composer
                value={drafts[thread.id] ?? ""}
                running={running}
                hasQueued={queued[thread.id] !== undefined}
                sendKey={settings.sendKey}
                inputRef={input}
                onChange={(value) => setDrafts((d) => ({ ...d, [thread.id]: value }))}
                onSend={send}
                onStop={() => stop(thread.id)}
              />
            ) : (
              <p className="closed-note">Chat je uzavřený. Otevři ho znovu, pokud chceš pokračovat.</p>
            )}
          </>
        ) : (
          <div className="welcome">
            <h1>ai-hub</h1>
            <p>Vyber thread vlevo, nebo založ nový.</p>
            <button type="button" className="primary" onClick={newThread}>
              + Nový chat
            </button>
          </div>
        )}
      </main>
      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          providers={providers}
          onSave={(next) => api.saveSettings(next).catch(report)}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  )
}
