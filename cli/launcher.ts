import { spawn } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { discover, headers } from "@opencode/client/service"
import upstream from "../upstream.json"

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
  if (version !== upstream.version)
    throw new Error(`This ocm bundle supports OpenCode ${upstream.version}; the service runs ${version}. Install a matching ocm bundle.`)
}

export async function launch(args: string[], root: string) {
  launchArguments(args, "")
  const executable = path.join(root, "native", "opencode")
  if (!existsSync(executable)) throw new Error("Native client missing. Install an ocm release bundle or run bun run package.")
  let endpoint = await discover()
  if (!endpoint) {
    const installed = Bun.which("opencode")
    if (!installed) throw new Error(`Install OpenCode ${upstream.version}, then run ocm again: https://opencode.ai/docs/cli`)
    const version = Bun.spawnSync([installed, "--version"], { stdout: "pipe", stderr: "pipe" })
    requireCompatible(version.stdout.toString().trim().replace(/^opencode v?/, ""))
    const started = Bun.spawnSync([installed, "service", "start"], { stdout: "pipe", stderr: "pipe" })
    if (started.exitCode) throw new Error(started.stderr.toString() || "Could not start the OpenCode service.")
    endpoint = await discover()
    if (!endpoint) throw new Error("The OpenCode service did not become available. Run opencode service status.")
  }
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) })
  requireCompatible((await client.server.info()).version)
  const child = spawn(executable, launchArguments(args, endpoint.url), {
    cwd: process.cwd(), stdio: "inherit", env: launchEnvironment(process.env, endpoint.auth?.password),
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
