import type {
  Attachment,
  CommandInfo,
  Decision,
  FolderListing,
  HistorySession,
  IssueList,
  IssueRef,
  Project,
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

const get = async <A>(url: string, params: Record<string, string>) =>
  read<A>(await fetch(`${url}?${new URLSearchParams(params)}`))

const request = async <A>(method: string, url: string, body: unknown = {}): Promise<A> => {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  })
  return read<A>(response)
}

export const api = {
  createThread: (projectId: string, provider: ProviderId, model: string) =>
    request<Thread>("POST", "/api/threads", { projectId, provider, model }),
  history: () => get<ReadonlyArray<HistorySession>>("/api/history", {}),
  openHistory: (sessionId: string) => request<Thread>("POST", `/api/history/${sessionId}`, {}),
  createProject: (path: string) => request<Project>("POST", "/api/projects", { path }),
  removeProject: (id: string) => request("DELETE", `/api/projects/${id}`),
  folders: (path: string, hidden: boolean) =>
    get<FolderListing>("/api/folders", { path, hidden: hidden ? "1" : "0" }),
  issues: (cwd: string) => get<IssueList>("/api/issues", { cwd }),
  updateThread: (id: string, patch: UpdateThreadBody) => request("PATCH", `/api/threads/${id}`, patch),
  deleteThread: (id: string) => request("DELETE", `/api/threads/${id}`),
  send: (id: string, text: string, attachments: ReadonlyArray<string>, issues: ReadonlyArray<IssueRef>) =>
    request("POST", `/api/threads/${id}/messages`, { text, attachments, issues }),
  upload: async (id: string, file: File) =>
    request<Attachment>("POST", `/api/threads/${id}/attachments`, { name: file.name, data: await base64(file) }),
  commands: (provider: ProviderId, cwd: string) =>
    get<ReadonlyArray<CommandInfo>>("/api/commands", { provider, cwd }),
  interrupt: (id: string) => request("POST", `/api/threads/${id}/interrupt`),
  decide: (threadId: string, approvalId: string, decision: Decision) =>
    request("POST", `/api/threads/${threadId}/approvals/${approvalId}`, decision),
  saveSettings: (settings: Settings) => request("PUT", "/api/settings", settings)
}
