import { timingSafeEqual } from "node:crypto"

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"])
export const COOKIE = "aihub_token"

export const sameToken = (a: string, b: string): boolean =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export interface Rejection {
  readonly status: 401 | 403
  readonly reason: string
}

const forbidden = (reason: string): Rejection => ({ status: 403, reason })

/**
 * The API can run any command on this machine. Host check stops DNS rebinding,
 * Origin and content type checks stop CSRF, and the token keeps out other local
 * users and processes. Returns undefined when the request is fine.
 */
export const reject = (
  request: {
    readonly method: string
    readonly url: string
    readonly headers: Readonly<Record<string, string | undefined>>
  },
  token: string
): Rejection | undefined => {
  const host = request.headers.host
  if (!host || !LOOPBACK.has(host.replace(/:\d+$/, ""))) return forbidden("Nepovolený Host")
  const origin = request.headers.origin
  if (origin !== undefined && origin !== `http://${host}`) return forbidden("Nepovolený Origin")

  const path = new URL(request.url, "http://localhost").pathname
  // The UI itself holds no data; only the API needs the token.
  if (!path.startsWith("/api/") || path === "/api/login") return undefined
  const cookie = request.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))
  if (!cookie || !sameToken(cookie.slice(COOKIE.length + 1), token)) {
    return { status: 401, reason: "Chybí přístupový token" }
  }
  if (request.method === "GET" || request.method === "HEAD") return undefined
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    return forbidden("Vyžadován Content-Type: application/json")
  }
  return undefined
}
