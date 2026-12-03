import { memo, useEffect, useLayoutEffect, useRef, useState } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import type { Activity, Message, Part, ToolPart } from "../shared/schema.ts"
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

const toolStatus: Record<ToolPart["status"], string> = {
  running: "běží",
  done: "hotovo",
  error: "chyba",
  denied: "odmítnuto",
  interrupted: "přerušeno"
}

function ToolView({ tool }: { readonly tool: ToolPart }) {
  return (
    <details className={`tool tool-${tool.status}`}>
      <summary>
        <strong>{tool.name}</strong>
        <code>{tool.summary}</code>
        <span className="tool-status">{toolStatus[tool.status]}</span>
      </summary>
      {tool.detail && <pre>{tool.detail}</pre>}
      {tool.output && <pre className="tool-output">{tool.output}</pre>}
    </details>
  )
}

function PartView({ part }: { readonly part: Part }) {
  if (part.type === "tool") return <ToolView tool={part} />
  return (
    <div className="markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>
        {part.text}
      </Markdown>
    </div>
  )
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
  activity,
  blocked
}: {
  readonly message: Message
  readonly activity: Activity | undefined
  readonly blocked: boolean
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
      {/* Parts only ever get appended or replaced in place, so the index is a stable key. */}
      {(message.parts ?? [{ type: "text" as const, text: message.text }]).map((part, index) => (
        // oxlint-disable-next-line react/no-array-index-key
        <PartView key={index} part={part} />
      ))}
      {message.status === "error" && <p className="error">{message.error}</p>}
      <footer>
        {streaming ? (
          <>
            <span className="pulse" />
            <span>{blocked ? "Čeká na tvoje schválení" : activityLabel[activity ?? "waiting"]}…</span>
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
  /** The agent is waiting for a permission decision. */
  readonly blocked: boolean
  readonly queued: string | undefined
  readonly onCancelQueued: () => void
}

export function Messages({ messages, activity, blocked, queued, onCancelQueued }: Props) {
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
            blocked={message.status === "streaming" && blocked}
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
