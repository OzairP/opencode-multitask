import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

export const maxLeads = 3
const limit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxLeads }))
export const Settings = Schema.Struct({
  maxCoordinators: Schema.optionalKey(limit),
  enabled: Schema.Boolean,
  agent: Schema.String,
  model: Schema.String,
})
export type Settings = typeof Settings.Type

export const SettingsChange = Schema.Struct({
  maxCoordinators: Schema.optionalKey(limit),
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
    resume: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, workerID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Boolean),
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

export const defaults: Settings = { enabled: false, agent: "general", model: "auto", maxCoordinators: 0 }
