// Electron's installer unzips with a native module that crashes on CPUs without
// AVX2. Try it first, then fall back to the system `unzip`.
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

const require = createRequire(import.meta.url)
const packageDir = dirname(require.resolve("electron/package.json"))
const dist = join(packageDir, "dist")
const binary = { linux: "electron", win32: "electron.exe", darwin: "Electron.app/Contents/MacOS/Electron" }[
  process.platform
]
const installed = () => existsSync(join(packageDir, "path.txt")) && existsSync(join(dist, binary))

if (!installed()) spawnSync(process.execPath, [join(packageDir, "install.js")], { stdio: "inherit" })

if (!installed()) {
  console.log("Rozbaluji Electron systémovým unzip…")
  const { downloadArtifact } = createRequire(join(packageDir, "install.js"))("@electron/get")
  const zip = await downloadArtifact({
    version: JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version,
    artifactName: "electron",
    checksums: JSON.parse(readFileSync(join(packageDir, "checksums.json"), "utf8")),
    platform: process.platform,
    arch: process.arch
  })
  execFileSync("unzip", ["-oq", zip, "-d", dist], { stdio: "inherit" })
  writeFileSync(join(packageDir, "path.txt"), binary)
}
