import { expect, test } from "bun:test"
import type { OpenCodeClient, OpenCodeEvent, SessionInfo } from "@opencode/client"
import { rosterTargets, createWorkerActivity, loadWorkers, rosterTTL, visibleWorkers, traceEntries } from "../src/workers"

function tool(seq: number, type: string, data: Record<string, unknown> = {}) {
  return { type: `session.tool.${type}`, created: 100 + seq, durable: { seq },
    data: { sessionID: "ses_worker", assistantMessageID: "msg_a", id: "call_a", ...data } } as OpenCodeEvent
}

test("activity starts on execution, tracks parallel calls and clears on success or failure", () => {
  const activity = createWorkerActivity()
  activity.observe(tool(1, "input.started", { name: "read" }))
  expect(activity.get("ses_worker")).toBeUndefined()
  const read = tool(2, "called", { input: { path: "/private/project/results.json" } })
  activity.observe(read)
  expect(activity.get("ses_worker")).toBe("Reading results.json")
  activity.observe(tool(3, "input.started", { id: "call_b", name: "shell" }))
  activity.observe(tool(4, "called", { id: "call_b", input: { command: "bun test --token=secret /private/tests" } }))
  expect(activity.get("ses_worker")).toBe("Running bun test")
  activity.observe(tool(5, "failed", { id: "call_b" }))
  expect(activity.get("ses_worker")).toBe("Reading results.json")
  activity.observe(tool(6, "success"))
  activity.observe(read)
  expect(activity.get("ses_worker")).toBeUndefined()
})

test("tool activity stays local; job changes target both sessions", () => {
  for (const sessionID of ["root", "ses_worker"]) {
    for (const type of ["called", "success", "failed"]) expect(rosterTargets(tool(1, type, { sessionID }))).toEqual([])
  }
  const job = { type: "experimental.job.updated", data: { info: { kind: "subagent", sessionID: "other", childSessionID: "ses_worker" } } } as OpenCodeEvent
  expect(rosterTargets(job)).toEqual(["other", "ses_worker"])
})

test("large snapshots bound request concurrency and skip inboxes of active workers", async () => {
  let concurrent = 0, peak = 0, inboxes = 0
  async function request<T>(result: T) {
    peak = Math.max(peak, ++concurrent)
    await Promise.resolve()
    concurrent--
    return result
  }
  const sessions = Array.from({ length: 90 }, (_, i) => ({ id: `worker${i}`, parentID: "root", time: { created: i, updated: i } }))
  const client = {
    session: {
      list: ({ parentID }: { parentID: string }) => request({ data: parentID === "root" ? sessions : [], cursor: {} }),
      active: () => request({ worker0: {} }), inbox: { list: () => { inboxes++; return request([]) } }, form: { list: () => request([]) },
    }, permission: { list: () => request([]) }, experimental: { job: { list: () => request([]) } },
  } as unknown as OpenCodeClient
  expect(await loadWorkers(client, "root")).toHaveLength(90)
  expect(peak).toBeLessThanOrEqual(12)
  expect(inboxes).toBe(89)
})

test("snapshot failure stops queued requests and waits for outstanding reads", async () => {
  const gate = Promise.withResolvers<void>()
  let started = 0
  const client = {
    session: {
      list: async ({ parentID }: { parentID: string }) => {
        if (parentID === "root") return { data: Array.from({ length: 90 }, (_, i) => ({ id: String(i), time: { created: i } })), cursor: {} }
        if (++started === 1) throw new Error("disconnected")
        await gate.promise
        return { data: [], cursor: {} }
      },
      active: async () => ({}),
    }, experimental: { job: { list: async () => [] } },
  } as unknown as OpenCodeClient
  let settled = false
  const snapshot = loadWorkers(client, "root").catch(error => { settled = true; return error.message })
  await Bun.sleep(0)
  expect(settled).toBe(false)
  gate.resolve()
  expect(await snapshot).toBe("disconnected")
  expect(started).toBeLessThanOrEqual(12)
})

test("activity ignores stale calls, mismatched messages and interrupted or disconnected runs", () => {
  const activity = createWorkerActivity()
  activity.observe(tool(1, "input.started", { name: "grep" }))
  activity.observe(tool(2, "called", { assistantMessageID: "msg_old", input: { path: "middleware.ts" } }))
  expect(activity.get("ses_worker")).toBeUndefined()
  activity.observe(tool(3, "called", { input: { path: "C:\\private\\middleware.ts", pattern: "secret" } }))
  expect(activity.get("ses_worker")).toBe("Searching middleware.ts")
  expect(activity.get("ses_worker", 104)).toBeUndefined()
  activity.observe({ ...tool(4, "failed"), type: "session.execution.interrupted" } as OpenCodeEvent)
  expect(activity.get("ses_worker")).toBeUndefined()
  activity.observe(tool(5, "input.started", { name: "read" }))
  activity.observe(tool(6, "called", { input: { path: "/private/.env" } }))
  expect(activity.get("ses_worker")).toBe("Reading file")
  activity.observe({ type: "server.connected" } as OpenCodeEvent)
  expect(activity.get("ses_worker")).toBeUndefined()
})

test("activity labels never echo arbitrary tool names, shell input, searches or sensitive filenames", () => {
  for (const name of ["shell", "read", "grep", "secret-tool"]) {
    const activity = createWorkerActivity()
    activity.observe(tool(1, "input.started", { name }))
    activity.observe(tool(2, "called", { input: { command: "echo secret", path: "/private/secret.json", pattern: "secret" } }))
    expect(activity.get("ses_worker")).toMatch(/^(Running command|Reading file|Searching files|Running tool)$/)
  }
})

test("snapshots only show activity for the current active execution, never background jobs alone", async () => {
  const activity = createWorkerActivity()
  activity.observe(tool(1, "input.started", { name: "read" }))
  activity.observe(tool(2, "called", { input: { path: "results.json" } }))
  const session = { id: "ses_worker", parentID: "ses_parent", time: { busy: 100, updated: 101 } }
  let active = true
  const client = {
    session: {
      list: async ({ parentID }: { parentID: string }) => ({ data: parentID === session.parentID ? [session] : [], cursor: {} }),
      active: async () => active ? { ses_worker: { type: "running" } } : {},
      inbox: { list: async () => [] }, form: { list: async () => [] },
    },
    permission: { list: async () => [] },
    experimental: { job: { list: async () => [{ kind: "shell", sessionID: session.id, status: "running" }] } },
  } as unknown as OpenCodeClient
  const label = async () => (await loadWorkers(client, session.parentID, activity))[0].activity
  expect(await label()).toBe("Reading results.json")
  active = false
  expect(await label()).toBeUndefined()
  active = true
  session.time.busy = 110
  expect(await label()).toBeUndefined()
})

test("worker snapshots recover completed work, queued inputs, and descendant jobs", async () => {
  const sessions = [
    { id: "ses_done", parentID: "ses_parent", agent: "general", outcome: "succeeded", title: "Review", time: { created: 1, updated: 5 } },
    { id: "ses_queued", parentID: "ses_parent", agent: "general", outcome: "succeeded", time: { created: 2, updated: 5 } },
    { id: "ses_nested", parentID: "ses_done", agent: "general", outcome: "succeeded", time: { created: 3, updated: 5 } },
    { id: "ses_failed", parentID: "ses_parent", agent: "general", outcome: "failed", time: { created: 4, updated: 5 } },
    { id: "ses_cancelled", parentID: "ses_parent", agent: "general", outcome: "interrupted", time: { created: 5, updated: 5 } },
    { id: "ses_waiting", parentID: "ses_parent", agent: "general", time: { created: 5, updated: 5 } },
  ] as SessionInfo[]
  const client = {
    session: {
      list: async ({ parentID }: { parentID: string }) => ({ data: sessions.filter((session) => session.parentID === parentID), cursor: {} }),
      active: async () => ({}),
      inbox: { list: async ({ sessionID }: { sessionID: string }) => sessionID === "ses_queued" ? [{}] : [] },
      form: { list: async () => [] },
    },
    permission: { list: async ({ sessionID }: { sessionID: string }) => sessionID === "ses_waiting" ? [{}] : [] },
    experimental: { job: { list: async () => [{ kind: "shell", sessionID: "ses_nested", status: "running" }] } },
  } as unknown as OpenCodeClient
  const workers = await loadWorkers(client, "ses_parent")
  expect(workers.map((worker) => [worker.id, worker.status])).toEqual([
    ["ses_done", "done"], ["ses_nested", "running"], ["ses_queued", "queued"],
    ["ses_failed", "failed"], ["ses_cancelled", "cancelled"], ["ses_waiting", "waiting"],
  ])
  expect(workers.find((worker) => worker.id === "ses_nested")?.depth).toBe(1)
  expect(visibleWorkers(workers, 4 + rosterTTL)).toHaveLength(6)
  expect(visibleWorkers(workers, 5 + rosterTTL).map((worker) => worker.id)).toEqual(["ses_done", "ses_nested", "ses_queued", "ses_waiting"])
  // Activity changes the API order, including siblings created in the same millisecond.
  sessions.reverse()
  sessions[0].time.updated = 99
  const refreshed = await loadWorkers(client, "ses_parent")
  expect(refreshed.map(worker => worker.id)).toEqual(workers.map(worker => worker.id))
})

test("worker question events target the requesting session", () => {
  const event = { type: "form.created", data: { form: { sessionID: "ses_child" } } } as OpenCodeEvent
  expect(rosterTargets(event)).toEqual(["ses_child"])
})

test("plain transcript preserves reasoning, tool inputs, outputs, errors, and final text", () => {
  const entries = traceEntries([{
    id: "msg_answer", type: "assistant", agent: "general", model: { providerID: "test", id: "chat" }, time: { created: 1 },
    content: [
      { type: "reasoning", text: "Check the result" },
      { type: "tool", id: "tool_read", name: "read", time: { created: 1 }, state: { status: "completed", input: { path: "file.ts" }, content: [{ type: "text", text: "file contents" }] } },
      { type: "text", text: "Final result" },
    ],
  }])
  expect(entries.map((entry) => entry.text).join("\n")).toContain("Check the result")
  expect(entries.map((entry) => entry.text).join("\n")).toContain("file contents")
  expect(entries.at(-1)?.text).toBe("Final result")
})
