import type { Context } from "@opencode/plugin/tui/context"
import type { JSX } from "@opentui/solid"

export type NativeTranscript = (input: {
  sessionID: string
  width: number
  focused?: boolean
}) => JSX.Element

export function nativeTranscript(context: Context): NativeTranscript | undefined {
  return (context.ui as Context["ui"] & { experimental?: { sessionTranscript?: NativeTranscript } }).experimental?.sessionTranscript
}
