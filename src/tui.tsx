import { Plugin } from "@opencode/plugin/tui"
import type { SessionMessageInfo } from "@opencode/client"
import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { nativeTranscript } from "./native"
import { defaults, Multitask, type Settings, type SettingsChange } from "./rpc"
import { activeWorker, loadWorkers, traceEntries, type Worker } from "./workers"

const panelName = "opencode-multitask.trace"
const spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

export default Plugin.define({
  id: "opencode-multitask",
  setup(context) {
    const rpc = context.client.rpc(Multitask)
    const [settings, setSettings] = createStore<Record<string, Settings>>({})
    const [workers, setWorkers] = createStore<Record<string, Worker[]>>({})
    const [selected, setSelected] = createSignal("")
    const [frame, setFrame] = createSignal(0)
    const [error, setError] = createSignal("")
    const currentID = () => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : undefined
    }
    const location = (id: string) => context.data.session.get(id)?.location ?? context.location ?? context.data.location.default()
    const notify = (message: string) => context.ui.toast.show({ title: "Multitask", message, duration: 3500 })
    const reportError = (error: unknown) => context.ui.toast.show({ title: "Multitask", message: errorText(error), variant: "error" })
    const choose = (id: string) => { setSelected(id); context.ui.panel.open(panelName) }
    const refreshes = new Map<string, Promise<void>>()
    const dirty = new Set<string>()
    let disposed = false

    function refresh(id: string) {
      dirty.add(id)
      const existing = refreshes.get(id)
      if (existing) return existing
      const request = (async () => {
        do {
          dirty.delete(id)
          const next = await rpc.get({ sessionID: id }, { location: location(id) })
          const list = next.enabled ? await loadWorkers(context.client, id) : []
          if (disposed) return
          setSettings(id, next)
          setWorkers(id, list)
          if (currentID() === id) setError("")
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
      if (!next.enabled && context.ui.panel.current()?.name === panelName) context.ui.panel.close()
      notify(next.enabled ? "Multitask on. Send your task to the coordinator." : "Multitask off.")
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
      await context.data.location.model.sync(location(id))
      const models = (context.data.location.model.list(location(id)) ?? []).filter((model) => model.enabled && (!model.type || model.type === "chat") && model.capabilities.tools)
      const options = [
        { title: "Inherit parent", value: "inherit", description: "Use the coordinator model and variant" },
        ...models.map((model) => ({ title: model.name, value: `${model.providerID}/${model.id}`, description: model.providerID })),
      ]
      const value = await context.ui.dialog.select({ title: "Model for new workers", current: settings[id]?.model ?? defaults.model, options })
      if (!value) return
      const model = models.find((model) => `${model.providerID}/${model.id}` === value)
      if (!model?.variants.length) { await change({ sessionID: id, model: value }); return }
      const variant = await context.ui.dialog.select({ title: "Worker model variant", options: [
        { title: "Default", value: value },
        ...model.variants.map((variant) => ({ title: variant.id, value: `${value}#${variant.id}` })),
      ] })
      if (variant) await change({ sessionID: id, model: variant })
    }
    async function pickWorker() {
      const id = currentID()
      if (!id) return
      const value = await context.ui.dialog.select({ title: "View worker trace", current: selected(), options: (workers[id] ?? []).map((worker) => ({
        title: `${worker.agent} · ${worker.title}`, value: worker.id, description: `${worker.status} · ${worker.modelLabel}`,
      })) })
      if (value) choose(value)
    }
    async function stopWorker() {
      const id = currentID()
      if (!id) return
      await refresh(id)
      const active = (workers[id] ?? []).filter(activeWorker)
      if (!active.length) { notify("No active workers."); return }
      const workerID = await context.ui.dialog.select({ title: "Stop worker", options: active.map((worker) => ({
        title: `${worker.agent} · ${worker.title}`, value: worker.id, description: worker.status,
      })) })
      if (!workerID) return
      await rpc.stop({ sessionID: id, workerID }, { location: location(id) })
      await refresh(id)
      notify("Worker stop requested.")
    }

    createEffect(() => { currentID(); refreshCurrent() })
    const stop = context.data.listen(({ details: event }) => {
      const id = currentID()
      if (!id) return
      if (event.type === "server.connected" || event.type === "plugin.updated") { refreshCurrent(); return }
      if (!settings[id]?.enabled) return
      const data = event.data
      const relevant = data && typeof data === "object" &&
        (("sessionID" in data && (data.sessionID === id || workers[id]?.some((worker) => worker.id === data.sessionID))) ||
          ("parentID" in data && (data.parentID === id || workers[id]?.some((worker) => worker.id === data.parentID))))
      if (relevant && /^(session\.(created|deleted|renamed|execution\.|inbox\.|shell\.|tool\.(success|failed)|synthetic|model\.selected|agent\.selected)|permission\.|form\.)/.test(event.type)) refreshCurrent()
    })
    const stopSettings = rpc.events.on("changed", (event) => {
      setSettings(event.data.sessionID, event.data.settings)
      if (currentID() === event.data.sessionID) refreshCurrent()
    })
    const timer = setInterval(() => {
      const id = currentID()
      if (id && workers[id]?.some(activeWorker)) setFrame((value) => value + 1)
    }, 120)

    context.keymap.layer(() => ({ mode: "global", enabled: () => Boolean(currentID()), commands: [
      { id: "multitask.toggle", title: "Toggle multitask mode", group: "Multitask", palette: true,
        slash: { name: "multitask", aliases: ["mt"] }, run: () => toggle().catch(reportError) },
      { id: "multitask.trace", title: "View worker trace", group: "Multitask", palette: true,
        bind: "<leader>v", slash: { name: "mt-trace" }, run: () => pickWorker().catch(reportError) },
      { id: "multitask.agent", title: "Choose worker agent", group: "Multitask", palette: true,
        slash: { name: "mt-agent" }, run: () => pickAgent().catch(reportError) },
      { id: "multitask.model", title: "Choose worker model", group: "Multitask", palette: true,
        slash: { name: "mt-model" }, run: () => pickModel().catch(reportError) },
      { id: "multitask.stop", title: "Stop a worker", group: "Multitask", palette: true,
        slash: { name: "mt-stop" }, run: () => stopWorker().catch(reportError) },
    ] }))
    const tray = context.ui.slot({ append: "session.composer.top", render: (props) => (
      <Show when={settings[props.sessionID]?.enabled}>
        <WorkerRows context={context} settings={settings[props.sessionID]} workers={workers[props.sessionID] ?? []} frame={frame()}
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
    return () => { disposed = true; clearInterval(timer); stop(); stopSettings(); tray(); panel() }
  },
})

function errorText(error: unknown) {
  return error && typeof error === "object" && "message" in error ? String(error.message) : String(error)
}

export function WorkerRows(props: {
  context: Context; settings: Settings; workers: Worker[]; frame: number; selected?: string; error?: string
  choose: (id: string) => void; agent: () => void; model: () => void
}) {
  const theme = props.context.theme
  return <box flexDirection="column" paddingLeft={1} paddingRight={1} marginBottom={1}>
    <box flexDirection="row" columnGap={1} flexWrap="wrap">
      <text fg={theme.text.muted}>multitask</text>
      <text fg={theme.text.action.secondary.base} onMouseUp={props.agent}>{props.settings.agent} ▾</text>
      <text fg={theme.text.action.secondary.base} onMouseUp={props.model}>{props.settings.model === "inherit" ? "Inherit parent" : props.settings.model} ▾</text>
    </box>
    <Show when={props.error}><text fg={theme.text.feedback.warning.base}>State unavailable · {props.error}</text></Show>
    <Show when={props.workers.length > 0}>
      <scrollbox height={Math.min(8, props.workers.length)} flexShrink={0} scrollX={false} scrollbarOptions={{ visible: false }}>
        <For each={props.workers}>{(worker) => <box flexDirection="row"
          backgroundColor={props.selected === worker.id ? theme.background.action.secondary.selected : undefined} onMouseUp={() => props.choose(worker.id)}>
          <text fg={worker.status === "failed" ? theme.text.feedback.error.base : worker.status === "done" ? theme.text.feedback.success.base : theme.text.feedback.info.base} flexShrink={0}>
            {worker.status === "running" ? spinner[props.frame % spinner.length] : worker.status === "done" ? "✓" : worker.status === "failed" ? "!" : worker.status === "cancelled" ? "×" : "·"}{" "}
          </text>
          <text fg={theme.text.base} wrapMode="none" flexGrow={1} minWidth={0}>
            {worker.depth ? "↳ " : ""}<span attributes={TextAttributes.BOLD}>{worker.agent}</span><span fg={theme.text.muted}> · </span>{worker.title}
          </text>
          <Show when={worker.status !== "running" && worker.status !== "done"}><text fg={theme.text.muted}> {worker.status}</text></Show>
        </box>}</For>
      </scrollbox>
    </Show>
  </box>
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
    <Show when={native} fallback={<PlainTrace {...props} />}>{(render) => render()({
      get sessionID() { return props.worker.id }, get width() { return props.panel.width - 3 }, get focused() { return props.panel.focused },
    })}</Show>
    <text fg={theme.text.faint} flexShrink={0} marginTop={1}>Read-only · talk to the coordinator on the left</text>
  </box>
}

function PlainTrace(props: { context: Context; panel: PanelInput; worker: Worker }) {
  const [scroll, setScroll] = createSignal<ScrollBoxRenderable>()
  const [messages, setMessages] = createSignal<SessionMessageInfo[]>([])
  const [error, setError] = createSignal("")
  createEffect(() => {
    const id = props.worker.id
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
          const all: SessionMessageInfo[] = []
          let cursor: string | undefined
          do {
            const page = await props.context.client.message.list({ sessionID: id, order: "asc", limit: 100, cursor }, { signal: controller.signal })
            all.push(...page.data)
            cursor = page.cursor.next
          } while (cursor)
          if (!controller.signal.aborted) { setMessages(all); setError("") }
        } while (dirty && !controller.signal.aborted)
      } catch (error) { if (!controller.signal.aborted) setError(errorText(error)) }
      finally { loading = false }
    }
    setMessages([])
    void refresh()
    const stop = props.context.data.listen(({ details }) => {
      if (details.type === "server.connected" || ("sessionID" in details.data && details.data.sessionID === id)) void refresh()
    })
    onCleanup(() => { controller.abort(); stop() })
  })
  props.context.keymap.layer(() => ({ enabled: () => props.panel.focused, commands: [
    { bind: "up,k", title: "Scroll trace up", run: () => { scroll()?.scrollBy(-1) } },
    { bind: "down,j", title: "Scroll trace down", run: () => { scroll()?.scrollBy(1) } },
    { bind: "pageup", title: "Previous trace page", run: () => { scroll()?.scrollBy(-1, "viewport") } },
    { bind: "pagedown", title: "Next trace page", run: () => { scroll()?.scrollBy(1, "viewport") } },
    { bind: "home", title: "Trace start", run: () => { scroll()?.scrollTo(0) } },
    { bind: "end", title: "Follow trace", run: () => { scroll()?.scrollTo(Infinity) } },
  ] }))
  return <>
    <Show when={error()}><text fg={props.context.theme.text.feedback.error.base}>{error()}</text></Show>
    <scrollbox ref={setScroll} flexGrow={1} minHeight={0} scrollX={false} stickyScroll stickyStart="bottom" horizontalScrollbarOptions={{ visible: false }}>
      <For each={traceEntries(messages())}>{(entry) => <box flexDirection="column" marginBottom={1}>
        <text fg={props.context.theme.text.muted}>{entry.label}</text>
        <text fg={props.context.theme.text.base}>{entry.text}</text>
      </box>}</For>
    </scrollbox>
  </>
}
