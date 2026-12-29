import type { Plugin } from "@opencode/plugin"
import { Schema } from "effect"
import { lead, type createCoordinator } from "./coordinator"

const Input = Schema.Struct({
  agent: Schema.String,
  description: Schema.String,
  prompt: Schema.String,
  model: Schema.optionalKey(Schema.String),
  sessionID: Schema.optionalKey(Schema.String),
})
const decode = Schema.decodeUnknownSync(Input)

export async function applySelection(
  context: Plugin.Context,
  coordinator: ReturnType<typeof createCoordinator>,
  sessionID: string,
  value: unknown,
  caller = "",
) {
  const settings = await coordinator.effective(sessionID, caller)
  if (caller !== lead && await coordinator.isWorker(sessionID)) throw new Error("Ordinary Swarm workers cannot delegate.")
  if (!settings.enabled) {
    if (caller === lead || (value && typeof value === "object" && "agent" in value && value.agent === lead))
      throw new Error("Subcoordination is disabled.")
    return value
  }
  const input = decode(value)
  if (input.agent === lead && !settings.maxCoordinators) throw new Error("Subcoordination is disabled.")
  if (input.agent === lead && (await context.session.get({ sessionID })).parentID) throw new Error("Only the root can create subcoordinators.")
  const child = input.sessionID ? await context.session.get({ sessionID: input.sessionID }) : undefined
  if (child && child.parentID !== sessionID) throw new Error("The target session is not a child of this coordinator.")
  if (input.sessionID && !child) throw new Error("Worker session not found.")
  const agent = child?.agent ?? settings.agent
  // Native continuation preserves the current model without a switch, even mid-run.
  if (child) {
    if (agent === lead && !settings.maxCoordinators) throw new Error("Subcoordination is disabled.")
    const { model: _, ...followup } = input
    return { ...followup, agent }
  }
  const requested = settings.model === "auto" ? input.model : undefined
  if (requested && !requested.includes("/")) throw new Error("Choose a model as providerID/modelID or omit it to inherit.")
  const inherit = settings.model === "inherit" || (settings.model === "auto" && !requested)
  const selected = inherit ? (await context.session.get({ sessionID })).model : undefined
  const model = selected
    ? `${selected.providerID}/${selected.id}${selected.variant === undefined ? "" : `#${selected.variant}`}`
    : inherit ? undefined : requested ?? settings.model
  if (!model) throw new Error("Select a coordinator model before you delegate a worker.")
  return { ...input, agent: input.agent === lead ? lead : agent, model: await coordinator.validate({ ...settings, agent, model }, sessionID, Boolean(selected)) }
}
