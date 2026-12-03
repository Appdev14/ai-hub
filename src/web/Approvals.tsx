import { useState } from "react"
import type { Approval, Decision } from "../shared/schema.ts"

function Questions({ approval, onDecide }: { readonly approval: Approval; readonly onDecide: (d: Decision) => void }) {
  const [picked, setPicked] = useState<Record<string, ReadonlyArray<string>>>({})
  const [own, setOwn] = useState<Record<string, string>>({})
  const answers = Object.fromEntries(
    (approval.questions ?? []).map((q) => [q.id, own[q.id]?.trim() || (picked[q.id] ?? []).join(", ")])
  )
  const complete = Object.values(answers).every((a) => a !== "")
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (complete) onDecide({ behavior: "allow", answers })
      }}
    >
      {approval.questions?.map((q) => (
        <fieldset key={q.id}>
          <legend>{q.question}</legend>
          {q.options.map((option) => (
            <label key={option.label}>
              <input
                type={q.multiSelect ? "checkbox" : "radio"}
                name={`${approval.id}:${q.id}`}
                checked={picked[q.id]?.includes(option.label) ?? false}
                onChange={(event) => {
                  const before = q.multiSelect ? (picked[q.id] ?? []) : []
                  const next = event.target.checked
                    ? [...before, option.label]
                    : before.filter((l) => l !== option.label)
                  setPicked({ ...picked, [q.id]: next })
                }}
              />
              <span>
                {option.label} <small>{option.description}</small>
              </span>
            </label>
          ))}
          <input
            aria-label={`Vlastní odpověď: ${q.question}`}
            placeholder="Vlastní odpověď…"
            value={own[q.id] ?? ""}
            onChange={(event) => setOwn({ ...own, [q.id]: event.target.value })}
          />
        </fieldset>
      ))}
      <div className="approval-bar">
        <button type="button" onClick={() => onDecide({ behavior: "deny" })}>
          Neodpovídat
        </button>
        <button type="submit" className="primary" disabled={!complete}>
          Odeslat odpověď
        </button>
      </div>
    </form>
  )
}

interface Props {
  readonly approvals: ReadonlyArray<Approval>
  readonly onDecide: (approvalId: string, decision: Decision) => void
}

export function Approvals({ approvals, onDecide }: Props) {
  if (approvals.length === 0) return null
  return (
    <div className="approvals column">
      {approvals.map((approval) => (
        <section key={approval.id} className="approval" aria-label={approval.title}>
          <h2>{approval.title}</h2>
          {approval.detail && <pre>{approval.detail}</pre>}
          {approval.questions ? (
            <Questions approval={approval} onDecide={(d) => onDecide(approval.id, d)} />
          ) : (
            <div className="approval-bar">
              <button type="button" className="danger" onClick={() => onDecide(approval.id, { behavior: "deny" })}>
                Odmítnout
              </button>
              {approval.canRemember && (
                <button type="button" onClick={() => onDecide(approval.id, { behavior: "allow-always" })}>
                  Povolit pro tento chat
                </button>
              )}
              <button type="button" className="primary" onClick={() => onDecide(approval.id, { behavior: "allow" })}>
                Povolit
              </button>
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
