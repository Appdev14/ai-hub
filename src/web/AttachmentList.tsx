import type { Attachment } from "../shared/schema.ts"

export const attachmentUrl = (threadId: string, id: string) => `/api/threads/${threadId}/attachments/${id}`

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

interface Props {
  readonly threadId: string
  readonly attachments: ReadonlyArray<Attachment>
  readonly onRemove?: (id: string) => void
}

export function AttachmentList({ threadId, attachments, onRemove }: Props) {
  if (attachments.length === 0) return null
  return (
    <ul className="attachments">
      {attachments.map((a) => (
        <li key={a.id}>
          <a href={attachmentUrl(threadId, a.id)} target="_blank" rel="noreferrer">
            {a.mime.startsWith("image/") ? (
              <img src={attachmentUrl(threadId, a.id)} alt={a.name} />
            ) : (
              <span aria-hidden="true">📄</span>
            )}
            <span className="attachment-name">{a.name}</span>
            <small>{size(a.size)}</small>
          </a>
          {onRemove && (
            <button type="button" aria-label={`Odebrat ${a.name}`} onClick={() => onRemove(a.id)}>
              ×
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
