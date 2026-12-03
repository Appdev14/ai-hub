import { Effect, Layer, Schema, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import {
  CreateProjectBody,
  CreateThreadBody,
  DecisionBody,
  ProviderId,
  SendMessageBody,
  Settings,
  UpdateThreadBody,
  UploadBody
} from "../shared/schema.ts"
import { Chat, ChatError } from "./chat.ts"
import { COOKIE, reject, sameToken } from "./guard.ts"

const body = HttpServerRequest.schemaBodyJson

const threadId = Effect.map(HttpRouter.params, (params) => params.id ?? "")

const respond = <A, E, R>(effect: Effect.Effect<A, E | ChatError, R>) =>
  effect.pipe(
    Effect.flatMap((value) => HttpServerResponse.json(value ?? { ok: true })),
    Effect.catch((error) => {
      const known = error instanceof ChatError ? error : undefined
      return HttpServerResponse.json(
        { error: known?.message ?? "Neplatný požadavek" },
        { status: known?.status ?? 400 }
      )
    })
  )

const encoder = new TextEncoder()

const events = Effect.gen(function*() {
  const chat = yield* Chat
  const messages = chat.events.pipe(Stream.map((event) => `data: ${JSON.stringify(event)}\n\n`))
  const keepAlive = Stream.tick("15 seconds").pipe(Stream.map(() => ": ping\n\n"))
  return HttpServerResponse.stream(
    Stream.merge(messages, keepAlive).pipe(Stream.map((chunk) => encoder.encode(chunk))),
    { contentType: "text/event-stream", headers: { "cache-control": "no-cache" } }
  )
})

/** Trades the token from the printed link for a cookie. */
const login = (token: string) =>
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const given = new URL(request.url, "http://localhost").searchParams.get("token") ?? ""
    if (!sameToken(given, token)) return HttpServerResponse.text("Neplatný token", { status: 401 })
    return HttpServerResponse.empty({
      status: 303,
      headers: {
        location: "/",
        "set-cookie": `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`
      }
    })
  })

/** Only raster images render inline; everything else downloads, so nothing uploaded can run as a page. */
const download = Effect.gen(function*() {
  const chat = yield* Chat
  const params = yield* HttpRouter.params
  const file = yield* chat.attachment(params.id ?? "", params.attachmentId ?? "")
  const inline = file.mime.startsWith("image/")
  return yield* HttpServerResponse.file(file.path, {
    contentType: inline ? file.mime : "application/octet-stream",
    headers: {
      "x-content-type-options": "nosniff",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`
    }
  })
}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.text("Nenalezeno", { status: 404 }))))

const listCommands = respond(Effect.gen(function*() {
  const chat = yield* Chat
  const request = yield* HttpServerRequest.HttpServerRequest
  const query = new URL(request.url, "http://localhost").searchParams
  const provider = yield* Schema.decodeUnknownEffect(ProviderId)(query.get("provider"))
  return yield* chat.commands(provider, query.get("cwd") ?? "")
}))

const queryParams = Effect.map(
  HttpServerRequest.HttpServerRequest,
  (request) => new URL(request.url, "http://localhost").searchParams
)

const folders = respond(Effect.gen(function*() {
  const chat = yield* Chat
  const query = yield* queryParams
  return yield* chat.folders(query.get("path") ?? "", query.get("hidden") === "1")
}))

const listIssues = respond(Effect.gen(function*() {
  const chat = yield* Chat
  return yield* chat.issues((yield* queryParams).get("cwd") ?? "")
}))

/** PDF rendition of an office document, for the preview. */
const preview = Effect.gen(function*() {
  const chat = yield* Chat
  const params = yield* HttpRouter.params
  const path = yield* chat.preview(params.id ?? "", params.attachmentId ?? "")
  return yield* HttpServerResponse.file(path, {
    contentType: "application/pdf",
    headers: { "x-content-type-options": "nosniff" }
  })
}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.text("Náhled není k dispozici", { status: 404 }))))

export const apiRoutes = (token: string) => Layer.mergeAll(
  HttpRouter.add("GET", "/api/login", login(token)),
  HttpRouter.add("GET", "/api/ping", HttpServerResponse.text("ok")),
  HttpRouter.add("GET", "/api/commands", listCommands),
  HttpRouter.add("GET", "/api/folders", folders),
  HttpRouter.add("GET", "/api/history", respond(Effect.flatMap(Chat, (chat) => chat.history()))),
  HttpRouter.add(
    "POST",
    "/api/history/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      return yield* chat.openHistory(yield* threadId)
    }))
  ),
  HttpRouter.add("GET", "/api/issues", listIssues),
  HttpRouter.add("GET", "/api/threads/:id/attachments/:attachmentId/preview", preview),
  HttpRouter.add(
    "POST",
    "/api/projects",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      return yield* chat.createProject((yield* body(CreateProjectBody)).path)
    }))
  ),
  HttpRouter.add(
    "DELETE",
    "/api/projects/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.removeProject(yield* threadId)
    }))
  ),
  HttpRouter.add("GET", "/api/threads/:id/attachments/:attachmentId", download),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/attachments",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const { data, name } = yield* body(UploadBody)
      return yield* chat.upload(yield* threadId, name, data)
    }))
  ),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/approvals/:approvalId",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const params = yield* HttpRouter.params
      yield* chat.decide(params.id ?? "", params.approvalId ?? "", yield* body(DecisionBody))
    }))
  ),
  HttpRouter.add("GET", "/api/events", events),
  HttpRouter.add(
    "POST",
    "/api/threads",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const { model, projectId, provider } = yield* body(CreateThreadBody)
      return yield* chat.createThread(projectId, provider, model)
    }))
  ),
  HttpRouter.add(
    "PATCH",
    "/api/threads/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.updateThread(yield* threadId, yield* body(UpdateThreadBody))
    }))
  ),
  HttpRouter.add(
    "DELETE",
    "/api/threads/:id",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.deleteThread(yield* threadId)
    }))
  ),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/messages",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      const { attachments, issues, text } = yield* body(SendMessageBody)
      yield* chat.send(yield* threadId, text, attachments ?? [], issues ?? [])
    }))
  ),
  HttpRouter.add(
    "POST",
    "/api/threads/:id/interrupt",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.interrupt(yield* threadId)
    }))
  ),
  HttpRouter.add(
    "PUT",
    "/api/settings",
    respond(Effect.gen(function*() {
      const chat = yield* Chat
      yield* chat.updateSettings(yield* body(Settings))
    }))
  )
)

export const guard = (token: string) => <E, R>(app: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const rejection = reject(request, token)
    if (rejection) return HttpServerResponse.text(rejection.reason, { status: rejection.status })
    return yield* app
  })
