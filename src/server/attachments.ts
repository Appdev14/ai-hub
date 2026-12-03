import { randomUUID } from "node:crypto"
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, extname, join } from "node:path"
import type { Attachment } from "../shared/schema.ts"
import type { StoredFile } from "./providers/types.ts"

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp"
}

export const mimeOf = (name: string): string => IMAGE_TYPES[extname(name).toLowerCase()] ?? "application/octet-stream"

/** Keeps the name readable but unable to leave its folder. */
export const safeName = (name: string): string => {
  const base = basename(name.replaceAll("\\", "/"))
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .replace(/^\.+/, "")
    .trim()
  const extension = extname(base).slice(0, 20)
  return base.slice(0, base.length - extname(base).length).slice(0, 80) + extension || "soubor"
}

const describe = (dir: string, id: string, name: string): StoredFile => {
  const path = join(dir, name)
  return { id, name, mime: mimeOf(name), size: statSync(path).size, path }
}

/** Uploaded files, one folder per attachment: `attachments/<thread>/<id>/<name>`. */
export const attachmentFiles = (dataDir: string) => {
  const threadDir = (threadId: string) => join(dataDir, "attachments", threadId)

  return {
    save: (threadId: string, name: string, bytes: Uint8Array): Attachment => {
      const id = randomUUID()
      const dir = join(threadDir(threadId), id)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const clean = safeName(name)
      writeFileSync(join(dir, clean), bytes, { mode: 0o600 })
      const { path: _path, ...attachment } = describe(dir, id, clean)
      return attachment
    },
    find: (threadId: string, id: string): StoredFile | undefined => {
      if (!UUID.test(threadId) || !UUID.test(id)) return undefined
      const dir = join(threadDir(threadId), id)
      try {
        const name = readdirSync(dir)[0]
        return name ? describe(dir, id, name) : undefined
      } catch {
        return undefined
      }
    },
    removeThread: (threadId: string): void => {
      if (UUID.test(threadId)) rmSync(threadDir(threadId), { recursive: true, force: true })
    }
  }
}
