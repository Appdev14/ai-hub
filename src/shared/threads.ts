import type { Approval, Thread, UpdateThreadBody } from "./schema.ts"

/** Strongest first: snoozed beats settled beats pinned beats active. */
export type Section = "snoozed" | "settled" | "pinned" | "active"

export const isSnoozed = (thread: Thread, now: number): boolean =>
  thread.snoozedUntil !== undefined && thread.snoozedUntil > now

export const sectionOf = (thread: Thread, now: number): Section => {
  if (isSnoozed(thread, now)) return "snoozed"
  if (thread.settledAt !== undefined) return "settled"
  if (thread.pinnedAt !== undefined) return "pinned"
  return "active"
}

export const isRunning = (thread: Thread): boolean => thread.messages.at(-1)?.status === "streaming"

/** A thread nobody has written to yet is a draft; the sidebar does not list it. */
export const isDraft = (thread: Thread): boolean => thread.messages.length === 0

/** What a thread shows in the sidebar, strongest first. */
export type Badge = "approval" | "question" | "working" | "failed" | "woke" | "done"

const finishedAt = (thread: Thread): number => {
  const last = thread.messages.at(-1)
  return last ? last.createdAt + (last.durationMs ?? 0) : 0
}

/** The last answer came in after the user last looked at the thread. */
const unseen = (thread: Thread): boolean => {
  const last = thread.messages.at(-1)
  return last?.role === "assistant" && finishedAt(thread) > (thread.lastVisitedAt ?? 0)
}

export const needsUser = (approvals: ReadonlyArray<Approval>): "approval" | "question" | undefined => {
  if (approvals.length === 0) return undefined
  return approvals.some((a) => a.questions === undefined) ? "approval" : "question"
}

export const badgeOf = (thread: Thread, approvals: ReadonlyArray<Approval>): Badge | undefined => {
  const asked = needsUser(approvals)
  if (asked) return asked
  if (isRunning(thread)) return "working"
  const last = thread.messages.at(-1)
  if (last?.status === "error" && unseen(thread)) return "failed"
  if (thread.lastSnoozeWakeAt !== undefined && thread.lastSnoozeWakeAt > (thread.lastVisitedAt ?? 0)) return "woke"
  if (last?.status === "done" && unseen(thread)) return "done"
  return undefined
}

export interface Sections {
  readonly pinned: ReadonlyArray<Thread>
  readonly active: ReadonlyArray<Thread>
  /** Unpinned threads whose agent is running and not waiting for the user. */
  readonly working: ReadonlyArray<Thread>
  readonly snoozed: ReadonlyArray<Thread>
  readonly settled: ReadonlyArray<Thread>
}

/** Splits listed threads into the sidebar sections. `approvals` says who is waiting for the user. */
export const groupThreads = (
  threads: ReadonlyArray<Thread>,
  now: number,
  approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
): Sections => {
  const listed = threads.filter((t) => !isDraft(t))
  const inSection = (section: Section) => listed.filter((t) => sectionOf(t, now) === section)
  const active = inSection("active").toSorted((a, b) => (b.returnedAt ?? b.updatedAt) - (a.returnedAt ?? a.updatedAt))
  const blocked = (t: Thread) => (approvals[t.id]?.length ?? 0) > 0
  return {
    pinned: inSection("pinned").toSorted((a, b) => (a.pinnedOrder ?? 0) - (b.pinnedOrder ?? 0)),
    active: active.filter((t) => !isRunning(t) || blocked(t)),
    working: active.filter((t) => isRunning(t) && !blocked(t)),
    snoozed: inSection("snoozed").toSorted((a, b) => (a.snoozedUntil ?? 0) - (b.snoozedUntil ?? 0)),
    settled: inSection("settled").toSorted((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0))
  }
}

/** The snooze presets of the menu, as absolute times. Today 18:00 is left out once it has passed. */
export interface SnoozePreset {
  readonly key: "1h" | "3h" | "evening" | "tomorrow" | "monday"
  readonly label: string
  readonly at: number
}

export const snoozePresets = (now: Date): ReadonlyArray<SnoozePreset> => {
  const at = (days: number, hour: number) => {
    const date = new Date(now)
    date.setDate(date.getDate() + days)
    date.setHours(hour, 0, 0, 0)
    return date.getTime()
  }
  const toMonday = (8 - now.getDay()) % 7 || 7
  const presets: Array<SnoozePreset> = [
    { key: "1h", label: "1 hodina", at: now.getTime() + 3_600_000 },
    { key: "3h", label: "3 hodiny", at: now.getTime() + 3 * 3_600_000 }
  ]
  if (at(0, 18) > now.getTime()) presets.push({ key: "evening", label: "Dnes 18:00", at: at(0, 18) })
  presets.push(
    { key: "tomorrow", label: "Zítra 09:00", at: at(1, 9) },
    { key: "monday", label: "Pondělí 09:00", at: at(toMonday, 9) }
  )
  return presets
}

type Organizing = Pick<UpdateThreadBody, "pinned" | "before" | "settled" | "snoozeUntil" | "visited" | "restore">

const drop = (thread: Thread, ...keys: ReadonlyArray<keyof Thread>): Thread => {
  const copy: Record<string, unknown> = { ...thread }
  for (const key of keys) delete copy[key]
  return copy as unknown as Thread
}

/** Where a newly pinned thread lands among the pinned ones (already ordered, without itself). */
const orderBefore = (pinned: ReadonlyArray<Thread>, before: string | null | undefined): number => {
  const at = before ? pinned.findIndex((t) => t.id === before) : -1
  if (at < 0) return (pinned.at(-1)?.pinnedOrder ?? 0) + 1
  const next = pinned[at]?.pinnedOrder ?? 0
  const previous = pinned[at - 1]?.pinnedOrder
  return previous === undefined ? next - 1 : (previous + next) / 2
}

/**
 * Pin, settle and snooze are timestamps; this applies a request to them.
 * Settling clears pin and snooze, pinning clears settle and snooze, un-settling
 * brings the thread back to the front of Active. `others` are the other pinned threads.
 */
export const organize = (
  thread: Thread,
  patch: Organizing,
  now: number,
  others: ReadonlyArray<Thread>
): Thread => {
  let next = thread
  if (patch.restore) {
    const copy: Record<string, unknown> = { ...thread }
    for (const [key, value] of Object.entries(patch.restore)) {
      if (value === null) delete copy[key]
      else if (value !== undefined) copy[key] = value
    }
    return copy as unknown as Thread
  }
  if (patch.settled === true) {
    next = { ...drop(next, "pinnedAt", "pinnedOrder", "snoozedUntil", "snoozedAt"), settledAt: now }
  } else if (patch.settled === false && next.settledAt !== undefined) {
    next = { ...drop(next, "settledAt"), returnedAt: now }
  }
  if (patch.pinned === true) {
    const pinned = others.filter((t) => t.id !== next.id).toSorted((a, b) => (a.pinnedOrder ?? 0) - (b.pinnedOrder ?? 0))
    const keep = next.pinnedAt !== undefined && patch.before === undefined
    next = {
      ...drop(next, "settledAt", "snoozedUntil", "snoozedAt"),
      pinnedAt: next.pinnedAt ?? now,
      pinnedOrder: keep ? (next.pinnedOrder ?? 0) : orderBefore(pinned, patch.before)
    }
  } else if (patch.pinned === false) {
    next = drop(next, "pinnedAt", "pinnedOrder")
  }
  if (patch.snoozeUntil === null) {
    next = drop(next, "snoozedUntil", "snoozedAt")
  } else if (patch.snoozeUntil !== undefined) {
    next = { ...drop(next, "settledAt"), snoozedUntil: patch.snoozeUntil, snoozedAt: now }
  }
  if (patch.visited === true) next = { ...next, lastVisitedAt: now }
  return next
}

/** A message from the user ends a snooze and a settle; the thread is back in play. */
export const resume = (thread: Thread, now: number): Thread =>
  thread.settledAt === undefined && thread.snoozedUntil === undefined
    ? thread
    : { ...drop(thread, "settledAt", "snoozedUntil", "snoozedAt"), returnedAt: now }

/** The snooze ended: by its time, or earlier because the agent needs the user. */
export const wake = (thread: Thread, now: number): Thread =>
  thread.snoozedUntil === undefined
    ? thread
    : { ...drop(thread, "snoozedUntil", "snoozedAt"), lastSnoozeWakeAt: now }

/** The organizing timestamps of a thread, in the shape `restore` takes; what Undo puts back. */
export const organizing = (thread: Thread): NonNullable<UpdateThreadBody["restore"]> => ({
  returnedAt: thread.returnedAt ?? null,
  pinnedAt: thread.pinnedAt ?? null,
  pinnedOrder: thread.pinnedOrder ?? null,
  settledAt: thread.settledAt ?? null,
  snoozedUntil: thread.snoozedUntil ?? null,
  snoozedAt: thread.snoozedAt ?? null,
  lastSnoozeWakeAt: thread.lastSnoozeWakeAt ?? null
})
