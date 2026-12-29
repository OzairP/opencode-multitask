import { expect, test } from "bun:test"
import { interactive, launchArguments, launchEnvironment, requireCompatible, selectClient } from "../cli/launcher"
import upstream from "../upstream.json"

test("transparent mode only intercepts recognized interactive launches", () => {
  for (const args of [[], ["-c"], ["./cli", "--session", "ses_example"], ["-p", "run"], ["--session=ses_a", "."]])
    expect(interactive(args)).toBe(true)
  for (const args of [["run", "text"], ["service", "status"], ["--version"], ["--help"], ["upgrade"], ["install"], ["--server=x"], ["--standalone"], ["--unknown"], ["-s"], ["future-command"]])
    expect(interactive(args)).toBe(false)
})

test("only the matching service uses the patched client", () => {
  expect(selectClient(upstream.version, "native", null).patched).toBe(true)
  expect(selectClient(upstream.version, undefined, "stock").executable).toBe("stock")
  expect(selectClient("2.99.1", "native", "stock")).toEqual({ executable: "stock", patched: false })
  expect(() => selectClient("2.99.1", "native", null)).toThrow("Install OpenCode")
})

test("launcher preserves directories and standard session flags", () => {
  expect(launchArguments([], "http://127.0.0.1:1234")).toEqual(["--server", "http://127.0.0.1:1234"])
  expect(launchArguments(["-c", "/a project"], "http://localhost:1")).toEqual(["-c", "/a project", "--server", "http://localhost:1"])
  expect(launchArguments(["-s", "ses_example"], "http://localhost:1")).toContain("ses_example")
  expect(() => launchArguments(["--standalone"], "http://localhost:1")).toThrow("managed service")
  expect(() => launchArguments(["--server=http://remote"], "http://localhost:1")).toThrow("managed service")
})

test("native transcript opt-in preserves inline preferences and keeps credentials out of arguments", () => {
  const env = launchEnvironment({ PATH: "/bin", OPENCODE_CLI_CONFIG_CONTENT: '{"theme":{"name":"custom"},"experimental":{"other":true}}' }, "secret")
  expect(JSON.parse(env.OPENCODE_CLI_CONFIG_CONTENT!)).toEqual({ theme: { name: "custom" }, experimental: { other: true, "session-transcript": true } })
  expect(env.OPENCODE_PASSWORD).toBe("secret")
  expect(env.PATH).toBe("/bin")
  expect(() => launchEnvironment({ OPENCODE_CLI_CONFIG_CONTENT: "bad JSON" })).toThrow("OPENCODE_CLI_CONFIG_CONTENT")
})

test("launcher accepts patch and minor upgrades within the bundled client's major version", () => {
  expect(() => requireCompatible("2.3.2")).not.toThrow()
  expect(() => requireCompatible("2.3.3")).not.toThrow()
  expect(() => requireCompatible("2.4.4")).not.toThrow()
  for (const version of ["2.3.1", "3.0.0", "unknown", ""]) {
    expect(() => requireCompatible(version)).toThrow("^2.3.2")
  }
})
