import { expect, test } from "bun:test"
import { compare } from "../script/eval-routing"

const base = { task: "survey", kind: "research", trial: 1, arm: "baseline", seconds: 60, tokens: 1000,
  workers: 1, failures: 0, corrections: 0, passed: false, required: ["docs", "code"],
  supported: ["docs", "docs", "extra"], sources: ["a", "a"], unresolved: 1 } as const
const runs: Parameters<typeof compare>[0] = (["baseline", "strategy", "catalog", "inherit"] as const).map(arm =>
  ({ ...base, arm, required: [...base.required], supported: [...base.supported], sources: [...base.sources] }))

test("repeated sources and extra facts cannot inflate required coverage", () => {
  const result = compare(runs.map(run => run.arm === "catalog" ? {...run, passed: true, seconds: 40, supported: ["docs", "code"]} : run))
  expect(result[0]).toMatchObject({coverage: 0.5, uniqueFindings: 2, uniqueSources: 1, duplicateSources: 1})
  expect(result[2]).toMatchObject({outcome: "gain", secondsDelta: -20, coverage: 1})
})

test("comparisons reject unpaired runs and inconsistent evidence", () => {
  expect(() => compare(runs.slice(1))).toThrow("Incomplete")
  expect(() => compare([...runs, runs[0]])).toThrow("Duplicate")
  expect(() => compare([{...runs[0], required: ["other"]}, ...runs.slice(1)])).toThrow("rubric")
  expect(() => compare([{...runs[0], seconds: -1}])).toThrow("Invalid")
})

test("engineering regressions remain visible even when faster", () => {
  const result = compare(runs.map(run => ({...run, kind: "engineering", passed: run.arm === "baseline", seconds: run.arm === "baseline" ? 60 : 20})))
  expect(result[1]).toMatchObject({outcome: "loss", secondsDelta: -40})
})
