import { expect, test } from "bun:test"
import { createCoordinator, coordinatorInstruction, lead } from "../src/coordinator"
import { applySelection } from "../src/delegation"
import plugin from "../src/index"
import { workerCatalog } from "../src/model-picker"
import type { ModelInfo } from "@opencode/client"
import type { Plugin } from "@opencode/plugin"
import type { OpenCodeClient } from "@opencode/client"
import type { SessionInfo } from "@opencode/client"

function fixture() {
  const values = new Map<string, unknown>()
  const instructions = new Map<string, string>()
  const sessions = new Map<string, Pick<SessionInfo, "id" | "parentID" | "time" | "model" | "agent" | "outcome">>([
    ["ses_parent", { id: "ses_parent", model: { providerID: "test", id: "chat", variant: "high" }, time: { created: 1, updated: 1 } }],
    ["ses_other", { id: "ses_other", time: { created: 1, updated: 1 } }],
  ])
  const context = {
    app: { version: "2.7.0" }, event: { subscribe: async function* () {} },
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

test("linked roots share capacity across plugin restarts and require reciprocal ownership", async () => {
  const { context, client, sessions, values } = fixture()
  for (const id of ["ses_parent", "ses_other"]) Object.assign(sessions.get(id)!, { agent: "multitask", location: { directory: "/project" } })
  values.set("child:ses_parent", "ses_other")
  const root = createCoordinator(context, client)
  expect(await root.chain("ses_parent", "child")).toEqual([])
  values.set("parent:ses_other", "ses_parent")
  await root.set({ sessionID: "ses_parent", capacity: 1 })
  sessions.set("ses_busy", { id: "ses_busy", parentID: "ses_other", agent: "general", time: { created: 1, updated: 2, busy: 2 } })
  const restored = createCoordinator(context, client)
  for (const id of ["ses_parent", "ses_other"])
    await expect(restored.launch(id, "general", undefined, async () => {})).rejects.toThrow("capacity")
  await expect(restored.set({ sessionID: "ses_other", capacity: 2 })).rejects.toThrow("root")
  expect((await restored.stop("ses_parent", "ses_other")).stopped).toEqual(["ses_other", "ses_busy"])
})

test("subcoordination requires explicit root opt-in and respects a persistent cap", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  const request = { agent: lead, description: "Team", prompt: "Delegate", model: "test/chat" }
  const root = { sessionID: "ses_parent", enabled: true }
  expect((await coordinator.set(root)).maxCoordinators).toBe(0)
  await expect(applySelection(state.context, coordinator, root.sessionID, request)).rejects.toThrow("disabled")
  await coordinator.set({ ...root, maxCoordinators: 3 })
  await coordinator.set({ sessionID: root.sessionID, agent: "general" })
  expect((await createCoordinator(state.context).get(root.sessionID)).maxCoordinators).toBe(3)
  expect(await applySelection(state.context, coordinator, root.sessionID, request)).toMatchObject({ agent: lead })
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: root.sessionID, agent: lead, time: { created: 1, updated: 1 } })
  await expect(coordinator.set({ sessionID: "ses_lead", enabled: true, maxCoordinators: 1 })).rejects.toThrow("root")
  await expect(applySelection(state.context, coordinator, "ses_lead", request, lead)).rejects.toThrow("disabled")
  const worker = { ...request, agent: "general" }
  expect(await applySelection(state.context, coordinator, "ses_lead", worker, lead)).toMatchObject(worker)
  await coordinator.set({ ...root, maxCoordinators: 1 })
  await expect(coordinator.launch(root.sessionID, lead, undefined, async () => {})).rejects.toThrow("ses_lead")
  await coordinator.set({ ...root, maxCoordinators: 0 })
  await expect(applySelection(state.context, coordinator, "ses_lead", worker, lead)).rejects.toThrow("disabled")
  await coordinator.set({ sessionID: root.sessionID, enabled: false })
  expect((await coordinator.set(root)).maxCoordinators).toBe(0)
})

test("legacy default three resets without stopping work or losing explicit lower caps", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  state.sessions.get("ses_parent")!.agent = "multitask"
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: "ses_parent", agent: lead, time: { created: 1, updated: 2, busy: 2 } })
  state.pending.set("ses_lead", [{ id: "msg_pending" }])
  for (const cap of [3, 2, 1, 0]) {
    state.values.set("session:ses_parent", { enabled: false, model: "inherit", agent: "general", maxCoordinators: cap })
    expect(await coordinator.get("ses_parent")).toMatchObject({ enabled: true, model: "inherit", maxCoordinators: cap === 3 ? 0 : cap })
  }
  expect(state.interrupted).toEqual([])
  expect(state.cancelled).toEqual([])
})

test("ordinary Swarm workers cannot delegate, including nested workers and follow-ups", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  const input = { agent: "general", description: "Check", prompt: "Check" }
  const time = { created: 1, updated: 1 }
  state.sessions.set("ses_worker", { id: "ses_worker", parentID: "ses_parent", agent: "general", time })
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: "ses_parent", agent: lead, time })
  state.sessions.set("ses_leaf", { id: "ses_leaf", parentID: "ses_lead", agent: "explore", time })
  expect(await applySelection(state.context, coordinator, "ses_worker", input, "general")).toEqual(input)
  await coordinator.set({ sessionID: "ses_parent", enabled: true, maxCoordinators: 2 })
  await expect(applySelection(state.context, coordinator, "ses_worker", input, "general")).rejects.toThrow("cannot delegate")
  await expect(applySelection(state.context, coordinator, "ses_leaf", { ...input, sessionID: "ses_existing" }, "explore")).rejects.toThrow("cannot delegate")
})

test("worker context and native subagent permission both follow the root mode", async () => {
  const state = fixture()
  const hooks = new Map<string, (event: unknown) => Promise<void>>()
  const hook = (name: string, fn: (event: unknown) => Promise<void>) => hooks.set(name, fn)
  await plugin.setup({
    ...state.context,
    session: { ...state.context.session, hook },
    agent: { transform() {} }, permission: { hook }, tool: { hook, transform() {} }, rpc: { register() {} },
  } as unknown as Plugin.Context)
  state.sessions.set("ses_worker", { id: "ses_worker", agent: "general", parentID: "ses_parent", time: { created: 1, updated: 1 } })
  const worker = { sessionID: "ses_worker", agent: "general" }
  for (const mode of ["multitask", "build"]) {
    state.sessions.get("ses_parent")!.agent = mode
    const request = { ...worker, tools: { subagent: {}, shell: {} }, system: [] }
    await hooks.get("context")!(request)
    expect("subagent" in request.tools).toBe(mode !== "multitask")
    expect(request.tools).toHaveProperty("shell")
    const permission = { ...worker, action: "subagent", resources: ["general"], effect: "allow" }
    await hooks.get("evaluate")!(permission)
    expect(permission.effect).toBe(mode === "multitask" ? "deny" : "allow")
  }
})

test("a visible child and its still-running launch count once at both limits", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  await coordinator.set({ sessionID: "ses_parent", enabled: true, capacity: 3, maxCoordinators: 1 })
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: "ses_parent", agent: lead, time: { created: 1, updated: 1 } })
  const visible = Promise.withResolvers<void>()
  const registered = Promise.withResolvers<void>()
  const launch = (id: string) => coordinator.launch("ses_lead", "general", undefined, async () => {
    state.sessions.set(id, { id, parentID: "ses_lead", agent: "general", time: { created: 1, updated: 1, busy: 1 } })
    if (id === "b") {
      visible.resolve()
      await registered.promise
    }
    return id
  })
  const first = [launch("a"), launch("b")]
  await visible.promise
  const third = launch("c")
  await Bun.sleep(0)
  expect(state.sessions.has("c")).toBe(false)
  registered.resolve()
  expect(await Promise.all([...first, third])).toEqual(["a", "b", "c"])
  await expect(launch("d")).rejects.toThrow("Delegation limit")
})

test("failed starts release the queue and parallel starts respect existing leads", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  await coordinator.set({ sessionID: "ses_parent", enabled: true, maxCoordinators: 3 })
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: "ses_parent", agent: lead, time: { created: 1, updated: 1 } })
  const attempts = await Promise.allSettled(["a", "b", "c", "d"].map(id => coordinator.launch("ses_parent", lead, undefined, async () => {
    if (id === "a") throw new Error("denied")
    state.sessions.set(id, { id, parentID: "ses_parent", agent: lead, time: { created: 1, updated: 1 } })
  })))
  expect(attempts.map(result => result.status)).toEqual(["rejected", "fulfilled", "fulfilled", "rejected"])
})

test("direct and nested dispatch share the last slot; active steering and idle leads do not consume it", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  await coordinator.set({ sessionID: "ses_parent", enabled: true, capacity: 1, maxCoordinators: 1 })
  state.sessions.set("ses_lead", { id: "ses_lead", parentID: "ses_parent", agent: lead, time: { created: 1, updated: 1, busy: 1 } })
  const launch = (parentID: string, target?: string) => coordinator.launch(parentID, "general", target, async () => {
    const id = target ?? "ses_task"
    state.sessions.set(id, { id, parentID, agent: "general", time: { created: 1, updated: 1, busy: 1 } })
  })
  const admissions = await Promise.allSettled([launch("ses_parent"), launch("ses_lead")])
  expect(admissions.filter(item => item.status === "fulfilled")).toHaveLength(1)
  state.sessions.set("ses_task", { id: "ses_task", parentID: "ses_lead", agent: "general", time: { created: 1, updated: 1, busy: 1 } })
  await expect(launch("ses_parent")).rejects.toThrow("capacity")
  await launch("ses_lead", "ses_task")
  state.sessions.get("ses_task")!.time = { created: 1, updated: 2, idle: 2 }
  await launch("ses_parent", "ses_other_worker")
  await expect(launch("ses_lead", "ses_task")).rejects.toThrow("capacity")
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
  expect(await coordinator.get("ses_parent")).toMatchObject({ enabled: false, model: "test/chat", maxCoordinators: 0 })
  expect(state.instructions.has("ses_parent")).toBe(false)
})

test("recovery rejects foreign, busy and queued workers and reuses one inbox ID per failed run", async () => {
  const state = fixture()
  const prompts: {sessionID: string; id?: string | null}[] = []
  Object.assign(state.context.session, { prompt: async (input: typeof prompts[number]) => prompts.push(input) })
  const coordinator = createCoordinator(state.context, state.client)
  await coordinator.set({sessionID: "ses_parent", enabled: true})
  state.sessions.set("ses_failed", { id: "ses_failed", parentID: "ses_parent", outcome: "failed", time: { created: 1, updated: 2, idle: 2 } })
  state.sessions.set("ses_leaf", { id: "ses_leaf", parentID: "ses_failed", time: { created: 1, updated: 2, busy: 2 } })
  const resume = () => coordinator.resume("ses_parent", "ses_failed")
  await expect(coordinator.resume("ses_parent", "ses_other")).rejects.toThrow("conversation")
  await expect(resume()).rejects.toThrow("active")
  state.sessions.get("ses_leaf")!.time = { created: 1, updated: 3, idle: 3 }
  state.pending.set("ses_failed", [{}])
  await expect(resume()).rejects.toThrow("queued")
  state.pending.clear()
  expect(prompts).toHaveLength(0)
  await Promise.all([resume(), resume()])
  expect(prompts[0]?.sessionID).toBe("ses_failed")
  expect(prompts[0]?.id).toBeTruthy()
  expect(prompts[0]?.id).toBe(prompts[1]?.id)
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

const model = (id: string, providerID = "gateway", variants = ["high"]) => ({
  id, providerID, enabled: true, variants: variants.map(id => ({ id })), capabilities: { tools: true }, time: { released: 0 },
}) as ModelInfo

test("catalog keeps every eligible route with its own variants regardless of naming or list order", () => {
  const models = [model("next-1"), model("next-2"), model("next-2", "other", ["low", "high"]), model("next-2-law", "other", []),
    { ...model("disabled"), enabled: false }, { ...model("old"), status: "deprecated" as const },
    { ...model("chat"), capabilities: { tools: false } } as ModelInfo, { ...model("image"), type: "image" as const }]
  const text = workerCatalog(models)
  expect(workerCatalog(models.reverse())).toBe(text)
  expect(text.split("\n")).toEqual(["gateway/next-1 (high)", "gateway/next-2 (high)", "other/next-2 (high, low)", "other/next-2-law"])
  expect(workerCatalog(Array.from({length: 1000}, (_, i) => model(`route-${i}`)))).toContain("models tool")
})

test("only automatic selection gives coordinators family preferences", async () => {
  const state = fixture()
  const coordinator = createCoordinator(state.context, state.client)
  for (const model of ["auto", "inherit", "test/chat"]) {
    const settings = await coordinator.set({ sessionID: "ses_parent", enabled: true, model })
    for (const agent of ["multitask", lead]) {
      expect(coordinatorInstruction(settings, agent).includes("Sonnet 5.6+")).toBe(model === "auto")
    }
  }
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
