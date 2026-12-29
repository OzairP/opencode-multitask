import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { discover, headers } from "@opencode/client/service"
import { loadWorkers } from "../src/workers"
import { pluginConfiguration } from "../cli/install"

// Capture what actually reaches the provider, not just what the plugin tried to register.
const home = await mkdtemp(path.join(os.tmpdir(), "ocm-service-"))
const plugin = path.resolve(process.argv[2] ?? ".")
const binary = Bun.which(process.argv[3] ?? "opencode")
if (!binary) throw new Error("Missing OpenCode executable")
const env = {
  PATH: process.env.PATH, HOME: home, XDG_STATE_HOME: `${home}/state`, XDG_DATA_HOME: `${home}/data`,
  XDG_CONFIG_HOME: `${home}/config`, XDG_CACHE_HOME: `${home}/cache`, OPENCODE_DISABLE_AUTOUPDATE: "true",
}
const requests: string[][] = []
const delegated = new Set<string>()
let steering = false
let handoffSeen = false
let resultSeen = false
const provider = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(request) {
    const body = await request.json() as { model: string; tools?: { function: { name: string; description: string } }[] }
    const tools = body.tools?.map(tool => tool.function.name) ?? []
    requests.push(tools)
    if (tools.includes("swarm_message") && JSON.stringify(body).includes("Inspect handoff")) {
      handoffSeen ||= JSON.stringify(body).includes("Original objective")
      resultSeen ||= JSON.stringify(body).includes("Swarm result from")
    }
    const steer = steering && tools.includes("swarm_message") && JSON.stringify(body).includes("Inspect handoff")
    if (steer) steering = false
    const delegate = tools.includes("multitask_stop") && tools.includes("subagent") && !delegated.has(body.model)
    if (delegate) {
      assert(JSON.stringify(body).includes("go wide first"), "Both coordinator levels should receive research guidance")
      assert(JSON.stringify(body).includes("Sonnet 5.6+"), "Missing automatic model preferences")
      const tool = body.tools?.find(t => t.function.name === "subagent")
      assert(tool, "Missing subagent tool")
      assert(!tool.function.description.includes("Sonnet 5.6+"), "Routing preferences belong in the system prompt")
      assert(tool.function.description.includes("fixture/fixture"), "Missing unclassified route")
      assert(tool.function.description.includes("fixture/gpt-6.3-astra"), "Missing reasoning route")
      assert(tool.function.description.includes("fixture/gpt-6-luna"), "Missing retrieval route")
      assert(!JSON.stringify(tool).includes("NEVER set this"), "Native restriction conflicts with auto selection")
      delegated.add(body.model)
    }
    const root = body.model === "fixture"
    const delta = steer ? { role: "assistant", tool_calls: [{ index: 0, id: "call_steer", type: "function",
      function: { name: "swarm_message", arguments: JSON.stringify({ direction: "child", text: "Verify original work" }) },
    }] } : delegate ? { role: "assistant", tool_calls: Array.from({ length: root ? 1 : 3 }, (_, index) => ({
      index, id: `call_${body.model}_${index}`, type: "function",
      function: { name: "subagent", arguments: JSON.stringify({ agent: root ? "mt-subcoordinator" : "explore", model: root ? "fixture/gpt-6.3-astra" : "fixture/gpt-6-luna", description: `Fixture delegation ${index}`, prompt: "Reply done" }) },
    })) } : { role: "assistant", content: "done" }
    const chunk = { id: `chatcmpl-${requests.length}`, object: "chat.completion.chunk", created: 1, model: "fixture",
      choices: [{ index: 0, delta, finish_reason: delegate ? "tool_calls" : "stop" }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } })
  },
})
function service(action: string) {
  const result = Bun.spawnSync([binary!, "service", action], { cwd: home, env, timeout: 30000 })
  assert.equal(result.exitCode, 0, result.stderr.toString())
}
try {
  await Bun.write(`${env.XDG_CONFIG_HOME}/opencode/opencode.json`, pluginConfiguration(JSON.stringify({
    model: "fixture/fixture", update: "disable",
    providers: { fixture: { name: "Fixture", package: "aisdk:@ai-sdk/openai-compatible",
      settings: { apiKey: "fixture", baseURL: `${provider.url}v1` },
      models: Object.fromEntries(["fixture", "gpt-6.3-astra", "gpt-6-luna"].map(name => [name, { name, capabilities: { tools: true, input: ["text"], output: ["text"] }, limit: { context: 100000, output: 1000 } }])),
    } },
  }), plugin, new Set()))
  service("start")
  const endpoint = await discover({ file: `${env.XDG_STATE_HOME}/opencode/service.json` })
  assert(endpoint, "Isolated service not found")
  let client = OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) })
  const location = { directory: home }
  const { id: sessionID } = await client.session.create({ location, title: "Coordinator", model: { providerID: "fixture", id: "fixture" },
    permissions: [{ action: "subagent", resource: "*", effect: "allow" }] })
  const rpc = async (method: string, input = {}) => (await client.rpc.call({
    location, rpcID: "opencode.multitask", method, input: { sessionID, ...input },
  })).output
  async function ready() {
    const deadline = Date.now() + 20000
    for (;;) {
      try { await rpc("get"); return } catch (error) {
        if (Date.now() > deadline) throw error
        await Bun.sleep(100)
      }
    }
  }
  await ready()
  const agents = (await client.agent.list({ location })).data.filter(agent => !agent.hidden && agent.mode !== "subagent")
  assert.deepEqual(agents.slice(0, 3).map(agent => agent.name), ["Build", "Swarm", "Plan"])
  const fresh = await client.session.create({ location, agent: "multitask", title: "New session" })
  assert.equal((await rpc("get", { sessionID: fresh.id })).enabled, true)
  await client.session.switchAgent({ sessionID: fresh.id, agent: "plan" })
  assert.equal((await rpc("get", { sessionID: fresh.id })).enabled, false)
  await client.session.switchAgent({ sessionID, agent: "multitask" })
  assert.equal((await rpc("get")).enabled, true)
  assert.equal((await rpc("get")).maxCoordinators, 0)
  assert.equal((await rpc("set", { capacity: 1 })).capacity, 1)
  assert.equal((await rpc("set", { maxCoordinators: 2 })).maxCoordinators, 2)
  const child = await client.session.create({ parentID: sessionID, title: "Worker", agent: "general" })
  await client.session.prompt({ sessionID: child.id, text: "Pending input", resume: false })
  assert.equal((await loadWorkers(client, sessionID))[0]?.id, child.id)
  assert.deepEqual((await rpc("stop", { workerID: child.id })).stopped, [child.id])
  assert.equal((await client.session.inbox.list({ sessionID: child.id })).length, 0)
  assert.equal((await rpc("set", { capacity: 3 })).capacity, 3)
  await client.session.prompt({ sessionID, text: "Reply done" })
  const end = Date.now() + 15000
  for (;;) {
    const lead = (await client.session.list({ parentID: sessionID })).data.find(item => item.agent === "mt-subcoordinator")
    const messages = lead ? (await client.message.list({ sessionID: lead.id, type: "assistant" })).data : []
    const calls = messages.flatMap(message => message.type === "assistant" ? message.content.flatMap(part =>
      part.type === "tool" && part.name === "subagent" ? [part.state] : []) : [])
    if (lead && calls.length >= 3 && calls.every(call => call.status === "completed" || call.status === "error")) {
      assert.equal(calls.length, 3)
      const accepted = calls.map(call => {
        assert.equal(call.status, "completed", JSON.stringify(call))
        return call.metadata?.sessionID
      })
      const nested = (await client.session.list({ parentID: lead.id })).data
      assert.equal(new Set(accepted).size, 3)
      assert.deepEqual(nested.map(worker => worker.id).sort(), accepted.sort())
      assert.equal(lead.model?.id, "gpt-6.3-astra")
      const workers = await loadWorkers(client, sessionID)
      for (const worker of nested) {
        assert.equal(worker.agent, "general", "Coordinator selection must override explore")
        assert.equal(worker.model?.id, "gpt-6-luna")
        assert.equal(workers.find(row => row.id === worker.id)?.depth, 1)
      }
      console.log(`OpenCode ${(await client.server.info()).version}: RPC, tool registration, three parallel nested workers, discovery and cancellation passed`)
      break
    }
    assert(Date.now() + 100 < end, `Delegation failed; provider tools: ${JSON.stringify(requests)}`)
    await Bun.sleep(100)
  }
  if (Bun.semver.satisfies((await client.server.info()).version, ">=2.7.0")) {
    const source = await client.session.create({ location, agent: "multitask", title: "Supervised work", model: { providerID: "fixture", id: "fixture" },
      permissions: [{ action: "subagent", resource: "*", effect: "allow" }] })
    const waitIdle = async (id: string) => {
      const deadline = Date.now() + 12000
      while ((await client.session.active())[id] || (await client.session.inbox.list({ sessionID: id })).length) {
        assert(Date.now() < deadline, `Session ${id} did not settle`)
        await Bun.sleep(50)
      }
    }
    await client.session.prompt({ sessionID: source.id, text: "Original objective" })
    await waitIdle(source.id)
    const { sessionID: parent } = await rpc("supervise", { sessionID: source.id, mode: "compact" })
    assert.equal((await rpc("supervisor", { sessionID: source.id })).sessionID, parent)
    assert.equal((await rpc("supervise", { sessionID: source.id, mode: "new" })).sessionID, parent)
    const links = (await rpc("get", { sessionID: parent })).supervised
    assert.deepEqual(links, [source.id])
    assert.equal((await loadWorkers(client, parent, undefined, links))[0].parentID, parent)
    await client.session.prompt({ sessionID: source.id, text: "Finish work" })
    await waitIdle(source.id)
    assert.equal((await client.session.inbox.list({ sessionID: parent })).length, 1, "Result should wait for first supervisor prompt")
    assert.equal((await client.message.list({ sessionID: parent, type: "assistant" })).data.length, 0)
    service("stop")
    service("start")
    const restarted = await discover({ file: `${env.XDG_STATE_HOME}/opencode/service.json` })
    assert(restarted)
    client = OpenCode.make({ baseUrl: restarted.url, headers: headers(restarted) })
    await ready()
    assert.equal((await rpc("supervisor", { sessionID: source.id })).sessionID, parent)
    assert.equal((await client.session.inbox.list({ sessionID: parent })).length, 1)
    steering = true
    await client.session.prompt({ sessionID: parent, text: "Inspect handoff" })
    await waitIdle(parent)
    assert(handoffSeen && resultSeen, "Supervisor must receive both handoff and result")
    await waitIdle(source.id)
    await waitIdle(parent)
    assert(JSON.stringify((await client.message.list({ sessionID: source.id, type: "synthetic" })).data).includes("Verify original work"), "Steering must reach source")
    assert.equal((await client.message.list({ sessionID: parent, type: "synthetic" })).data.filter(m => m.type === "synthetic" && m.text.includes("Swarm result from")).length, 2)
    const { sessionID: fork } = await rpc("supervise", { sessionID: parent, mode: "fork" })
    assert.equal((await client.session.get({ sessionID: fork })).fork?.sessionID, parent)
    const { sessionID: empty } = await rpc("supervise", { sessionID: fork, mode: "new" })
    assert.deepEqual((await rpc("get", { sessionID: empty })).supervised, [fork, parent, source.id])
    assert.equal((await client.message.list({ sessionID: empty, type: "user" })).data.length, 0)
    const nested = await client.session.create({ parentID: source.id, agent: "general" })
    await client.session.prompt({ sessionID: nested.id, text: "Never run", resume: false })
    assert((await rpc("stop", { sessionID: empty, workerID: source.id })).stopped.includes(nested.id))
    assert.equal((await client.session.inbox.list({ sessionID: nested.id })).length, 0)
    await client.session.remove({ sessionID: empty })
    const until = Date.now() + 3000
    while (true) {
      try { if (!(await rpc("supervisor", { sessionID: fork })).sessionID) break } catch (error) { if (Date.now() > until) throw error }
      assert(Date.now() < until, "Deleted supervisor still linked")
      await Bun.sleep(50)
    }
    console.log("Supervision: compact, fork, new, steering, deferred delivery, subtree stop and deletion passed")
  }
} finally {
  provider.stop(true)
  if (await Bun.file(`${env.XDG_STATE_HOME}/opencode/service.json`).exists()) service("stop")
  await rm(home, { recursive: true, force: true })
}
