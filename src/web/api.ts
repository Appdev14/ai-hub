import type { Decision, ProviderId, Settings, Thread, UpdateThreadBody } from "../shared/schema.ts"

const request = async <A>(method: string, url: string, body: unknown = {}): Promise<A> => {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error ?? `Chyba ${response.status}`)
  return data as A
}

export const api = {
  createThread: (provider: ProviderId, model: string) =>
    request<Thread>("POST", "/api/threads", { provider, model }),
  updateThread: (id: string, patch: UpdateThreadBody) => request("PATCH", `/api/threads/${id}`, patch),
  deleteThread: (id: string) => request("DELETE", `/api/threads/${id}`),
  send: (id: string, text: string) => request("POST", `/api/threads/${id}/messages`, { text }),
  interrupt: (id: string) => request("POST", `/api/threads/${id}/interrupt`),
  decide: (threadId: string, approvalId: string, decision: Decision) =>
    request("POST", `/api/threads/${threadId}/approvals/${approvalId}`, decision),
  saveSettings: (settings: Settings) => request("PUT", "/api/settings", settings)
}
