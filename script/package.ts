import { chmod, cp, mkdir, readdir, readFile, realpath, rm } from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"
import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin"
import upstream from "../upstream.json"
import pkg from "../package.json"

const root = path.resolve(import.meta.dir, "..")
const arch = process.argv.find((arg) => arg.startsWith("--arch="))?.slice(7) ?? process.arch
if (process.platform !== "darwin" || !["arm64", "x64"].includes(arch)) throw new Error("Build this release on macOS with --arch=arm64 or --arch=x64.")
if (Bun.version !== upstream.bun) throw new Error(`Use Bun ${upstream.bun}: npm exec --yes --package=bun@${upstream.bun} -- bun run package`)
const target = `darwin-${arch}`
const source = path.join(root, ".cache", `opencode-${upstream.commit}`)
const release = path.join(root, "dist", `opencode-multitask-${pkg.version}-${target}`)
const nativeOutput = path.join(source, ".multitask-build", target)

async function run(command: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const child = Bun.spawn(command, { cwd, env, stdout: "inherit", stderr: "inherit", stdin: "ignore" })
  if (await child.exited) throw new Error(`Command failed: ${command.join(" ")}`)
}

await mkdir(source, { recursive: true })
if (!await Bun.file(path.join(source, ".git", "HEAD")).exists()) {
  await run(["git", "init", "--quiet"], source)
  await run(["git", "remote", "add", "origin", upstream.repository], source)
  await run(["git", "fetch", "--depth=1", "origin", upstream.commit], source)
  await run(["git", "checkout", "--detach", "FETCH_HEAD"], source)
}
const revision = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: source }).stdout.toString().trim()
if (revision !== upstream.commit) throw new Error(`Build source must be ${upstream.commit}; found ${revision}`)
const patch = path.join(root, "patches", "native-transcript.patch")
const patched = Bun.spawnSync(["git", "apply", "--reverse", "--check", patch], { cwd: source, stderr: "pipe" }).exitCode === 0
if (!patched) await run(["git", "apply", patch], source)
await run([process.execPath, "install", "--frozen-lockfile", "--os=darwin", "--cpu=*"], source)

await run([process.execPath, "run", "script/build.ts", "--skip-install", "--skip-web-ui", `--outdir=${nativeOutput}`], path.join(source, "packages/cli"), {
  ...process.env, OPENCODE_TARGET: target, OPENCODE_CHANNEL: "latest", OPENCODE_VERSION: upstream.version,
})

await rm(release, { recursive: true, force: true })
await mkdir(path.join(release, "native"), { recursive: true })
await cp(path.join(nativeOutput, `cli-${target}`, "bin", "opencode"), path.join(release, "native", "opencode"))
const external = ["@opencode/plugin", "@opencode/plugin/*", "effect", "effect/*", "solid-js", "solid-js/*", "@opentui/core", "@opentui/core/*", "@opentui/solid", "@opentui/solid/*"]
const plugin = await Bun.build({
  entrypoints: [path.join(root, "src/index.ts"), path.join(root, "src/tui.tsx"), path.join(root, "src/rpc.ts")],
  outdir: path.join(release, "plugin"), target: "bun", format: "esm", external,
  plugins: [createSolidTransformPlugin()],
})
if (!plugin.success) throw new AggregateError(plugin.logs, "Plugin bundle failed")
await Bun.write(path.join(release, "plugin/package.json"), JSON.stringify({
  name: pkg.name, version: pkg.version, type: "module", description: pkg.description,
  exports: { ".": "./index.js", "./tui": "./tui.js", "./rpc": "./rpc.js" },
}, null, 2) + "\n")
const launcher = await Bun.build({
  entrypoints: [path.join(root, "cli/main.ts")], target: "bun", minify: true,
  compile: { target: `bun-${target}` as Bun.Build.CompileTarget, outfile: path.join(release, "ocm"), autoloadBunfig: false, autoloadDotenv: false, autoloadTsconfig: false, autoloadPackageJson: false },
})
if (!launcher.success) throw new AggregateError(launcher.logs, "Launcher build failed")
await chmod(path.join(release, "ocm"), 0o755)
await cp(path.join(root, "README.md"), path.join(release, "README.md"))
await cp(path.join(source, "LICENSE"), path.join(release, "LICENSE-OpenCode"))
const bunLicense = await fetch(`https://raw.githubusercontent.com/oven-sh/bun/bun-v${upstream.bun}/LICENSE.md`)
if (!bunLicense.ok) throw new Error("Could not fetch the pinned Bun runtime license.")
await Bun.write(path.join(release, "LICENSE-Bun.md"), await bunLicense.text())
await run(["tar", "-czf", path.join(release, "source.tar.gz"), "-C", root, "src", "cli", "script", "patches", "docs", "test", "README.md", ".gitignore", "upstream.json", "package.json", "bun.lock", "bunfig.toml", "tsconfig.json", "install.sh"], root)
if (await Bun.file(path.join(root, "install.sh")).exists()) {
  await cp(path.join(root, "install.sh"), path.join(release, "install.sh"))
  await chmod(path.join(release, "install.sh"), 0o755)
}
const files = Object.fromEntries(await Promise.all(["ocm", "native/opencode", "plugin/index.js", "plugin/tui.js", "plugin/rpc.js", "plugin/package.json"].map(async (file) => [file, createHash("sha256").update(await readFile(path.join(release, file))).digest("hex")])))
await Bun.write(path.join(release, "manifest.json"), JSON.stringify({ name: pkg.name, version: pkg.version, platform: target, upstream, files, patchSHA256: createHash("sha256").update(await readFile(patch)).digest("hex") }, null, 2) + "\n")

// Preserve notices for the installed build dependencies, including bundled runtime dependencies.
const notices = new Map<string, string>()
for (const modules of [path.join(root, "node_modules"), path.join(source, "node_modules")]) {
  const store = await readdir(path.join(modules, ".bun")).catch(() => [])
  const directories = [modules, ...store.map((directory) => path.join(modules, ".bun", directory, "node_modules"))]
  for (const nested of directories) {
    for (const name of await readdir(nested).catch(() => [])) {
      const candidates = name.startsWith("@") ? (await readdir(path.join(nested, name))).map((child) => path.join(nested, name, child)) : [path.join(nested, name)]
      for (const candidate of candidates) {
        const canonical = await realpath(candidate).catch(() => undefined)
        if (!canonical || notices.has(canonical)) continue
        const license = (await readdir(canonical)).find((file) => /^(license|licence|copying)(\.|$)/i.test(file))
        if (!license) continue
        const metadata = await Bun.file(path.join(canonical, "package.json")).json().catch(() => ({}))
        const text = await readFile(path.join(canonical, license), "utf8").catch(() => "")
        notices.set(canonical, `${metadata.name ?? path.basename(candidate)} ${metadata.version ?? ""}\n${text}`)
      }
    }
  }
}
await Bun.write(path.join(release, "THIRD-PARTY-NOTICES.txt"), [...new Set(notices.values())].sort().join("\n\n--------------------\n\n"))
const archive = `${release}.tar.gz`
await run(["tar", "-czf", archive, "-C", path.dirname(release), path.basename(release)], root)
await Bun.write(`${archive}.sha256`, `${createHash("sha256").update(await readFile(archive)).digest("hex")}  ${path.basename(archive)}\n`)
console.log(`Release: ${archive}`)
