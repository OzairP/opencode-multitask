import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const [older, newer] = process.argv.slice(2).map(file => path.resolve(file))
assert(older && newer, "Expected older and newer OpenCode binaries")
const home = await mkdtemp(path.join(tmpdir(), "ocm upgrade "))
try {
  const child = Bun.spawn([process.execPath, "-e", `
    import assert from "node:assert/strict"
    import { OpenCode } from "@opencode/client"
    import { headers, stop } from "@opencode/client/service"
    import { managedService } from "./cli/launcher"
    const [older, newer] = process.argv.slice(-2)
    async function connect(binary) {
      const { endpoint } = await managedService(binary)
      return OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) }).server.info()
    }
    try {
      const initial = await connect(older)
      const upgraded = await connect(newer)
      assert(Bun.semver.order(upgraded.version, initial.version) > 0)
      assert.equal((await connect(newer)).pid, upgraded.pid)
      assert.equal((await connect(older)).pid, upgraded.pid)
      assert.equal((await connect(null)).pid, upgraded.pid)
      console.log(initial.version, "→", upgraded.version, "upgrade and reuse passed")
    } finally { await stop() }
  `, older, newer], {
    env: { HOME: home, PATH: process.env.PATH, XDG_CONFIG_HOME: `${home}/config`, XDG_STATE_HOME: `${home}/state`,
      XDG_CACHE_HOME: `${home}/cache`, XDG_DATA_HOME: `${home}/data`, OPENCODE_DISABLE_AUTOUPDATE: "true" },
    stdout: "inherit", stderr: "inherit",
  })
  assert.equal(await child.exited, 0)
} finally { await rm(home, { recursive: true, force: true }) }
