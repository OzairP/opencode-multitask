import { expect, mock, test } from "bun:test"
import type { Context, KeymapLayer } from "@opencode/plugin/tui/context"
import { createRoot, createSignal } from "solid-js"
import { defaults } from "../src/rpc"
import plugin from "../src/tui"
import type { OpenCodeEvent } from "@opencode/client"

function setup(enabled = false, active = async () => ({ child: {} })) {
  let listener: (event: { details: OpenCodeEvent }) => void
  const get = mock(async () => ({ ...defaults, enabled }))
  const [sessionID, move] = createSignal("source")
  const layers: (() => KeymapLayer)[] = []
  const location = { directory: "/project" }
  const navigate = mock(() => {})
  const show = mock(() => {})
  const select = mock(async ({ current }: { current: string }): Promise<string | undefined> => current)
  const supervise = mock(async () => ({ sessionID: "created" }))
  const supervisor = mock(async () => ({ sessionID: "parent" }))
  const context = {
    client: {
      rpc: () => ({ supervise, supervisor, get, events: { on: () => () => {} } }),
      session: {
        list: async ({ parentID }: { parentID: string }) => ({ data: parentID === "source" ? [{ id: "child", parentID, time: { updated: 1, busy: 1 } }] : [], cursor: {} }),
        active, form: { list: async () => [] },
      },
      permission: { list: async () => [] }, experimental: { job: { list: async () => [] } },
    },
    data: { session: { get: () => ({ location }) }, listen: (fn: typeof listener) => { listener = fn; return () => {} } },
    keymap: { layer: (factory: () => KeymapLayer) => layers.push(factory) },
    ui: {
      router: { current: () => ({ type: "session", sessionID: sessionID() }), navigate },
      dialog: { select }, toast: { show }, slot: () => () => {}, panel: { current: () => undefined },
    },
  } as unknown as Context
  const root = createRoot(dispose => ({ dispose, cleanup: plugin.setup(context) }))
  const command = (name: string) => layers[0]().commands!.find(c => c.slash?.name === name)!
  return { command, move, navigate, select, show, supervise, supervisor, location,
    get, send: (details: OpenCodeEvent) => listener({ details }),
    async [Symbol.asyncDispose]() { await (await root.cleanup)?.(); root.dispose() },
  }
}

test("initial discovery replays child lifecycle events and retries dirty failures", async () => {
  for (const fail of [false, true]) {
    const first = Promise.withResolvers<{ child: {} }>()
    const active = mock(async () => ({ child: {} })).mockImplementationOnce(() => first.promise)
    await using ui = setup(true, active)
    await Bun.sleep(0)
    expect(active).toHaveBeenCalledTimes(1)
    ui.send({ type: "session.execution.started", data: { sessionID: fail ? "source" : "child" } } as OpenCodeEvent)
    if (fail) first.reject(new Error("disconnected"))
    else first.resolve({ child: {} })
    await Bun.sleep(0)
    expect(active).toHaveBeenCalledTimes(2)
  }
})

test("tool bursts cause no roster RPCs, reconnect still refreshes", async () => {
  await using ui = setup(true)
  await Bun.sleep(0)
  const count = ui.get.mock.calls.length
  expect(count).toBeGreaterThan(0)
  for (let i = 0; i < 50; i++) {
    for (const type of ["input.started", "called", "success"]) {
      ui.send({ id: `evt_${i}_${type}`, type: `session.tool.${type}`, created: i + 2, data: { sessionID: "child", assistantMessageID: "a", id: String(i), name: "read", input: {} } } as unknown as OpenCodeEvent)
    }
  }
  expect(ui.get.mock.calls).toHaveLength(count)
  ui.send({ type: "server.connected" } as OpenCodeEvent)
  expect(ui.get.mock.calls).toHaveLength(count + 1)
})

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
