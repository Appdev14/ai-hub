import type { Thread, Usage } from "../shared/schema.ts"

export const formatDuration = (ms: number): string => {
  const seconds = Math.max(0, ms) / 1000
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)} min ${total % 60} s`
}

export const formatTokens = (count: number): string => count.toLocaleString("cs-CZ")

export const sumUsage = (thread: Thread): Usage =>
  thread.messages.reduce<Usage>(
    (sum, m) => ({
      input: sum.input + (m.usage?.input ?? 0),
      cached: sum.cached + (m.usage?.cached ?? 0),
      output: sum.output + (m.usage?.output ?? 0)
    }),
    { input: 0, cached: 0, output: 0 }
  )
