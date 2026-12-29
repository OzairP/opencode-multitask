import { spawn } from "node:child_process"
import { existsSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { discover, ensure, headers, type Endpoint } from "@opencode/client/service"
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

async function serviceVersion(endpoint: Endpoint) {
  const { version } = await OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) }).server.info()
  requireCompatible(version)
  return version
}

function cli(installed: string, ...args: string[]) {
  const result = Bun.spawnSync([installed, ...args], { stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim() || `opencode ${args.join(" ")} failed`)
  return result.stdout.toString().trim()
}

export async function managedService(installed: string | null) {
  const current = await discover()
  if (!installed) {
    if (!current) throw new Error(`Install OpenCode ${supportedVersions}, then run ocm again: https://opencode.ai/docs/cli`)
    return { endpoint: current, version: await serviceVersion(current) }
  }
  const version = cli(installed, "--version").replace(/^opencode v?/, "")
  requireCompatible(version)
  if (current) {
    const running = await serviceVersion(current)
    if (Bun.semver.order(running, version) >= 0) return { endpoint: current, version: running }
  }

  // Match the CLI's managed-service startup, including saved environment and PTY handoff.
  const { XDG_STATE_HOME: _, ...env } = JSON.parse(cli(installed, "service", "get", "env"))
  // Only replace older supported services. If an incompatible owner wins a race,
  // leave it running and reject it in serviceVersion instead of replacing it.
  const endpoint = await ensure({ command: [installed, "serve", "--service"], env,
    version: actual => !Bun.semver.satisfies(actual, supportedVersions) || Bun.semver.order(actual, version) >= 0 })
  return { endpoint, version: await serviceVersion(endpoint) }
}

// Unknown flags and bare names belong to stock OpenCode, including future subcommands.
export function interactive(args: string[]) {
  let directory = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (["-c", "--continue", "--auto", "--print-logs"].includes(arg)) continue
    if (["-s", "--session", "-p", "--prompt", "--log-level"].includes(arg)) {
      if (!args[++i] || args[i].startsWith("-")) return false
      continue
    }
    if (/^--(session|prompt|log-level)=.+/.test(arg)) continue
    if (directory || arg.startsWith("-") || !/[/.]/.test(arg) || !statSync(arg, { throwIfNoEntry: false })?.isDirectory()) return false
    directory = true
  }
  return true
}

export function stockBinary() {
  const stock = process.env.OCM_STOCK_BINARY || Bun.which("opencode")
  if (stock && (!path.isAbsolute(stock) || realpathSync(stock) === realpathSync(process.execPath)))
    throw new Error("Expected an absolute path to the original OpenCode executable.")
  return stock
}

export async function launch(args: string[], root: string, installed = stockBinary()) {
  launchArguments(args, "")
  const native = path.join(root, "native", "opencode")
  const { endpoint, version } = await managedService(installed)
  const { executable, patched } = selectClient(version, existsSync(native) ? native : undefined, installed)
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
