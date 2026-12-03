import type { ModelInfo, ProviderId, ProviderInfo } from "../shared/schema.ts"

const effortNames: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra"
}

interface Props {
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly provider: ProviderId
  readonly model: string
  /** Empty string is the CLI default. */
  readonly effort: string
  readonly disabled?: boolean
  readonly onChange: (provider: ProviderId, model: string) => void
  readonly onEffort: (effort: string) => void
}

const option = (m: ModelInfo) => (
  <option key={m.id} value={m.id} title={m.description}>
    {m.label}
  </option>
)

export function ModelPicker({ providers, provider, model, effort, disabled, onChange, onEffort }: Props) {
  const models = providers.find((p) => p.id === provider)?.models ?? []
  const current = models.find((m) => m.id === model)
  const older = models.filter((m) => m.older)
  return (
    <div className="picker">
      <label>
        AI
        <select
          aria-label="AI"
          value={provider}
          disabled={disabled}
          onChange={(event) => {
            const next = providers.find((p) => p.id === event.target.value)
            const first = next?.models[0]
            if (next && first) onChange(next.id, first.id)
          }}
        >
          {providers.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {p.name}
              {p.available ? "" : " – nenainstalováno"}
            </option>
          ))}
        </select>
      </label>
      <label>
        Model
        <select
          aria-label="Model"
          value={model}
          title={current?.description}
          disabled={disabled}
          onChange={(event) => onChange(provider, event.target.value)}
        >
          {/* A saved model the CLI no longer lists stays visible. */}
          {!current && <option value={model}>{model}</option>}
          {models.filter((m) => !m.older).map(option)}
          {older.length > 0 && <optgroup label="Starší">{older.map(option)}</optgroup>}
        </select>
      </label>
      <label>
        Effort
        <select
          aria-label="Effort"
          value={effort}
          disabled={disabled || !current?.efforts.length}
          onChange={(event) => onEffort(event.target.value)}
        >
          <option value="">Výchozí</option>
          {current?.efforts.map((e) => (
            <option key={e} value={e}>
              {effortNames[e] ?? e}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
