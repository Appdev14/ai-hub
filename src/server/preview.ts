import { execFile } from "node:child_process"
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, extname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { isOfficeDocument } from "../shared/files.ts"
import type { StoredFile } from "./providers/types.ts"

const exec = promisify(execFile)
let queue: Promise<unknown> = Promise.resolve()

const convert = async (file: StoredFile, target: string) => {
  const work = mkdtempSync(join(tmpdir(), "ai-hub-preview-"))
  try {
    await exec(
      "soffice",
      [
        // Own profile, so an open LibreOffice window does not swallow the job.
        `-env:UserInstallation=${pathToFileURL(join(work, "profile")).href}`,
        "--headless",
        "--norestore",
        "--convert-to",
        "pdf",
        "--outdir",
        work,
        file.path
      ],
      { timeout: 60_000 }
    )
    const made = join(work, `${basename(file.path, extname(file.path))}.pdf`)
    if (!existsSync(made)) throw new Error("LibreOffice soubor nepřevedlo")
    renameSync(made, target)
  } catch (error) {
    if ((error as { code?: unknown }).code === "ENOENT") {
      throw new Error("Pro náhled dokumentů je potřeba LibreOffice", { cause: error })
    }
    throw error
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Converts an office document to PDF once and returns the cached file after that. */
export const previewPdf = (file: StoredFile): Promise<string> => {
  if (!isOfficeDocument(file.name)) return Promise.reject(new Error("Tenhle typ nemá náhled"))
  // Next to the attachment's folder, so it is deleted with the thread.
  const target = `${dirname(file.path)}.pdf`
  // One conversion at a time: LibreOffice is heavy.
  const job = queue.then(async () => {
    if (!existsSync(target)) await convert(file, target)
    return target
  })
  queue = job.catch(() => {})
  return job
}
