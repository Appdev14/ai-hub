import { useEffect, useReducer } from "react"
import type { Activity, Approval, Project, ProviderInfo, ServerEvent, Settings, Thread } from "../shared/schema.ts"

export interface State {
  readonly loaded: boolean
  readonly connected: boolean
  readonly unauthorized: boolean
  readonly approvals: Readonly<Record<string, ReadonlyArray<Approval>>>
  readonly projects: ReadonlyArray<Project>
  readonly threads: Readonly<Record<string, Thread>>
  readonly settings: Settings | undefined
  readonly providers: ReadonlyArray<ProviderInfo>
  readonly activity: Readonly<Record<string, Activity>>
}

export const initialState: State = {
  loaded: false,
  connected: false,
  unauthorized: false,
  approvals: {},
  projects: [],
  threads: {},
  settings: undefined,
  providers: [],
  activity: {}
}

export type Action =
  | ServerEvent
  | { readonly type: "connection"; readonly connected: boolean }
  | { readonly type: "unauthorized" }

export const reducer = (state: State, action: Action): State => {
  switch (action.type) {
    case "connection":
      return { ...state, connected: action.connected }
    case "unauthorized":
      return { ...state, unauthorized: true }
    case "approvals":
      return { ...state, approvals: { ...state.approvals, [action.threadId]: action.approvals } }
    case "snapshot":
      return {
        ...state,
        loaded: true,
        connected: true,
        unauthorized: false,
        approvals: action.approvals,
        projects: action.projects,
        threads: Object.fromEntries(action.threads.map((t) => [t.id, t])),
        settings: action.settings,
        providers: action.providers
      }
    case "thread":
      return { ...state, threads: { ...state.threads, [action.thread.id]: action.thread } }
    case "delta":
    case "part": {
      const thread = state.threads[action.threadId]
      if (!thread) return state
      const messages = thread.messages.map((m) => {
        if (m.id !== action.messageId) return m
        const parts = [...(m.parts ?? [])]
        if (action.type === "part") {
          parts[action.index] = action.part
        } else {
          const before = parts[action.index]
          const text = before?.type === "text" ? before.text : ""
          parts[action.index] = { type: "text", text: text.slice(0, action.offset) + action.text }
        }
        return { ...m, parts }
      })
      return { ...state, threads: { ...state.threads, [thread.id]: { ...thread, messages } } }
    }
    case "activity":
      return state.activity[action.threadId] === action.activity
        ? state
        : { ...state, activity: { ...state.activity, [action.threadId]: action.activity } }
    case "deleted": {
      const { [action.threadId]: _gone, ...threads } = state.threads
      return { ...state, threads }
    }
    case "projects":
      return { ...state, projects: action.projects }
    case "settings":
      return { ...state, settings: action.settings }
  }
}

/** Mirrors server state over SSE. Every (re)connect starts with a fresh snapshot. */
export const useServerState = (): State => {
  const [state, dispatch] = useReducer(reducer, initialState)
  useEffect(() => {
    let source: EventSource
    let retry: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      source = new EventSource("/api/events")
      source.addEventListener("message", (event) => dispatch(JSON.parse(event.data) as ServerEvent))
      source.addEventListener("open", () => dispatch({ type: "connection", connected: true }))
      source.addEventListener("error", () => {
        dispatch({ type: "connection", connected: false })
        // EventSource hides the status code, so ask separately.
        void fetch("/api/ping").then((response) => {
          if (response.status === 401) dispatch({ type: "unauthorized" })
        }, () => {})
        // A non-200 reply (server still starting, proxy error) closes the source for good.
        if (source.readyState === EventSource.CLOSED) {
          clearTimeout(retry)
          retry = setTimeout(connect, 1000)
        }
      })
    }
    connect()
    return () => {
      clearTimeout(retry)
      source.close()
    }
  }, [])
  return state
}

export const isRunning = (thread: Thread): boolean => thread.messages.at(-1)?.status === "streaming"
