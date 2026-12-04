import { describe, expect, it } from "vitest"
import type { Approval, Message, Thread } from "../src/shared/schema.ts"
import { badgeOf, groupThreads, organize, organizing, resume, sectionOf, snoozePresets, wake } from "../src/shared/threads.ts"

const answer = (status: Message["status"], at = 100, durationMs = 10): Message => ({
  id: `m${at}`,
  role: "assistant",
  text: "",
  createdAt: at,
  status,
  durationMs
})

const make = (id: string, patch: Partial<Thread> = {}): Thread => ({
  id,
  title: id,
  provider: "demo",
  model: "demo-fast",
  cwd: "/tmp",
  mode: "ask",
  createdAt: 0,
  updatedAt: 0,
  messages: [answer("done")],
  ...patch
})

const approval = (questions?: Approval["questions"]): Approval => ({
  id: "a",
  title: "t",
  detail: "",
  canRemember: false,
  ...(questions ? { questions } : {})
})

describe("sections", () => {
  it("lets snoozed beat settled beat pinned beat active", () => {
    const now = 1000
    expect(sectionOf(make("t"), now)).toBe("active")
    expect(sectionOf(make("t", { pinnedAt: 1 }), now)).toBe("pinned")
    expect(sectionOf(make("t", { pinnedAt: 1, settledAt: 1 }), now)).toBe("settled")
    expect(sectionOf(make("t", { pinnedAt: 1, settledAt: 1, snoozedUntil: 2000 }), now)).toBe("snoozed")
    // A snooze that ran out no longer counts.
    expect(sectionOf(make("t", { snoozedUntil: 500 }), now)).toBe("active")
  })

  it("shelves running unpinned threads as Working unless they wait for the user", () => {
    const running = (id: string, patch: Partial<Thread> = {}) => make(id, { messages: [answer("streaming")], ...patch })
    const sections = groupThreads(
      [running("work"), running("blocked"), running("pinned", { pinnedAt: 1, pinnedOrder: 1 }), make("idle")],
      1000,
      { blocked: [approval()] }
    )
    expect(sections.working.map((t) => t.id)).toEqual(["work"])
    expect(sections.active.map((t) => t.id).toSorted()).toEqual(["blocked", "idle"])
    expect(sections.pinned.map((t) => t.id)).toEqual(["pinned"])
  })

  it("orders Active by return, Pinned by hand, Settled by newest, and hides drafts", () => {
    const sections = groupThreads(
      [
        make("old", { returnedAt: 1 }),
        make("new", { returnedAt: 9 }),
        make("p2", { pinnedAt: 1, pinnedOrder: 2 }),
        make("p1", { pinnedAt: 2, pinnedOrder: 1 }),
        make("s1", { settledAt: 5 }),
        make("s2", { settledAt: 8 }),
        make("draft", { messages: [] })
      ],
      1000,
      {}
    )
    expect(sections.active.map((t) => t.id)).toEqual(["new", "old"])
    expect(sections.pinned.map((t) => t.id)).toEqual(["p1", "p2"])
    expect(sections.settled.map((t) => t.id)).toEqual(["s2", "s1"])
  })
})

describe("badges", () => {
  it("puts approval before question before working before failed before done", () => {
    const running = make("t", { messages: [answer("streaming")] })
    expect(badgeOf(running, [approval()])).toBe("approval")
    expect(badgeOf(running, [approval([{ id: "q", question: "?", multiSelect: false, options: [] }])])).toBe("question")
    expect(badgeOf(running, [])).toBe("working")
    expect(badgeOf(make("t", { messages: [answer("error")] }), [])).toBe("failed")
    expect(badgeOf(make("t"), [])).toBe("done")
  })

  it("clears failed, done and woke once the thread was opened", () => {
    expect(badgeOf(make("t", { lastVisitedAt: 500 }), [])).toBeUndefined()
    expect(badgeOf(make("t", { lastVisitedAt: 500, messages: [answer("error")] }), [])).toBeUndefined()
    const woke = make("t", { lastVisitedAt: 500, lastSnoozeWakeAt: 600 })
    expect(badgeOf(woke, [])).toBe("woke")
    expect(badgeOf({ ...woke, lastVisitedAt: 700 }, [])).toBeUndefined()
  })

  it("stays quiet for an interrupted answer", () => {
    expect(badgeOf(make("t", { messages: [answer("interrupted")] }), [])).toBeUndefined()
  })
})

describe("transitions", () => {
  it("settling clears pin and snooze; un-settling returns to the front of Active", () => {
    const busy = make("t", { pinnedAt: 1, pinnedOrder: 1, snoozedUntil: 9999, snoozedAt: 1 })
    const settled = organize(busy, { settled: true }, 50, [])
    expect(settled).toMatchObject({ settledAt: 50 })
    expect(settled.pinnedAt).toBeUndefined()
    expect(settled.snoozedUntil).toBeUndefined()
    const back = organize(settled, { settled: false }, 80, [])
    expect(back.settledAt).toBeUndefined()
    expect(back.returnedAt).toBe(80)
  })

  it("pinning clears settle and snooze and lands where asked", () => {
    const first = make("a", { pinnedAt: 1, pinnedOrder: 1 })
    const second = make("b", { pinnedAt: 2, pinnedOrder: 2 })
    const dropped = make("c", { settledAt: 4 })
    const last = organize(dropped, { pinned: true }, 10, [first, second])
    expect(last.settledAt).toBeUndefined()
    expect(last.pinnedOrder).toBeGreaterThan(2)
    expect(organize(dropped, { pinned: true, before: "a" }, 10, [first, second]).pinnedOrder).toBeLessThan(1)
    const between = organize(dropped, { pinned: true, before: "b" }, 10, [first, second]).pinnedOrder ?? 0
    expect(between).toBeGreaterThan(1)
    expect(between).toBeLessThan(2)
    expect(organize(first, { pinned: false }, 10, []).pinnedAt).toBeUndefined()
  })

  it("keeps the pin under a snooze, so waking returns the thread to Pinned", () => {
    const pinned = make("t", { pinnedAt: 1, pinnedOrder: 1 })
    const asleep = organize(pinned, { snoozeUntil: 5000 }, 100, [])
    expect(sectionOf(asleep, 200)).toBe("snoozed")
    const woken = wake(asleep, 6000)
    expect(sectionOf(woken, 6000)).toBe("pinned")
    expect(woken.lastSnoozeWakeAt).toBe(6000)
  })

  it("wakes by hand without a Woke mark", () => {
    const asleep = organize(make("t"), { snoozeUntil: 5000 }, 100, [])
    const hand = organize(asleep, { snoozeUntil: null }, 200, [])
    expect(hand.snoozedUntil).toBeUndefined()
    expect(hand.lastSnoozeWakeAt).toBeUndefined()
  })

  it("ends snooze and settle when the user writes", () => {
    expect(resume(make("t", { settledAt: 5 }), 90)).toMatchObject({ returnedAt: 90 })
    expect(resume(make("t", { settledAt: 5 }), 90).settledAt).toBeUndefined()
    expect(resume(make("t", { snoozedUntil: 5 }), 90).snoozedUntil).toBeUndefined()
    const untouched = make("t")
    expect(resume(untouched, 90)).toBe(untouched)
  })

  it("restores the exact earlier state for Undo", () => {
    const before = make("t", { pinnedAt: 1, pinnedOrder: 3, returnedAt: 7, lastSnoozeWakeAt: 2 })
    const after = organize(before, { settled: true }, 50, [])
    expect(after.pinnedAt).toBeUndefined()
    expect(organize(after, { restore: organizing(before) }, 60, [])).toEqual(before)
  })

  it("remembers the visit", () => {
    expect(organize(make("t"), { visited: true }, 77, []).lastVisitedAt).toBe(77)
  })
})

const label = (now: Date) => snoozePresets(now).map((p) => p.key)
const monday = (now: Date) => new Date(snoozePresets(now).find((p) => p.key === "monday")?.at ?? 0)

describe("snooze presets", () => {

  it("offers today 18:00 only before it", () => {
    expect(label(new Date(2026, 11, 3, 10, 0))).toEqual(["1h", "3h", "evening", "tomorrow", "monday"])
    expect(label(new Date(2026, 11, 3, 19, 0))).toEqual(["1h", "3h", "tomorrow", "monday"])
  })

  it("picks the coming Monday at 9:00, even from a Monday or a Sunday", () => {
    // 2026-12-04 is a Friday; 2026-12-07 is the Monday after.
    expect(monday(new Date(2026, 11, 4, 10))).toEqual(new Date(2026, 11, 7, 9))
    expect(monday(new Date(2026, 11, 7, 10))).toEqual(new Date(2026, 11, 14, 9))
    expect(monday(new Date(2026, 11, 6, 10))).toEqual(new Date(2026, 11, 7, 9))
  })
})
