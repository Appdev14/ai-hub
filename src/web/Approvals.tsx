import { useState } from "react"
import type { Approval, Decision } from "../shared/schema.ts"
import { Icon } from "./Icon.tsx"

interface InlineProps {
  readonly approvals: ReadonlyArray<Approval>
  readonly onDecide: (approvalId: string, decision: Decision) => void
}

/** A request for permission, inline at the end of the timeline. */
export function InlineApprovals({ approvals, onDecide }: InlineProps) {
  return approvals.filter((a) => !a.questions).map((approval) => (
    <section key={approval.id} className="appr" aria-label={approval.title}>
      <div className="cmd">
        <Icon name="term" size="s" />
        {approval.title}
      </div>
      {approval.detail && <pre>{approval.detail}</pre>}
      <div className="act">
        <span className="waiting">
          <Icon name="shield" size="s" />
          Čeká na schválení
        </span>
        <span aria-hidden="true">·</span>
        <button type="button" className="btn" onClick={() => onDecide(approval.id, { behavior: "deny" })}>
          Zamítnout
        </button>
        <button type="button" className="btn pri" onClick={() => onDecide(approval.id, { behavior: "allow" })}>
          Povolit
        </button>
        {approval.canRemember && (
          <button type="button" className="lnk" onClick={() => onDecide(approval.id, { behavior: "allow-always" })}>
            Povolit pro tento chat
          </button>
        )}
      </div>
    </section>
  ))
}

interface QuestionProps {
  readonly approval: Approval
  /** What the user typed in the composer; with a single question it is the own answer. */
  readonly draft: string
  readonly onDecide: (decision: Decision) => void
}

/** The agent's questions, above the composer. */
export function QuestionBanner({ approval, draft, onDecide }: QuestionProps) {
  const questions = approval.questions ?? []
  const [picked, setPicked] = useState<Record<string, ReadonlyArray<string>>>({})
  const [own, setOwn] = useState<Record<string, string>>({})
  const single = questions.length === 1
  const answers = Object.fromEntries(
    questions.map((q) => {
      const typed = single ? draft.trim() : (own[q.id]?.trim() ?? "")
      return [q.id, typed || (picked[q.id] ?? []).join(", ")]
    })
  )
  const complete = Object.values(answers).every((a) => a !== "")
  return (
    <form
      className="banner indigo"
      aria-label="Otázka agenta"
      onSubmit={(event) => {
        event.preventDefault()
        if (complete) onDecide({ behavior: "allow", answers })
      }}
    >
      {questions.map((q, index) => (
        <fieldset key={q.id} style={{ border: 0, padding: 0, margin: "0 0 4px" }}>
          <legend className="q" style={{ padding: 0, width: "100%" }}>
            {q.question}
            {questions.length > 1 && <span className="qn">{index + 1} z {questions.length}</span>}
          </legend>
          {q.options.map((option) => {
            const on = picked[q.id]?.includes(option.label) ?? false
            return (
              <button
                key={option.label}
                type="button"
                className={`opt${q.multiSelect ? " multi" : ""}`}
                aria-pressed={on}
                onClick={() => {
                  const before = q.multiSelect ? (picked[q.id] ?? []) : []
                  setPicked({
                    ...picked,
                    [q.id]: on ? before.filter((l) => l !== option.label) : [...before, option.label]
                  })
                }}
              >
                <span className="rd" />
                <span>
                  <div className="ot">{option.label}</div>
                  <div className="od">{option.description}</div>
                </span>
              </button>
            )
          })}
          {!single && (
            <input
              className="tx"
              style={{ marginTop: 4 }}
              aria-label={`Vlastní odpověď: ${q.question}`}
              placeholder="Vlastní odpověď…"
              value={own[q.id] ?? ""}
              onChange={(event) => setOwn({ ...own, [q.id]: event.target.value })}
            />
          )}
        </fieldset>
      ))}
      <div className="qbar">
        <button type="submit" className="btn pri" disabled={!complete}>
          Odeslat odpověď
        </button>
        <button type="button" className="lnk" onClick={() => onDecide({ behavior: "deny" })}>
          Neodpovídat
        </button>
        {single && <span className="hint">Nebo napiš vlastní odpověď níže</span>}
      </div>
    </form>
  )
}
