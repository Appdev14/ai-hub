import type { CommandInfo, Issue, IssueRef } from "../shared/schema.ts"
import { fold } from "./search.ts"

/** Commands whose name matches what follows the slash; prefix matches first. */
export const matchCommands = (commands: ReadonlyArray<CommandInfo>, typed: string): ReadonlyArray<CommandInfo> => {
  const query = typed.toLowerCase()
  const rank = (c: CommandInfo) => {
    const name = c.name.toLowerCase()
    return name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3
  }
  return commands.filter((c) => rank(c) < 3).toSorted((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** The slash command being typed before the caret, anywhere after whitespace. */
export const slashTrigger = (value: string, caret: number): { start: number; query: string } | undefined => {
  const match = /(?:^|\s)\/([\w:.-]*)$/.exec(value.slice(0, caret))
  if (match?.[1] === undefined) return undefined
  const next = value[caret]
  // Do not open the menu while the caret is inside a token or a path segment.
  if (next !== undefined && (/[\w:.-]/.test(next) || next === "/" || next === "\\")) return undefined
  return { start: caret - match[1].length - 1, query: match[1] }
}

/** Replaces a slash token with the selected command without dropping surrounding draft text. */
export const replaceSlashCommand = (
  value: string,
  start: number,
  caret: number,
  name: string
): { value: string; caret: number } => {
  const inserted = "/" + name + " "
  const suffix = value.slice(caret).replace(/^ /, "")
  return {
    value: value.slice(0, start) + inserted + suffix,
    caret: start + inserted.length
  }
}

/** The "#query" being typed right before the caret, if any. */
export const issueTrigger = (value: string, caret: number): { start: number; query: string } | undefined => {
  const match = /(?:^|\s)#([^\s#]*)$/.exec(value.slice(0, caret))
  if (match?.[1] === undefined) return undefined
  return { start: caret - match[1].length - 1, query: match[1] }
}

/** By number prefix or words of the title; open issues first. */
export const matchIssues = (issues: ReadonlyArray<Issue>, query: string): ReadonlyArray<Issue> => {
  const wanted = fold(query)
  return issues
    .filter((i) => String(i.number).startsWith(wanted) || fold(i.title).includes(wanted))
    .toSorted((a, b) => Number(a.state === "CLOSED") - Number(b.state === "CLOSED") || b.number - a.number)
    .slice(0, 50)
}

export interface Segment {
  readonly text: string
  readonly issue?: IssueRef
}

/** Splits text so that references picked from the menu can be highlighted. */
export const splitMentions = (text: string, issues: ReadonlyArray<IssueRef>): ReadonlyArray<Segment> => {
  if (issues.length === 0) return [{ text }]
  return text.split(/(#\d+)/).flatMap((piece): ReadonlyArray<Segment> => {
    if (piece === "") return []
    const issue = issues.find((i) => piece === `#${i.number}`)
    return [issue ? { text: piece, issue } : { text: piece }]
  })
}

/** Picked issues whose number is still in the text. */
export const mentioned = (text: string, issues: ReadonlyArray<IssueRef>): ReadonlyArray<IssueRef> =>
  issues.filter((i) => new RegExp(`#${i.number}(?!\\d)`).test(text))
