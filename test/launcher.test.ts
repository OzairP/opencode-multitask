import { expect, test } from "bun:test"
import { launchArguments, launchEnvironment, requireCompatible } from "../cli/launcher"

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

test("incompatible services produce an actionable error", () => {
  expect(() => requireCompatible("2.3.2")).not.toThrow()
  expect(() => requireCompatible("2.4.0")).toThrow("2.3.2")
})
