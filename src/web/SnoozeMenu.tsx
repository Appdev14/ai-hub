import { useState } from "react"
import { snoozePresets } from "../shared/threads.ts"
import { Popover, type Anchor } from "./Popover.tsx"

const weekday = new Intl.DateTimeFormat("cs-CZ", { weekday: "short" })
const clock = new Intl.DateTimeFormat("cs-CZ", { hour: "2-digit", minute: "2-digit" })

/** "dnes 18:00", "zítra 09:00", "po 09:00". */
const day = (d: Date) => new Date(d).setHours(0, 0, 0, 0)

export const when = (at: number, now = new Date()): string => {
  const days = Math.round((day(new Date(at)) - day(now)) / 86_400_000)
  const time = clock.format(at)
  return days === 0 ? `dnes ${time}` : days === 1 ? `zítra ${time}` : `${weekday.format(at)} ${time}`
}

export function SnoozeMenu({ anchor, onPick, onClose }: { readonly anchor: Anchor; readonly onPick: (at: number) => void; readonly onClose: () => void }) {
  const [custom, setCustom] = useState<string>()
  const [opened] = useState(() => new Date())
  const presets = snoozePresets(opened)
  return (
    <Popover anchor={anchor} onClose={onClose} label="Snooze">
      <div className="ph">Snooze do…</div>
      {presets.map((p) => (
        <button key={p.key} type="button" className="mi" onClick={() => onPick(p.at)}>
          {p.label}
          <span className="when">{when(p.at)}</span>
        </button>
      ))}
      <hr />
      {custom === undefined ? (
        <button
          type="button"
          className="mi"
          onClick={() => {
            const soon = new Date(Date.now() + 2 * 3_600_000)
            soon.setMinutes(soon.getMinutes() - soon.getTimezoneOffset())
            setCustom(soon.toISOString().slice(0, 16))
          }}
        >
          Vlastní…
        </button>
      ) : (
        <div className="cust">
          <input type="datetime-local" aria-label="Vlastní čas" value={custom} onChange={(event) => setCustom(event.target.value)} />
          <button
            type="button"
            className="btn pri"
            onClick={() => {
              const at = new Date(custom).getTime()
              if (Number.isFinite(at) && at > Date.now()) onPick(at)
            }}
          >
            OK
          </button>
        </div>
      )}
    </Popover>
  )
}
