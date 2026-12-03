import { useEffect, useState } from "react"
import type { HistorySession } from "../shared/schema.ts"
import { api } from "./api.ts"

/** Claude Code conversations not yet opened here. Reloaded when threads appear or vanish, and on focus. */
export const useHistory = (threadIds: string, onError: (cause: unknown) => void) => {
  const [sessions, setSessions] = useState<ReadonlyArray<HistorySession>>([])
  const [focused, setFocused] = useState(0)

  useEffect(() => {
    const onFocus = () => setFocused((n) => n + 1)
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [])

  useEffect(() => {
    let current = true
    api.history().then((next) => current && setSessions(next), onError)
    return () => {
      current = false
    }
    // threadIds and focused only say when to ask again.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [threadIds, focused, onError])

  return sessions
}
