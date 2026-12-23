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
  const [workers, setWorkers] = createStore<Worker[]>([worker, { ...worker, id: "ses_second", title: "Check layout", status: "waiting" }])
  const screen = await testRender(() => <WorkerRows context={{ theme } as Context} settings={{ ...defaults, enabled: true }} workers={workers} frame={0}
    choose={() => {}} agent={() => {}} model={() => {}} />, { width, height: 12 })
  try {
    await screen.renderOnce()
    const frame = screen.captureCharFrame()
    expect(frame).toContain("Agent chooses")
    expect(frame.split("\n").filter((line) => line.includes("general ·"))).toHaveLength(2)
    expect(frame).toContain("waiting")
    expect(frame).not.toContain("simulation")
    setWorkers(0, "status", "done")
    await screen.renderOnce()
    expect(screen.captureCharFrame()).toContain("✓ general")
    expect(screen.captureCharFrame()).not.toContain("final reply")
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
    expect(commands.some((command) => command.slash?.name === "mt-demo")).toBe(false)
    await commands.find((command) => command.slash?.name === "multitask")!.run()
    expect(state.settings.enabled).toBe(true)
    expect(notices.at(-1)).toContain("Multitask on")
    const nested = commands.find(command => command.slash?.name === "mt-subcoordinators")!
    await nested.run("2")
    expect(state.settings.maxCoordinators).toBe(2)
    await nested.run("4")
    expect(state.settings.maxCoordinators).toBe(2)
    await nested.run("0")
    expect(state.settings.maxCoordinators).toBe(0)
    await nested.run()
    expect(state.settings.maxCoordinators).toBe(3)
    const reads = state.reads
    listeners[0]({ details: { type: "server.connected", data: {} } } as Parameters<typeof listeners[0]>[0])
    await Promise.resolve()
    expect(state.reads).toBeGreaterThan(reads)
    await commands.find((command) => command.slash?.name === "multitask")!.run()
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
    client: { message: { list: async ({ cursor, order, limit }: { cursor?: string; order: string; limit: number }) => {
      expect(order).toBe("desc"); expect(limit).toBe(40); cursors.push(cursor)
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
