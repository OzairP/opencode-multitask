import { spawn } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { discover, headers } from "@opencode/client/service"
import upstream from "../upstream.json"

export const supportedVersions = "^2.3.2"

export function selectClient(version: string, native: string | undefined, installed: string | null) {
  requireCompatible(version)
  if (native && version === upstream.version) return { executable: native, patched: true }
  if (!installed) throw new Error(`Install OpenCode ${version} for this service: https://opencode.ai/docs/cli`)
  return { executable: installed, patched: false }
}

export function launchArguments(args: string[], url: string) {
  if (args.some((arg) => arg === "--standalone" || arg === "--server" || arg.startsWith("--server=")))
    throw new Error("ocm uses the local managed service. Use opencode directly for --server or --standalone.")
  return [...args, "--server", url]
}

export function launchEnvironment(env: NodeJS.ProcessEnv, password?: string): NodeJS.ProcessEnv {
  let config: Record<string, unknown>
  try {
    config = JSON.parse(env.OPENCODE_CLI_CONFIG_CONTENT ?? "{}")
    if (!config || Array.isArray(config) || typeof config !== "object") throw new Error("Expected an object")
    if (config.experimental !== undefined && (!config.experimental || typeof config.experimental !== "object" || Array.isArray(config.experimental)))
      throw new Error("Expected an experimental object")
  } catch {
    throw new Error("OPENCODE_CLI_CONFIG_CONTENT must contain a JSON object with an optional experimental object.")
  }
  return {
    ...env,
    OPENCODE_TUI_CHANNEL: "dev",
    OPENCODE_PASSWORD: password ?? "",
    OPENCODE_CLI_CONFIG_CONTENT: JSON.stringify({ ...config, experimental: { ...config.experimental as object, "session-transcript": true } }),
  }
}

export function requireCompatible(version: string) {
  if (!Bun.semver.satisfies(version, supportedVersions))
    throw new Error(`This ocm bundle requires OpenCode ${supportedVersions}; found ${version || "an unknown version"}. Install a compatible OpenCode or ocm bundle.`)
}

export async function launch(args: string[], root: string) {
  launchArguments(args, "")
  const native = path.join(root, "native", "opencode")
  const installed = Bun.which("opencode")
  let endpoint = await discover()
  if (!endpoint) {
    if (!installed) throw new Error(`Install OpenCode ${supportedVersions}, then run ocm again: https://opencode.ai/docs/cli`)
    const version = Bun.spawnSync([installed, "--version"], { stdout: "pipe", stderr: "pipe" })
    requireCompatible(version.stdout.toString().trim().replace(/^opencode v?/, ""))
    const started = Bun.spawnSync([installed, "service", "start"], { stdout: "pipe", stderr: "pipe" })
    if (started.exitCode) throw new Error(started.stderr.toString() || "Could not start the OpenCode service.")
    endpoint = await discover()
    if (!endpoint) throw new Error("The OpenCode service did not become available. Run opencode service status.")
  }
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) })
  const { executable, patched } = selectClient((await client.server.info()).version, existsSync(native) ? native : undefined, installed)
  const password = endpoint.auth?.password
  const child = spawn(executable, launchArguments(args, endpoint.url), {
    cwd: process.cwd(), stdio: "inherit",
    env: patched ? launchEnvironment(process.env, password) : { ...process.env, OPENCODE_PASSWORD: password ?? "" },
  })
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const
  const handlers = signals.map((signal) => {
    const handler = () => { child.kill(signal) }
    process.on(signal, handler)
    return handler
  })
  try {
    return await new Promise<number>((resolve, reject) => {
      child.once("error", reject)
      child.once("exit", (code, signal) => resolve(code ?? (signal === "SIGINT" ? 130 : 1)))
    })
  } finally { signals.forEach((signal, index) => process.off(signal, handlers[index])) }
}

export function bundleRoot() {
  return path.dirname(realpathSync(process.execPath))
}
