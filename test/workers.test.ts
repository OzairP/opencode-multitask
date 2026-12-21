import { expect, test } from "bun:test"
import type { OpenCodeClient, OpenCodeEvent, SessionInfo } from "@opencode/client"
import { affectsWorkers, loadWorkers, rosterTTL, visibleWorkers, traceEntries, type Worker } from "../src/workers"

test("worker snapshots recover completed work, queued inputs, and descendant jobs", async () => {
  const sessions = [
    { id: "ses_done", parentID: "ses_parent", agent: "general", outcome: "succeeded", title: "Review", time: { created: 1, updated: 5 } },
    { id: "ses_queued", parentID: "ses_parent", agent: "general", outcome: "succeeded", time: { created: 2, updated: 5 } },
    { id: "ses_nested", parentID: "ses_done", agent: "general", outcome: "succeeded", time: { created: 3, updated: 5 } },
    { id: "ses_failed", parentID: "ses_parent", agent: "general", outcome: "failed", time: { created: 4, updated: 5 } },
    { id: "ses_cancelled", parentID: "ses_parent", agent: "general", outcome: "interrupted", time: { created: 4, updated: 5 } },
    { id: "ses_waiting", parentID: "ses_parent", agent: "general", time: { created: 4, updated: 5 } },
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
  expect(visibleWorkers(workers, 5 + rosterTTL, "ses_done").map((worker) => worker.id)).toEqual(["ses_done", "ses_nested", "ses_queued", "ses_waiting"])
})

test("worker question events refresh status without reacting to another conversation", () => {
  const workers = [{ id: "ses_child" }] as Worker[]
  const event = { type: "form.created", data: { form: { sessionID: "ses_child" } } } as OpenCodeEvent
  expect(affectsWorkers(event, "ses_parent", workers)).toBe(true)
  expect(affectsWorkers(event, "ses_other", [])).toBe(false)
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
