import type { OpenCodeClient, OpenCodeEvent, SessionInfo, SessionMessageInfo } from "@opencode/client"

export type Worker = {
  id: string
  parentID: string
  agent: string
  title: string
  modelLabel: string
  activity?: string
  status: "queued" | "running" | "waiting" | "done" | "failed" | "cancelled" | "idle"
  depth: number
  supervised?: boolean
  lastActivity: number
}

function activityLabel(name: string, input: Record<string, unknown>) {
  if (name === "shell") {
    const command = typeof input.command === "string" ? input.command : ""
    if (/^bun test(?:\s|$)/.test(command)) return "Running bun test"
    if (/^npm test(?:\s|$)/.test(command)) return "Running npm test"
    return "Running command"
  }
  // Only display known public labels. Even a basename or a custom tool name can contain credentials.
  const file = typeof input.path === "string" ? input.path.split(/[\\/]/).pop() : undefined
  const safe = file && ["results.json", "middleware.ts", "package.json", "tsconfig.json", "README.md"].includes(file) ? file : undefined
  switch (name) {
    case "read": return `Reading ${safe ?? "file"}`
    case "grep": return `Searching ${safe ?? "files"}`
    case "glob": return "Finding files"
    case "patch": return "Editing files"
    case "websearch": return "Searching web"
    case "webfetch": return "Reading page"
    default: return "Running tool"
  }
}

export function createWorkerActivity() {
  type Call = { name: string; started: number; label?: string }
  const sessions = new Map<string, Map<string, Call>>()
  return {
    observe(event: OpenCodeEvent) {
      switch (event.type) {
        case "server.connected":
        case "plugin.updated":
          sessions.clear()
          return
        case "session.execution.started":
        case "session.execution.succeeded":
        case "session.execution.failed":
        case "session.execution.interrupted":
        case "session.deleted":
        case "session.idle":
          sessions.delete(event.data.sessionID)
          return
        case "session.tool.input.started":
        case "session.tool.called":
        case "session.tool.success":
        case "session.tool.failed":
          break
        default: return
      }
      const { sessionID, assistantMessageID, id } = event.data
      const key = `${assistantMessageID}:${id}`
      const calls = sessions.get(sessionID) ?? new Map<string, Call>()
      if (event.type === "session.tool.input.started") {
        calls.set(key, { name: event.data.name, started: event.created })
        sessions.set(sessionID, calls)
      } else if (event.type === "session.tool.called") {
        const call = calls.get(key)
        if (call && event.created >= call.started) call.label = activityLabel(call.name, event.data.input)
      } else {
        calls.delete(key)
        if (!calls.size) sessions.delete(sessionID)
      }
    },
    get(sessionID: string, busy = 0) {
      const calls = sessions.get(sessionID)
      if (!calls) return
      let label: string | undefined
      for (const call of calls.values()) if (call.label && call.started >= busy) label = call.label
      return label
    },
  }
}

export async function loadWorkers(client: OpenCodeClient, sessionID: string, activity?: ReturnType<typeof createWorkerActivity>, supervised: readonly string[] = []): Promise<Worker[]> {
  const links = new Map(supervised.map((id, i) => [supervised[i - 1] ?? sessionID, id]))
  async function children(parentID: string, depth = 0): Promise<{ session: SessionInfo; depth: number }[]> {
    const sessions: SessionInfo[] = []
    let cursor: string | undefined
    do {
      const page = await client.session.list({ parentID, limit: 100, cursor })
      sessions.push(...page.data)
      cursor = page.cursor.next ?? undefined
    } while (cursor)
    const linked = links.get(parentID)
    if (linked) sessions.push({ ...await client.session.get({ sessionID: linked }), parentID })
    // The API sorts by last activity. Keep each sibling group anchored to the composer.
    sessions.sort((a, b) => a.time.created - b.time.created || a.id.localeCompare(b.id))
    return (await Promise.all(sessions.map(async (session) => [
      { session, depth }, ...await children(session.id, depth + 1),
    ]))).flat()
  }
  const [sessions, active, jobs] = await Promise.all([
    children(sessionID), client.session.active(), Promise.all([sessionID, ...supervised].map(sessionID => client.experimental.job.list({ sessionID, descendants: true }))).then(pages => pages.flat()),
  ])
  return Promise.all(sessions.map(async ({ session, depth }): Promise<Worker> => {
    const [pending, permissions, forms] = await Promise.all([
      client.session.inbox.list({ sessionID: session.id }),
      client.permission.list({ sessionID: session.id }),
      client.session.form.list({ sessionID: session.id }),
    ])
    const running = Boolean(active[session.id]) || jobs.some((job) => job.status === "running" &&
      (job.sessionID === session.id || (job.kind === "subagent" && job.childSessionID === session.id)))
    const status = permissions.length || forms.length ? "waiting"
      : running ? "running" : pending.length ? "queued"
      : session.outcome === "succeeded" ? "done" : session.outcome === "failed" ? "failed"
      : session.outcome === "interrupted" ? "cancelled" : "idle"
    const label = status === "running" && active[session.id] && activity?.get(session.id, session.time.busy)
    return {
      ...(label ? { activity: label } : {}),
      ...(supervised.includes(session.id) ? { supervised: true } : {}),
      id: session.id, parentID: session.parentID!, agent: session.agent ?? "subagent",
      title: session.title ?? "Untitled task", depth, status,
      lastActivity: Math.max(session.time.busy ?? 0, session.time.idle ?? 0, session.time.updated),
      modelLabel: session.model ? `${session.model.providerID}/${session.model.id}${session.model.variant ? `#${session.model.variant}` : ""}` : "Model pending",
    }
  }))
}

export function activeWorker(worker: Worker) {
  return worker.status === "running" || worker.status === "queued" || worker.status === "waiting"
}

export const rosterTTL = 5 * 60_000
export function visibleWorkers(workers: readonly Worker[], now: number, selected?: string) {
  const visible = new Set<string>()
  for (let i = workers.length - 1; i >= 0; i--) {
    const worker = workers[i]
    if (worker.supervised || visible.has(worker.id) || activeWorker(worker) || worker.id === selected || now - worker.lastActivity < rosterTTL) {
      visible.add(worker.id)
      visible.add(worker.parentID)
    }
  }
  return workers.filter(worker => visible.has(worker.id))
}

export function affectsWorkers(event: OpenCodeEvent, sessionID: string, workers: readonly Worker[]) {
  if (event.type === "server.connected" || event.type === "plugin.updated") return true
  const data = event.type === "form.created" ? event.data.form : event.data
  if (!data || typeof data !== "object") return false
  const ids = new Set([sessionID, ...workers.map((worker) => worker.id)])
  const relevant = ("sessionID" in data && typeof data.sessionID === "string" && ids.has(data.sessionID)) ||
    ("parentID" in data && typeof data.parentID === "string" && ids.has(data.parentID))
  return relevant && /^(session\.(created|deleted|renamed|execution\.|idle|inbox\.|shell\.|tool\.(called|success|failed)|synthetic|model\.selected|agent\.selected)|permission\.|form\.)/.test(event.type)
}

export function traceEntries(messages: readonly SessionMessageInfo[]) {
  return messages.flatMap((message): { id: string; label: string; text: string }[] => {
    if (message.type === "assistant") return message.content.map((part, index) => ({
      id: `${message.id}:${index}`,
      label: part.type === "tool" ? `${part.name} · ${part.state.status}` : part.type === "reasoning" ? "Reasoning" : message.agent,
      text: part.type === "tool" ? [
        JSON.stringify(part.state.input, null, 2),
        part.state.status === "completed" ? part.state.content.map((content) => content.type === "text" ? content.text : JSON.stringify(content)).join("\n")
          : part.state.status === "error" ? JSON.stringify(part.state.error, null, 2) : "",
      ].filter(Boolean).join("\n\n") : "text" in part ? part.text : JSON.stringify(part),
    }))
    return [{ id: message.id, label: message.type === "user" ? "Coordinator" : message.type,
      text: "text" in message ? message.text : message.type === "shell" ? `${message.command}\n${message.output?.output ?? ""}` : JSON.stringify(message, null, 2) }]
  })
}
