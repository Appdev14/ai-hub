import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Markdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import type { Activity, Attachment, Message, Part, ToolPart } from "../shared/schema.ts"
import { AttachmentList } from "./AttachmentList.tsx"
import { DuchIcon } from "./DuchIcon.tsx"
import { formatDuration, formatTokens } from "./format.ts"
import { Icon, type IconName } from "./Icon.tsx"
import { splitMentions } from "./triggers.ts"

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
  done: "",
  error: "chyba",
  denied: "odmítnuto",
  interrupted: "přerušeno"
}

type Kind = "read" | "edit" | "run" | "other"

const kindOf = (tool: ToolPart): Kind => {
  const name = tool.name.toLowerCase()
  if (/^(read|glob|grep|ls|search|websearch|webfetch|list|find|open)/.test(name)) return "read"
  if (/(edit|write|patch|notebook|replace)/.test(name)) return "edit"
  if (/(bash|shell|command|exec|run|terminal)/.test(name)) return "run"
  return "other"
}

const iconOf: Record<Kind, IconName> = { read: "eye", edit: "edit", run: "term", other: "spark" }

/** Czech plural: 1 soubor, 2 až 4 soubory, jinak souborů. */
export const plural = (n: number, one: string, few: string, many: string) =>
  `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`

/** "Prošel 5 souborů a spustil 1 příkaz" out of the tools of one stretch of work. */
export const summarize = (tools: ReadonlyArray<ToolPart>): string => {
  const count = (kind: Kind) => tools.filter((t) => kindOf(t) === kind).length
  const parts = [
    count("read") > 0 ? `prošel ${plural(count("read"), "soubor", "soubory", "souborů")}` : undefined,
    count("edit") > 0 ? `upravil ${plural(count("edit"), "soubor", "soubory", "souborů")}` : undefined,
    count("run") > 0 ? `spustil ${plural(count("run"), "příkaz", "příkazy", "příkazů")}` : undefined,
    count("other") > 0 ? `použil ${plural(count("other"), "nástroj", "nástroje", "nástrojů")}` : undefined
  ].filter((p): p is string => p !== undefined)
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} a ${parts.at(-1)}` : (parts[0] ?? "")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function ToolRow({ tool }: { readonly tool: ToolPart }) {
  const row = (
    <>
      <Icon name={iconOf[kindOf(tool)]} size="s" />
      <span className="l">
        <b>{tool.name}</b>
        <span>{tool.summary}</span>
      </span>
      <span className="time">{toolStatus[tool.status]}</span>
    </>
  )
  if (!tool.detail && !tool.output) {
    return <div className={`tool tool-${tool.status}`}><div className="tool-row">{row}</div></div>
  }
  return (
    <details className={`tool tool-${tool.status}`}>
      <summary>{row}</summary>
      {tool.detail && <pre>{tool.detail}</pre>}
      {tool.output && <pre className="tool-output">{tool.output}</pre>}
    </details>
  )
}

function ToolGroup({ tools, running }: { readonly tools: ReadonlyArray<ToolPart>; readonly running: boolean }) {
  const [open, setOpen] = useState<boolean>()
  const shown = open ?? running
  return (
    <div className={`group${shown ? " open" : ""}`}>
      <button type="button" className="gh" aria-expanded={shown} onClick={() => setOpen(!shown)}>
        <Icon name="chev-r" size="x" className="chev" />
        <span className="t">{summarize(tools)}</span>
      </button>
      {shown && (
        <div className="gb">
          {tools.map((tool) => <ToolRow key={tool.id} tool={tool} />)}
        </div>
      )}
    </div>
  )
}

type Block = { readonly text: string } | { readonly tools: ReadonlyArray<ToolPart> }

/** Consecutive tool calls fold into one group; text stays between them. */
const blocksOf = (parts: ReadonlyArray<Part>): ReadonlyArray<Block> => {
  const blocks: Array<Block> = []
  for (const part of parts) {
    if (part.type === "text") {
      blocks.push({ text: part.text })
      continue
    }
    const last = blocks.at(-1)
    if (last && "tools" in last) blocks[blocks.length - 1] = { tools: [...last.tools, part] }
    else blocks.push({ tools: [part] })
  }
  return blocks
}

function LiveTimer({ since }: { readonly since: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100)
    return () => clearInterval(id)
  }, [])
  return <span className="time">{formatDuration(now - since)}</span>
}

const clock = new Intl.DateTimeFormat("cs-CZ", { hour: "2-digit", minute: "2-digit" })

const MessageView = memo(function MessageView({
  threadId,
  message
}: {
  readonly threadId: string
  readonly message: Message
}) {
  if (message.role === "user") {
    return (
      <article className="msg user">
        <AttachmentList threadId={threadId} attachments={message.attachments ?? []} />
        {message.text && (
          <div className="bubble">
            {splitMentions(message.text, message.issues ?? []).map((segment, at) =>
              segment.issue ? (
                // oxlint-disable-next-line react/no-array-index-key
                <a key={at} className="mention" href={segment.issue.url} title={segment.issue.title} target="_blank" rel="noreferrer">
                  {segment.text}
                </a>
              ) : (
                segment.text
              )
            )}
          </div>
        )}
      </article>
    )
  }
  const streaming = message.status === "streaming"
  const parts = message.parts ?? [{ type: "text" as const, text: message.text }]
  const blocks = blocksOf(parts)
  return (
    <article className="msg asst">
      {/* Parts only ever get appended or replaced in place, so the index is a stable key. */}
      {blocks.map((block, index) =>
        "tools" in block ? (
          // oxlint-disable-next-line react/no-array-index-key
          <ToolGroup key={index} tools={block.tools} running={streaming && index === blocks.length - 1} />
        ) : (
          // oxlint-disable-next-line react/no-array-index-key
          <div key={index} className="markdown">
            <Markdown remarkPlugins={[remarkGfm]} components={components}>
              {block.text}
            </Markdown>
          </div>
        )
      )}
      {message.status === "error" && <p className="error">{message.error}</p>}
      {!streaming && (
        <div className={`msg-meta${message.status === "interrupted" ? " keep" : ""}`}>
          {message.status === "interrupted" && <span>přerušeno</span>}
          <button type="button" onClick={() => void navigator.clipboard?.writeText(message.text)}>
            Zkopírovat
          </button>
          <span>{clock.format(message.createdAt)}</span>
          {message.durationMs !== undefined && <span>{formatDuration(message.durationMs)}</span>}
          <span>
            {message.provider} · {message.model}
            {message.effort && ` · ${message.effort}`}
          </span>
          {/* Local commands like /context never call the model. */}
          {message.usage && message.usage.input + message.usage.output > 0 && (
            <span title={`z toho z cache: ${formatTokens(message.usage.cached)}`}>
              ↑ {formatTokens(message.usage.input)}
              {` · ↓ ${formatTokens(message.usage.output)}`} tokenů
            </span>
          )}
        </div>
      )}
    </article>
  )
})

function WorkingRow({ message, activity }: { readonly message: Message; readonly activity: Activity | undefined }) {
  return (
    <div className="status" role="status">
      <DuchIcon fast={activity === "thinking"} size={16} />
      <span className="shimmer">{activityLabel[activity ?? "waiting"]}…</span>
      {message.usage && message.usage.input + message.usage.output > 0 && (
        <span className="usage" title={`z toho z cache: ${formatTokens(message.usage.cached)}`}>
          ↑ {formatTokens(message.usage.input)} tokenů
        </span>
      )}
      <LiveTimer since={message.createdAt} />
    </div>
  )
}

interface Props {
  readonly threadId: string
  readonly queuedFiles: ReadonlyArray<Attachment> | undefined
  readonly messages: ReadonlyArray<Message>
  readonly activity: Activity | undefined
  /** The agent is waiting for a permission decision, which the tail shows instead. */
  readonly blocked: boolean
  readonly queued: string | undefined
  readonly onCancelQueued: () => void
  /** Room kept free at the bottom for the floating composer. */
  readonly bottom: number
  /** Rendered after the last message, e.g. a pending approval. */
  readonly tail?: ReactNode
}

export function Messages({ threadId, queuedFiles, messages, activity, blocked, queued, onCancelQueued, bottom, tail }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const count = messages.length
  const last = messages.at(-1)
  const sent = useRef("")

  // Follow the stream only while the reader is at the bottom. A newly sent
  // or queued message always scrolls into view.
  useLayoutEffect(() => {
    const latest = `${count}:${queued ?? ""}:${blocked}`
    if (latest !== sent.current) {
      sent.current = latest
      stick.current = true
    }
    const node = box.current
    if (node && stick.current) node.scrollTop = node.scrollHeight
  })

  return (
    <div
      className="tl"
      ref={box}
      style={{ paddingBottom: bottom + 16 }}
      onScroll={(event) => {
        const node = event.currentTarget
        stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40
      }}
    >
      <div className="lane">
        {count === 0 && <p className="empty">Napiš první zprávu.</p>}
        {messages.map((message) => <MessageView key={message.id} threadId={threadId} message={message} />)}
        {last?.status === "streaming" && !blocked && <WorkingRow message={last} activity={activity} />}
        {tail}
        {queued !== undefined && (
          <article className="msg user queued">
            <AttachmentList threadId={threadId} attachments={queuedFiles ?? []} />
            <div className="bubble">{queued}</div>
            <div className="msg-meta keep">
              <span>čeká na odeslání po dokončení odpovědi</span>
              <button type="button" onClick={onCancelQueued}>
                zrušit
              </button>
            </div>
          </article>
        )}
      </div>
    </div>
  )
}
