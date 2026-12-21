import { expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import { createProgress } from "../src/progress"

test("parallel dispatch, mid-turn reuse, report replay, restart and a fresh batch", async () => {
  const data = new Map()
  const storage = { get: async (key: string) => data.get(key), set: async (key: string, value: unknown) => { data.set(key, value) } } as Plugin.Context["storage"]
  let p = createProgress(storage)
  await Promise.all([p.dispatch("parent", "a", "Design"), p.dispatch("parent", "b", "Test")])
  await p.dispatch("parent", "a", "Adjust design")
  const report = (childID: string, state: string, id: string) => ({ role: "user", id, metadata: { source: "subagent", childID, state } })
  expect(await p.describe("parent", [])).toContain("2/2")
  const first = report("a", "completed", "1")
  expect(await p.describe("parent", [first])).toContain("1/2")
  await p.dispatch("parent", "a", "Revise")
  expect(await p.describe("parent", [first])).toContain("2/2")
  p = createProgress(storage)
  const final = await p.describe("parent", [report("a", "error", "2"), report("b", "cancelled", "3")])
  expect(final).toContain("0/2"); expect(final).toContain("a · error"); expect(final).toContain("b · cancelled")
  await p.dispatch("parent", "b", "Resume")
  expect(await p.describe("parent", [])).toContain("1/1")
  expect(await p.describe("other", [])).toBeUndefined()
})
