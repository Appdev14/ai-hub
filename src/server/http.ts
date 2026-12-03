import { Effect, Layer, Stream } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { CreateThreadBody, DecisionBody, SendMessageBody, Settings, UpdateThreadBody } from "../shared/schema.ts"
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

export const apiRoutes = (token: string) => Layer.mergeAll(
  HttpRouter.add("GET", "/api/login", login(token)),
  HttpRouter.add("GET", "/api/ping", HttpServerResponse.text("ok")),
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
      const { model, provider } = yield* body(CreateThreadBody)
      return yield* chat.createThread(provider, model)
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
      const { text } = yield* body(SendMessageBody)
      yield* chat.send(yield* threadId, text)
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
