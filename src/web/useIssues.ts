import { useEffect, useState } from "react"
import type { IssueList } from "../shared/schema.ts"
import { api } from "./api.ts"

/** Loads the folder's issues while the "#" menu is wanted; reopening it refreshes them. */
export const useIssues = (cwd: string, wanted: boolean): IssueList | undefined => {
  const [loaded, setLoaded] = useState<{ cwd: string; list: IssueList }>()

  useEffect(() => {
    if (!wanted) return
    let current = true
    api.issues(cwd).then(
      (list) => current && setLoaded({ cwd, list }),
      (cause: unknown) =>
        current && setLoaded({ cwd, list: { issues: [], reason: cause instanceof Error ? cause.message : "Chyba" } })
    )
    return () => {
      current = false
    }
  }, [cwd, wanted])

  return loaded?.cwd === cwd ? loaded.list : undefined
}
