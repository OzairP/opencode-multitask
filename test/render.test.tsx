import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { createStore, reconcile } from "solid-js/store"
import { RGBA } from "@opentui/core"
import type { Context, KeymapLayer, PanelInput } from "@opencode/plugin/tui/context"
import plugin, { WorkerRows, WorkerTrace } from "../src/tui"
import { createDemo, reduceDemo } from "../src/simulation"

const color = RGBA.fromHex("#bfbfbf")
const surface = RGBA.fromHex("#181818")
const colors = new Proxy({}, { get: () => ({ base: color, selected: surface }) })
const theme = {
  text: { base: color, muted: color, faint: color, action: colors, feedback: colors },
  background: { raised: { base: surface }, action: colors, feedback: colors },
  border: { base: color },
} as Context["theme"]

test("slash commands stay available from the composer and block mode exit during work", async () => {
  const layers: (() => KeymapLayer)[] = []
  const notices: string[] = []
  const context = {
    options: { sessionID: "test" },
    storage: { memory: (_key: string, options: { initial: object }) => [options.initial, (mutate: (value: object) => void) => mutate(options.initial)] },
    keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) },
    ui: {
      router: { current: () => ({ type: "session", sessionID: "test" }) },
      slot: () => () => {}, panel: { close() {} },
      toast: { show: ({ message }: { message: string }) => notices.push(message) },
    },
  } as unknown as Context
  const cleanup = await plugin.setup(context)
  try {
    expect(layers[0]().mode).toBe("global")
    const toggle = layers[0]().commands?.find((command) => command.slash?.name === "multitask")!
    await toggle.run()
    expect(notices.at(-1)).toContain("Multitask on")
    await toggle.run()
    expect(notices.at(-1)).toContain("Can't leave multitask mode: 3 workers")
  } finally { await cleanup?.() }
})

test("workers stack vertically with status, agent, and title; final replies stay on the coordinator side", async () => {
  const [demo, setDemo] = createStore(reduceDemo(createDemo(), { type: "toggle" }))
  const screen = await testRender(() => <WorkerRows context={{ theme } as Context} demo={demo} frame={0}
    choose={() => {}} agent={() => {}} model={() => {}} />, { width: 80, height: 18 })
  try {
    await screen.flush()
    const rows = screen.captureCharFrame().split("\n")
    const workers = rows.filter((line) => line.includes("general ·"))
    expect(workers).toHaveLength(3)
    expect(workers[0]).toContain("⠋ general · Inspect the plugin APIs")
    expect(workers[1]).toContain("Review the interaction flow")
    expect(workers[2]).toContain("Verify the terminal layout")
    expect(screen.captureCharFrame()).not.toContain("answer")
    const done = Array.from({ length: 100 }).reduce((state) => reduceDemo(state, { type: "tick" }), demo)
    setDemo(reconcile(done))
    await screen.flush()
    expect(screen.captureCharFrame()).toContain("✓ general")
    expect(screen.captureCharFrame()).toContain("simulated final reply")
  } finally { await screen.dispose() }
})

test("worker split shows the whole read-only trace with scrolling and no worker controls", async () => {
  const demo = Array.from({ length: 100 }).reduce(
    (state) => reduceDemo(state, { type: "tick" }), reduceDemo(createDemo(), { type: "toggle" }),
  )
  const layers: (() => KeymapLayer)[] = []
  const context = { theme, ui: {}, keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) } } as unknown as Context
  const panel = {
    name: "opencode-multitask.trace", sessionID: "test", width: 60, focused: true,
    presentation: "panel", focus() {}, close() {}, toggleFullscreen() {},
  } satisfies PanelInput
  const screen = await testRender(() => <WorkerTrace context={context} panel={panel} worker={demo.workers[0]} frame={0} />,
    { width: 60, height: 24 })
  try {
    await screen.flush()
    const commands = layers.flatMap((layer) => layer().commands ?? [])
    expect(commands.every((command) => !/steer|answer|retry|stop|queue/i.test(command.title ?? ""))).toBe(true)
    await commands.find((command) => command.bind === "home")!.run()
    await screen.flush()
    expect(screen.captureCharFrame()).toContain("Coordinator")
    expect(screen.captureCharFrame()).toContain("read-only · simulation")
    await commands.find((command) => command.bind === "end")!.run()
    await screen.flush()
    expect(screen.captureCharFrame()).toContain("Final response returned to coordinator")
    expect(screen.captureCharFrame()).toContain("bun test")
    screen.resize(38, 20)
    await screen.flush()
    expect(screen.captureCharFrame()).toContain("read-only")
    expect(screen.captureCharFrame()).toContain("esc close")
  } finally { await screen.dispose() }
}, 15000)
