import { expect, test } from "bun:test"
import { createCoordinator } from "../src/coordinator"
import { applySelection } from "../src/delegation"
import type { Plugin } from "@opencode/plugin"
import type { OpenCodeClient } from "@opencode/client"
import type { SessionInfo } from "@opencode/client"

function fixture() {
  const values = new Map<string, unknown>()
  const instructions = new Map<string, string>()
  const sessions = new Map<string, Pick<SessionInfo, "id" | "parentID" | "time" | "model" | "agent">>([
    ["ses_parent", { id: "ses_parent", model: { providerID: "test", id: "chat", variant: "high" }, time: { created: 1, updated: 1 } }],
    ["ses_other", { id: "ses_other", time: { created: 1, updated: 1 } }],
  ])
  const context = {
    storage: { get: async (key: string) => values.get(key), set: async (key: string, value: unknown) => { values.set(key, value) } },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => sessions.get(sessionID),
      list: async ({ parentID }: { parentID: string }) => ({ data: [...sessions.values()].filter((session) => session.parentID === parentID), cursor: {} }),
      instructions: { entry: {
        put: async ({ sessionID, value }: { sessionID: string; value: string }) => { instructions.set(sessionID, value) },
        remove: async ({ sessionID }: { sessionID: string }) => { instructions.delete(sessionID) },
      } },
    },
    agent: { list: async () => ({ data: [{ id: "general", mode: "subagent" }, { id: "build", mode: "primary" }] }) },
    model: { list: async () => ({ data: [{ providerID: "test", id: "chat", enabled: true, type: "chat", capabilities: { tools: true }, variants: [{ id: "high" }] }] }) },
  } as unknown as Plugin.Context
  const pending = new Map<string, unknown[]>()
  const client = {
    experimental: { job: { list: async () => [] } },
    session: {
      active: async () => Object.fromEntries([...sessions.values()].filter((session) => (session.time.busy ?? 0) > (session.time.idle ?? 0)).map((session) => [session.id, {}])),
      inbox: { list: async ({ sessionID }: { sessionID: string }) => pending.get(sessionID) ?? [] },
    },
  } as unknown as OpenCodeClient
  return { context, client, values, instructions, sessions, pending }
}

test("mode persists per session and removes its coordinator instructions on exit", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  expect((await coordinator.get("ses_parent")).enabled).toBe(false)
  await coordinator.set({ sessionID: "ses_parent", enabled: true })
  expect(state.instructions.get("ses_parent")).toContain("parallel")
  expect((await createCoordinator(state.context).get("ses_parent")).enabled).toBe(true)
  expect((await coordinator.get("ses_other")).enabled).toBe(false)
  await coordinator.set({ sessionID: "ses_parent", enabled: false })
  expect(state.instructions.has("ses_parent")).toBe(false)
})

test("new workers use explicit selections and follow-ups preserve the existing worker", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  const input = { agent: "explore", model: "wrong/model", description: "Inspect code", prompt: "Inspect the code" }
  expect(await applySelection(state.context, coordinator, "ses_parent", input)).toEqual(input)
  await coordinator.set({ sessionID: "ses_parent", enabled: true })
  const selected = await applySelection(state.context, coordinator, "ses_parent", input)
  expect(selected).toMatchObject({ agent: "general", model: "test/chat#high" })
  state.sessions.set("ses_child", { id: "ses_child", parentID: "ses_parent", agent: "general", model: { providerID: "test", id: "chat" }, time: { created: 2, updated: 2 } })
  const followup = await applySelection(state.context, coordinator, "ses_parent", { ...input, sessionID: "ses_child" })
  expect(followup).toMatchObject({ agent: "general", model: "test/chat", prompt: input.prompt })
  await expect(applySelection(state.context, coordinator, "ses_parent", { ...input, sessionID: "ses_other" })).rejects.toThrow("child")
})

test("active descendants block exit and invalid selections preserve settings", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  await coordinator.set({ sessionID: "ses_parent", enabled: true })
  state.sessions.set("ses_child", { id: "ses_child", parentID: "ses_parent", time: { created: 2, updated: 3, busy: 3 } })
  await expect(coordinator.set({ sessionID: "ses_parent", enabled: false })).rejects.toThrow("active")
  await expect(coordinator.set({ sessionID: "ses_parent", agent: "build" })).rejects.toThrow("subagent")
  await expect(coordinator.set({ sessionID: "ses_parent", model: "test/chat#missing" })).rejects.toThrow("variant")
  expect((await coordinator.get("ses_parent")).enabled).toBe(true)
  await coordinator.set({ sessionID: "ses_other", model: "test/chat#high" })
  expect((await coordinator.get("ses_other")).model).toBe("test/chat#high")
  state.sessions.set("ses_child", { id: "ses_child", parentID: "ses_parent", time: { created: 2, updated: 4, busy: 3, idle: 4 } })
  state.pending.set("ses_child", [{}])
  await expect(coordinator.set({ sessionID: "ses_parent", enabled: false })).rejects.toThrow("pending")
})
