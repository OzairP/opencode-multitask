import { bundleRoot, interactive, launch, stockBinary, supportedVersions } from "./launcher"
import pkg from "../package.json"
import upstream from "../upstream.json"
import { installBundle, manageBrew } from "./install"

const args = process.argv.slice(2)
try {
  if (args[0] === "--ocm-transparent") {
    args.shift()
    const installed = stockBinary()
    if (!installed || !process.env.OCM_STOCK_BINARY) throw new Error("Missing stock OpenCode path.")
    if (!interactive(args)) {
      if (!process.execve) throw new Error("This Bun runtime lacks execve support.")
      delete process.env.OCM_STOCK_BINARY
      process.execve(installed, [installed, ...args], process.env)
    }
    process.exitCode = await launch(args, bundleRoot(), installed)
  } else if (process.env.OCM_BREW_ROOT && (args[0] === "install" || args[0] === "uninstall")) {
    console.log(await manageBrew(args[0], process.env.OCM_BREW_ROOT, process.env.OCM_STOCK_BINARY!))
  } else if (args[0] === "install") {
    const result = await installBundle(bundleRoot())
    console.log(`Installed ocm at ${result.command}\nPlugin registered in ${result.config}\nOpen opencode and select Swarm with Shift+Tab or /swarm. Use ocm for native transcripts.`)
    if (!result.onPath) console.log(`Add this directory to PATH: ${result.command.slice(0, result.command.lastIndexOf("/"))}`)
  } else if (args.includes("--version") || args.includes("-v")) {
    console.log(`ocm ${pkg.version} (native transcripts for OpenCode ${upstream.version}; installed CLI otherwise)`)
  } else if (args.includes("--help") || args.includes("-h")) {
    console.log(`OpenCode Multitask — native worker transcripts

Usage: ocm [directory] [options]

  ocm                 Open in the current directory
  ocm -c              Continue the last session
  ocm ~/code/project  Open another project
  ocm -s SESSION_ID   Resume a specific session
  ocm install         Install this bundle for your user

Press Shift+Tab to select Swarm before sending your first prompt.
The client shares your existing OpenCode service and configuration.
Requires OpenCode ${supportedVersions}.`)
  } else {
    process.exitCode = await launch(args, bundleRoot())
  }
} catch (error) {
  console.error(`ocm: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
