import type {
  Attachment,
  CommandInfo,
  Decision,
  ProviderId,
  Settings,
  Thread,
  UpdateThreadBody
} from "../shared/schema.ts"

const read = async <A>(response: Response): Promise<A> => {
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error ?? `Chyba ${response.status}`)
  return data as A
}

const base64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener("load", () => resolve(String(reader.result).split(",")[1] ?? ""))
    reader.addEventListener("error", () => reject(new Error(`Soubor ${file.name} nejde přečíst`)))
    reader.readAsDataURL(file)
  })

const request = async <A>(method: string, url: string, body: unknown = {}): Promise<A> => {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })
  return read<A>(response)
}

export const api = {
  createThread: (provider: ProviderId, model: string) =>
    request<Thread>("POST", "/api/threads", { provider, model }),
  updateThread: (id: string, patch: UpdateThreadBody) => request("PATCH", `/api/threads/${id}`, patch),
  deleteThread: (id: string) => request("DELETE", `/api/threads/${id}`),
  send: (id: string, text: string, attachments: ReadonlyArray<string>) =>
    request("POST", `/api/threads/${id}/messages`, { text, attachments }),
  upload: async (id: string, file: File) =>
    request<Attachment>("POST", `/api/threads/${id}/attachments`, { name: file.name, data: await base64(file) }),
  commands: async (provider: ProviderId, cwd: string) =>
    read<ReadonlyArray<CommandInfo>>(await fetch(`/api/commands?${new URLSearchParams({ provider, cwd })}`)),
  interrupt: (id: string) => request("POST", `/api/threads/${id}/interrupt`),
  decide: (threadId: string, approvalId: string, decision: Decision) =>
    request("POST", `/api/threads/${threadId}/approvals/${approvalId}`, decision),
  saveSettings: (settings: Settings) => request("PUT", "/api/settings", settings)
}
