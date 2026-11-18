export type TraceEntry = {
  role: "coordinator" | "assistant" | "tool"
  text: string
  tool?: string
  input?: string
}
export type Worker = {
  id: string
  agent: string
  title: string
  model: string
  modelLabel: string
  status: "running" | "done"
  progress: number
  trace: TraceEntry[]
}
export type Demo = {
  enabled: boolean
  agent: string
  model: string
  modelLabel: string
  workers: Worker[]
  replies: { workerID: string; agent: string; title: string; text: string }[]
  nextID: number
}
export type Action =
  | { type: "toggle" | "tick" }
  | { type: "agent"; value: string }
  | { type: "model"; value: string; label: string }
  | { type: "delegate"; text: string }

// Preview of the live-mode instruction. This prototype never installs it in a real session.
export const coordinatorInstruction = "Act as the coordinator. Maximize parallel delegation of independent work to subagents. Supply each worker with the context it needs. Keep user interaction in the parent conversation, relay follow-ups on the user's behalf, and synthesize workers' final replies. Respect dependencies and avoid concurrent edits to overlapping files."

export function createDemo(): Demo {
  return { enabled: false, agent: "general", model: "inherit", modelLabel: "Inherit parent", workers: [], replies: [], nextID: 1 }
}

function worker(id: string, title: string, state: Demo, index = 0): Worker {
  const path = ["src/tui.tsx", "src/simulation.ts", "test/render.test.tsx"][index % 3]
  const result = `Finished “${title}”. The simulated review is complete: worker rows stay above the composer, the trace is read-only, and all communication goes through the coordinator.`
  return {
    id, title, agent: state.agent, model: state.model, modelLabel: state.modelLabel,
    status: "running", progress: 1 + index * 2,
    trace: [
      { role: "coordinator", text: `${title}. Work independently and send your final findings back to me. I'll handle user questions and any follow-up instructions.` },
      { role: "assistant", text: "I'll inspect the relevant files first, then verify the behavior and return a concise result." },
      { role: "tool", tool: "read", input: path, text: "1: import { Plugin } from \"@opencode/plugin/tui\"\n2: // Worker rows are rendered above the coordinator composer.\n3: // The selected worker opens as a read-only conversation." },
      { role: "assistant", text: "The composer slot is the right place for worker status. The coordinator keeps the only input field; selecting a worker reveals its full transcript alongside it." },
      { role: "tool", tool: "grep", input: "pattern: session.composer.top | session.panel", text: "src/tui.tsx: composer slot → vertically stacked worker rows\nsrc/tui.tsx: session panel → selected worker trace" },
      { role: "tool", tool: "shell", input: "bun test", text: "5 pass\n0 fail\nChecks: mode exit guard, return messages, model selection, read-only trace.\n[Simulated command output]" },
      { role: "assistant", text: result },
    ],
  }
}

export function activeWorkers(state: Demo): number {
  return state.workers.filter((item) => item.status === "running").length
}

export function visibleTrace(item: Worker): TraceEntry[] {
  return item.trace.slice(0, Math.ceil(item.progress / 3)).map((entry, index) => {
    const fraction = Math.min(1, Math.max(0, (item.progress - index * 3) / 3))
    return { ...entry, text: entry.text.slice(0, Math.ceil(entry.text.length * fraction)) }
  })
}

export function reduceDemo(state: Demo, action: Action): Demo {
  if (action.type === "agent") return { ...state, agent: action.value }
  if (action.type === "model") return { ...state, model: action.value, modelLabel: action.label }
  if (action.type === "toggle") {
    if (state.enabled) return activeWorkers(state) ? state : { ...state, enabled: false }
    return {
      ...state, enabled: true, replies: [], nextID: state.nextID + 3,
      workers: ["Inspect the plugin APIs", "Review the interaction flow", "Verify the terminal layout"]
        .map((title, index) => worker(`demo-${state.nextID + index}`, title, state, index)),
    }
  }
  if (!state.enabled) return state
  if (action.type === "delegate") {
    const title = action.text.trim()
    return title ? {
      ...state, nextID: state.nextID + 1,
      workers: [...state.workers, worker(`demo-${state.nextID}`, title, state)],
    } : state
  }
  if (action.type === "tick") {
    if (!activeWorkers(state)) return state
    const workers = state.workers.map((item): Worker => {
      if (item.status === "done") return item
      const progress = Math.min(item.trace.length * 3, item.progress + 1)
      return { ...item, progress, status: progress === item.trace.length * 3 ? "done" : "running" }
    })
    const finished = workers.filter((item, index) => item.status === "done" && state.workers[index].status === "running")
    return {
      ...state, workers,
      replies: [...state.replies, ...finished.map((item) => ({
        workerID: item.id, agent: item.agent, title: item.title, text: item.trace.at(-1)!.text,
      }))],
    }
  }
  return state
}
