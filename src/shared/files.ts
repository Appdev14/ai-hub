export type PreviewKind = "image" | "pdf" | "office" | "text" | "none"

const extension = (name: string) => /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? ""

const IMAGES = new Set(["png", "jpg", "jpeg", "gif", "webp"])
const OFFICE = new Set(["doc", "docx", "odt", "rtf", "xls", "xlsx", "ods", "ppt", "pptx", "odp"])
const TEXT = new Set(
  ("txt md markdown log csv tsv json jsonl yaml yml toml ini cfg conf env xml html htm css scss js jsx mjs cjs ts " +
    "tsx py rb rs go java kt c h cpp hpp cs php sh bash zsh sql svg vue svelte astro diff patch").split(" ")
)

export const isOfficeDocument = (name: string): boolean => OFFICE.has(extension(name))

export const previewKind = (name: string): PreviewKind => {
  const ext = extension(name)
  if (IMAGES.has(ext)) return "image"
  if (ext === "pdf") return "pdf"
  if (OFFICE.has(ext)) return "office"
  // Files such as Dockerfile or Makefile have no extension but are plain text.
  return TEXT.has(ext) || ext === "" ? "text" : "none"
}

export const fileLabel = (name: string): string => extension(name).toUpperCase() || "SOUBOR"
