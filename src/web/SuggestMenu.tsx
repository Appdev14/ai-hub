import { useEffect, useRef } from "react"

export interface Suggestion {
  readonly key: string
  readonly primary: string
  readonly hint?: string
  readonly description: string
}

interface Props {
  readonly label: string
  readonly items: ReadonlyArray<Suggestion>
  /** Shown instead of items: loading, nothing found, or why there is nothing. */
  readonly message: string | undefined
  readonly selected: number
  readonly onPick: (key: string) => void
}

/** Popup above the chat box, shared by "/" commands and "#" issues. */
export function SuggestMenu({ label, items, message, selected, onPick }: Props) {
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  })

  return (
    <ul ref={list} className="command-menu" role="listbox" id="suggest-menu" aria-label={label}>
      {message && <li className="empty">{message}</li>}
      {items.map((item, index) => (
        <li
          key={item.key}
          role="option"
          aria-selected={index === selected}
          // mousedown keeps focus in the textarea.
          onMouseDown={(event) => {
            event.preventDefault()
            onPick(item.key)
          }}
        >
          <strong>{item.primary}</strong>
          {item.hint && <code>{item.hint}</code>}
          <span>{item.description}</span>
        </li>
      ))}
    </ul>
  )
}
