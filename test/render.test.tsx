import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { createStore } from "solid-js/store"
import { RGBA } from "@opentui/core"
import type { Context, KeymapLayer, PanelInput } from "@opencode/plugin/tui/context"
import plugin, { WorkerRows, WorkerTrace } from "../src/tui"
import { defaults } from "../src/rpc"
import type { Worker } from "../src/workers"
import { createRoot } from "solid-js"
import type { SessionMessageInfo } from "@opencode/client"

const color = RGBA.fromHex("#bfbfbf")
const surface = RGBA.fromHex("#181818")
const colors = new Proxy({}, { get: () => ({ base: color, selected: surface }) })
const theme = {
  text: { base: color, muted: color, faint: color, action: colors, feedback: colors },
  background: { raised: { base: surface }, action: colors, feedback: colors }, border: { base: color },
} as Context["theme"]
const worker: Worker = { id: "ses_worker", parentID: "ses_parent", agent: "general", title: "Inspect plugin APIs", modelLabel: "test/chat", status: "running", depth: 0, lastActivity: 0 }

test.each([80, 38])("real workers stack above the composer at width %i", async (width) => {
  const [workers, setWorkers] = createStore<Worker[]>([{ ...worker, activity: "Reading index.ts" }, { ...worker, id: "ses_second", title: "Check layout", status: "waiting" }])
  const screen = await testRender(() => <WorkerRows context={{ theme } as Context} settings={{ ...defaults, enabled: true }} workers={workers} frame={0}
    choose={() => {}} agent={() => {}} model={() => {}} />, { width, height: 12 })
  try {
    await screen.renderOnce() // Measure the composer before rendering optional activity.
    await screen.renderOnce()
    const frame = screen.captureCharFrame()
    expect(frame).not.toContain("Agent chooses")
    expect(frame).not.toContain("general")
    expect(frame).toContain("Inspect plugin APIs")
    if (width === 80) expect(frame).toContain("Inspect plugin APIs · Reading index.ts")
    else expect(frame).not.toContain("Read")
    expect(frame.split("\n").find(line => line.includes("Inspect"))).toContain("chat")
    expect(frame).toContain("waiting")
    expect(frame).not.toContain("simulation")
    setWorkers(0, "status", "done")
    await screen.renderOnce()
    expect(screen.captureCharFrame()).toContain("✓ Inspect")
    expect(screen.captureCharFrame()).not.toContain("Reading")
    expect(screen.captureCharFrame()).not.toContain("final reply")
  } finally { await screen.dispose() }
})

test("tray stays hidden until work arrives, then distinguishes nested assignments and models", async () => {
  const [workers, setWorkers] = createStore<Worker[]>([])
  const screen = await testRender(() => <WorkerRows context={{ theme } as Context} settings={defaults} workers={workers} frame={0}
    choose={() => {}} agent={() => {}} model={() => {}} />, { width: 80, height: 8 })
  try {
    await screen.renderOnce()
    expect(screen.captureCharFrame().trim()).toBe("")
    setWorkers([
      { ...worker, agent: "mt-subcoordinator", title: "Investigating latency", modelLabel: "provider/claude-opus-5-6" },
      { ...worker, id: "ses_leaf", parentID: worker.id, depth: 1, title: "Profiling slow queries", modelLabel: "provider/claude-sonnet-5-6" },
      { ...worker, id: "ses_review", title: "Comparing baselines", modelLabel: "provider/gpt-6.3-astra#medium" },
    ])
    await screen.renderOnce()
    const frame = screen.captureCharFrame()
    expect(frame).not.toContain("Coordinator")
    expect(frame.split("\n").slice(0, 3).map(line => line.split(/  +/)[0])).toEqual([
      " ┌ ⠋ Comparing baselines", " │ ┌ ⠋ Profiling slow queries", " ├ ⠋ Subcoordinator · Investigating latency",
    ])
    expect(frame).toContain("claude-sonnet-5-6")
  } finally { await screen.dispose() }
})

test.each([38, 64, 80])("dense tray keeps one row per worker and surfaces offscreen failures at %i columns", async (width) => {
  const workers = Array.from({ length: 12 }, (_, index): Worker => ({
    ...worker, id: `ses_${index}`, modelLabel: "gateway/gemini-3.1-pro-preview#high",
    title: index === 0 ? "Investigate checkout latency" : `Task ${index} profile middleware`,
    agent: index === 0 ? "mt-subcoordinator" : "general", depth: index === 1 ? 1 : 0,
    parentID: index === 1 ? "ses_0" : worker.parentID,
    status: index === 1 ? "waiting" : index === 11 ? "failed" : "running", activity: "Searching middleware.ts",
  }))
  const screen = await testRender(() => <WorkerRows context={{ theme } as Context} settings={defaults} workers={workers} frame={0}
    choose={() => {}} agent={() => {}} model={() => {}} />, { width, height: 12 })
  try {
    await screen.renderOnce()
    await screen.renderOnce()
    const lines = screen.captureCharFrame().trimEnd().split("\n")
    expect(lines).toHaveLength(9)
    expect(lines[0]).toContain("+4 more")
    expect(lines[0]).toContain("1 failed")
    expect(lines[0]).toContain("1 waiting")
    expect(lines[7]).toMatch(/Task 1.*waiting/)
    expect(lines[8]).toContain("Investig")
    for (const line of lines) if (line.includes(" · Sear")) expect(line).toContain("Searching middleware.ts")
  } finally { await screen.dispose() }
})

test("native pane receives the real session ID and provides only read-only pane controls", async () => {
  const layers: (() => KeymapLayer)[] = []
  const context = { theme,
    data: { listen: () => () => {} }, client: { message: { list: async () => ({ data: [], cursor: {} }) } },
    ui: { experimental: { sessionTranscript: (input: { sessionID: string }) => <text>Native session {input.sessionID}</text> } },
    keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) },
  } as unknown as Context
  const panel = { name: "opencode-multitask.trace", sessionID: "ses_parent", width: 70, focused: true,
    presentation: "panel", focus() {}, close() {}, toggleFullscreen() {},
  } satisfies PanelInput
  const screen = await testRender(() => <WorkerTrace context={context} panel={panel} worker={worker} />, { width: 70, height: 18 })
  try {
    await screen.renderOnce()
    expect(screen.captureCharFrame()).toContain("Native session ses_worker")
    expect(screen.captureCharFrame()).toContain("read-only")
    expect(layers.flatMap((layer) => layer().commands ?? []).map((command) => command.bind)).toEqual(["f", "escape", "[", "]"])
  } finally { await screen.dispose() }
})

test("composer commands use persistent mode and reconcile after reconnect", async () => {
  const layers: (() => KeymapLayer)[] = []
  const listeners: Parameters<Context["data"]["listen"]>[0][] = []
  const notices: string[] = []
  const state = { settings: { ...defaults }, reads: 0 }
  const context = {
    options: {}, location: { directory: "/project" },
    client: {
      rpc: () => ({
        get: async () => { state.reads++; return state.settings },
        set: async (input: Partial<typeof defaults>) => { state.settings = { ...state.settings, ...input }; return state.settings },
        events: { on: () => () => {} },
      }),
      session: { list: async () => ({ data: [], cursor: {} }), active: async () => ({}) },
      experimental: { job: { list: async () => [] } },
    },
    data: { session: { get: () => undefined }, listen: (listener: Parameters<Context["data"]["listen"]>[0]) => { listeners.push(listener); return () => {} } },
    keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) },
    ui: {
      router: { current: () => ({ type: "session", sessionID: "ses_parent" }) },
      slot: () => () => {}, panel: { current: () => undefined, close() {} },
      toast: { show: ({ message }: { message: string }) => notices.push(message) },
    },
  } as unknown as Context
  const root = createRoot((dispose) => ({ dispose, cleanup: plugin.setup(context) }))
  try {
    const commands = layers[0]().commands!
    expect(layers[0]().mode).toBe("global")
    expect(commands.some((command) => command.slash?.name === "swarm-demo")).toBe(false)
    await commands.find((command) => command.slash?.name === "swarm")!.run()
    expect(state.settings.enabled).toBe(true)
    expect(notices.at(-1)).toContain("Swarm on")
    const nested = commands.find(command => command.slash?.name === "swarm-subcoordinators")!
    await nested.run("2")
    expect(state.settings.maxCoordinators).toBe(2)
    await nested.run("4")
    expect(state.settings.maxCoordinators).toBe(2)
    await nested.run("0")
    expect(state.settings.maxCoordinators).toBe(0)
    await nested.run()
    expect(state.settings.maxCoordinators).toBe(0)
    const reads = state.reads
    listeners[0]({ details: { type: "server.connected", data: {} } } as Parameters<typeof listeners[0]>[0])
    await Promise.resolve()
    expect(state.reads).toBeGreaterThan(reads)
    await commands.find((command) => command.slash?.name === "swarm")!.run()
    expect(state.settings.enabled).toBe(false)
  } finally { await (await root.cleanup)?.(); root.dispose() }
})

test("plain transcript opens the latest page, browses older history and refreshes on reconnect", async () => {
  const listeners: Parameters<Context["data"]["listen"]>[0][] = []
  const layers: (() => KeymapLayer)[] = []
  const first: SessionMessageInfo = { id: "msg_first", type: "user", time: { created: 1 }, text: "Coordinator request" }
  const second = { id: "msg_second", type: "assistant", time: { created: 2 }, agent: "general", model: { providerID: "test", id: "chat" }, content: [{ type: "text", text: "Actual worker output" }] } satisfies SessionMessageInfo
  const cursors: (string | undefined)[] = []
  const context = { theme, ui: {},
    keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) },
    data: { listen: (listener: Parameters<Context["data"]["listen"]>[0]) => { listeners.push(listener); return () => {} } },
    client: { message: { list: async ({ cursor, order, limit }: { cursor?: string; order?: string; limit: number }) => {
      expect(order).toBe(cursor ? undefined : "desc"); expect(limit).toBe(40); cursors.push(cursor)
      return cursor ? { data: [first], cursor: {} } : { data: [second], cursor: { next: "page2" } }
    } } },
  } as unknown as Context
  const panel = { name: "opencode-multitask.trace", sessionID: "ses_parent", width: 70, focused: true,
    presentation: "panel", focus() {}, close() {}, toggleFullscreen() {},
  } satisfies PanelInput
  const screen = await testRender(() => <WorkerTrace context={context} panel={panel} worker={worker} />, { width: 70, height: 18 })
  try {
    await screen.renderOnce()
    expect(cursors).toEqual([undefined])
    expect(screen.captureCharFrame()).toContain("Actual worker output")
    const commands = layers.flatMap((layer) => layer().commands ?? [])
    await commands.find((command) => command.bind === "[")!.run()
    await screen.renderOnce()
    expect(screen.captureCharFrame()).toContain("Coordinator request")
    expect(screen.captureCharFrame()).not.toContain("Actual worker output")
    await commands.find((command) => command.bind === "]")!.run()
    await screen.renderOnce()
    expect(layers.flatMap((layer) => layer().commands ?? []).every((command) => !/stop|steer|retry/.test(command.title ?? ""))).toBe(true)
    second.content[0].text = "Updated worker output"
    listeners.at(-1)!({ details: { type: "server.connected", data: {} } } as Parameters<typeof listeners[0]>[0])
    await Promise.resolve()
    await Promise.resolve()
    await screen.renderOnce()
    expect(screen.captureCharFrame()).toContain("Updated worker output")
  } finally { await screen.dispose() }
})
