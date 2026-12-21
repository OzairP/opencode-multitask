import { mkdtemp, mkdir, readFile, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { installBundle } from "../cli/install"

import pkg from "../package.json"

const source = path.resolve(process.argv[2] ?? `dist/opencode-multitask-${pkg.version}-darwin-${process.arch}`)
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "ocm clean install ")))
try {
  const project = path.join(home, "project with spaces")
  await mkdir(project)
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, "config"), XDG_DATA_HOME: path.join(home, "data"), OCM_BIN_DIR: path.join(home, "bin") }
  const result = await installBundle(source, env)
  const version = Bun.spawnSync([result.command, "--version"], { cwd: project, env, stdout: "pipe", stderr: "pipe" })
  if (version.exitCode || !version.stdout.toString().includes("native transcripts")) throw new Error(version.stderr.toString() || "Installed command failed")
  const plugin = path.join(result.directory, "plugin")
  if (!JSON.parse(await readFile(result.config, "utf8")).plugins.includes(plugin)) throw new Error("Installed plugin missing from config")
  const services = process.argv.slice(3)
  for (const binary of services.length ? services : ["opencode"]) {
    const check = Bun.spawn([process.execPath, "script/verify-service.ts", plugin, binary], { stdout: "inherit", stderr: "inherit" })
    if (await check.exited) throw new Error(`Installed plugin failed with ${binary}`)
  }
} finally { await rm(home, { recursive: true, force: true }) }
