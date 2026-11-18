import { Plugin } from "@opencode/plugin/tui"
import type { Context, PanelInput } from "@opencode/plugin/tui/context"
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { createEffect, createSignal, For, Show } from "solid-js"
import { activeWorkers, createDemo, reduceDemo, visibleTrace, type Action, type Demo, type Worker } from "./simulation"
import { nativeMessages, nativeTranscript } from "./native"

const panelName = "opencode-multitask.trace"
const spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

export default Plugin.define({
  id: "opencode-multitask",
  setup(context) {
    const sessionID = typeof context.options.sessionID === "string" ? context.options.sessionID : undefined
    const [state, update] = context.storage.memory("coordinator-preview", {
      initial: { sessions: {} as Record<string, Demo> },
    })
    const [selected, setSelected] = createSignal("")
    const [frame, setFrame] = createSignal(0)
    const currentID = () => {
      const route = context.ui.router.current()
      return route.type === "session" && (!sessionID || route.sessionID === sessionID) ? route.sessionID : undefined
    }
    const demo = (id: string) => state.sessions[id] ?? createDemo()
    const dispatch = (id: string, action: Action) => update((draft) => {
      draft.sessions[id] = reduceDemo(draft.sessions[id] ?? createDemo(), action)
    })
    const notify = (message: string) => context.ui.toast.show({ title: "Multitask preview", message, duration: 3500 })
    const choose = (id: string) => { setSelected(id); context.ui.panel.open(panelName) }
    const reportError = (error: unknown) => context.ui.toast.show({ title: "Multitask", message: String(error), variant: "error" })

    const toggle = () => {
      const id = currentID()
      if (!id) return
      const running = activeWorkers(demo(id))
      if (demo(id).enabled && running) {
        notify(`Can't leave multitask mode: ${running} worker${running === 1 ? " is" : "s are"} still running.`)
        return
      }
      dispatch(id, { type: "toggle" })
      if (!demo(id).enabled) context.ui.panel.close()
      notify(demo(id).enabled ? "Multitask on · simulating parallel delegation. Click a worker to view its trace." : "Multitask off · ordinary agent mode.")
    }

    async function pickAgent() {
      const id = currentID()
      if (!id) return
      const location = context.data.session.get(id)?.location ?? context.location
      await context.data.location.agent.sync(location)
      const agents = (context.data.location.agent.list(location) ?? []).filter((agent) => agent.mode !== "primary" && !agent.hidden)
      const value = await context.ui.dialog.select({
        title: "Worker agent · next simulated delegation", current: demo(id).agent,
        options: agents.map((agent) => ({ title: agent.name || agent.id, value: agent.id, description: agent.description })),
      })
      if (value) dispatch(id, { type: "agent", value })
    }

    async function pickModel() {
      const id = currentID()
      if (!id) return
      const location = context.data.session.get(id)?.location ?? context.location
      await context.data.location.model.sync(location)
      const models = (context.data.location.model.list(location) ?? []).filter((model) => model.enabled && (!model.type || model.type === "chat") && model.capabilities.tools)
      const options = [
        { title: "Inherit parent", value: "inherit", description: "Use the coordinator's model" },
        ...models.map((model) => ({ title: model.name, value: `${model.providerID}/${model.id}`, description: `${model.providerID} · ${model.id}` })),
      ]
      const value = await context.ui.dialog.select({ title: "Worker model · next simulated delegation", current: demo(id).model, options })
      if (value) dispatch(id, { type: "model", value, label: options.find((option) => option.value === value)!.title })
    }

    async function pickWorker() {
      const id = currentID()
      if (!id || !demo(id).enabled) return
      const value = await context.ui.dialog.select({
        title: "View subagent trace", current: selected(),
        options: demo(id).workers.map((worker) => ({
          title: `${worker.agent} · ${worker.title}`, value: worker.id,
          description: `${worker.status === "running" ? "Running" : "Done"} · ${worker.modelLabel}`,
        })),
      })
      if (value) choose(value)
    }

    const timer = setInterval(() => {
      const id = currentID()
      if (!id || !demo(id).enabled || !activeWorkers(demo(id))) return
      setFrame((value) => value + 1)
      if (frame() % 12 === 0) dispatch(id, { type: "tick" })
    }, 120)

    context.keymap.layer(() => ({
      mode: "global",
      enabled: () => Boolean(currentID()),
      commands: [
        { id: "multitask.toggle", title: "Toggle multitask mode", group: "Multitask", palette: true,
          slash: { name: "multitask", aliases: ["mt"] }, run: toggle },
        { id: "multitask.trace", title: "View subagent trace", group: "Multitask", palette: true,
          bind: "<leader>v", slash: { name: "mt-trace" }, run: () => pickWorker().catch(reportError) },
        { id: "multitask.agent", title: "Choose worker agent", group: "Multitask", palette: true,
          slash: { name: "mt-agent" }, run: () => pickAgent().catch(reportError) },
        { id: "multitask.model", title: "Choose worker model", group: "Multitask", palette: true,
          slash: { name: "mt-model" }, run: () => pickModel().catch(reportError) },
        { id: "multitask.demo", title: "Simulate a coordinator delegation", group: "Multitask", palette: true,
          slash: { name: "mt-demo", arguments: true }, run: (input) => {
            const id = currentID()
            if (!id) return
            if (!demo(id).enabled) { notify("Enter multitask mode with /multitask first."); return }
            dispatch(id, { type: "delegate", text: input?.trim() || "Review the next independent task" })
          } },
      ],
    }))

    const tray = context.ui.slot({ append: "session.composer.top", render: (props) => (
      <Show when={(!sessionID || props.sessionID === sessionID) && demo(props.sessionID).enabled}>
        <WorkerRows context={context} demo={demo(props.sessionID)} frame={frame()} selected={context.ui.panel.current()?.name === panelName ? selected() : undefined}
          choose={choose} agent={() => void pickAgent().catch(reportError)} model={() => void pickModel().catch(reportError)} />
      </Show>
    ) })
    const panel = context.ui.slot({ append: "session.panel", render: (props) => (
      <Show when={props.name === panelName && demo(props.sessionID).enabled}>
        <Show when={demo(props.sessionID).workers.find((worker) => worker.id === selected())}>{(worker) => (
          <WorkerTrace context={context} panel={props} worker={worker()} frame={frame()} />
        )}</Show>
      </Show>
    ) })
    return () => { clearInterval(timer); tray(); panel() }
  },
})

function glyph(worker: Worker, frame: number) {
  return worker.status === "running" ? spinner[frame % spinner.length] : "✓"
}

export function WorkerRows(props: {
  context: Context; demo: Demo; frame: number; selected?: string
  choose: (id: string) => void; agent: () => void; model: () => void
}) {
  const theme = props.context.theme
  return (
    <box flexDirection="column" paddingLeft={1} paddingRight={1} marginBottom={1}>
      <Show when={props.demo.replies.length > 0}>
        <scrollbox maxHeight={5} scrollX={false} stickyScroll stickyStart="bottom" verticalScrollbarOptions={{ visible: false }} horizontalScrollbarOptions={{ visible: false }}>
          <For each={props.demo.replies}>{(reply) => (
            <box flexDirection="column" marginBottom={1}>
              <text fg={theme.text.muted}>↳ {reply.agent} → coordinator · simulated final reply</text>
              <text fg={theme.text.base}>{reply.text}</text>
            </box>
          )}</For>
        </scrollbox>
      </Show>
      <box flexDirection="row" columnGap={1} rowGap={0} flexWrap="wrap">
        <text fg={theme.text.muted}>multitask · simulation</text>
        <text fg={theme.text.action.secondary.base} onMouseUp={props.agent}>{props.demo.agent} ▾</text>
        <text fg={theme.text.action.secondary.base} onMouseUp={props.model}>{props.demo.modelLabel} ▾</text>
      </box>
      <scrollbox height={Math.min(8, props.demo.workers.length)} flexShrink={0} scrollX={false} verticalScrollbarOptions={{ visible: false }} horizontalScrollbarOptions={{ visible: false }}>
        <For each={props.demo.workers}>{(worker) => (
          <box flexDirection="row" backgroundColor={props.selected === worker.id ? theme.background.action.secondary.selected : undefined}
            onMouseUp={() => props.choose(worker.id)}>
            <text fg={worker.status === "running" ? theme.text.feedback.info.base : theme.text.feedback.success.base} flexShrink={0}>{glyph(worker, props.frame)} </text>
            <text fg={theme.text.base} wrapMode="none" flexGrow={1} minWidth={0}>
              <span attributes={TextAttributes.BOLD}>{worker.agent}</span><span fg={theme.text.muted}> · </span>{worker.title}
            </text>
          </box>
        )}</For>
      </scrollbox>
    </box>
  )
}

export function WorkerTrace(props: { context: Context; panel: PanelInput; worker: Worker; frame: number }) {
  const theme = props.context.theme
  const native = nativeTranscript(props.context)
  const [scroll, setScroll] = createSignal<ScrollBoxRenderable>()
  createEffect(() => { props.worker.id; scroll()?.scrollTo(Infinity) })
  props.context.keymap.layer(() => ({
    enabled: () => props.panel.focused,
    commands: [
      ...(!native ? [
      { bind: "up,k", title: "Scroll trace up", run: () => { scroll()?.scrollBy(-1) } },
      { bind: "down,j", title: "Scroll trace down", run: () => { scroll()?.scrollBy(1) } },
      { bind: "pageup", title: "Previous trace page", run: () => { scroll()?.scrollBy(-1, "viewport") } },
      { bind: "pagedown", title: "Next trace page", run: () => { scroll()?.scrollBy(1, "viewport") } },
      { bind: "home", title: "Trace start", run: () => { scroll()?.scrollTo(0) } },
      { bind: "end", title: "Follow trace", run: () => { scroll()?.scrollTo(Infinity) } },
      ] : []),
      { bind: "f", title: "Expand trace", run: props.panel.toggleFullscreen },
      { bind: "escape", title: "Close trace", run: props.panel.close },
    ],
  }))
  return (
    <box height="100%" width="100%" flexDirection="column" paddingLeft={2} paddingRight={1} onMouseDown={props.panel.focus}>
      <box flexDirection="row" gap={1} justifyContent="space-between" flexShrink={0}>
        <text attributes={TextAttributes.BOLD} fg={theme.text.base}>{props.worker.agent}</text>
        <text fg={theme.text.muted} onMouseUp={props.panel.close}>esc close</text>
      </box>
      <text fg={theme.text.base} flexShrink={0}>{props.worker.title}</text>
      <text fg={theme.text.muted} flexShrink={0} marginBottom={1}>{props.worker.modelLabel} · read-only · simulation{native ? " · native renderer" : ""}</text>
      <Show when={native} fallback={
      <scrollbox ref={(value: ScrollBoxRenderable) => setScroll(value)} flexGrow={1} minHeight={0} scrollX={false}
        stickyScroll stickyStart="bottom" verticalScrollbarOptions={{ visible: true }} horizontalScrollbarOptions={{ visible: false }}>
        <For each={visibleTrace(props.worker)}>{(entry) => (
          <box flexDirection="column" marginBottom={1} gap={entry.role === "tool" ? 0 : 1}
            border={entry.role === "coordinator" ? ["left"] : false} borderColor={theme.border.base}
            paddingLeft={entry.role === "coordinator" ? 1 : 0}>
            <Show when={entry.role === "coordinator"}><text fg={theme.text.muted}>Coordinator</text></Show>
            <Show when={entry.role === "tool"}>
              <text fg={theme.text.feedback.info.base} attributes={TextAttributes.BOLD}>▸ {entry.tool} <span fg={theme.text.muted}>{entry.input}</span></text>
            </Show>
            <text fg={entry.role === "tool" ? theme.text.muted : theme.text.base}>{entry.text}</text>
          </box>
        )}</For>
        <Show when={props.worker.status === "running"}><text fg={theme.text.muted}>{glyph(props.worker, props.frame)} Working…</text></Show>
        <Show when={props.worker.status === "done"}><text fg={theme.text.feedback.success.base}>✓ Final response returned to coordinator</text></Show>
      </scrollbox>
      }>{(render) => render()({
        get sessionID() { return `ses_${props.worker.id}` },
        get width() { return props.panel.width - 3 },
        get focused() { return props.panel.focused },
        get messages() { return nativeMessages(props.worker) },
        directory: props.context.location?.directory,
      })}</Show>
      <text fg={theme.text.faint} flexShrink={0} marginTop={1}>Read-only · talk to the coordinator on the left</text>
    </box>
  )
}
