import { Plugin } from "@opencode/plugin/tui"
import type { SessionMessageInfo } from "@opencode/client"
import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { nativeTranscript } from "./native"
import { modelKey, rankedModels, recordPick, type ModelHistory } from "./model-picker"
import { defaults, maxLeads, Multitask, type Settings, type SettingsChange } from "./rpc"
import { activeWorker, rosterTargets, createWorkerActivity, loadWorkers, traceEntries, visibleWorkers, type Worker } from "./workers"

const panelName = "opencode-multitask.trace"
const spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

export default Plugin.define({
  id: "opencode-multitask",
  setup(context) {
    const rpc = context.client.rpc(Multitask)
    const activity = createWorkerActivity()
    const [settings, setSettings] = createStore<Record<string, Settings>>({})
    const [workers, setWorkers] = createStore<Record<string, Worker[]>>({})
    const [selected, setSelected] = createSignal("")
    const [frame, setFrame] = createSignal(0)
    const [now, setNow] = createSignal(Date.now())
    const [error, setError] = createSignal("")
    const currentID = () => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }
    const location = (id: string) => context.data.session.get(id)?.location ?? context.location ?? context.data.location.default()
    const notify = (message: string) => context.ui.toast.show({ title: "Swarm", message, duration: 3500 })
    const reportError = (error: unknown) => context.ui.toast.show({ title: "Swarm", message: errorText(error), variant: "error" })
    const choose = (id: string) => { setSelected(id); context.ui.panel.open(panelName) }
    const refreshes = new Map<string, Promise<void>>()
    const dirty = new Set<string>()
    const discovering = new Map<string, Set<string>>()
    let disposed = false

    function refresh(id: string) {
      dirty.add(id)
      const existing = refreshes.get(id)
      if (existing) return existing
      const request = (async () => {
        do {
          dirty.delete(id)
          const changed = new Set<string>()
          discovering.set(id, changed)
          try {
            const next = await rpc.get({ sessionID: id }, { location: location(id) })
            const list = next.enabled ? await loadWorkers(context.client, id, undefined, next.supervised) : []
            if (disposed) return
            // A worker may start before its first row has been published.
            for (const worker of list) {
              if (changed.has(worker.id)) dirty.add(id)
              if (worker.activeSince !== undefined) worker.activity = activity.get(worker.id, worker.activeSince)
            }
            setSettings(id, next)
            setWorkers(id, list)
            if (!next.enabled && currentID() === id && context.ui.panel.current()?.name === panelName) context.ui.panel.close()
            if (currentID() === id) setError("")
          } catch (error) {
            if (!dirty.has(id)) throw error
          } finally {
            discovering.delete(id)
          }
        } while (dirty.has(id) && !disposed)
      })().finally(() => refreshes.delete(id))
      refreshes.set(id, request)
      return request
    }
    const refreshCurrent = () => {
      const id = currentID()
      if (id) void refresh(id).catch((error) => { if (!disposed && currentID() === id) setError(errorText(error)) })
    }
    async function change(input: SettingsChange) {
      const next = await rpc.set(input, { location: location(input.sessionID) })
      setSettings(input.sessionID, next)
      await refresh(input.sessionID)
      return next
    }
    async function toggle() {
      const id = currentID()
      if (!id) return
      await refresh(id)
      const next = await change({ sessionID: id, enabled: !settings[id].enabled })
      notify(next.enabled ? "Swarm on. Send your task to the coordinator." : "Swarm off.")
    }
    async function setSubcoordinators(input = "") {
      const id = currentID()
      if (!id) return
      const value = input.trim()
      if (!/^\d+$/.test(value) || Number(value) > maxLeads) throw new Error(`Use /swarm-subcoordinators 0–${maxLeads}`)
      const next = await change({ sessionID: id, maxCoordinators: Number(value) })
      notify(next.maxCoordinators ? `Subcoordinator limit: ${next.maxCoordinators}` : "Subcoordinators off. Existing work continues.")
    }
    // A round trip to another session also invalidates a pending picker or RPC.
    const visit = createMemo(() => ({ id: currentID() }))
    let pending: ReturnType<typeof visit> | undefined
    async function switchSession(action: "supervise" | "supervisor", input = "") {
      const source = visit()
      const id = source.id
      if (!id || disposed || pending === source) return
      pending = source
      const active = () => !disposed && visit() === source && currentID() === id
      try {
        let target: string
        if (action === "supervisor") {
          target = (await rpc.supervisor({ sessionID: id }, { location: location(id) })).sessionID
          if (active() && !target) return notify("This session has no supervisor.")
        } else {
          const mode = input.trim() || await context.ui.dialog.select({
            title: "Supervise this session", current: "compact", options: [
              { title: "Compact", value: "compact", description: "Use recent excerpts and the latest checkpoint" },
              { title: "Fork", value: "fork", description: "Copy the conversation" },
              { title: "New", value: "new", description: "Start with an empty conversation" },
            ],
          })
          if (!mode || !active()) return
          if (mode !== "compact" && mode !== "fork" && mode !== "new") throw new Error("Use /supervise compact|fork|new")
          target = (await rpc.supervise({ sessionID: id, mode }, { location: location(id) })).sessionID
          if (!target) throw new Error("No supervisor session returned.")
        }
        if (active()) context.ui.router.navigate({ type: "session", sessionID: target })
      } catch (error) {
        if (active()) reportError(error)
      } finally {
        if (pending === source) pending = undefined
      }
    }
    async function pickCapacity() {
      const id = currentID()
      if (!id) return
      await refresh(id)
      const capacity = await context.ui.dialog.select({ title: "Concurrent workers across Swarm", current: settings[id].capacity,
        options: Array.from({ length: 32 }, (_, i) => ({ title: String(i + 1), value: i + 1 })) })
      if (capacity) await change({ sessionID: id, capacity })
    }
    async function pickAgent() {
      const id = currentID()
      if (!id) return
      await context.data.location.agent.sync(location(id))
      const agents = (context.data.location.agent.list(location(id)) ?? []).filter((agent) => agent.mode !== "primary" && !agent.hidden)
      const value = await context.ui.dialog.select({
        title: "Agent for new workers", current: settings[id]?.agent ?? defaults.agent,
        options: agents.map((agent) => ({ title: agent.name || agent.id, value: agent.id, description: agent.description })),
      })
      if (value) await change({ sessionID: id, agent: value })
    }
    async function pickModel() {
      const id = currentID()
      if (!id) return
      const [history, updateHistory] = context.storage.store<ModelHistory>("worker-model-picks", { initial: {} })
      const catalog = await context.client.model.list({ location: location(id), types: ["chat"] })
      const models = rankedModels(catalog.data, history)
      const options = [
        { title: "Agent chooses", value: "auto", description: "Choose a model and variant for each task" },
        { title: "Inherit parent", value: "inherit", description: "Use the coordinator model and variant" },
        ...models.map((model) => ({ title: model.name, value: modelKey(model), description: model.providerID })),
      ]
      const value = await context.ui.dialog.select({ title: "Model for new workers", current: (settings[id]?.model ?? defaults.model).split("#")[0], options })
      if (!value) return
      const model = models.find((model) => modelKey(model) === value)
      const selection = model?.variants.length ? await context.ui.dialog.select({ title: "Worker model variant", options: [
        { title: "Default", value: value },
        ...model.variants.map((variant) => ({ title: variant.id, value: `${value}#${variant.id}` })),
      ] }) : value
      if (!selection) return
      await change({ sessionID: id, model: selection })
      if (model) await updateHistory((draft) => recordPick(draft, value))
    }
    async function pickWorker() {
      const id = currentID()
      if (!id) return
      const value = await context.ui.dialog.select({ title: "View worker trace", current: selected(), options: (workers[id] ?? []).map((worker) => ({
        title: `${role(worker)} · ${worker.title}`, value: worker.id, description: `${worker.status} · ${worker.modelLabel}`,
      })) })
      if (value) choose(value)
    }
    async function resumeWorker() {
      const id = currentID()
      if (!id) return
      await refresh(id)
      const eligible = workers[id]?.filter(worker => worker.status === "failed" || worker.status === "cancelled") ?? []
      if (!eligible.length) return notify("No failed or interrupted workers.")
      const workerID = await context.ui.dialog.select({ title: "Resume in the same session", options: eligible.map(worker => ({
        title: worker.title, value: worker.id, description: `${worker.status} · ${worker.modelLabel}`,
      })) })
      if (!workerID) return
      await rpc.resume({ sessionID: id, workerID }, { location: location(id) })
      await refresh(id)
      notify("Recovery requested.")
    }
    async function stopWorker() {
      const id = currentID()
      if (!id) return
      await refresh(id)
      const active = (workers[id] ?? []).filter(activeWorker)
      if (!active.length) { notify("No active workers."); return }
      const workerID = await context.ui.dialog.select({ title: "Stop worker", options: active.map((worker) => ({
        title: `${role(worker)} · ${worker.title}`, value: worker.id, description: worker.status,
      })) })
      if (!workerID) return
      await rpc.stop({ sessionID: id, workerID }, { location: location(id) })
      await refresh(id)
      notify("Worker stop requested.")
    }

    createEffect(() => { currentID(); refreshCurrent() })
    const stop = context.data.listen(({ details: event }) => {
      activity.observe(event)
      const id = currentID()
      if (!id) return
      if (event.type === "server.connected" || event.type === "plugin.updated") { refreshCurrent(); return }
      if (event.type === "session.agent.selected" && event.data.sessionID === id) { refreshCurrent(); return }
      if (event.type === "session.tool.called" || event.type === "session.tool.success" || event.type === "session.tool.failed") {
        const index = workers[id]?.findIndex(worker => worker.id === event.data.sessionID) ?? -1
        if (index < 0) return
        const worker = workers[id][index]
        if (worker.activeSince !== undefined) setWorkers(id, index, "activity", activity.get(worker.id, worker.activeSince))
        return
      }
      if (!settings[id]?.enabled && !discovering.has(id)) return
      for (const target of rosterTargets(event)) {
        if (target === id || workers[id]?.some(worker => worker.id === target)) { refreshCurrent(); break }
        discovering.get(id)?.add(target)
      }
    })
    const stopSettings = rpc.events.on("changed", (event) => {
      setSettings(event.data.sessionID, event.data.settings)
      if (currentID() === event.data.sessionID) refreshCurrent()
    })
    const timer = setInterval(() => {
      const id = currentID()
      if (id && workers[id]?.some(activeWorker)) setFrame((value) => value + 1)
    }, 120)
    const rosterClock = setInterval(() => setNow(Date.now()), 5_000)

    context.keymap.layer(() => ({ mode: "global", enabled: () => Boolean(currentID()), commands: [
      { id: "multitask.supervise", title: "Supervise this session", group: "Swarm", palette: true,
        slash: { name: "supervise", arguments: true }, run: input => switchSession("supervise", input) },
      { id: "multitask.supervisor", title: "Return to supervisor", group: "Swarm", palette: true,
        slash: { name: "supervisor" }, run: () => switchSession("supervisor") },
      { id: "multitask.toggle", title: "Toggle Swarm mode", group: "Swarm", palette: true,
        slash: { name: "swarm" }, run: () => toggle().catch(reportError) },
      { id: "multitask.subcoordinators", title: "Set subcoordinator limit (0–3)", group: "Swarm", palette: true,
        slash: { name: "swarm-subcoordinators", arguments: true }, run: input => setSubcoordinators(input).catch(reportError) },
      { id: "multitask.trace", title: "View worker trace", group: "Swarm", palette: true,
        bind: "<leader>v", slash: { name: "swarm-trace" }, run: () => pickWorker().catch(reportError) },
      { id: "multitask.capacity", title: "Set active worker limit", group: "Swarm", palette: true,
        slash: { name: "swarm-limit" }, run: () => pickCapacity().catch(reportError) },
      { id: "multitask.agent", title: "Choose worker agent", group: "Swarm", palette: true,
        slash: { name: "swarm-agent" }, run: () => pickAgent().catch(reportError) },
      { id: "multitask.model", title: "Choose worker model", group: "Swarm", palette: true,
        slash: { name: "swarm-model" }, run: () => pickModel().catch(reportError) },
      { id: "multitask.resume", title: "Resume a failed or interrupted worker", group: "Swarm", palette: true,
        slash: { name: "swarm-resume" }, run: () => resumeWorker().catch(reportError) },
      { id: "multitask.stop", title: "Stop a worker", group: "Swarm", palette: true,
        slash: { name: "swarm-stop" }, run: () => stopWorker().catch(reportError) },
    ] }))
    const tray = context.ui.slot({ append: "session.composer.top", render: (props) => (
      <Show when={settings[props.sessionID]?.enabled}>
        <WorkerRows context={context} settings={settings[props.sessionID]} workers={visibleWorkers(workers[props.sessionID] ?? [], now(), context.ui.panel.current()?.name === panelName ? selected() : undefined)} frame={frame()}
          selected={context.ui.panel.current()?.name === panelName ? selected() : undefined} error={error()}
          choose={choose} agent={() => void pickAgent().catch(reportError)} model={() => void pickModel().catch(reportError)} />
      </Show>
    ) })
    const panel = context.ui.slot({ append: "session.panel", render: (props) => (
      <Show when={props.name === panelName && settings[props.sessionID]?.enabled}>
        <Show when={workers[props.sessionID]?.find((worker) => worker.id === selected())}>{(worker) => (
          <WorkerTrace context={context} panel={props} worker={worker()} />
        )}</Show>
      </Show>
    ) })
    return () => { disposed = true; clearInterval(timer); clearInterval(rosterClock); stop(); stopSettings(); tray(); panel() }
  },
})

function errorText(error: unknown) {
  return error && typeof error === "object" && "message" in error ? String(error.message) : String(error)
}

function role(worker: Worker) {
  return worker.supervised || worker.agent === "mt-subcoordinator" ? "Subcoordinator" : "Subagent"
}

function shortModel(label: string) {
  return label.slice(label.lastIndexOf("/") + 1).replace("#", " · ")
}

function trayModel(label: string, width: number) {
  const model = shortModel(label)
  if (!width || width >= 64) return model
  const id = model.split(" · ")[0]
  return id.replace(/^claude-/, "").replace(/-(astra|preview)$/, "").replace(/^gemini-([\d.]+)-pro$/, "gemini-$1")
}

const trayLimit = 8

export function WorkerRows(props: {
  context: Context; settings: Settings; workers: Worker[]; frame: number; selected?: string; error?: string
  choose: (id: string) => void; agent: () => void; model: () => void
}) {
  const theme = props.context.theme
  const customAgent = () => props.settings.agent !== defaults.agent
  const [width, setWidth] = createSignal(0)
  const customModel = () => props.settings.model !== defaults.model
  const overflow = createMemo(() => {
    if (props.workers.length <= trayLimit) return ""
    const parts = [`+${props.workers.length - trayLimit} more`]
    for (const status of ["failed", "waiting"]) {
      const count = props.workers.filter(worker => worker.status === status).length
      if (count) parts.push(`${count} ${status}`)
    }
    return parts.join(" · ")
  })
  const rows = createMemo(() => {
    // Walk away from the composer, then display children above their parents.
    const top = new Map(props.workers.map(worker => [worker.parentID, worker.id]))
    const stems: string[] = []
    return props.workers.map(worker => {
      const first = top.get(worker.parentID) === worker.id
      stems.length = worker.depth
      const branch = stems.join("") + (first ? "┌ " : "├ ")
      stems.push(first ? "  " : "│ ")
      return { worker, branch }
    }).reverse()
  })
  return <Show when={props.workers.length || props.error || customAgent() || customModel()}><box flexDirection="column" paddingLeft={1} paddingRight={1} onSizeChange={function () { setWidth(this.width) }}>
    <Show when={customAgent() || customModel()}>
      <box flexDirection="row" flexWrap="wrap">
        <text fg={theme.text.muted}>New workers: </text>
        <Show when={customAgent()}><text fg={theme.text.action.secondary.base} onMouseUp={props.agent}>{props.settings.agent} ▾ </text></Show>
        <Show when={customModel()}><text fg={theme.text.action.secondary.base} onMouseUp={props.model}>{props.settings.model === "inherit" ? "Inherit parent" : trayModel(props.settings.model, width())} ▾</text></Show>
      </box>
    </Show>
    <Show when={props.error}><text fg={theme.text.feedback.warning.base}>State unavailable · {props.error}</text></Show>
    <Show when={props.workers.length > 0}>
      <Show when={overflow()}><text fg={theme.text.muted} wrapMode="none" height={1}>↕ {overflow()}{width() >= 48 ? " · scroll" : ""}</text></Show>
      <scrollbox height={Math.min(trayLimit, props.workers.length)} flexShrink={0} scrollX={false} stickyScroll stickyStart="bottom" scrollbarOptions={{ visible: false }}>
        <For each={rows()}>{({worker, branch}) => {
          const status = () => worker.status === "running" || worker.status === "done" ? "" : ` ${worker.status}`
          const model = () => {
            if (width() && width() < 34) return ""
            const label = ` ${trayModel(worker.modelLabel, width())}`
            const limit = Math.floor((width() - 2) * (width() >= 64 ? 0.48 : 0.33))
            return width() ? Bun.sliceAnsi(label, 0, limit, { ellipsis: "…" }) : label
          }
          const label = createMemo(() => {
            // Reserve both gutters and the status glyph before fitting the title.
            const room = width() - 4 - Bun.stringWidth(branch + status() + model())
            const lead = role(worker) === "Subcoordinator"
            const prefix = !lead ? "" : !width() || room >= 36 ? "Subcoordinator · " : "Lead · "
            const available = Math.max(1, room - prefix.length)
            const title = width() ? Bun.sliceAnsi(worker.title, 0, available, { ellipsis: "…" }) : worker.title
            const activity = worker.status === "running" && worker.activity && width() >= 64 &&
              Bun.stringWidth(worker.title + " · " + worker.activity) <= available ? worker.activity : undefined
            return { prefix, title, activity }
          })
          return <box flexDirection="row" height={1} flexShrink={0}
          backgroundColor={props.selected === worker.id ? theme.background.action.secondary.selected : undefined} onMouseUp={() => props.choose(worker.id)}>
          <text fg={theme.text.muted} flexShrink={0}>{branch}</text>
          <text fg={worker.status === "failed" ? theme.text.feedback.error.base : worker.status === "done" ? theme.text.feedback.success.base : theme.text.feedback.info.base} flexShrink={0}>
            {worker.status === "running" ? spinner[props.frame % spinner.length] : worker.status === "done" ? "✓" : worker.status === "failed" ? "!" : worker.status === "cancelled" ? "×" : "·"}{" "}
          </text>
          <text fg={theme.text.base} wrapMode="none" flexGrow={1} minWidth={0}>
            <Show when={label().prefix}><b>{label().prefix}</b></Show>{label().title}
            <Show when={label().activity}><span style={{ fg: theme.text.muted }}> · {label().activity}</span></Show>
          </text>
          <Show when={status()}><text fg={theme.text.muted} wrapMode="none" flexShrink={0}>{status()}</text></Show>
          <Show when={model()}><text fg={theme.text.muted} wrapMode="none" flexShrink={0}>{model()}</text></Show>
        </box>}}</For>
      </scrollbox>
    </Show>
  </box></Show>
}

export function WorkerTrace(props: { context: Context; panel: PanelInput; worker: Worker }) {
  const theme = props.context.theme
  const native = nativeTranscript(props.context)
  props.context.keymap.layer(() => ({ enabled: () => props.panel.focused, commands: [
    { bind: "f", title: "Expand trace", run: props.panel.toggleFullscreen },
    { bind: "escape", title: "Close trace", run: props.panel.close },
  ] }))
  return <box height="100%" width="100%" flexDirection="column" paddingLeft={2} paddingRight={1} onMouseDown={props.panel.focus}>
    <box flexDirection="row" gap={1} justifyContent="space-between" flexShrink={0}>
      <text attributes={TextAttributes.BOLD} fg={theme.text.base}>{props.worker.agent}</text>
      <text fg={theme.text.muted} onMouseUp={props.panel.close}>esc close</text>
    </box>
    <text fg={theme.text.base} flexShrink={0}>{props.worker.title}</text>
    <text fg={theme.text.muted} flexShrink={0} marginBottom={1}>{props.worker.modelLabel} · {props.worker.status} · read-only{native ? " · native renderer" : ""}</text>
    <Show when={props.worker.id} keyed>{(id) => <PagedTrace {...props} id={id} native={native} />}</Show>
    <text fg={theme.text.faint} flexShrink={0} marginTop={1}>Read-only · talk to the coordinator on the left</text>
  </box>
}

function PagedTrace(props: { context: Context; panel: PanelInput; id: string; native: ReturnType<typeof nativeTranscript> }) {
  const [messages, setMessages] = createSignal<SessionMessageInfo[]>([])
  const [error, setError] = createSignal("")
  const [pages, setPages] = createSignal<(string | undefined)[]>([undefined])
  const [olderCursor, setOlderCursor] = createSignal<string>()
  const older = () => { const cursor = olderCursor(); if (cursor) setPages((pages) => [...pages, cursor]) }
  const newer = () => { if (pages().length > 1) setPages((pages) => pages.slice(0, -1)) }
  createEffect(() => {
    const id = props.id
    const cursor = pages().at(-1)
    const controller = new AbortController()
    let loading = false
    let dirty = false
    async function refresh() {
      dirty = true
      if (loading) return
      loading = true
      try {
        do {
          dirty = false
          const page = await props.context.client.message.list({ sessionID: id, limit: 40, ...(cursor ? { cursor } : { order: "desc" }) }, { signal: controller.signal })
          if (!controller.signal.aborted) { setMessages(page.data.toReversed()); setOlderCursor(page.cursor.next ?? undefined); setError("") }
        } while (dirty && !controller.signal.aborted)
      } catch (error) { if (!controller.signal.aborted) setError(errorText(error)) }
      finally { loading = false }
    }
    setMessages([])
    setOlderCursor(undefined)
    void refresh()
    const stop = props.context.data.listen(({ details }) => {
      if (details.type === "server.connected" || (!cursor && "sessionID" in details.data && details.data.sessionID === id)) void refresh()
    })
    onCleanup(() => { controller.abort(); stop() })
  })
  props.context.keymap.layer(() => ({ enabled: () => props.panel.focused, commands: [
    { bind: "[", title: "Older messages", run: older }, { bind: "]", title: "Newer messages", run: newer },
  ] }))
  return <>
    <Show when={olderCursor() || pages().length > 1}><box flexDirection="row" gap={2} flexShrink={0}>
      <Show when={olderCursor()}><text fg={props.context.theme.text.muted} onMouseUp={older}>[ older</text></Show>
      <Show when={pages().length > 1}><text fg={props.context.theme.text.muted} onMouseUp={newer}>] newer</text>
        <text fg={props.context.theme.text.muted} onMouseUp={() => setPages([undefined])}>Latest</text></Show>
    </box></Show>
    <Show when={error()}><text fg={props.context.theme.text.feedback.error.base}>{error()}</text></Show>
    <Show when={props.native} fallback={<PlainTrace {...props} messages={messages()} />}>{(render) => render()({
      sessionID: props.id, get messages() { return messages() }, get width() { return props.panel.width - 3 }, get focused() { return props.panel.focused },
    })}</Show>
  </>
}

function PlainTrace(props: { context: Context; panel: PanelInput; messages: SessionMessageInfo[] }) {
  const [scroll, setScroll] = createSignal<ScrollBoxRenderable>()
  props.context.keymap.layer(() => ({ enabled: () => props.panel.focused, commands: [
    { bind: "up,k", title: "Scroll trace up", run: () => { scroll()?.scrollBy(-1) } },
    { bind: "down,j", title: "Scroll trace down", run: () => { scroll()?.scrollBy(1) } },
    { bind: "pageup", title: "Previous trace page", run: () => { scroll()?.scrollBy(-1, "viewport") } },
    { bind: "pagedown", title: "Next trace page", run: () => { scroll()?.scrollBy(1, "viewport") } },
    { bind: "home", title: "Trace start", run: () => { scroll()?.scrollTo(0) } },
    { bind: "end", title: "Follow trace", run: () => { scroll()?.scrollTo(Infinity) } },
  ] }))
  return <>
    <scrollbox ref={setScroll} flexGrow={1} minHeight={0} scrollX={false} stickyScroll stickyStart="bottom" horizontalScrollbarOptions={{ visible: false }}>
      <For each={traceEntries(props.messages)}>{(entry) => <box flexDirection="column" marginBottom={1}>
        <text fg={props.context.theme.text.muted}>{entry.label}</text>
        <text fg={props.context.theme.text.base}>{entry.text}</text>
      </box>}</For>
    </scrollbox>
  </>
}
