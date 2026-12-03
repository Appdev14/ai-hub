import { useEffect, useRef, useState } from "react"
import { fileLabel, previewKind } from "../shared/files.ts"
import type { Attachment } from "../shared/schema.ts"
import { openPdf, renderPage } from "./pdf.ts"

export const attachmentUrl = (threadId: string, id: string) => `/api/threads/${threadId}/attachments/${id}`

const MAX_PAGES = 30
const TEXT_LIMIT = 100_000

/** Where the PDF to render comes from: the file itself, or the server's conversion. */
const pdfUrl = (threadId: string, a: Attachment) =>
  previewKind(a.name) === "office" ? `${attachmentUrl(threadId, a.id)}/preview` : attachmentUrl(threadId, a.id)

const useText = (url: string) => {
  const [text, setText] = useState<string>()
  useEffect(() => {
    let current = true
    fetch(url)
      .then((r) => (r.ok ? r.text() : "Soubor nejde načíst."))
      .then((content) => {
        if (current) setText(content.length > TEXT_LIMIT ? `${content.slice(0, TEXT_LIMIT)}\n…` : content)
      })
      .catch(() => current && setText("Soubor nejde načíst."))
    return () => {
      current = false
    }
  }, [url])
  return text
}

function TextPreview({ url }: { readonly url: string }) {
  return <pre>{useText(url) ?? "…"}</pre>
}

function PdfPreview({ url, width, pages }: { readonly url: string; readonly width: number; readonly pages: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<string>("Vytvářím náhled…")

  useEffect(() => {
    // An object, so that the cleanup's change is visible inside the running loop.
    const run = { cancelled: false }
    const target = box.current
    const show = async () => {
      const document = await openPdf(url)
      const count = Math.min(document.numPages, pages)
      for (let number = 1; number <= count && !run.cancelled; number++) {
        const canvas = await renderPage(document, number, width)
        if (run.cancelled) break
        if (number === 1) target?.replaceChildren()
        target?.append(canvas)
      }
      if (!run.cancelled) {
        setState(document.numPages > count && pages > 1 ? `Zobrazeno ${count} z ${document.numPages} stran` : "")
      }
      await document.loadingTask.destroy()
    }
    show().catch((error: unknown) => {
      if (!run.cancelled) setState(error instanceof Error ? error.message : "Náhled selhal")
    })
    return () => {
      run.cancelled = true
      target?.replaceChildren()
    }
  }, [url, width, pages])

  return (
    <>
      <div ref={box} className="pdf-pages" />
      {state && <p className="empty preview-state">{state}</p>}
    </>
  )
}

interface Props {
  readonly threadId: string
  readonly attachment: Attachment
  readonly size: "thumb" | "full"
}

export function FilePreview({ threadId, attachment, size }: Props) {
  const url = attachmentUrl(threadId, attachment.id)
  const kind = previewKind(attachment.name)
  if (kind === "image") return <img src={url} alt={attachment.name} />
  if (kind === "text") return <TextPreview url={url} />
  if (kind === "pdf" || kind === "office") {
    return (
      <PdfPreview
        url={pdfUrl(threadId, attachment)}
        width={size === "thumb" ? 180 : 800}
        pages={size === "thumb" ? 1 : MAX_PAGES}
      />
    )
  }
  return <span className="file-label">{fileLabel(attachment.name)}</span>
}

export function PreviewDialog({
  threadId,
  attachment,
  onClose
}: {
  readonly threadId: string
  readonly attachment: Attachment
  readonly onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])

  return (
    <dialog ref={dialog} className="preview-dialog" onClose={onClose} aria-label={`Náhled ${attachment.name}`}>
      <header>
        <strong>{attachment.name}</strong>
        <a href={attachmentUrl(threadId, attachment.id)} download={attachment.name}>
          Stáhnout
        </a>
        <button type="button" onClick={onClose}>
          Zavřít
        </button>
      </header>
      <div className="preview-body">
        {previewKind(attachment.name) === "none" ? (
          <p>Pro tenhle typ souboru náhled není.</p>
        ) : (
          <FilePreview threadId={threadId} attachment={attachment} size="full" />
        )}
      </div>
    </dialog>
  )
}
