import { expect, test } from "bun:test"
import { createDemo, reduceDemo } from "../src/simulation"
import { nativeMessages } from "../src/native"

test("simulation projects stable native messages, tool state, and the exact final reply", () => {
  const initial = reduceDemo(createDemo(), { type: "toggle" })
  const done = Array.from({ length: 100 }).reduce((state) => reduceDemo(state, { type: "tick" }), initial)
  const before = nativeMessages(initial.workers[0])
  const after = nativeMessages(done.workers[0])
  expect(before[0].id).toBe(after[0].id)
  expect(after.at(-1)?.type).toBe("assistant")
  const last = after.at(-1)!
  if (last.type !== "assistant") throw new Error("Expected assistant response")
  expect(last.finish).toBe("stop")
  expect(last.content[0]).toEqual({ type: "text", text: done.replies.find((reply) => reply.workerID === done.workers[0].id)!.text })
  const tools = after.flatMap((message) => message.type === "assistant" ? message.content.filter((part) => part.type === "tool") : [])
  expect(tools.map((tool) => tool.name)).toEqual(["read", "grep", "shell"])
  expect(tools.every((tool) => tool.state.status === "completed")).toBe(true)
})
