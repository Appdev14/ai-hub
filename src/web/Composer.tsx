import type { RefObject } from "react"
import type { Settings } from "../shared/schema.ts"

interface Props {
  readonly value: string
  readonly running: boolean
  readonly hasQueued: boolean
  readonly sendKey: Settings["sendKey"]
  readonly inputRef: RefObject<HTMLTextAreaElement | null>
  readonly onChange: (value: string) => void
  readonly onSend: () => void
  readonly onStop: () => void
}

export function Composer({ value, running, hasQueued, sendKey, inputRef, onChange, onSend, onStop }: Props) {
  const canSend = value.trim() !== "" && !(running && hasQueued)
  const hint = sendKey === "enter" ? "Enter odešle, Shift+Enter nový řádek" : "Ctrl/⌘+Enter odešle"
  return (
    <form
      className="composer column"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSend()
      }}
    >
      <textarea
        ref={inputRef}
        aria-label="Zpráva"
        placeholder="Napiš prompt…"
        rows={3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return
          const send = sendKey === "enter" ? !event.shiftKey : event.ctrlKey || event.metaKey
          if (!send) return
          event.preventDefault()
          if (canSend) onSend()
        }}
      />
      <div className="composer-bar">
        <span>
          {hint}
          {running && " · Esc přeruší"}
        </span>
        {running && (
          <button type="button" className="danger" onClick={onStop}>
            ■ Přerušit
          </button>
        )}
        <button type="submit" className="primary" disabled={!canSend}>
          {running ? "Zařadit" : "Odeslat"}
        </button>
      </div>
    </form>
  )
}
