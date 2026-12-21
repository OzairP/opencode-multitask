import assert from "node:assert/strict"
import upstream from "../upstream.json"
import pkg from "../package.json"

// The candidate checkout supplies both the exact release commit and its UI peer versions.
const source = process.argv[2]
const release = await Bun.file(`${source}/package.json`).json()
const version: string = release.version
assert(/^2\.\d+\.\d+$/.test(version), `Review unsupported release ${version}`)
const git = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: source })
assert.equal(git.exitCode, 0)
const commit = git.stdout.toString().trim()
assert.equal(release.packageManager, `bun@${Bun.version}`, "Review upstream Bun toolchain change")
const catalog = release.workspaces.catalog
for (const key of Object.keys(pkg.peerDependencies) as (keyof typeof pkg.peerDependencies)[]) {
  assert.equal(typeof catalog[key], "string", `Missing upstream peer ${key}`)
  pkg.peerDependencies[key] = catalog[key]
}
pkg.dependencies["@opencode/client"] = pkg.dependencies["@opencode/plugin"] = pkg.devDependencies["@opencode/theme"] = version
pkg.dependencies.effect = catalog.effect
await Bun.write("package.json", JSON.stringify(pkg, null, 2) + "\n")
await Bun.write("upstream.json", JSON.stringify({ ...upstream, version, commit }, null, 2) + "\n")
