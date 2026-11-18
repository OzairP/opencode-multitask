import type { SessionMessageInfo, SessionMessageAssistantTool } from "@opencode/client"
import type { Context } from "@opencode/plugin/tui/context"
import type { JSX } from "@opentui/solid"
import { visibleTrace, type Worker } from "./simulation"

// Experimental host extension supplied by the companion OpenCode build.
export type NativeTranscript = (input: {
  sessionID: string
  width: number
  focused?: boolean
  messages?: readonly SessionMessageInfo[]
  directory?: string
}) => JSX.Element

export function nativeTranscript(context: Context): NativeTranscript | undefined {
  return (context.ui as Context["ui"] & { experimental?: { sessionTranscript?: NativeTranscript } }).experimental?.sessionTranscript
}

export function nativeMessages(worker: Worker): SessionMessageInfo[] {
  const split = worker.model.indexOf("/")
  const model = split === -1
    ? { providerID: "simulation", id: worker.modelLabel }
    : { providerID: worker.model.slice(0, split), id: worker.model.slice(split + 1) }
  return visibleTrace(worker).map((entry, index): SessionMessageInfo => {
    const id = `msg_${worker.id}_${index}`
    const complete = worker.progress >= (index + 1) * 3
    const created = 1_700_000_000_000 + index * 1000
    const time = { created, ...(complete ? { completed: created + 500 } : {}) }
    if (entry.role === "coordinator") return { id, type: "user", time: { created }, text: entry.text }
    if (entry.role === "tool") {
      const input = entry.tool === "shell" ? { command: entry.input ?? "" }
        : entry.tool === "grep" ? { pattern: entry.input ?? "" }
        : { path: entry.input ?? "" }
      const part: SessionMessageAssistantTool = {
        type: "tool", id: `tool_${worker.id}_${index}`, name: entry.tool ?? "tool", time,
        state: complete
          ? { status: "completed", input, content: [{ type: "text", text: entry.text }] }
          : { status: "running", input, metadata: {} },
      }
      return { id, type: "assistant", agent: worker.agent, model, time, content: [part], ...(complete ? { finish: "tool-calls" } : {}) }
    }
    return {
      id, type: "assistant", agent: worker.agent, model, time,
      content: [{ type: "text", text: entry.text }],
      ...(complete && index === worker.trace.length - 1 ? { finish: "stop" } : {}),
    }
  })
}
