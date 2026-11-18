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
  const parent = await context.session.get({ sessionID })
  const child = input.sessionID ? await context.session.get({ sessionID: input.sessionID }) : undefined
  if (child && child.parentID !== sessionID) throw new Error("The target session is not a child of this coordinator.")
  const agent = child?.agent ?? settings.agent
  const selected = child ? child.model : settings.model === "inherit" ? parent.model : undefined
  const model = selected
    ? `${selected.providerID}/${selected.id}${selected.variant === undefined ? "" : `#${selected.variant}`}`
    : child || settings.model === "inherit" ? undefined : settings.model
  if (!model) throw new Error("Select a coordinator model before you delegate a worker.")
  await coordinator.validate({ ...settings, agent, model }, sessionID)
  return { ...input, agent, model }
}
