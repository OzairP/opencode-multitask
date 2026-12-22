import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

export const Settings = Schema.Struct({
  subcoordinators: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.Boolean,
  agent: Schema.String,
  model: Schema.String,
})
export type Settings = typeof Settings.Type

export const SettingsChange = Schema.Struct({
  subcoordinators: Schema.optionalKey(Schema.Boolean),
  sessionID: Schema.String,
  enabled: Schema.optionalKey(Schema.Boolean),
  agent: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
})
export type SettingsChange = typeof SettingsChange.Type

export const Multitask = Rpc.define({
  id: "opencode.multitask",
  methods: {
    get: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Settings),
    },
    set: {
      input: Schema.toStandardSchemaV1(SettingsChange),
      output: Schema.toStandardSchemaV1(Settings),
      errors: { rejected: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
    stop: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, workerID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ stopped: Schema.Array(Schema.String) })),
      errors: { rejected: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, settings: Settings })) },
  },
})

export const defaults: Settings = { enabled: false, agent: "general", model: "auto" }
