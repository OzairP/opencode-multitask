import type { Plugin } from "@opencode/plugin"
import { Schema } from "effect"
import type { createCoordinator } from "./coordinator"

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
) {
  const settings = await coordinator.get(sessionID)
  if (!settings.enabled) return value
  const input = decode(value)
  const child = input.sessionID ? await context.session.get({ sessionID: input.sessionID }) : undefined
  if (child && child.parentID !== sessionID) throw new Error("The target session is not a child of this coordinator.")
  if (input.sessionID && !child) throw new Error("Worker session not found.")
  const agent = child?.agent ?? settings.agent
  // Native continuation preserves the current model without a switch, even mid-run.
  if (child) {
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
  return { ...input, agent, model: await coordinator.validate({ ...settings, agent, model }, sessionID, Boolean(selected)) }
}
