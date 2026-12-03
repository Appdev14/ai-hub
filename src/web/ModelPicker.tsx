import type { ProviderId, ProviderInfo } from "../shared/schema.ts"

interface Props {
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly provider: ProviderId
  readonly model: string
  readonly disabled?: boolean
  readonly onChange: (provider: ProviderId, model: string) => void
}

export function ModelPicker({ providers, provider, model, disabled, onChange }: Props) {
  const current = providers.find((p) => p.id === provider)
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
        <select aria-label="Model" value={model} disabled={disabled} onChange={(event) => onChange(provider, event.target.value)}>
          {current?.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
