import { useEffect, useRef, useState } from "react"
import type { ProviderInfo, Settings } from "../shared/schema.ts"
import { ModelPicker } from "./ModelPicker.tsx"
import { ModeSelect } from "./ModeSelect.tsx"

interface Props {
  readonly settings: Settings
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly onSave: (settings: Settings) => void
  readonly onClose: () => void
}

export function SettingsDialog({ settings, providers, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(settings)
  const dialog = useRef<HTMLDialogElement>(null)

  // A modal <dialog> handles focus trapping and Esc by itself.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="settings-title">
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSave(draft)
          onClose()
        }}
      >
        <h2 id="settings-title">Nastavení</h2>
        <fieldset>
          <legend>Výchozí AI pro nový chat</legend>
          <ModelPicker
            providers={providers}
            provider={draft.defaultProvider}
            model={draft.defaultModel}
            effort={draft.defaultEffort ?? ""}
            onChange={(defaultProvider, defaultModel) => {
              const { defaultEffort: _effort, ...rest } = draft
              setDraft({ ...rest, defaultProvider, defaultModel })
            }}
            onEffort={(effort) => {
              const { defaultEffort: _effort, ...rest } = draft
              setDraft(effort ? { ...rest, defaultEffort: effort } : rest)
            }}
          />
        </fieldset>
        <label>
          Výchozí oprávnění
          <ModeSelect
            provider={draft.defaultProvider}
            mode={draft.defaultMode}
            onChange={(defaultMode) => setDraft({ ...draft, defaultMode })}
          />
        </label>
        <label>
          Vlastní instrukce (přidají se k systémovému promptu CLI)
          <textarea
            rows={4}
            value={draft.systemPrompt}
            onChange={(event) => setDraft({ ...draft, systemPrompt: event.target.value })}
          />
        </label>
        <label>
          Odeslání zprávy
          <select
            aria-label="Odeslání zprávy"
            value={draft.sendKey}
            onChange={(event) => setDraft({ ...draft, sendKey: event.target.value as Settings["sendKey"] })}
          >
            <option value="enter">Enter</option>
            <option value="mod-enter">Ctrl/⌘ + Enter</option>
          </select>
        </label>
        <label>
          Vzhled
          <select
            aria-label="Vzhled"
            value={draft.theme}
            onChange={(event) => setDraft({ ...draft, theme: event.target.value as Settings["theme"] })}
          >
            <option value="system">Podle systému</option>
            <option value="dark">Tmavý</option>
            <option value="light">Světlý</option>
          </select>
        </label>
        <div className="dialog-bar">
          <button type="button" onClick={onClose}>
            Zrušit
          </button>
          <button type="submit" className="primary">
            Uložit
          </button>
        </div>
      </form>
    </dialog>
  )
}
