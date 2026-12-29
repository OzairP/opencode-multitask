import { chmod, cp, lstat, mkdir, readFile, readlink, rename, rm, symlink, writeFile, access } from "node:fs/promises"
import { createHash } from "node:crypto"
import { homedir } from "node:os"
import path from "node:path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"

type Entry = string | { package: string; options?: Record<string, unknown> }

function configuration(text: string): { plugins?: Entry[]; experimental?: { subagent_depth?: number } } {
  const errors: ParseError[] = []
  const value = parse(text, errors, { allowTrailingComma: true })
  if (errors.length || !value || typeof value !== "object" || Array.isArray(value) ||
    (value.plugins !== undefined && (!Array.isArray(value.plugins) || value.plugins.some((entry: unknown) =>
      typeof entry !== "string" && (!entry || typeof entry !== "object" || !("package" in entry) || typeof entry.package !== "string")))))
    throw new Error("Invalid OpenCode configuration. Correct the file before installing ocm.")
  return value
}

export function pluginConfiguration(text: string, target: string, previous: Set<string>) {
  const config = configuration(text)
  const plugins = config.plugins ?? []
  const matches = (entry: Entry) => {
    const spec = typeof entry === "string" ? entry : entry.package
    return spec === target || previous.has(spec)
  }
  const existing = plugins.find(matches)
  const replacement = existing && typeof existing !== "string" ? { ...existing, package: target } : target
  const first = plugins.findIndex(matches)
  const next = first === -1 ? [...plugins, replacement] : plugins.flatMap((entry, index) =>
    index === first ? [replacement] : matches(entry) ? [] : [entry])
  const options = { formattingOptions: { tabSize: 2, insertSpaces: true } }
  if (JSON.stringify(next) !== JSON.stringify(plugins)) text = applyEdits(text, modify(text, ["plugins"], next, options))
  if ((config.experimental?.subagent_depth ?? 1) < 2)
    text = applyEdits(text, modify(text, ["experimental", "subagent_depth"], 2, options))
  return text
}

async function optionalText(file: string) {
  return readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
}

async function configPath(directory: string) {
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    const file = path.join(directory, name)
    if (await optionalText(file) !== undefined) return file
  }
  return path.join(directory, "opencode.json")
}

// Homebrew owns the opt links. Only install per-user links and a stable plugin reference.
export async function manageBrew(action: "install" | "uninstall", root: string, stock: string, env = process.env) {
  const home = env.HOME ?? homedir()
  const data = path.join(env.XDG_DATA_HOME ?? path.join(home, ".local/share"), "opencode-multitask")
  const bin = env.OCM_BIN_DIR ?? path.join(home, ".local/bin")
  const config = await configPath(path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "opencode"))
  const target = path.join(root, "libexec/plugin")
  const links = ["opencode", "ocm"].map(name => ({ file: path.join(bin, name), to: path.join(root, "libexec/shims", name) }))
  const original = await optionalText(config) ?? "{}"
  const plugins = configuration(original).plugins ?? []
  const previous = new Set<string>()
  for (const entry of plugins) {
    const spec = typeof entry === "string" ? entry : entry.package
    if (spec.startsWith(path.join(data, "releases") + path.sep) && spec.endsWith("/plugin")) previous.add(spec)
  }
  const backup = path.join(data, "before-homebrew.json")
  const saved = await optionalText(backup)
  if (action === "uninstall") {
    if (!saved) throw new Error("No Swarm Homebrew installation to remove.")
    const prior = JSON.parse(saved)
    const remaining = plugins.flatMap(entry => {
      if ((typeof entry === "string" ? entry : entry.package) !== target) return [entry]
      if (!prior.plugin) return []
      return [typeof entry === "string" ? prior.plugin : { ...entry, package: prior.plugin }]
    })
    if (JSON.stringify(remaining) !== JSON.stringify(plugins)) {
      await saveConfig(config, original, applyEdits(original, modify(original, ["plugins"], remaining, {})))
    }
    for (const {file, to} of links) {
      if (await readlink(file).catch(() => "") !== to) continue
      await rm(file)
      if (file.endsWith("/ocm") && prior.ocm) await symlink(prior.ocm, file)
    }
    await rm(backup)
    return "Removed Swarm links. Run brew uninstall opencode-swarm to remove the formula."
  }
  await access(stock, 1)
  await access(path.join(target, "package.json"))
  let ocm: string | undefined
  for (const {file, to} of links) {
    await access(to, 1)
    const info = await lstat(file).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error })
    if (!info) continue
    const dest = info.isSymbolicLink() ? await readlink(file) : ""
    if (dest === to) continue
    if (file.endsWith("/ocm") && path.resolve(bin, dest).startsWith(path.join(data, "releases") + path.sep)) ocm = dest
    else throw new Error(`Preserve or move ${file} before installing Swarm.`)
  }
  const updated = pluginConfiguration(original, target, previous)
  await mkdir(data, { recursive: true })
  await mkdir(bin, { recursive: true })
  if (!saved) await writeFile(backup, JSON.stringify({ocm, plugin: [...previous][0]}), {flag: "wx", mode: 0o600})
  if (updated !== original) await saveConfig(config, original, updated)
  for (const {file, to} of links) {
    if (await readlink(file).catch(() => "") === to) continue
    if (ocm && file.endsWith("/ocm")) await rm(file)
    await symlink(to, file)
  }
  return `Swarm enabled. Put ${bin} before Homebrew in PATH.`
}

async function saveConfig(config: string, original: string, updated: string) {
  await mkdir(path.dirname(config), { recursive: true })
  if (await optionalText(config) !== undefined) await writeFile(`${config}.ocm-backup-${Date.now()}`, original, { mode: 0o600 })
  const temporary = `${config}.ocm-${process.pid}`
  await writeFile(temporary, updated.endsWith("\n") ? updated : `${updated}\n`, { mode: 0o600 })
  await rename(temporary, config)
}

export async function installBundle(source: string, env: NodeJS.ProcessEnv = process.env) {
  const home = env.HOME ?? homedir()
  const data = path.join(env.XDG_DATA_HOME ?? path.join(home, ".local/share"), "opencode-multitask")
  const bin = env.OCM_BIN_DIR ?? path.join(home, ".local/bin")
  const manifest = JSON.parse(await readFile(path.join(source, "manifest.json"), "utf8"))
  if (manifest.name !== "opencode-multitask" || manifest.platform !== `${process.platform}-${process.arch}` ||
    typeof manifest.version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(manifest.version))
    throw new Error(`This archive does not support ${process.platform}-${process.arch}.`)
  for (const [name, digest] of Object.entries(manifest.files ?? {})) {
    const file = path.resolve(source, name)
    if (!file.startsWith(path.resolve(source) + path.sep)) throw new Error("Invalid release manifest path.")
    const actual = createHash("sha256").update(await readFile(file)).digest("hex")
    if (actual !== digest) throw new Error(`Release checksum mismatch: ${name}`)
  }
  const directory = path.join(data, "releases", `${manifest.version}-${manifest.platform}`)
  const command = path.join(bin, "ocm")
  const entry = await lstat(command).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
  if (entry && (!entry.isSymbolicLink() || !path.resolve(bin, await readlink(command)).startsWith(data + path.sep)))
    throw new Error(`${command} already exists and belongs to another installation. Set OCM_BIN_DIR to another directory.`)

  const config = await configPath(path.join(env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "opencode"))
  const original = await optionalText(config) ?? '{\n  "$schema": "https://opencode.ai/config.json"\n}\n'
  const previous = new Set<string>()
  for (const entry of configuration(original).plugins ?? []) {
    const spec = typeof entry === "string" ? entry : entry.package
    if (!path.isAbsolute(spec)) continue
    const metadata = await optionalText(path.join(spec, "package.json"))
    if (metadata && JSON.parse(metadata).name === "opencode-multitask") previous.add(spec)
  }
  const updated = pluginConfiguration(original, path.join(directory, "plugin"), previous)
  await mkdir(path.dirname(directory), { recursive: true })
  if (path.resolve(source) !== directory) {
    const temporary = `${directory}.install-${process.pid}`
    await cp(source, temporary, { recursive: true, dereference: true })
    await rm(directory, { force: true, recursive: true })
    await rename(temporary, directory)
  }
  await chmod(path.join(directory, "ocm"), 0o755)
  await chmod(path.join(directory, "native/opencode"), 0o755)
  if (updated !== original) await saveConfig(config, original, updated)
  await mkdir(bin, { recursive: true })
  const link = `${command}.install-${process.pid}`
  await symlink(path.join(directory, "ocm"), link)
  await rename(link, command)
  return { directory, command, config, onPath: (env.PATH ?? "").split(path.delimiter).includes(bin) }
}
