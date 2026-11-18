import { Plugin } from "@opencode/plugin"
import { createCoordinator } from "./coordinator"
import { Multitask } from "./rpc"
import { applySelection } from "./delegation"

export default Plugin.define({
  id: "opencode-multitask",
  async setup(context) {
    const coordinator = createCoordinator(context)
    const rpc = await context.rpc.register(Multitask, {
      get: ({ sessionID }) => coordinator.get(sessionID),
      set: async (input) => {
        const settings = await coordinator.set(input)
        await rpc.events.emit("changed", { sessionID: input.sessionID, settings })
        return settings
      },
    })
    await context.tool.hook("execute.before", async (event) => {
      if (event.tool !== "subagent") return
      event.input = await applySelection(context, coordinator, event.sessionID, event.input)
    })
  },
})
