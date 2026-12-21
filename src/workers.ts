import type { OpenCodeClient, OpenCodeEvent, SessionInfo, SessionMessageInfo } from "@opencode/client"

export type Worker = {
  id: string
  parentID: string
  agent: string
  title: string
  modelLabel: string
  status: "queued" | "running" | "waiting" | "done" | "failed" | "cancelled" | "idle"
  depth: number
  lastActivity: number
}

export async function loadWorkers(client: OpenCodeClient, sessionID: string): Promise<Worker[]> {
  async function children(parentID: string, depth = 0): Promise<{ session: SessionInfo; depth: number }[]> {
    const sessions: SessionInfo[] = []
    let cursor: string | undefined
    do {
      const page = await client.session.list({ parentID, limit: 100, cursor })
      sessions.push(...page.data)
      cursor = page.cursor.next ?? undefined
    } while (cursor)
    return (await Promise.all(sessions.map(async (session) => [
      { session, depth }, ...await children(session.id, depth + 1),
    ]))).flat()
  }
  const [sessions, active, jobs] = await Promise.all([
    children(sessionID), client.session.active(), client.experimental.job.list({ sessionID, descendants: true }),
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
    return {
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
  return workers.filter((worker) => activeWorker(worker) || worker.id === selected || now - worker.lastActivity < rosterTTL)
}

export function affectsWorkers(event: OpenCodeEvent, sessionID: string, workers: readonly Worker[]) {
  if (event.type === "server.connected" || event.type === "plugin.updated") return true
  const data = event.type === "form.created" ? event.data.form : event.data
  if (!data || typeof data !== "object") return false
  const ids = new Set([sessionID, ...workers.map((worker) => worker.id)])
  const relevant = ("sessionID" in data && typeof data.sessionID === "string" && ids.has(data.sessionID)) ||
    ("parentID" in data && typeof data.parentID === "string" && ids.has(data.parentID))
  return relevant && /^(session\.(created|deleted|renamed|execution\.|inbox\.|shell\.|tool\.(success|failed)|synthetic|model\.selected|agent\.selected)|permission\.|form\.)/.test(event.type)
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
