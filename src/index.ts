import { Plugin } from "@opencode/plugin"
import { createCoordinator } from "./coordinator"
import { Multitask } from "./rpc"
import { applySelection } from "./delegation"
import { Schema } from "effect"

export default Plugin.define({
  id: "opencode-multitask",
  async setup(context) {
    const coordinator = createCoordinator(context)
    const rpc = await context.rpc.register(Multitask, {
      get: ({ sessionID }) => coordinator.get(sessionID),
      set: async (input, call) => {
        try {
          const settings = await coordinator.set(input)
          await rpc.events.emit("changed", { sessionID: input.sessionID, settings })
          return settings
        } catch (error) { return call.error("rejected", error instanceof Error ? error.message : String(error), {}) }
      },
      stop: async ({ sessionID, workerID }, call) => {
        try { return await coordinator.stop(sessionID, workerID) }
        catch (error) { return call.error("rejected", error instanceof Error ? error.message : String(error), {}) }
      },
    })
    await context.tool.hook("execute.before", async (event) => {
      if (event.tool !== "subagent") return
      event.input = await applySelection(context, coordinator, event.sessionID, event.input)
    })
    await context.tool.transform((editor) => editor.add({
      name: "multitask_stop",
      description: "Stop a worker in the current conversation when the user requests it. Cancel its pending inputs and interrupt its subtree.",
      options: { codemode: false },
      input: Schema.toStandardSchemaV1(Schema.Struct({ workerID: Schema.String })),
      execute: async ({ workerID }, invocation) => {
        const result = await coordinator.stop(invocation.sessionID, workerID)
        return { content: `Stop requested for ${result.stopped.join(", ")}.`, metadata: result }
      },
    }))
    await context.session.hook("context", async (event) => {
      if (!(await coordinator.get(event.sessionID)).enabled) delete event.tools.multitask_stop
    })
  },
})
