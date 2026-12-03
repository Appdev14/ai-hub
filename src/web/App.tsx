import { useCallback, useEffect, useRef, useState } from "react"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "../shared/limits.ts"
import type { Attachment, IssueRef, Project, Thread } from "../shared/schema.ts"
import { api } from "./api.ts"
import { Approvals } from "./Approvals.tsx"
import { Composer } from "./Composer.tsx"
import { FolderDialog } from "./FolderDialog.tsx"
import { formatTokens, sumUsage } from "./format.ts"
import { Messages } from "./Messages.tsx"
import { ModelPicker } from "./ModelPicker.tsx"
import { ModeSelect } from "./ModeSelect.tsx"
import { SettingsDialog } from "./SettingsDialog.tsx"
import { folderName, Sidebar } from "./Sidebar.tsx"
import { isRunning, useServerState } from "./state.ts"
import { mentioned } from "./triggers.ts"
import { useHistory } from "./useHistory.ts"

type ByThread<A> = Readonly<Record<string, A | undefined>>

interface Outgoing {
  readonly text: string
  readonly attachments: ReadonlyArray<Attachment>
  readonly issues: ReadonlyArray<IssueRef>
}

export function App() {
  const state = useServerState()
  const [selectedId, setSelectedId] = useState(() => location.hash.slice(1) || undefined)
  const [drafts, setDrafts] = useState<ByThread<string>>({})
  const [files, setFiles] = useState<ByThread<ReadonlyArray<Attachment>>>({})
  const [uploading, setUploading] = useState<ByThread<number>>({})
  const [queued, setQueued] = useState<ByThread<Outgoing>>({})
  /** Issues picked with "#" for each draft. */
  const [picked, setPicked] = useState<ByThread<ReadonlyArray<IssueRef>>>({})
  const [folderOpen, setFolderOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)

  const { settings, providers } = state
  const thread: Thread | undefined = selectedId ? state.threads[selectedId] : undefined
  const running = thread ? isRunning(thread) : false
  const approvals = (thread && state.approvals[thread.id]) || []
  const needsAttention = new Set(Object.entries(state.approvals).flatMap(([id, list]) => list.length > 0 ? [id] : []))

  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause))
  }, [])
  const sessions = useHistory(Object.keys(state.threads).toSorted().join(), report)

  const select = (id: string | undefined) => {
    setSelectedId(id)
    setError(undefined)
    history.replaceState(null, "", id ? `#${id}` : location.pathname)
  }

  const newThread = (project: Project) => {
    if (!settings) return
    const usable = providers.find((p) => p.id === settings.defaultProvider && p.available)
    const fallback = providers.find((p) => p.available)
    const provider = usable ?? fallback
    const model = usable ? settings.defaultModel : provider?.models[0]?.id
    if (!provider || !model) return
    api.createThread(project.id, provider.id, model).then((created) => {
      select(created.id)
      setTimeout(() => input.current?.focus(), 50)
    }, report)
  }

  /** Puts a message that was not sent back into the composer. */
  const restore = useCallback((id: string, message: Outgoing) => {
    setDrafts((d) => ({ ...d, [id]: [message.text, d[id]].filter(Boolean).join("\n") }))
    setFiles((f) => ({ ...f, [id]: [...message.attachments, ...(f[id] ?? [])] }))
    setPicked((p) => ({ ...p, [id]: [...message.issues, ...(p[id] ?? [])] }))
  }, [])

  const unqueue = useCallback(
    (id: string) => {
      const message = queued[id]
      if (!message) return
      setQueued((all) => ({ ...all, [id]: undefined }))
      restore(id, message)
    },
    [queued, restore]
  )

  const deliver = useCallback(
    (id: string, message: Outgoing) => {
      setError(undefined)
      api.send(id, message.text, message.attachments.map((a) => a.id), message.issues).catch((cause: unknown) => {
        // Never lose what the user typed.
        restore(id, message)
        report(cause)
      })
    },
    [report, restore]
  )

  const addFiles = (id: string, chosen: ReadonlyArray<File>) => {
    const free = MAX_ATTACHMENTS - (files[id]?.length ?? 0) - (uploading[id] ?? 0)
    if (chosen.length > free) report(new Error(`K jedné zprávě jde přidat nejvýš ${MAX_ATTACHMENTS} souborů`))
    for (const file of chosen.slice(0, Math.max(0, free))) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        report(new Error(`${file.name} je větší než 20 MB`))
        continue
      }
      setUploading((u) => ({ ...u, [id]: (u[id] ?? 0) + 1 }))
      api
        .upload(id, file)
        .then((saved) => setFiles((f) => ({ ...f, [id]: [...(f[id] ?? []), saved] })), report)
        .finally(() => setUploading((u) => ({ ...u, [id]: (u[id] ?? 1) - 1 })))
    }
  }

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
    const message: Outgoing = {
      text,
      attachments: files[thread.id] ?? [],
      issues: mentioned(text, picked[thread.id] ?? [])
    }
    if (!message.text && message.attachments.length === 0) return
    setDrafts((d) => ({ ...d, [thread.id]: "" }))
    setFiles((f) => ({ ...f, [thread.id]: undefined }))
    setPicked((p) => ({ ...p, [thread.id]: undefined }))
    if (running) setQueued((q) => ({ ...q, [thread.id]: message }))
    else deliver(thread.id, message)
  }

  // Send queued messages once their answer finishes, even for threads in the background.
  useEffect(() => {
    // Deferred so the effect never sets state synchronously; the cleanup
    // guarantees one send even if dependencies change in between.
    const timer = setTimeout(() => {
      for (const [id, message] of Object.entries(queued)) {
        const target = state.threads[id]
        if (!message || !target || isRunning(target)) continue
        if (target.status === "open" && target.messages.at(-1)?.status === "done") {
          setQueued((q) => ({ ...q, [id]: undefined }))
          deliver(id, message)
        } else {
          unqueue(id)
        }
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [state.threads, queued, deliver, unqueue])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // An open dialog (settings, folder, preview) takes Esc for itself.
      if (event.key !== "Escape" || event.isComposing || document.querySelector("dialog[open]")) return
      if (thread && running) {
        event.preventDefault()
        stop(thread.id)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [thread, running, stop])

  useEffect(() => {
    const root = document.documentElement
    if (!settings || settings.theme === "system") delete root.dataset.theme
    else root.dataset.theme = settings.theme
  }, [settings])

  if (state.unauthorized) {
    return <p className="loading">Chybí přístup. Otevři odkaz s tokenem, který server vypsal v terminálu.</p>
  }

  if (!state.loaded || !settings) {
    return <p className="loading">Připojuji se k serveru…</p>
  }

  const total = thread ? sumUsage(thread) : undefined

  return (
    <div className="layout">
      <Sidebar
        sessions={sessions}
        activity={state.activity}
        onOpenSession={(sessionId) => {
          api.openHistory(sessionId).then((opened) => select(opened.id), report)
        }}
        onSettle={(settled) => {
          unqueue(settled.id)
          api.updateThread(settled.id, { status: "closed" }).catch(report)
        }}
        projects={state.projects}
        onAddFolder={() => setFolderOpen(true)}
        onNewThread={newThread}
        onRemoveProject={(project) => {
          const open = Object.values(state.threads).filter((t) => t.cwd === project.path && t.status === "open")
          const note = open.length > 0 ? ` Otevřené thready (${open.length}) se přesunou do History.` : ""
          if (!confirm(`Odebrat složku „${folderName(project.path)}“?${note} Soubory na disku zůstanou.`)) return
          for (const t of open) unqueue(t.id)
          api.removeProject(project.id).catch(report)
        }}
        threads={Object.values(state.threads)}
        selectedId={thread?.id}
        needsAttention={needsAttention}
        onSelect={select}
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
                effort={thread.effort ?? ""}
                disabled={running || thread.status === "closed"}
                onChange={(provider, model) => api.updateThread(thread.id, { provider, model }).catch(report)}
                onEffort={(effort) => api.updateThread(thread.id, { effort }).catch(report)}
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
            <div className="agentbar">
              <span className="cwd" title="Pracovní složka">
                📁 {thread.cwd}
              </span>
              <label>
                Oprávnění
                <ModeSelect
                  provider={thread.provider}
                  mode={thread.mode}
                  disabled={running || thread.status === "closed"}
                  onChange={(mode) => api.updateThread(thread.id, { mode }).catch(report)}
                />
              </label>
            </div>
            <Messages
              key={`messages:${thread.id}`}
              threadId={thread.id}
              messages={thread.messages}
              activity={state.activity[thread.id]}
              blocked={approvals.length > 0}
              queued={queued[thread.id]?.text}
              queuedFiles={queued[thread.id]?.attachments}
              onCancelQueued={() => unqueue(thread.id)}
            />
            <Approvals
              approvals={approvals}
              onDecide={(id, decision) => api.decide(thread.id, id, decision).catch(report)}
            />
            {thread.status === "open" ? (
              <Composer
                key={`composer:${thread.id}`}
                threadId={thread.id}
                provider={thread.provider}
                cwd={thread.cwd}
                attachments={files[thread.id] ?? []}
                uploading={uploading[thread.id] ?? 0}
                onFiles={(chosen) => addFiles(thread.id, chosen)}
                onRemoveFile={(fileId) =>
                  setFiles((f) => ({ ...f, [thread.id]: f[thread.id]?.filter((a) => a.id !== fileId) }))
                }
                onError={report}
                value={drafts[thread.id] ?? ""}
                issues={picked[thread.id] ?? []}
                onPickIssue={(issue) =>
                  setPicked((p) => ({
                    ...p,
                    [thread.id]: [...(p[thread.id] ?? []).filter((i) => i.number !== issue.number), issue]
                  }))
                }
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
            <p>
              {state.projects.length === 0
                ? "Začni přidáním složky, ve které chceš pracovat."
                : "Vyber thread vlevo, nebo u složky založ nový."}
            </p>
            <button type="button" className="primary" onClick={() => setFolderOpen(true)}>
              + Přidat složku
            </button>
          </div>
        )}
      </main>
      {folderOpen && (
        <FolderDialog
          onClose={() => setFolderOpen(false)}
          onChoose={(path) => {
            setFolderOpen(false)
            api.createProject(path).catch(report)
          }}
        />
      )}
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
