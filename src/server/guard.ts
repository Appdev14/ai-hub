const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"])

/**
 * The API can start AI agents, so a random website must not reach it.
 * Host check stops DNS rebinding; Origin and content type checks stop CSRF.
 * Returns the reason for rejection, or undefined when the request is fine.
 */
export const rejectReason = (request: {
  readonly method: string
  readonly headers: Readonly<Record<string, string | undefined>>
}): string | undefined => {
  const host = request.headers.host
  if (!host || !LOOPBACK.has(host.replace(/:\d+$/, ""))) return "Nepovolený Host"
  const origin = request.headers.origin
  if (origin !== undefined && origin !== `http://${host}`) return "Nepovolený Origin"
  if (request.method === "GET" || request.method === "HEAD") return undefined
  if (!request.headers["content-type"]?.startsWith("application/json")) {
    return "Vyžadován Content-Type: application/json"
  }
  return undefined
}
