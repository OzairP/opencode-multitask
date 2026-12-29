import { expect, test } from "bun:test"
import { mkdtemp, mkdir, readFile, readlink, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { installBundle, manageBrew, pluginConfiguration } from "../cli/install"

test("registration preserves JSONC comments and replaces only this plugin", async () => {
  const text = '{\n  // Keep this comment\n  "model": "provider/model",\n  "plugins": ["other", {"package":"/previous/plugin","options":{"custom":true}}],\n}\n'
  const next = pluginConfiguration(text, "/installed/plugin", new Set(["/previous/plugin"]))
  expect(next).toContain("// Keep this comment")
  expect(next).toContain('"provider/model"')
  expect(next).toContain('"other"')
  expect(next).toContain('"/installed/plugin"')
  expect(next).toContain('"custom": true')
  expect(next).toContain('"subagent_depth": 2')
  const custom = '{"experimental":{"subagent_depth":4,"other":true}}'
  expect(JSON.parse(pluginConfiguration(custom, "/plugin", new Set())).experimental).toEqual({ subagent_depth: 4, other: true })
  expect(next).not.toContain("/previous/plugin")
  expect(pluginConfiguration(next, "/installed/plugin", new Set())).toBe(next)
  expect(() => pluginConfiguration("broken", "/installed/plugin", new Set())).toThrow("configuration")
  expect(JSON.parse(pluginConfiguration('{"plugins":["before","/previous/plugin","after"]}', "/installed/plugin", new Set(["/previous/plugin"]))).plugins)
    .toEqual(["before", "/installed/plugin", "after"])
})

test("installation is independent of its archive directory and preserves unrelated commands", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ocm install "))
  try {
    const source = path.join(home, "download")
    await mkdir(path.join(source, "plugin"), { recursive: true })
    await mkdir(path.join(source, "native"))
    await writeFile(path.join(source, "ocm"), "launcher")
    await writeFile(path.join(source, "native/opencode"), "client")
    await writeFile(path.join(source, "plugin/package.json"), JSON.stringify({ name: "opencode-multitask" }))
    await writeFile(path.join(source, "manifest.json"), JSON.stringify({ name: "opencode-multitask", version: "0.1.0", platform: `darwin-${process.arch}`, files: {} }))
    const env = { HOME: home, PATH: path.join(home, ".local/bin") }
    const installed = await installBundle(source, env)
    expect(await readlink(path.join(home, ".local/bin/ocm"))).toBe(path.join(installed.directory, "ocm"))
    expect(await readFile(path.join(home, ".config/opencode/opencode.json"), "utf8")).toContain(installed.directory)
    expect((await installBundle(source, env)).directory).toBe(installed.directory)
    const opt = path.join(home, "opt/swarm")
    await mkdir(path.join(opt, "libexec/shims"), { recursive: true })
    await mkdir(path.join(opt, "libexec/plugin"))
    await writeFile(path.join(opt, "libexec/plugin/package.json"), "{}")
    for (const name of ["ocm", "opencode"]) await writeFile(path.join(opt, "libexec/shims", name), "", { mode: 0o755 })
    const shim = path.join(home, ".local/bin/opencode")
    await writeFile(shim, "unrelated")
    await expect(manageBrew("install", opt, process.execPath, env)).rejects.toThrow("Preserve")
    expect(await readFile(shim, "utf8")).toBe("unrelated")
    await rm(shim)
    await manageBrew("install", opt, process.execPath, env)
    await manageBrew("install", opt, process.execPath, env)
    expect(await readlink(shim)).toBe(path.join(opt, "libexec/shims/opencode"))
    const config = path.join(home, ".config/opencode/opencode.json")
    expect(JSON.parse(await readFile(config, "utf8")).plugins).toEqual([path.join(opt, "libexec/plugin")])
    await manageBrew("uninstall", opt, process.execPath, env)
    expect(await readlink(installed.command)).toBe(path.join(installed.directory, "ocm"))
    expect(JSON.parse(await readFile(config, "utf8")).plugins).toEqual([path.join(installed.directory, "plugin")])
    await rm(source, { recursive: true })
    expect(await readFile(path.join(installed.directory, "native/opencode"), "utf8")).toBe("client")
    await rm(path.join(home, ".local/bin/ocm"))
    await writeFile(path.join(home, ".local/bin/ocm"), "unrelated command")
    await expect(installBundle(installed.directory, env)).rejects.toThrow("already exists")
    expect(await readFile(path.join(home, ".local/bin/ocm"), "utf8")).toBe("unrelated command")
  } finally { await rm(home, { recursive: true, force: true }) }
})
