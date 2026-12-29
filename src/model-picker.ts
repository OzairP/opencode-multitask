import type { ModelInfo } from "@opencode/client"

export const modelKey = (model: ModelInfo) => `${model.providerID}/${model.id}`
export const workerModel = (model: ModelInfo) => model.enabled && model.capabilities.tools && (!model.type || model.type === "chat")

export function workerCatalog(models: ModelInfo[]) {
  const routes = models.filter(model => workerModel(model) && model.status !== "deprecated").map(model => {
    const variants = model.variants.map(v => v.id).sort().join(", ")
    return variants ? `${modelKey(model)} (${variants})` : modelKey(model)
  }).sort().join("\n")
  return routes.length <= 8192 ? routes : "Catalog too large to inline. Use the models tool to find exact routes and variants."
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
