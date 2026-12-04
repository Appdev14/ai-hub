import { useCallback, useEffect, useRef, useState } from "react"
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS } from "../shared/limits.ts"
import type { Attachment, IssueRef, Thread, UpdateThreadBody } from "../shared/schema.ts"
import { badgeOf, organizing, sectionOf } from "../shared/threads.ts"
import { api } from "./api.ts"
import { InlineApprovals, QuestionBanner } from "./Approvals.tsx"
import { Composer } from "./Composer.tsx"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { FolderDialog } from "./FolderDialog.tsx"
import { Icon } from "./Icon.tsx"
import { Messages } from "./Messages.tsx"
import { ModeChip, ModelChips, confirmFull } from "./Pickers.tsx"
import { anchorOf, type Anchor } from "./Popover.tsx"
import { ProjectMenu } from "./ProjectMenu.tsx"
import { SettingsModal } from "./SettingsModal.tsx"
import { Sidebar } from "./Sidebar.tsx"
import { isRunning, useServerState } from "./state.ts"
import { Topbar } from "./Topbar.tsx"
import { mentioned } from "./triggers.ts"

type ByThread<A> = Readonly<Record<string, A | undefined>>

interface Outgoing {
  readonly text: string
  readonly attachments: ReadonlyArray<Attachment>
  readonly issues: ReadonlyArray<IssueRef>
}

interface Toast {
  readonly id: number
  readonly label: string
  readonly undo: () => void
}

const NARROW = "(max-width: 860px)"
const SIDEBAR_KEY = "ai-hub.sidebar"
const MIN_WIDTH = 208
const MAX_WIDTH = 448

const readSidebar = (): { collapsed: boolean; width: number } => {
  const narrow = matchMedia(NARROW).matches
  try {
    const saved = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? "{}") as { collapsed?: boolean; width?: number }
    return {
      collapsed: narrow || saved.collapsed === true,
      width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, saved.width ?? 256))
    }
  } catch {
    return { collapsed: narrow, width: 256 }
  }
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)

export function App() {
  const state = useServerState()
  const [wanted, setSelectedId] = useState(() => location.hash.slice(1) || undefined)
  const [drafts, setDrafts] = useState<ByThread<string>>({})
  const [files, setFiles] = useState<ByThread<ReadonlyArray<Attachment>>>({})
  const [uploading, setUploading] = useState<ByThread<number>>({})
  const [queued, setQueued] = useState<ByThread<Outgoing>>({})
  /** Issues picked with "#" for each draft. */
  const [picked, setPicked] = useState<ByThread<ReadonlyArray<IssueRef>>>({})
  const [sidebar, setSidebar] = useState(readSidebar)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [folder, setFolder] = useState<"add" | "find">()
  const [newMenu, setNewMenu] = useState<Anchor>()
  const [pickMenu, setPickMenu] = useState<Anchor>()
  const [deleting, setDeleting] = useState<Thread>()
  const [risk, setRisk] = useState<() => void>()
  const [toast, setToast] = useState<Toast>()
  const [composerHeight, setComposerHeight] = useState(120)
  const [error, setError] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const composerBox = useRef<HTMLDivElement | null>(null)

  const { settings, providers, projects } = state
  // A link to a thread that is gone (a draft that was dropped) leads nowhere.
  const selectedId = state.loaded && wanted && !state.threads[wanted] ? undefined : wanted
  const thread: Thread | undefined = selectedId ? state.threads[selectedId] : undefined
  const isDraft = thread !== undefined && thread.messages.length === 0
  const project = thread?.projectId ? projects.find((p) => p.id === thread.projectId) : undefined
  const running = thread ? isRunning(thread) : false
  const approvals = (thread && state.approvals[thread.id]) || []
  const questionApproval = approvals.find((a) => a.questions !== undefined)
  const permissionRequests = approvals.filter((a) => a.questions === undefined)

  const report = useCallback((cause: unknown) => {
    setError(cause instanceof Error ? cause.message : String(cause))
  }, [])

  const select = useCallback((id: string | undefined) => {
    setSelectedId(id)
    setError(undefined)
    history.replaceState(null, "", id ? `#${id}` : location.pathname)
    if (id && matchMedia(NARROW).matches) setSidebar((s) => ({ ...s, collapsed: true }))
  }, [])

  const updateSidebar = useCallback((next: { collapsed: boolean; width: number }) => {
    setSidebar(next)
    try {
      localStorage.setItem(SIDEBAR_KEY, JSON.stringify(next))
    } catch {
      // Private mode: the layout just resets next time.
    }
  }, [])

  const defaults = () => {
    if (!settings) return undefined
    const usable = providers.find((p) => p.id === settings.defaultProvider && p.available)
    const provider = usable ?? providers.find((p) => p.available)
    const model = usable ? settings.defaultModel : provider?.models[0]?.id
    return provider && model ? { provider: provider.id, model } : undefined
  }

  const newThread = (projectId: string | undefined) => {
    const chosen = defaults()
    if (!chosen) return
    try {
      localStorage.setItem("ai-hub.lastProject", projectId ?? "")
    } catch {
      // Remembering the last project is a convenience only.
    }
    api.createThread(projectId, chosen.provider, chosen.model).then((created) => {
      select(created.id)
      setTimeout(() => input.current?.focus(), 50)
    }, report)
  }

  /** Ctrl+N goes where the user is: the open thread's project, else the last one used. */
  const defaultProject = (): string | undefined => {
    if (thread) return thread.projectId
    try {
      const last = localStorage.getItem("ai-hub.lastProject")
      return last && projects.some((p) => p.id === last) ? last : undefined
    } catch {
      return undefined
    }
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
    const clear = () => {
      setDrafts((d) => ({ ...d, [thread.id]: "" }))
      setFiles((f) => ({ ...f, [thread.id]: undefined }))
      setPicked((p) => ({ ...p, [thread.id]: undefined }))
    }
    // With one question open, typing is the own answer.
    const only = questionApproval?.questions?.length === 1 ? questionApproval.questions[0] : undefined
    if (questionApproval && only && message.text) {
      clear()
      api.decide(thread.id, questionApproval.id, { behavior: "allow", answers: { [only.id]: message.text } }).catch(report)
      return
    }
    clear()
    // A message while a command waits for permission refuses it and redirects the agent.
    for (const request of permissionRequests) api.decide(thread.id, request.id, { behavior: "deny" }).catch(report)
    if (running) setQueued((q) => ({ ...q, [thread.id]: message }))
    else deliver(thread.id, message)
  }

  /** Pin, settle and snooze, with a toast that puts everything back. */
  const organize = useCallback(
    (target: Thread, patch: UpdateThreadBody, label: string) => {
      const before = organizing(target)
      api.updateThread(target.id, patch).then(() => {
        setToast({
          id: Date.now(),
          label,
          undo: () => {
            api.updateThread(target.id, { restore: before }).catch(report)
            setToast(undefined)
          }
        })
      }, report)
    },
    [report]
  )

  // Send queued messages once their answer finishes, even for threads in the background.
  useEffect(() => {
    // Deferred so the effect never sets state synchronously; the cleanup
    // guarantees one send even if dependencies change in between.
    const timer = setTimeout(() => {
      for (const [id, message] of Object.entries(queued)) {
        const target = state.threads[id]
        if (!message || !target || isRunning(target)) continue
        if (target.messages.at(-1)?.status === "done") {
          setQueued((q) => ({ ...q, [id]: undefined }))
          deliver(id, message)
        } else {
          unqueue(id)
        }
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [state.threads, queued, deliver, unqueue])

  // Opening a thread is what clears "done", "failed" and "Woke".
  const unseen = thread ? ["done", "failed", "woke"].includes(badgeOf(thread, []) ?? "") : false
  const openedId = thread?.id
  useEffect(() => {
    if (openedId && unseen) api.updateThread(openedId, { visited: true }).catch(() => {})
  }, [openedId, unseen])

  // The floating composer covers the bottom of the timeline, so the timeline keeps that much room free.
  useEffect(() => {
    const node = composerBox.current
    if (!node) return
    const observer = new ResizeObserver(() => setComposerHeight(node.offsetHeight))
    observer.observe(node)
    return () => observer.disconnect()
  })

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(undefined), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      if (event.key === "Escape") {
        // An open dialog (settings, folder, preview) takes Esc for itself.
        if (document.querySelector("dialog[open]")) return
        if (thread && running) {
          event.preventDefault()
          stop(thread.id)
        }
        return
      }
      if (!mod) return
      if (key === "b") {
        event.preventDefault()
        updateSidebar({ ...sidebar, collapsed: !sidebar.collapsed })
      } else if (key === "k") {
        event.preventDefault()
        updateSidebar({ ...sidebar, collapsed: false })
        setTimeout(() => search.current?.select(), 0)
      } else if (key === "n") {
        event.preventDefault()
        newThread(event.altKey ? undefined : defaultProject())
      } else if (key === "s" && event.shiftKey) {
        event.preventDefault()
        if (thread && sectionOf(thread, Date.now()) !== "settled") organize(thread, { settled: true }, "Thread settled")
      } else if (key === "z" && !event.shiftKey && toast && !typing(event.target)) {
        event.preventDefault()
        toast.undo()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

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

  const locked = project?.missing ? "Adresář projektu nenalezen" : undefined
  const placeholder = questionApproval
    ? "Vyber možnost výše, nebo napiš vlastní odpověď…"
    : permissionRequests.length > 0
    ? "Napiš zprávu pro zamítnutí a přesměrování agenta…"
    : "Napiš prompt, / pro příkazy, # pro issues…"
  const narrow = matchMedia(NARROW).matches

  const chips = thread && (
    <>
      <ModelChips
        providers={providers}
        provider={thread.provider}
        model={thread.model}
        effort={thread.effort ?? ""}
        disabled={running}
        onChange={(provider, model) => api.updateThread(thread.id, { provider, model }).catch(report)}
        onEffort={(effort) => api.updateThread(thread.id, { effort }).catch(report)}
      />
      <ModeChip
        provider={thread.provider}
        mode={thread.mode}
        disabled={running}
        onChange={(mode) => api.updateThread(thread.id, { mode }).catch(report)}
        onRisk={(accept) => setRisk(() => accept)}
      />
    </>
  )

  return (
    <div className={`layout${sidebar.collapsed ? " collapsed" : ""}`} style={{ "--sbw": `${sidebar.width}px` } as React.CSSProperties}>
      <Sidebar
        threads={Object.values(state.threads)}
        projects={projects}
        activity={state.activity}
        approvals={state.approvals}
        selectedId={thread?.id}
        searchRef={search}
        onSelect={select}
        onNewThread={setNewMenu}
        onOrganize={organize}
        onHide={() => updateSidebar({ ...sidebar, collapsed: true })}
        onSettings={() => setSettingsOpen(true)}
        onResize={(x) => updateSidebar({ ...sidebar, width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, x)) })}
      />
      {narrow && !sidebar.collapsed && (
        <button
          type="button"
          aria-label="Zavřít sidebar"
          style={{ position: "fixed", inset: 0, zIndex: 25, background: "var(--scrim)" }}
          onClick={() => updateSidebar({ ...sidebar, collapsed: true })}
        />
      )}
      <main>
        <Topbar
          thread={isDraft ? undefined : thread}
          project={project}
          approvals={approvals}
          onToggleSidebar={() => updateSidebar({ ...sidebar, collapsed: !sidebar.collapsed })}
          onRename={(title) => thread && api.updateThread(thread.id, { title }).catch(report)}
          onOrganize={organize}
          onDelete={setDeleting}
        />
        {!state.connected && <p className="banner-top">Spojení se serverem vypadlo, zkouším znovu…</p>}
        {error && (
          <p className="banner-top" role="alert">
            {error}{" "}
            <button type="button" className="lnk" onClick={() => setError(undefined)}>
              zavřít
            </button>
          </p>
        )}
        {!thread && (
          <div className="hero">
            <div>
              <h1>Na čem budeme pracovat?</h1>
              <p>Vyber thread vlevo, nebo začni novým.</p>
              <button type="button" className="pr-pick" onClick={(event) => setNewMenu(anchorOf(event.currentTarget))}>
                <Icon name="edit" size="s" />
                <span>Nový thread</span>
              </button>
            </div>
          </div>
        )}
        {thread && isDraft && (
          <div className="hero">
            <div>
              <h1>Na čem budeme pracovat?</h1>
              <p>Zadej úkol, nebo vyber projekt.</p>
              <button
                type="button"
                className="pr-pick"
                aria-haspopup="menu"
                aria-expanded={pickMenu !== undefined}
                onClick={(event) => setPickMenu(anchorOf(event.currentTarget))}
              >
                <Icon name="folder" size="s" />
                <span>{project?.name ?? "Bez projektu"}</span>
                <Icon name="chev-d" size="x" />
              </button>
            </div>
          </div>
        )}
        {thread && !isDraft && (
          <Messages
            key={`messages:${thread.id}`}
            threadId={thread.id}
            messages={thread.messages}
            activity={state.activity[thread.id]}
            blocked={permissionRequests.length > 0 || questionApproval !== undefined}
            queued={queued[thread.id]?.text}
            queuedFiles={queued[thread.id]?.attachments}
            onCancelQueued={() => unqueue(thread.id)}
            bottom={composerHeight}
            tail={<InlineApprovals approvals={approvals} onDecide={(id, decision) => api.decide(thread.id, id, decision).catch(report)} />}
          />
        )}
        {thread && (
          <div className="cwrap" ref={composerBox}>
            <div className="dock-lane">
              {questionApproval && (
                <QuestionBanner
                  key={questionApproval.id}
                  approval={questionApproval}
                  draft={drafts[thread.id] ?? ""}
                  onDecide={(decision) => {
                    setDrafts((d) => ({ ...d, [thread.id]: "" }))
                    api.decide(thread.id, questionApproval.id, decision).catch(report)
                  }}
                />
              )}
              {project?.missing && (
                <div className="banner amber">
                  <div className="q">Adresář projektu nenalezen</div>
                  <div style={{ color: "var(--soft)", marginBottom: 8 }}>
                    <code>{project.path}</code> na disku už není. Konverzaci si můžeš číst, ale agent v ní nemůže pracovat.
                  </div>
                  <div className="qbar">
                    <button type="button" className="btn pri" onClick={() => setFolder("find")}>
                      Najít adresář…
                    </button>
                    <span className="hint">Nová cesta platí pro všechny thready projektu.</span>
                  </div>
                </div>
              )}
            </div>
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
              chips={chips}
              placeholder={placeholder}
              locked={locked}
              issuesEnabled={thread.projectId !== undefined && !project?.missing}
              inputRef={input}
              onChange={(value) => setDrafts((d) => ({ ...d, [thread.id]: value }))}
              onSend={send}
              onStop={() => stop(thread.id)}
            />
          </div>
        )}
      </main>
      {newMenu && (
        <ProjectMenu
          anchor={newMenu}
          title="Nový thread v…"
          projects={projects}
          onPick={newThread}
          onAdd={() => setFolder("add")}
          onClose={() => setNewMenu(undefined)}
        />
      )}
      {pickMenu && thread && (
        <ProjectMenu
          anchor={pickMenu}
          title="Projekt"
          projects={projects}
          current={thread.projectId ?? ""}
          onPick={(id) => api.updateThread(thread.id, { projectId: id ?? "" }).catch(report)}
          onAdd={() => setFolder("add")}
          onClose={() => setPickMenu(undefined)}
        />
      )}
      {folder && (
        <FolderDialog
          title={folder === "add" ? "Přidat projekt" : "Najít adresář"}
          choose={folder === "add" ? "Vybrat tento adresář" : "Použít tento adresář"}
          onClose={() => setFolder(undefined)}
          onChoose={(path) => {
            setFolder(undefined)
            if (folder === "find" && project) {
              api.updateProject(project.id, { path }).catch(report)
              return
            }
            api.createProject(path).then((created) => {
              // A draft that was waiting for a project gets the new one.
              if (thread && isDraft) api.updateThread(thread.id, { projectId: created.id }).catch(report)
            }, report)
          }}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          settings={settings}
          providers={providers}
          projects={projects}
          threads={Object.values(state.threads)}
          approvals={state.approvals}
          onSave={(next) => api.saveSettings(next).catch(report)}
          onClose={() => setSettingsOpen(false)}
          onError={report}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Smazat thread?"
          message={`„${deleting.title}“ se smaže i s přílohami. Nejde to vrátit.`}
          confirm="Smazat"
          danger
          onConfirm={() => {
            unqueue(deleting.id)
            api.deleteThread(deleting.id).then(() => select(undefined), report)
          }}
          onClose={() => setDeleting(undefined)}
        />
      )}
      {risk && (
        <ConfirmDialog
          title="Zapnout plný přístup?"
          message={confirmFull}
          confirm="Zapnout"
          danger
          onConfirm={risk}
          onClose={() => setRisk(undefined)}
        />
      )}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.label}</span>
          <button type="button" onClick={toast.undo}>
            Zpět
          </button>
          <i className="bar" />
        </div>
      )}
    </div>
  )
}
