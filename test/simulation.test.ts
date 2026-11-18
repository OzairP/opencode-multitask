import { expect, test } from "bun:test"
import { activeWorkers, createDemo, reduceDemo } from "../src/simulation"

test("multitask enters with workers and cannot exit while any worker is running", () => {
  const off = createDemo()
  expect(off.enabled).toBe(false)
  const on = reduceDemo(off, { type: "toggle" })
  expect(on.enabled).toBe(true)
  expect(activeWorkers(on)).toBe(3)
  expect(reduceDemo(on, { type: "toggle" })).toEqual(on)
  const done = Array.from({ length: 100 }).reduce((state) => reduceDemo(state, { type: "tick" }), on)
  expect(activeWorkers(done)).toBe(0)
  expect(reduceDemo(done, { type: "toggle" }).enabled).toBe(false)
})

test("each worker's exact final message returns to the coordinator once", () => {
  const on = reduceDemo(createDemo(), { type: "toggle" })
  const done = Array.from({ length: 100 }).reduce((state) => reduceDemo(state, { type: "tick" }), on)
  expect(done.replies).toHaveLength(3)
  for (const worker of done.workers) {
    expect(done.replies.find((reply) => reply.workerID === worker.id)?.text).toBe(worker.trace.at(-1)?.text)
  }
  expect(reduceDemo(done, { type: "tick" })).toEqual(done)
  expect(on.replies).toHaveLength(0)
})

test("agent and model preferences affect future workers, not those already running", () => {
  const on = reduceDemo(createDemo(), { type: "toggle" })
  const configured = reduceDemo(reduceDemo(on, { type: "agent", value: "explore" }), { type: "model", value: "provider/model", label: "Chosen model" })
  const added = reduceDemo(configured, { type: "delegate", text: "Inspect the cache" })
  expect(added.workers.at(-1)?.agent).toBe("explore")
  expect(added.workers.at(-1)?.model).toBe("provider/model")
  expect(added.workers.at(-1)?.title).toBe("Inspect the cache")
  expect(added.workers[0]).toEqual(on.workers[0])
})

test("ordinary mode neither delegates nor ticks, and empty requests do nothing", () => {
  const off = createDemo()
  expect(reduceDemo(off, { type: "delegate", text: "Do something" })).toEqual(off)
  expect(reduceDemo(off, { type: "tick" })).toEqual(off)
  const on = reduceDemo(off, { type: "toggle" })
  expect(reduceDemo(on, { type: "delegate", text: "  " })).toEqual(on)
})

test("the trace grows progressively and finished workers retain their full trace", () => {
  const on = reduceDemo(createDemo(), { type: "toggle" })
  const next = reduceDemo(on, { type: "tick" })
  expect(next.workers[0].progress).toBeGreaterThan(on.workers[0].progress)
  expect(on.workers[0].progress).toBe(1)
  const done = Array.from({ length: 100 }).reduce((state) => reduceDemo(state, { type: "tick" }), next)
  expect(done.workers.every((worker) => worker.progress === worker.trace.length * 3)).toBe(true)
})
