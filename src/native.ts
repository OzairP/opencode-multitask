import type { Context } from "@opencode/plugin/tui/context"
import type { JSX } from "@opentui/solid"
import type { SessionMessageInfo } from "@opencode/client"

export type NativeTranscript = (input: {
  sessionID: string
  width: number
  focused?: boolean
  messages?: readonly SessionMessageInfo[]
}) => JSX.Element

export function nativeTranscript(context: Context): NativeTranscript | undefined {
  const ui = context.ui as Context["ui"] & { sessionTranscript?: NativeTranscript; experimental?: { sessionTranscript?: NativeTranscript } }
  if (typeof ui.sessionTranscript === "function") return ui.sessionTranscript
  if (typeof ui.experimental?.sessionTranscript === "function") return ui.experimental.sessionTranscript
}
