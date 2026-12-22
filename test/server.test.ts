import { expect, test } from "bun:test"
import { createCoordinator, lead } from "../src/coordinator"
import { applySelection } from "../src/delegation"
import { frontierModels, modelKey } from "../src/model-picker"
import type { ModelInfo } from "@opencode/client"
import type { Plugin } from "@opencode/plugin"
import type { OpenCodeClient } from "@opencode/client"
import type { SessionInfo } from "@opencode/client"

function fixture(depth = 1) {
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
      switchAgent: async ({ sessionID, agent }: { sessionID: string; agent: string }) => { sessions.get(sessionID)!.agent = agent },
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
  const interrupted: string[] = []
  const cancelled: string[] = []
  const client = {
    config: { get: async () => [{ type: "document", info: { experimental: { subagent_depth: depth } } }] },
    experimental: { job: { list: async () => [] } },
    session: {
      active: async () => Object.fromEntries([...sessions.values()].filter((session) => (session.time.busy ?? 0) > (session.time.idle ?? 0)).map((session) => [session.id, {}])),
      interrupt: async ({ sessionID }: { sessionID: string }) => { interrupted.push(sessionID); return { interrupted: true } },
      inbox: {
        list: async ({ sessionID }: { sessionID: string }) => pending.get(sessionID) ?? [],
        cancel: async ({ inboxID }: { inboxID: string }) => { cancelled.push(inboxID) },
      },
    },
  } as unknown as OpenCodeClient
  return { context, client, values, instructions, sessions, pending, interrupted, cancelled }
}

test("subcoordination requires host depth and root opt-in, and stops delegating immediately on opt-out", async () => {
  const initial = fixture()
  await expect(createCoordinator(initial.context, initial.client).set({ sessionID: "ses_parent", enabled: true, subcoordinators: true })).rejects.toThrow("subagent_depth")
  const state = fixture(2)
  const coordinator = createCoordinator(state.context, state.client)
  const request = { agent: lead, description: "Team", prompt: "Delegate", model: "test/chat" }
  const root = { sessionID: "ses_parent", enabled: true }
  await coordinator.set(root)
  await expect(applySelection(state.context, coordinator, root.sessionID, request)).rejects.toThrow("mt-subcoordinators")
  await coordinator.set({ ...root, subcoordinators: true })
  expect(await applySelection(state.context, coordinator, root.sessionID, request)).toMatchObject({ agent: lead })
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: root.sessionID, agent: lead, time: { created: 1, updated: 1 } })
  await expect(coordinator.set({ sessionID: "ses_lead", enabled: true, subcoordinators: true })).rejects.toThrow("root")
  await expect(applySelection(state.context, coordinator, "ses_lead", request, lead)).rejects.toThrow("mt-subcoordinators")
  const worker = { ...request, agent: "general" }
  expect(await applySelection(state.context, coordinator, "ses_lead", worker, lead)).toMatchObject(worker)
  await coordinator.set({ ...root, subcoordinators: false })
  await expect(applySelection(state.context, coordinator, "ses_lead", worker, lead)).rejects.toThrow("disabled")
  await coordinator.set({ ...root, subcoordinators: true })
  await coordinator.set({ sessionID: root.sessionID, enabled: false })
  expect((await coordinator.set(root)).subcoordinators).toBe(false)
})

test("parallel reservations respect existing children and release failed calls", async () => {
  const state = fixture(2)
  const coordinator = createCoordinator(state.context, state.client)
  const attempts = await Promise.allSettled(["a", "b", "c", "d"].map(id => coordinator.reserve("ses_parent", id, false)))
  expect(attempts.filter(result => result.status === "fulfilled")).toHaveLength(3)
  coordinator.release("ses_parent", "a")
  await coordinator.reserve("ses_parent", "retry", false)
  coordinator.release("ses_parent", "retry")
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: "ses_parent", agent: lead, time: { created: 1, updated: 1 } })
  await expect(coordinator.reserve("ses_parent", "fourth", false)).rejects.toThrow("ses_lead")
  state.sessions.set("ses_worker", { id: "ses_worker", parentID: "ses_lead", time: { created: 1, updated: 1 } })
  const workers = await Promise.allSettled(["a", "b", "c", "d"].map(id => coordinator.reserve("ses_lead", id, true)))
  expect(workers.filter(result => result.status === "fulfilled")).toHaveLength(2)
})

test("native selection and slash commands share one mode across reconnects", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  expect((await coordinator.get("ses_parent")).enabled).toBe(false)
  await coordinator.set({ sessionID: "ses_parent", enabled: true })
  expect(state.sessions.get("ses_parent")?.agent).toBe("multitask")
  expect((await createCoordinator(state.context).get("ses_parent")).enabled).toBe(true)
  expect((await coordinator.get("ses_other")).enabled).toBe(false)
  await coordinator.set({ sessionID: "ses_parent", enabled: false })
  expect(state.sessions.get("ses_parent")?.agent).toBe("build")
  state.sessions.get("ses_parent")!.agent = "multitask"
  expect((await coordinator.get("ses_parent")).enabled).toBe(true)
  state.sessions.get("ses_parent")!.agent = "plan"
  expect((await coordinator.get("ses_parent")).enabled).toBe(false)
})

test("an old enabled flag cannot turn Plan into a coordinator", async () => {
  const state = fixture()
  state.sessions.get("ses_parent")!.agent = "plan"
  state.values.set("session:ses_parent", { enabled: true, agent: "general", model: "test/chat", subcoordinators: true })
  state.instructions.set("ses_parent", "old delegation instructions")
  const coordinator = createCoordinator(state.context, state.client)
  expect(await coordinator.get("ses_parent")).toMatchObject({ enabled: false, model: "test/chat", subcoordinators: false })
  expect(state.instructions.has("ses_parent")).toBe(false)
})

test("stop cancels only the selected worker subtree and its pending inputs", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  state.sessions.set("ses_child", { id: "ses_child", parentID: "ses_parent", time: { created: 1, updated: 1 } })
  state.sessions.set("ses_nested", { id: "ses_nested", parentID: "ses_child", time: { created: 1, updated: 1 } })
  state.pending.set("ses_child", [{ id: "msg_pending" }])
  await expect(coordinator.stop("ses_parent", "ses_other")).rejects.toThrow("worker")
  expect(state.interrupted).toEqual([])
  await coordinator.stop("ses_parent", "ses_child")
  expect(state.interrupted.toSorted()).toEqual(["ses_child", "ses_nested"])
  expect(state.cancelled).toEqual(["msg_pending"])
})

test("frontier shortlist uses numeric versions without dates and prefers the coordinator provider", () => {
  const model = (id: string, providerID = "gateway") => ({ id, providerID, enabled: true, capabilities: { tools: true }, time: { released: 0 } }) as ModelInfo
  const models = [model("gpt-6.9"), model("gpt-6.10"), model("openai/gpt-6.10", "local"), model("gpt-7-mini"),
    model("claude-opus-5-5"), { ...model("claude-opus-6"), enabled: false }, model("gemini-4-argon"), model("gemini-4-carbon")]
  expect(frontierModels(models, "local").map(modelKey)).toEqual([
    "local/openai/gpt-6.10", "gateway/claude-opus-5-5", "gateway/gemini-4-argon", "gateway/gemini-4-carbon",
  ])
})

test("new workers use explicit selections and follow-ups preserve the existing worker", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  const input = { agent: "explore", model: "wrong/model", description: "Inspect code", prompt: "Inspect the code" }
  expect(await applySelection(state.context, coordinator, "ses_parent", input)).toEqual(input)
  await coordinator.set({ sessionID: "ses_parent", enabled: true })
  await expect(applySelection(state.context, coordinator, "ses_parent", input)).rejects.toThrow("unavailable")
  expect(await applySelection(state.context, coordinator, "ses_parent", { ...input, model: "test/chat" })).toMatchObject({ model: "test/chat" })
  await coordinator.set({ sessionID: "ses_parent", model: "inherit" })
  const selected = await applySelection(state.context, coordinator, "ses_parent", input)
  expect(selected).toMatchObject({ agent: "general", model: "test/chat#high" })
  await coordinator.set({ sessionID: "ses_parent", model: "test/chat" })
  expect(await applySelection(state.context, coordinator, "ses_parent", input)).toMatchObject({ agent: "general", model: "test/chat" })
  state.sessions.set("ses_child", { id: "ses_child", parentID: "ses_parent", agent: "general", model: { providerID: "test", id: "chat" }, time: { created: 2, updated: 2 } })
  const followup = await applySelection(state.context, coordinator, "ses_parent", { ...input, sessionID: "ses_child" })
  expect(followup).toEqual({ agent: "general", sessionID: "ses_child", prompt: input.prompt, description: input.description })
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

test("the implicit default variant delegates without an unavailable #default override", async () => {
  const state = fixture()
  state.sessions.get("ses_parent")!.model = { providerID: "test", id: "chat", variant: "default" }
  const coordinator = createCoordinator(state.context, state.client)
  await coordinator.set({ sessionID: "ses_parent", enabled: true })
  expect(await applySelection(state.context, coordinator, "ses_parent", { agent: "general", description: "Check", prompt: "Check" })).toMatchObject({ model: "test/chat" })
})
