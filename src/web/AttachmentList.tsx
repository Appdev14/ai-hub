import { useState } from "react"
import type { Attachment } from "../shared/schema.ts"
import { FilePreview, PreviewDialog } from "./FilePreview.tsx"

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`

interface Props {
  readonly threadId: string
  readonly attachments: ReadonlyArray<Attachment>
  readonly onRemove?: (id: string) => void
}

export function AttachmentList({ threadId, attachments, onRemove }: Props) {
  const [open, setOpen] = useState<Attachment>()
  if (attachments.length === 0) return null
  return (
    <>
      <ul className="attachments">
        {attachments.map((a) => (
          <li key={a.id}>
            <button type="button" className="thumb" aria-label={`Náhled ${a.name}`} onClick={() => setOpen(a)}>
              <span className="thumb-view">
                <FilePreview threadId={threadId} attachment={a} size="thumb" />
              </span>
              <span className="attachment-name">{a.name}</span>
              <small>{size(a.size)}</small>
            </button>
            {onRemove && (
              <button type="button" className="remove" aria-label={`Odebrat ${a.name}`} onClick={() => onRemove(a.id)}>
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
      {open && <PreviewDialog threadId={threadId} attachment={open} onClose={() => setOpen(undefined)} />}
    </>
  )
}
