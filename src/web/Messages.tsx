import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import type { Activity, Message } from "../shared/schema.ts"
import { formatDuration, formatTokens } from "./format.ts"

const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  // An auto-loaded image URL written by a model could leak data, so show a link instead.
  img: ({ src, alt }) => (
    <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noreferrer">
      [obrázek: {alt || "bez popisu"}]
    </a>
  )
}

const activityLabel: Record<Activity, string> = {
  waiting: "Čeká na odpověď",
  thinking: "Přemýšlí",
  working: "Pracuje",
  writing: "Píše"
}

function LiveTimer({ since }: { readonly since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [])
  return <span className="timer">{formatDuration(now - since)}</span>
}

const MessageView = memo(function MessageView({
  message,
  activity
}: {
  readonly message: Message
  readonly activity: Activity | undefined
}) {
  if (message.role === "user") {
    return <article className="message user">{message.text}</article>
  }
  const streaming = message.status === "streaming"
  return (
    <article className="message assistant">
      <header>
        {message.provider} · {message.model}
      </header>
      <div className="markdown">
        <Markdown remarkPlugins={[remarkGfm]} components={components}>
          {message.text}
        </Markdown>
      </div>
      {message.status === "error" && <p className="error">{message.error}</p>}
      <footer>
        {streaming ? (
          <>
            <span className="pulse" />
            <span>{activityLabel[activity ?? "waiting"]}…</span>
            <LiveTimer since={message.createdAt} />
          </>
        ) : (
          <>
            {message.status === "interrupted" && <span className="badge">přerušeno</span>}
            {message.durationMs !== undefined && <span>{formatDuration(message.durationMs)}</span>}
          </>
        )}
        {message.usage && (
          <span title={`z toho z cache: ${formatTokens(message.usage.cached)}`}>
            ↑ {formatTokens(message.usage.input)}
            {/* The CLI only reports a final output count for finished answers. */}
            {message.status === "done" && ` · ↓ ${formatTokens(message.usage.output)}`} tokenů
          </span>
        )}
      </footer>
    </article>
  )
})

interface Props {
  readonly messages: ReadonlyArray<Message>
  readonly activity: Activity | undefined
  readonly queued: string | undefined
  readonly onCancelQueued: () => void
}

export function Messages({ messages, activity, queued, onCancelQueued }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const count = messages.length

  const sent = useRef("")

  // Follow the stream only while the reader is at the bottom. A newly sent
  // or queued message always scrolls into view.
  useLayoutEffect(() => {
    const latest = `${count}:${queued ?? ""}`
    if (latest !== sent.current) {
      sent.current = latest
      stick.current = true
    }
    const node = box.current
    if (node && stick.current) node.scrollTop = node.scrollHeight
  })

  return (
    <div
      className="messages"
      ref={box}
      onScroll={(event) => {
        const node = event.currentTarget
        stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
      }}
    >
      <div className="column">
        {count === 0 && <p className="empty">Napiš první zprávu.</p>}
        {messages.map((message) => (
          <MessageView
            key={message.id}
            message={message}
            activity={message.status === "streaming" ? activity : undefined}
          />
        ))}
        {queued !== undefined && (
          <article className="message user queued">
            {queued}
            <footer>
              <span>čeká na odeslání po dokončení odpovědi</span>
              <button type="button" className="link" onClick={onCancelQueued}>
                zrušit
              </button>
            </footer>
          </article>
        )}
      </div>
    </div>
  )
}
