import { expect, test } from "bun:test"
import { compare } from "../script/eval-routing"

const measurements = { seconds: 60, tokens: 1000, workers: 1, failures: 0, corrections: 0, passed: false }
const runs = ["catalog", "strategy", "baseline", "inherit"].map(arm => ({ ...measurements, arm }))
const trial = { task: "fix", kind: "engineering", trial: 1, runs }
const evidence = { supported: ["docs", "docs", "extra"], sources: ["a", "a"], unresolved: 1 }
const survey = { ...trial, task: "survey", kind: "research", required: ["docs", "code"], runs: runs.map(run => ({ ...run, ...evidence })) }

test("randomized arm order still compares against baseline, including faster regressions", () => {
  const rows = compare([{ ...trial, runs: runs.map(run => run.arm === "baseline" ? { ...run, passed: true, seconds: 90 } : run) }])
  expect(rows.find(row => row.arm === "catalog")).toMatchObject({ outcome: "loss", secondsDelta: -30 })
})

test("only distinct required findings count; a verified gain retains its cost", () => {
  const rows = compare([{ ...survey, runs: survey.runs.map(run => run.arm === "catalog"
    ? { ...run, passed: true, tokens: 1200, supported: survey.required, unresolved: 0 } : run) }])
  expect(rows.find(row => row.arm === "baseline")).toMatchObject({ coverage: 0.5, uniqueFindings: 2, uniqueSources: 1, duplicateSources: 1 })
  expect(rows.find(row => row.arm === "catalog")).toMatchObject({ outcome: "gain", tokensDelta: 200, coverage: 1 })
})

test("reject incomplete, duplicate or unknown arms and repeated trials", () => {
  expect(() => compare([])).toThrow()
  expect(() => compare([trial, trial])).toThrow("Duplicate")
  for (const invalid of [runs.slice(1), [...runs.slice(1), runs[1]], [...runs.slice(1), { ...runs[0], arm: "other" }]])
    expect(() => compare([{ ...trial, runs: invalid }])).toThrow("arms")
})

test("reject invalid measurements, missing evidence and unsupported passes", () => {
  expect(() => compare([{ ...survey, required: [] }])).toThrow("rubric")
  for (const change of [{ required: ["other"] }, { seconds: -1 }, { tokens: 1.5 }, { sources: [""] }, { supported: undefined },
    { passed: true, unresolved: 0 }, { passed: true, supported: survey.required }, { passed: true, supported: survey.required, unresolved: 0, sources: [] }])
    expect(() => compare([{ ...survey, runs: [{ ...survey.runs[0], ...change }, ...survey.runs.slice(1)] }])).toThrow()
})
