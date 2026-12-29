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
const provider = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(request) {
    const body = await request.json() as { model: string; tools?: { function: { name: string; description: string } }[] }
    const tools = body.tools?.map(tool => tool.function.name) ?? []
    requests.push(tools)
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
    const delta = delegate ? { role: "assistant", tool_calls: [{ index: 0, id: "call_test", type: "function",
      function: { name: "subagent", arguments: JSON.stringify({ agent: body.model === "fixture" ? "mt-subcoordinator" : "explore", model: body.model === "fixture" ? "fixture/gpt-6.3-astra" : "fixture/gpt-6-luna", description: "Fixture delegation", prompt: "Reply done" }) },
    }] } : { role: "assistant", content: "done" }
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
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) })
  const location = { directory: home }
  const { id: sessionID } = await client.session.create({ location, title: "Coordinator", model: { providerID: "fixture", id: "fixture" },
    permissions: [{ action: "subagent", resource: "*", effect: "allow" }] })
  const rpc = async (method: string, input = {}) => (await client.rpc.call({
    location, rpcID: "opencode.multitask", method, input: { sessionID, ...input },
  })).output
  const deadline = Date.now() + 20000
  for (;;) {
    try { await rpc("get"); break } catch (error) {
      if (Date.now() > deadline) throw error
      await Bun.sleep(100)
    }
  }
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
  await client.session.prompt({ sessionID, text: "Reply done" })
  const end = Date.now() + 15000
  for (;;) {
    const lead = (await client.session.list({ parentID: sessionID })).data.find(item => item.agent === "mt-subcoordinator")
    const worker = lead && (await client.session.list({ parentID: lead.id })).data[0]
    if (worker) {
      assert.equal(worker.agent, "general", "Coordinator selection must override explore")
      assert.equal(worker.model?.id, "gpt-6-luna")
      assert.equal(lead.model?.id, "gpt-6.3-astra")
      assert.equal((await loadWorkers(client, sessionID)).find(row => row.id === worker.id)?.depth, 1)
      console.log(`OpenCode ${(await client.server.info()).version}: RPC, tool registration, nested delegation, worker discovery and cancellation passed`)
      break
    }
    assert(Date.now() + 100 < end, `Delegation failed; provider tools: ${JSON.stringify(requests)}`)
    await Bun.sleep(100)
  }
} finally {
  provider.stop(true)
  if (await Bun.file(`${env.XDG_STATE_HOME}/opencode/service.json`).exists()) service("stop")
  await rm(home, { recursive: true, force: true })
}
