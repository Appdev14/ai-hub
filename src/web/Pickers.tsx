import { useState } from "react"
import type { ModelInfo, PermissionMode, ProviderId, ProviderInfo } from "../shared/schema.ts"
import { Icon } from "./Icon.tsx"
import { anchorOf, Popover, type Anchor } from "./Popover.tsx"

export const effortNames: Record<string, string> = {
  low: "Nízký",
  medium: "Střední",
  high: "Vysoký",
  xhigh: "Extra vysoký",
  max: "Max",
  ultra: "Ultra"
}

export const modeNames: Record<PermissionMode, Record<"claude" | "codex", string>> = {
  plan: { claude: "Plánování", codex: "Jen čtení" },
  ask: { claude: "Ptát se", codex: "Ptát se" },
  "auto-edit": { claude: "Úpravy bez ptaní", codex: "Auto (sandbox)" },
  full: { claude: "Plný přístup", codex: "Plný přístup" }
}

export const modeHelp: Record<PermissionMode, string> = {
  plan: "Agent se dívá a plánuje, nic nemění.",
  ask: "Před příkazem nebo úpravou se zeptá.",
  "auto-edit": "Soubory upravuje sám, na zbytek se ptá.",
  full: "Dělá cokoli bez ptaní a bez sandboxu."
}

export const modeOrder: ReadonlyArray<PermissionMode> = ["plan", "ask", "auto-edit", "full"]

export const modeLabel = (provider: ProviderId, mode: PermissionMode) =>
  modeNames[mode][provider === "codex" ? "codex" : "claude"]

export const confirmFull = "Agent bude moct spouštět cokoli a měnit libovolné soubory bez ptaní."

export const modelLabel = (providers: ReadonlyArray<ProviderInfo>, provider: ProviderId, model: string) =>
  providers.find((p) => p.id === provider)?.models.find((m) => m.id === model)?.label ?? model

interface MenuProps {
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly provider: ProviderId
  readonly model: string
  /** Empty string is the CLI default. */
  readonly effort: string
  readonly onChange: (provider: ProviderId, model: string) => void
  readonly onEffort: (effort: string) => void
  readonly onDone: () => void
}

const modelButton = (m: ModelInfo, model: string, pick: (id: string) => void) => (
  <button key={m.id} type="button" className="mi" role="menuitemradio" aria-pressed={m.id === model} title={m.description} onClick={() => pick(m.id)}>
    {m.label}
  </button>
)

/** Provider and model side by side, effort underneath, like the T3 picker. */
export function ModelMenu({ providers, provider, model, effort, onChange, onEffort, onDone }: MenuProps) {
  const [shown, setShown] = useState(provider)
  const models = providers.find((p) => p.id === shown)?.models ?? []
  const current = providers.find((p) => p.id === provider)?.models.find((m) => m.id === model)
  const older = models.filter((m) => m.older)
  return (
    <div className="mm">
      <div className="col">
        <div className="ph">Poskytovatel</div>
        {providers.map((p) => (
          <button
            key={p.id}
            type="button"
            className="mi"
            role="menuitemradio"
            aria-pressed={p.id === shown}
            disabled={!p.available}
            onClick={() => setShown(p.id)}
          >
            {p.name}
            {!p.available && <span className="d">nenainstalováno</span>}
          </button>
        ))}
      </div>
      <div className="col">
        <div className="ph">Model</div>
        {shown === provider && !current && (
          <button type="button" className="mi" aria-pressed="true">
            {model}
          </button>
        )}
        {models.filter((m) => !m.older).map((m) =>
          modelButton(m, shown === provider ? model : "", (id) => {
            onChange(shown, id)
            onDone()
          })
        )}
        {older.length > 0 && <div className="ph">Starší</div>}
        {older.map((m) =>
          modelButton(m, shown === provider ? model : "", (id) => {
            onChange(shown, id)
            onDone()
          })
        )}
        {current && current.efforts.length > 0 && shown === provider && (
          <>
            <div className="ph">Effort</div>
            <div className="seg">
              <button type="button" aria-pressed={effort === ""} onClick={() => onEffort("")}>
                Výchozí
              </button>
              {current.efforts.map((e) => (
                <button key={e} type="button" aria-pressed={effort === e} onClick={() => onEffort(e)}>
                  {effortNames[e] ?? e}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

interface ChipProps {
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly provider: ProviderId
  readonly model: string
  readonly effort: string
  readonly disabled?: boolean
  readonly onChange: (provider: ProviderId, model: string) => void
  readonly onEffort: (effort: string) => void
}

/** Model chip and effort chip in the composer footer. */
export function ModelChips({ providers, provider, model, effort, disabled, onChange, onEffort }: ChipProps) {
  const [menu, setMenu] = useState<{ anchor: Anchor }>()
  const [effortMenu, setEffortMenu] = useState<{ anchor: Anchor }>()
  const current = providers.find((p) => p.id === provider)?.models.find((m) => m.id === model)
  return (
    <>
      <button
        type="button"
        className="chip"
        disabled={disabled}
        aria-expanded={menu !== undefined}
        aria-haspopup="menu"
        title="Model"
        onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}
      >
        <Icon name="spark" size="s" />
        {modelLabel(providers, provider, model)}
        <Icon name="chev-d" size="x" />
      </button>
      {current && current.efforts.length > 0 && (
        <button
          type="button"
          className="chip"
          disabled={disabled}
          aria-expanded={effortMenu !== undefined}
          aria-haspopup="menu"
          title="Effort"
          onClick={(event) => setEffortMenu({ anchor: anchorOf(event.currentTarget) })}
        >
          {effort ? (effortNames[effort] ?? effort) : "Výchozí"}
          <Icon name="chev-d" size="x" />
        </button>
      )}
      {menu && (
        <Popover anchor={menu.anchor} up onClose={() => setMenu(undefined)} label="Model">
          <ModelMenu
            providers={providers}
            provider={provider}
            model={model}
            effort={effort}
            onChange={onChange}
            onEffort={onEffort}
            onDone={() => setMenu(undefined)}
          />
        </Popover>
      )}
      {effortMenu && current && (
        <Popover anchor={effortMenu.anchor} up onClose={() => setEffortMenu(undefined)} label="Effort">
          <div className="ph">Effort</div>
          {["", ...current.efforts].map((e) => (
            <button
              key={e}
              type="button"
              className="mi"
              role="menuitemradio"
              aria-pressed={effort === e}
              onClick={() => {
                onEffort(e)
                setEffortMenu(undefined)
              }}
            >
              {e ? (effortNames[e] ?? e) : "Výchozí"}
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}

interface ModeProps {
  readonly provider: ProviderId
  readonly mode: PermissionMode
  readonly disabled?: boolean
  readonly onChange: (mode: PermissionMode) => void
  readonly onRisk: (accept: () => void) => void
}

export function ModeChip({ provider, mode, disabled, onChange, onRisk }: ModeProps) {
  const [menu, setMenu] = useState<{ anchor: Anchor }>()
  return (
    <>
      <button
        type="button"
        className={`chip${mode === "full" ? " warn" : ""}`}
        disabled={disabled}
        aria-expanded={menu !== undefined}
        aria-haspopup="menu"
        title="Oprávnění agenta"
        onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}
      >
        <Icon name={mode === "full" ? "warn" : "lock"} size="s" />
        {modeLabel(provider, mode)}
        <Icon name="chev-d" size="x" />
      </button>
      {menu && (
        <Popover anchor={menu.anchor} up onClose={() => setMenu(undefined)} label="Oprávnění">
          <div className="ph">Oprávnění</div>
          {modeOrder.map((id) => (
            <button
              key={id}
              type="button"
              className={`mi${id === "full" ? " risk" : ""}`}
              role="menuitemradio"
              aria-pressed={id === mode}
              title={modeHelp[id]}
              onClick={() => {
                setMenu(undefined)
                if (id === "full") onRisk(() => onChange(id))
                else onChange(id)
              }}
            >
              {modeLabel(provider, id)}
            </button>
          ))}
        </Popover>
      )}
    </>
  )
}
