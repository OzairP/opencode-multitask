import { bundleRoot, launch } from "./launcher"
import pkg from "../package.json"
import upstream from "../upstream.json"

const args = process.argv.slice(2)
try {
  if (args.includes("--version") || args.includes("-v")) {
    console.log(`ocm ${pkg.version} (OpenCode ${upstream.version}, native transcripts)`)
  } else if (args.includes("--help") || args.includes("-h")) {
    console.log(`OpenCode Multitask — native worker transcripts

Usage: ocm [directory] [options]

  ocm                 Open in the current directory
  ocm -c              Continue the last session
  ocm ~/code/project  Open another project
  ocm -s SESSION_ID   Resume a specific session

Use /multitask in the TUI to enable coordination.
The client shares your existing OpenCode service and configuration.
Requires OpenCode ${upstream.version}.`)
  } else {
    process.exitCode = await launch(args, bundleRoot())
  }
} catch (error) {
  console.error(`ocm: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
