import type { PermissionMode, ProviderId } from "../shared/schema.ts"

const labels: Record<PermissionMode, Record<"claude" | "codex", string>> = {
  plan: { claude: "Plánování (nic nemění)", codex: "Jen čtení" },
  ask: { claude: "Ptát se před akcí", codex: "Ptát se před akcí" },
  "auto-edit": { claude: "Úpravy bez ptaní", codex: "Auto (ve složce, sandbox)" },
  full: { claude: "Plný přístup, bez ptaní", codex: "Plný přístup, bez sandboxu" }
}

interface Props {
  readonly provider: ProviderId
  readonly mode: PermissionMode
  readonly disabled?: boolean
  readonly onChange: (mode: PermissionMode) => void
}

export function ModeSelect({ provider, mode, disabled, onChange }: Props) {
  const names = provider === "codex" ? "codex" : "claude"
  return (
    <select
      aria-label="Oprávnění"
      className={mode === "full" ? "mode-full" : undefined}
      value={mode}
      disabled={disabled}
      onChange={(event) => {
        const next = event.target.value as PermissionMode
        if (next === "full" && !confirm("Agent bude moct spouštět cokoli a měnit libovolné soubory bez ptaní. Zapnout?")) {
          return
        }
        onChange(next)
      }}
    >
      {(Object.keys(labels) as Array<PermissionMode>).map((id) => (
        <option key={id} value={id}>
          {labels[id][names]}
        </option>
      ))}
    </select>
  )
}
