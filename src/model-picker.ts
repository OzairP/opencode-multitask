import type { ModelInfo } from "@opencode/client"

export const modelKey = (model: ModelInfo) => `${model.providerID}/${model.id}`
export const workerModel = (model: ModelInfo) => model.enabled && model.capabilities.tools && (!model.type || model.type === "chat")

// Only assign task hints to recognized families. Other routes remain unranked.
const roles = [
  ["Bounded retrieval and extraction", ["gpt-luna", "gpt-mini", "gpt-nano", "claude-haiku", "gemini-flash", "gemini-flash-lite"]],
  ["Implementation and interpretation", ["gpt-sol", "claude-sonnet"]],
  ["Complex reasoning and synthesis", ["gpt-astra", "claude-opus"]],
] as const
const numeric = new Intl.Collator("en", { numeric: true })

export function modelExamples(models: ModelInfo[]) {
  const latest = new Map<string, { model: ModelInfo; version: string }>()
  for (const model of models) {
    if (!workerModel(model) || model.status === "deprecated") continue
    const leaf = model.id.split("/").at(-1)!
    if (/(^|[-_.])(cyber|healthcare|law|codex|embedding|low|medium|high|xhigh|max)([-_.]|$)/i.test(leaf)) continue
    const tag = leaf.match(/-\d+(?:[.-]\d+)*(?=-|$)/)?.[0] ?? ""
    const family = leaf.replace(tag, "")
    const version = tag.slice(1).replaceAll("-", ".")
    const current = latest.get(family)
    // Never merge variants from different providers into a fictitious route.
    if (current) {
      const preference = numeric.compare(version, current.version) ||
        model.variants.length - current.model.variants.length || model.time.released - current.model.time.released ||
        modelKey(current.model).localeCompare(modelKey(model))
      if (preference <= 0) continue
    }
    latest.set(family, { model, version })
  }
  const lines: string[] = []
  function add(role: string, families: readonly string[]) {
    const picks: string[] = []
    for (const family of families) {
      const model = latest.get(family)?.model
      if (!model) continue
      latest.delete(family)
      const variants = model.variants.map(v => v.id).join(", ")
      picks.push(variants ? `${modelKey(model)} (${variants})` : modelKey(model))
    }
    if (picks.length) lines.push(`${role}:`, ...picks)
  }
  for (const [role, families] of roles) add(role, families)
  add("Additional examples", [...latest.keys()].sort(numeric.compare).slice(0, 6))
  return lines.join("\n")
}

// Each pick adds one point; its contribution halves every seven days.
export type ModelHistory = Record<string, { score: number; updated: number }>
function score(history: ModelHistory, key: string, now: number) {
  const last = history[key]
  return last ? last.score * 0.5 ** (Math.max(0, now - last.updated) / (7 * 86_400_000)) : 0
}

export function recordPick(history: ModelHistory, key: string, now = Date.now()) {
  history[key] = { score: score(history, key, now) + 1, updated: now }
}

export function rankedModels(models: ModelInfo[], history: ModelHistory, now = Date.now()) {
  return models.filter((model) => workerModel(model) && model.status !== "deprecated").sort((a, b) =>
    score(history, modelKey(b), now) - score(history, modelKey(a), now) ||
    b.time.released - a.time.released || modelKey(a).localeCompare(modelKey(b)))
}
