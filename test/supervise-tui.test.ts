import { expect, mock, test } from "bun:test"
import type { Context, KeymapLayer } from "@opencode/plugin/tui/context"
import { createRoot, createSignal } from "solid-js"
import { defaults } from "../src/rpc"
import plugin from "../src/tui"

function setup() {
  const [sessionID, move] = createSignal("source")
  const layers: (() => KeymapLayer)[] = []
  const location = { directory: "/project" }
  const navigate = mock(() => {})
  const show = mock(() => {})
  const select = mock(async ({ current }: { current: string }): Promise<string | undefined> => current)
  const supervise = mock(async () => ({ sessionID: "created" }))
  const supervisor = mock(async () => ({ sessionID: "parent" }))
  const context = {
    client: { rpc: () => ({ supervise, supervisor, get: async () => defaults, events: { on: () => () => {} } }) },
    data: { session: { get: () => ({ location }) }, listen: () => () => {} },
    keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) },
    ui: {
      router: { current: () => ({ type: "session", sessionID: sessionID() }), navigate },
      dialog: { select }, toast: { show }, slot: () => () => {}, panel: { current: () => undefined },
    },
  } as unknown as Context
  const root = createRoot(dispose => ({ dispose, cleanup: plugin.setup(context) }))
  const command = (name: string) => layers[0]().commands!.find(c => c.slash?.name === name)!
  return { command, move, navigate, select, show, supervise, supervisor, location,
    async [Symbol.asyncDispose]() { await (await root.cleanup)?.(); root.dispose() },
  }
}

test("/supervise dispatches raw modes and defaults the picker to compact", async () => {
  await using ui = setup()
  const command = ui.command("supervise")
  expect(command.slash?.arguments).toBe(true)
  for (const input of [" compact ", "new", "fork", ""]) {
    await command.run(input)
    expect(ui.supervise).toHaveBeenLastCalledWith({ sessionID: "source", mode: input.trim() || "compact" }, { location: ui.location })
    expect(ui.navigate).toHaveBeenLastCalledWith({ type: "session", sessionID: "created" })
  }
  expect(ui.select).toHaveBeenCalledTimes(1)
  ui.select.mockResolvedValueOnce(undefined)
  await command.run()
  await command.run("new fork")
  expect(ui.supervise).toHaveBeenCalledTimes(4)
  expect(ui.navigate).toHaveBeenCalledTimes(4)
  expect(ui.show).toHaveBeenCalledWith(expect.objectContaining({ variant: "error" }))
})

test("/supervisor handles failures and missing links before returning to the supervisor", async () => {
  await using ui = setup()
  const command = ui.command("supervisor")
  ui.supervisor.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ sessionID: "" })
  await command.run()
  expect(ui.show).toHaveBeenCalledWith(expect.objectContaining({ message: "offline", variant: "error" }))
  await command.run()
  expect(ui.navigate).not.toHaveBeenCalled()
  await command.run()
  expect(ui.supervisor).toHaveBeenCalledWith({ sessionID: "source" }, { location: ui.location })
  expect(ui.navigate).toHaveBeenCalledWith({ type: "session", sessionID: "parent" })
})

test("navigation invalidates pending picks and RPCs, including a round trip", async () => {
  await using ui = setup()
  const command = ui.command("supervise")
  const picking = command.run()
  ui.move("other")
  await picking
  expect(ui.supervise).not.toHaveBeenCalled()
  const creating = command.run("fork")
  const duplicate = command.run("fork")
  ui.move("source")
  ui.move("other")
  await Promise.all([creating, duplicate])
  expect(ui.supervise).toHaveBeenCalledTimes(1)
  expect(ui.navigate).not.toHaveBeenCalled()
})
