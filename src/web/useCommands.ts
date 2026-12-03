import { useEffect, useState } from "react"
import type { CommandInfo, ProviderId } from "../shared/schema.ts"
import { api } from "./api.ts"

/** Loads the command list the first time a slash is typed for a provider and folder. */
export const useCommands = (
  provider: ProviderId,
  cwd: string,
  wanted: boolean,
  onError: (cause: unknown) => void
): ReadonlyArray<CommandInfo> | undefined => {
  const key = `${provider}\n${cwd}`
  const [loaded, setLoaded] = useState<Readonly<Record<string, ReadonlyArray<CommandInfo>>>>({})
  const missing = wanted && loaded[key] === undefined

  useEffect(() => {
    if (!missing) return
    let current = true
    api.commands(provider, cwd).then(
      (list) => {
        if (current) setLoaded((all) => ({ ...all, [key]: list }))
      },
      (cause: unknown) => {
        if (!current) return
        setLoaded((all) => ({ ...all, [key]: [] }))
        onError(cause)
      }
    )
    return () => {
      current = false
    }
  }, [missing, key, provider, cwd, onError])

  return loaded[key]
}
