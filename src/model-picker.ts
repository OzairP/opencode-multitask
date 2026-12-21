import type { ModelInfo } from "@opencode/client"

export const modelKey = (model: ModelInfo) => `${model.providerID}/${model.id}`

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
  return models.filter((model) => model.status !== "deprecated").sort((a, b) =>
    score(history, modelKey(b), now) - score(history, modelKey(a), now) ||
    b.time.released - a.time.released || modelKey(a).localeCompare(modelKey(b)))
}
