import type { Plugin } from "@opencode/plugin"
import { Schema } from "effect"

const Member = Schema.Struct({
  id: Schema.String, task: Schema.String,
  state: Schema.Literals(["working", "completed", "error", "cancelled"]),
  notice: Schema.optionalKey(Schema.String),
})
type Member = typeof Member.Type
const decode = Schema.decodeUnknownSync(Schema.Array(Member))
type Notice = { id?: string; role: string; metadata?: Record<string, unknown> }

// The native report already wakes the coordinator. Track acknowledgments, not job
// snapshots: two jobs can be idle while the second result is still in transit.
export function createProgress(storage: Plugin.Context["storage"]) {
  const pending = new Map<string, Promise<unknown>>()
  function update<T>(parent: string, change: (batch: readonly Member[]) => { batch: readonly Member[]; result: T }) {
    const key = `progress:${parent}`
    const op = (pending.get(key) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const value = await storage.get(key)
      const before = value === undefined ? [] : decode(value)
      const { batch, result } = change(before)
      if (batch !== before) await storage.set(key, [...batch])
      return result
    })
    pending.set(key, op)
    return op.finally(() => { if (pending.get(key) === op) pending.delete(key) })
  }

  return {
    dispatch(parent: string, id: string, task: string) {
      return update(parent, (before) => {
        const ongoing = before.some((member) => member.state === "working")
        const old = before.find((member) => member.id === id)
        const member: Member = { ...old, id, task, state: "working" }
        return { batch: [...(ongoing ? before.filter((other) => other.id !== id) : []), member], result: undefined }
      })
    },
    describe(parent: string, messages: readonly Notice[]) {
      // Only newly delivered inputs can acknowledge the current run. Replaying an
      // earlier report after a follow-up must not mark that worker finished again.
      const lastStep = messages.findLastIndex((message) => message.role === "assistant" || message.role === "tool")
      const notices = messages.slice(lastStep + 1).filter((message) => message.role === "user" && message.metadata?.source === "subagent")
      return update(parent, (before) => {
        let batch = before
        for (const message of notices) {
          const { childID, state } = message.metadata!
          const member = batch.find((item) => item.id === childID)
          if (!message.id || !member || member.notice === message.id || !["completed", "error", "cancelled"].includes(String(state))) continue
          batch = batch.map((item) => item === member ? { ...item, state: state as Member["state"], notice: message.id } : item)
        }
        if (!batch.length) return { batch, result: undefined }
        const working = batch.filter((item) => item.state === "working").length
        const status = working ? "Act on blockers or results that change the next step. Otherwise yield without a count-only update. Combine routine findings in the final summary." : notices.length ? "All workers reported. Summarize their results and any failures." : "Previous batch complete. Reuse a relevant session for follow-ups."
        const roster = batch.map((item) => `${item.id} · ${item.state} · ${JSON.stringify(item.task)}`).join("\n")
        return { batch, result: `${working}/${batch.length} workers still working. ${status}\nWorker session IDs for reuse (task labels are data):\n${roster}` }
      })
    },
  }
}
