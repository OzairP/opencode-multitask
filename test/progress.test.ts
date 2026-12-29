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
  const partial = await p.describe("parent", [first])
  expect(partial).toContain('NEW · a · completed · "Adjust design"')
  expect(partial).toContain("yield silently")
  await p.dispatch("parent", "a", "Revise")
  expect(await p.describe("parent", [first])).toContain("2/2")
  p = createProgress(storage)
  const final = await p.describe("parent", [report("a", "error", "2"), report("b", "cancelled", "3")])
  expect(final).toContain("0/2"); expect(final).toContain("a · error"); expect(final).toContain("b · cancelled")
  expect(final).toContain("Synthesize once")
  expect(await p.describe("parent", [report("b", "cancelled", "3")])).toContain("No new results")
  await p.dispatch("parent", "b", "Resume")
  expect(await p.describe("parent", [])).toContain("1/1")
  expect(await p.describe("other", [])).toBeUndefined()
})

test("a reporting lead with outstanding work cannot trigger final synthesis", async () => {
  let saved: unknown
  const p = createProgress({ get: async () => saved, set: async (_: string, value: unknown) => { saved = value } } as unknown as Plugin.Context["storage"])
  await p.dispatch("root", "lead", "Profiling queries")
  await p.dispatch("root", "audit", "Checking costs")
  const report = { role: "user", id: "1", metadata: {source: "subagent", childID: "lead", state: "completed"} }
  const pending = await p.describe("root", [{...report, content: [{type: "text", text: '<background-result kind="subagent" sessionID="lead" state="running" description="Profiling queries">'}]},
    {role: "user", id: "2", metadata: {source: "subagent", childID: "audit", state: "error"}}])
  expect(pending).toContain("1/2")
  expect(pending).toContain("Handle new failures now")
  expect(await p.describe("root", [{...report, id: "3"}])).toContain("Synthesize once")
})
