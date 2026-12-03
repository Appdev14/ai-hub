import { useEffect, useRef } from "react"
import type { CommandInfo } from "../shared/schema.ts"

/** Commands whose name matches what follows the slash; prefix matches first. */
export const matchCommands = (commands: ReadonlyArray<CommandInfo>, typed: string): ReadonlyArray<CommandInfo> => {
  const query = typed.toLowerCase()
  const rank = (c: CommandInfo) => {
    const name = c.name.toLowerCase()
    return name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3
  }
  return commands.filter((c) => rank(c) < 3).toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

interface Props {
  readonly commands: ReadonlyArray<CommandInfo> | undefined
  readonly matches: ReadonlyArray<CommandInfo>
  readonly selected: number
  readonly onPick: (command: CommandInfo) => void
}

export function CommandMenu({ commands, matches, selected, onPick }: Props) {
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" })
  })

  return (
    <ul ref={list} className="command-menu" role="listbox" id="command-menu" aria-label="Příkazy">
      {commands === undefined && <li className="empty">Načítám příkazy…</li>}
      {commands !== undefined && matches.length === 0 && <li className="empty">Žádný takový příkaz.</li>}
      {matches.map((command, index) => (
        <li
          key={command.name}
          role="option"
          aria-selected={index === selected}
          // mousedown keeps focus in the textarea.
          onMouseDown={(event) => {
            event.preventDefault()
            onPick(command)
          }}
        >
          <strong>/{command.name}</strong>
          {command.argumentHint && <code>{command.argumentHint}</code>}
          <span>{command.description}</span>
        </li>
      ))}
    </ul>
  )
}
