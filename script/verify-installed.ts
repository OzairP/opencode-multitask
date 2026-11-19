import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { installBundle } from "../cli/install"

const source = path.resolve(process.argv[2] ?? "dist/opencode-multitask-0.1.0-darwin-arm64")
const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "ocm clean install ")))
try {
  const project = path.join(home, "project with spaces")
  await mkdir(project)
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, "config"), XDG_DATA_HOME: path.join(home, "data"), OCM_BIN_DIR: path.join(home, "bin") }
  const result = await installBundle(source, env)
  const version = Bun.spawnSync([result.command, "--version"], { cwd: project, env, stdout: "pipe", stderr: "pipe" })
  if (version.exitCode || !version.stdout.toString().includes("native transcripts")) throw new Error(version.stderr.toString() || "Installed command failed")
  const original = path.join(result.directory, "native/opencode")
  const executable = await readFile(original)
  const output = path.join(home, "launch.json")
  try {
    await writeFile(original, `#!/bin/sh\nprintf '%s\\n' "$PWD" "$OPENCODE_CLI_CONFIG_CONTENT" "$@" > "$OCM_TEST_OUTPUT"\n`, { mode: 0o755 })
    const launch = Bun.spawnSync([result.command, "-c"], { cwd: project, env: { ...env, OCM_TEST_OUTPUT: output, OPENCODE_CLI_CONFIG_CONTENT: '{"theme":{"name":"custom"}}' }, stdout: "pipe", stderr: "pipe" })
    if (launch.exitCode) throw new Error(launch.stderr.toString())
    const lines = (await readFile(output, "utf8")).trim().split("\n")
    if (lines[0] !== project || lines[2] !== "-c" || lines[3] !== "--server") throw new Error(`Wrong launch context: ${JSON.stringify(lines)}`)
    const inline = JSON.parse(lines[1])
    if (inline.theme.name !== "custom" || !inline.experimental["session-transcript"]) throw new Error("Inline settings were lost")
  } finally { await writeFile(original, executable, { mode: 0o755 }) }
  console.log("Installed command, current directory, session flags, and configuration preservation passed.")
} finally { await rm(home, { recursive: true, force: true }) }
