import { useEffect, useRef, useState, type ReactNode } from "react"
import type { Approval, PermissionMode, ProjectInfo, ProviderInfo, Settings, Thread } from "../shared/schema.ts"
import { isRunning } from "../shared/threads.ts"
import { api } from "./api.ts"
import { ConfirmDialog } from "./ConfirmDialog.tsx"
import { FolderDialog } from "./FolderDialog.tsx"
import { Icon, type IconName } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"
import { effortNames, modeHelp, modeLabel, modelLabel, ModelMenu, modeOrder } from "./Pickers.tsx"
import { when } from "./SnoozeMenu.tsx"

type Page = "general" | "appearance" | "projects"

const pages: ReadonlyArray<{ id: Page; icon: IconName; title: string; words: string }> = [
  { id: "general", icon: "sliders", title: "Obecné", words: "model effort oprávnění odeslání instrukce prompt enter" },
  { id: "appearance", icon: "palette", title: "Vzhled", words: "motiv tmavý světlý systém" },
  { id: "projects", icon: "folder", title: "Projekty", words: "projekt adresář složka archiv připnout odstranit" }
]

const permIcon: Record<PermissionMode, IconName> = { plan: "eye", ask: "shield", "auto-edit": "edit", full: "warn" }

interface Props {
  readonly settings: Settings
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly projects: ReadonlyArray<ProjectInfo>
  readonly threads: ReadonlyArray<Thread>
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly initial?: Page
  readonly onSave: (settings: Settings) => void
  readonly onClose: () => void
  readonly onError: (cause: unknown) => void
}

const Row = ({ title, hint, children, column }: { title: string; hint?: string; children?: ReactNode; column?: boolean }) => (
  <div className={`srow${column ? " col" : ""}`}>
    <div className="txt">
      <div className="t">{title}</div>
      {hint && <div className="d">{hint}</div>}
    </div>
    {children}
  </div>
)

function General({ settings, providers, onSave }: Pick<Props, "settings" | "providers" | "onSave">) {
  const [menu, setMenu] = useState<Anchor>()
  const [risk, setRisk] = useState(false)
  const [prompt, setPrompt] = useState(settings.systemPrompt)
  const latest = useRef({ settings, onSave })
  useEffect(() => {
    latest.current = { settings, onSave }
  })
  const model = providers.find((p) => p.id === settings.defaultProvider)?.models.find((m) => m.id === settings.defaultModel)

  // Typing saves after a short pause, so every keystroke is not a request.
  useEffect(() => {
    if (prompt === latest.current.settings.systemPrompt) return
    const timer = setTimeout(() => latest.current.onSave({ ...latest.current.settings, systemPrompt: prompt }), 500)
    return () => {
      clearTimeout(timer)
      // Closing the dialog within the pause must not lose the text.
      if (prompt !== latest.current.settings.systemPrompt) {
        latest.current.onSave({ ...latest.current.settings, systemPrompt: prompt })
      }
    }
  }, [prompt])

  const withoutEffort = (): Omit<Settings, "defaultEffort"> => {
    const { defaultEffort: _effort, ...rest } = settings
    return rest
  }

  return (
    <>
      <div className="s-sec">
        <h3>Výchozí AI pro nový thread</h3>
        <div className="s-card">
          <Row title="Model" hint="Použije se, když v pickeru nic nezměníš">
            <button type="button" className="sel" aria-haspopup="menu" onClick={(event) => setMenu(anchorOf(event.currentTarget))}>
              <Icon name="spark" size="s" />
              {modelLabel(providers, settings.defaultProvider, settings.defaultModel)}
              <Icon name="chev-d" size="x" />
            </button>
          </Row>
          {model && model.efforts.length > 0 && (
            <Row title="Effort" hint="Hloubka uvažování. Vyšší je pomalejší a dražší.">
              <div className="seg">
                {["", ...model.efforts].map((e) => (
                  <button
                    key={e}
                    type="button"
                    aria-pressed={(settings.defaultEffort ?? "") === e}
                    onClick={() => onSave(e ? { ...settings, defaultEffort: e } : withoutEffort())}
                  >
                    {e ? (effortNames[e] ?? e) : "Výchozí"}
                  </button>
                ))}
              </div>
            </Row>
          )}
        </div>
      </div>
      <div className="s-sec">
        <h3>Výchozí oprávnění</h3>
        <div className="s-card">
          <div className="perms">
            {modeOrder.map((id) => (
              <button
                key={id}
                type="button"
                className={`perm${id === "full" ? " risk" : ""}`}
                aria-pressed={settings.defaultMode === id}
                onClick={() => (id === "full" && settings.defaultMode !== "full" ? setRisk(true) : onSave({ ...settings, defaultMode: id }))}
              >
                <span className="pi"><Icon name={permIcon[id]} size="s" /></span>
                <span>
                  <div className="pt">{modeLabel(settings.defaultProvider, id)}</div>
                  <div className="pd">{modeHelp[id]}</div>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="s-sec">
        <h3>Psaní</h3>
        <div className="s-card">
          <Row title="Odeslání zprávy" hint="Druhá možnost vloží nový řádek">
            <div className="seg">
              <button type="button" aria-pressed={settings.sendKey === "enter"} onClick={() => onSave({ ...settings, sendKey: "enter" })}>
                Enter
              </button>
              <button type="button" aria-pressed={settings.sendKey === "mod-enter"} onClick={() => onSave({ ...settings, sendKey: "mod-enter" })}>
                Ctrl + Enter
              </button>
            </div>
          </Row>
          <Row column title="Vlastní instrukce" hint="Přidají se k systémovému promptu CLI. Platí pro všechny thready.">
            <textarea
              className="ta"
              rows={4}
              aria-label="Vlastní instrukce"
              placeholder="Např. odpovídej česky a stručně"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
            />
          </Row>
        </div>
        <div className="s-foot">
          <Icon name="check" size="s" />
          Změny se ukládají hned.
        </div>
      </div>
      {menu && (
        <Popover anchor={menu} onClose={() => setMenu(undefined)} label="Model">
          <ModelMenu
            providers={providers}
            provider={settings.defaultProvider}
            model={settings.defaultModel}
            effort={settings.defaultEffort ?? ""}
            onChange={(defaultProvider, defaultModel) => onSave({ ...withoutEffort(), defaultProvider, defaultModel })}
            onEffort={(e) => onSave(e ? { ...settings, defaultEffort: e } : withoutEffort())}
            onDone={() => setMenu(undefined)}
          />
        </Popover>
      )}
      {risk && (
        <ConfirmDialog
          title="Plný přístup jako výchozí?"
          message="Nové thready budou moct spouštět cokoli a měnit libovolné soubory bez ptaní."
          confirm="Zapnout"
          danger
          onConfirm={() => onSave({ ...settings, defaultMode: "full" })}
          onClose={() => setRisk(false)}
        />
      )}
    </>
  )
}

function Mini({ kind }: { readonly kind: "l" | "d" | "sys" }) {
  const body = (
    <>
      <div className="msb"><i /><i /><i /></div>
      <div className="mmn"><i className="u" /><i style={{ width: "70%" }} /><i className="c" /></div>
    </>
  )
  return kind === "sys" ? (
    <div className="mini sys">
      <div className="half l2">{body}</div>
      <div className="half d2">{body}</div>
    </div>
  ) : (
    <div className={`mini ${kind}`}>{body}</div>
  )
}

function Appearance({ settings, onSave }: Pick<Props, "settings" | "onSave">) {
  const themes = [
    { id: "system", label: "Podle systému", mini: "sys" },
    { id: "dark", label: "Tmavý", mini: "d" },
    { id: "light", label: "Světlý", mini: "l" }
  ] as const
  return (
    <div className="s-sec">
      <h3>Motiv</h3>
      <div className="s-card">
        <div className="themes">
          {themes.map((t) => (
            <button key={t.id} type="button" className="theme" aria-pressed={settings.theme === t.id} onClick={() => onSave({ ...settings, theme: t.id })}>
              <Mini kind={t.mini} />
              <span className="lbl">
                {t.label}
                <span className="ck">{settings.theme === t.id && <Icon name="check" size="s" />}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="s-foot">Výchozí je tmavý. Světlý má stejné rozložení a barvy jen pro stavy.</div>
    </div>
  )
}

const Avatar = ({ project, large }: { project: ProjectInfo; large?: boolean }) => (
  <span className={`av${large ? " lg" : ""}${project.pinnedAt !== undefined ? " pin" : ""}`} aria-hidden="true">
    {project.name.charAt(0)}
  </span>
)

function Stats({ project, threads, approvals }: { project: ProjectInfo; threads: ReadonlyArray<Thread>; approvals: Props["approvals"] }) {
  const mine = threads.filter((t) => t.projectId === project.id && t.messages.length > 0)
  const running = mine.filter(isRunning).length
  const waiting = mine.filter((t) => (approvals[t.id]?.length ?? 0) > 0).length
  const last = Math.max(0, ...mine.map((t) => t.updatedAt))
  return (
    <div className="stats">
      {running > 0 && <span className="stat run"><i />{running} běží</span>}
      {waiting > 0 && <span className="stat wait"><i />{waiting} čeká na tebe</span>}
      <span className="stat">{mine.length} threadů</span>
      {last > 0 && <span className="stat">naposledy {when(last)}</span>}
    </div>
  )
}

function Projects({ projects, threads, approvals, onError }: Pick<Props, "projects" | "threads" | "approvals" | "onError">) {
  const [selected, setSelected] = useState<string | undefined>(projects[0]?.id)
  const [folder, setFolder] = useState<"add" | "find">()
  const [removing, setRemoving] = useState(false)
  const project = projects.find((p) => p.id === selected) ?? projects[0]
  const [name, setName] = useState(project?.name ?? "")
  const [shownId, setShownId] = useState(project?.id)
  if (project?.id !== shownId) {
    setShownId(project?.id)
    setName(project?.name ?? "")
  }

  const groups = [
    { title: "Připnuté", list: projects.filter((p) => p.pinnedAt !== undefined && p.archivedAt === undefined) },
    { title: "Projekty", list: projects.filter((p) => p.pinnedAt === undefined && p.archivedAt === undefined) },
    { title: "Archivované", list: projects.filter((p) => p.archivedAt !== undefined) }
  ].map((g) => ({ ...g, list: g.list.toSorted((a, b) => a.name.localeCompare(b.name, "cs")) }))

  const count = project ? threads.filter((t) => t.projectId === project.id && t.messages.length > 0).length : 0
  const update = (patch: Parameters<typeof api.updateProject>[1]) => {
    if (project) api.updateProject(project.id, patch).catch(onError)
  }

  return (
    <div className="p-split">
      <div className="p-list">
        {groups.filter((g) => g.list.length > 0).map((g) => (
          <div key={g.title}>
            <div className="gl">{g.title}</div>
            {g.list.map((p) => {
              const mine = threads.filter((t) => t.projectId === p.id && t.messages.length > 0)
              const sub = p.missing ? "Adresář nenalezen" : `${mine.length} threadů`
              return (
                <button key={p.id} type="button" className={`li${p.archivedAt === undefined ? "" : " arch"}`} aria-current={p.id === project?.id ? "true" : undefined} onClick={() => setSelected(p.id)}>
                  <Avatar project={p} />
                  <span className="main">
                    <div className="nm">{p.name}</div>
                    <div className="sub">{sub}</div>
                  </span>
                </button>
              )
            })}
          </div>
        ))}
        <div className="add">
          <button type="button" onClick={() => setFolder("add")}>
            <Icon name="plus" size="s" />
            Přidat projekt…
          </button>
        </div>
      </div>
      <div className="p-detail">
        {!project ? (
          <div className="p-empty">
            Zatím žádný projekt. Projekt je pojmenovaný odkaz na adresář, ve kterém agent pracuje.
            <div>
              <button type="button" className="btn pri" onClick={() => setFolder("add")}>
                <Icon name="plus" size="s" />
                Přidat projekt…
              </button>
            </div>
          </div>
        ) : (
          <div className="s-in">
            <div className="p-hero">
              <Avatar project={project} large />
              <div>
                <h1>{project.name}</h1>
                <div className="pa">{project.path}</div>
                <Stats project={project} threads={threads} approvals={approvals} />
              </div>
            </div>
            <div className="s-sec">
              <h3>Projekt</h3>
              <div className="s-card">
                <Row title="Název" hint="Ve výchozím stavu název adresáře">
                  <input
                    className="tx"
                    style={{ width: 200 }}
                    aria-label="Název projektu"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    onBlur={() => {
                      const next = name.trim()
                      if (next && next !== project.name) update({ name: next })
                      else setName(project.name)
                    }}
                    onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                  />
                </Row>
                <Row
                  title="Adresář"
                  hint={project.missing ? "Adresář na disku už není. Čtení konverzací funguje, odesílání je zablokované." : "Pracovní adresář agenta, po založení se nemění"}
                >
                  {project.missing && (
                    <button type="button" className="btn pri" onClick={() => setFolder("find")}>
                      Najít adresář…
                    </button>
                  )}
                </Row>
                <Row title="Připnout" hint="Připnutý projekt je v pickerech nahoře">
                  <button type="button" className="toggle" role="switch" aria-label="Připnout projekt" aria-checked={project.pinnedAt !== undefined} onClick={() => update({ pinned: project.pinnedAt === undefined })} />
                </Row>
                <Row title={project.archivedAt === undefined ? "Archivovat" : "Obnovit z archivu"} hint="Zmizí z pickerů. Thready a soubory zůstanou.">
                  <button type="button" className="btn" onClick={() => update({ archived: project.archivedAt === undefined })}>
                    <Icon name="archive" size="s" />
                    {project.archivedAt === undefined ? "Archivovat" : "Obnovit"}
                  </button>
                </Row>
              </div>
            </div>
            <div className="s-sec">
              <h3>Danger</h3>
              <div className="s-card">
                <Row title="Odstranit projekt" hint={`Smaže záznam projektu a ${count} threadů. Soubory na disku se nedotknou.`}>
                  <button type="button" className="btn danger" onClick={() => setRemoving(true)}>
                    <Icon name="trash" size="s" />
                    Odstranit projekt
                  </button>
                </Row>
              </div>
            </div>
          </div>
        )}
      </div>
      {folder && (
        <FolderDialog
          title={folder === "add" ? "Přidat projekt" : "Najít adresář"}
          choose={folder === "add" ? "Vybrat tento adresář" : "Použít tento adresář"}
          onClose={() => setFolder(undefined)}
          onChoose={(path) => {
            setFolder(undefined)
            if (folder === "add") {
              api.createProject(path).then((created) => setSelected(created.id), onError)
            } else {
              update({ path })
            }
          }}
        />
      )}
      {removing && project && (
        <ConfirmDialog
          title={`Odstranit projekt „${project.name}“?`}
          message={`Smaže se záznam projektu a ${count} threadů. Soubory na disku zůstanou. Nejde to vrátit.`}
          confirm="Odstranit"
          danger
          onConfirm={() => {
            setSelected(undefined)
            api.removeProject(project.id).catch(onError)
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </div>
  )
}

export function SettingsModal({ settings, providers, projects, threads, approvals, initial, onSave, onClose, onError }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [page, setPage] = useState<Page>(initial ?? "general")
  const [query, setQuery] = useState("")

  // A modal <dialog> handles focus trapping and Esc by itself.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  const shown = pages.filter((p) => `${p.title} ${p.words}`.toLowerCase().includes(query.trim().toLowerCase()))
  const current = pages.find((p) => p.id === page) ?? pages[0]

  return (
    <dialog
      ref={dialog}
      className="settings"
      aria-label="Nastavení"
      onClose={onClose}
      onKeyDown={(event) => {
        // "/" jumps to the search, unless something is being typed.
        const typing = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(event.target.tagName)
        if (event.key === "/" && !typing) {
          event.preventDefault()
          search.current?.focus()
        }
      }}
    >
      <nav className="s-nav" aria-label="Nastavení">
        <label className="search">
          <Icon name="search" size="s" />
          <input
            ref={search}
            type="search"
            aria-label="Hledat v Nastavení"
            placeholder="Hledat… (/)"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              const first = pages.find((p) => `${p.title} ${p.words}`.toLowerCase().includes(event.target.value.trim().toLowerCase()))
              if (first) setPage(first.id)
            }}
          />
        </label>
        {shown.map((p) => (
          <button key={p.id} type="button" className="item" aria-current={p.id === page ? "page" : undefined} onClick={() => setPage(p.id)}>
            <Icon name={p.icon} size="s" />
            {p.title}
          </button>
        ))}
        {shown.length === 0 && <p className="empty">Nic nenalezeno.</p>}
      </nav>
      <div className="s-content">
        <div className="s-head">
          <div className="crumb">
            <span>Nastavení</span>
            <span className="sep">/</span>
            <span>{current?.title}</span>
          </div>
          <button type="button" className="icon-btn" aria-label="Zavřít" title="Zavřít (Esc)" onClick={() => dialog.current?.close()}>
            <Icon name="x" />
          </button>
        </div>
        <div className={`s-page${page === "projects" ? " split" : ""}`}>
          {page === "projects" ? (
            <Projects projects={projects} threads={threads} approvals={approvals} onError={onError} />
          ) : (
            <div className="s-in">
              {page === "general" ? (
                <General settings={settings} providers={providers} onSave={onSave} />
              ) : (
                <Appearance settings={settings} onSave={onSave} />
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  )
}
