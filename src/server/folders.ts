import { execFile } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import type { FolderListing, Issue, IssueList } from "../shared/schema.ts"
import { isRecord, num, str } from "./providers/util.ts"

export const listFolders = (path: string, hidden: boolean): FolderListing => ({
  path,
  parent: dirname(path) === path ? null : dirname(path),
  folders: readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && (hidden || !entry.name.startsWith(".")))
    .map((entry) => entry.name)
    .toSorted((a, b) => a.localeCompare(b, "cs")),
  isRepo: existsSync(join(path, ".git"))
})

export const parseIssues = (json: string): ReadonlyArray<Issue> => {
  const list: unknown = JSON.parse(json)
  return (Array.isArray(list) ? list : []).filter(isRecord).map((i) => ({
    number: num(i.number),
    title: str(i.title),
    url: str(i.url),
    state: i.state === "CLOSED" ? "CLOSED" : "OPEN"
  }))
}

const exec = promisify(execFile)
const cache = new Map<string, { at: number; result: Promise<IssueList> }>()

const reasonFor = (stderr: string): string => {
  if (/not a git repository/i.test(stderr)) return "Složka není git repozitář."
  if (/no git remotes|known GitHub host/i.test(stderr)) return "Repozitář nemá GitHub remote."
  if (/disabled issues/i.test(stderr)) return "Repozitář má vypnuté issues."
  if (/auth login|authentication/i.test(stderr)) return "gh není přihlášené (gh auth login)."
  return stderr.trim().split("\n")[0] || "Issues se nepodařilo načíst."
}

/** Issues of the repository in `cwd`, through the user's own `gh` login. Cached for a minute. */
export const listIssues = (cwd: string): Promise<IssueList> => {
  const cached = cache.get(cwd)
  if (cached && Date.now() - cached.at < 60_000) return cached.result
  const result = exec(
    "gh",
    ["issue", "list", "--state", "all", "--limit", "200", "--json", "number,title,state,url"],
    { cwd, timeout: 20_000 }
  ).then(
    ({ stdout }): IssueList => ({ issues: parseIssues(stdout) }),
    (error: { code?: unknown; stderr?: string }): IssueList => {
      // A failure is worth retrying right away, unlike a successful list.
      cache.delete(cwd)
      return {
        issues: [],
        reason: error.code === "ENOENT" ? "Není nainstalované gh CLI." : reasonFor(error.stderr ?? "")
      }
    }
  )
  cache.set(cwd, { at: Date.now(), result })
  return result
}
