# Live multitask mode

## Approved behavior

- `/multitask` enables coordination for one conversation. Mode starts off.
- The coordinator uses OpenCode's native asynchronous subagent tool.
- The selected agent and model apply to new workers. Inherit parent includes its variant.
- Follow-ups retain the worker's existing agent and model.
- Worker rows show actual state above the composer. Completed workers remain available.
- Selecting a worker opens a live, read-only transcript.
- OpenCode delivers results to the coordinator. The plugin does not duplicate reports.
- `/mt-stop` and a coordinator tool interrupt workers through OpenCode.
- Mode and selections persist. Clients recover worker state after reconnect.
- Exit is blocked while workers have active or pending work.

## Architecture

The server plugin stores per-session settings and exposes a typed RPC contract. Native session instruction entries describe coordinator behavior.

A tool hook applies explicit selections to native subagent calls. OpenCode owns execution, reporting, permissions, and recovery.

The TUI reads native sessions, jobs, pending inputs, and events. Its timer only animates status. The custom host renders native transcripts. Stock clients use a plain live transcript.

## Constraints

Workers share the checkout. Coordinator instructions assign separate file ownership. Native permissions still apply.

Mode changes take effect at the next model step. The model decides which tasks can run independently.

The native transcript extension requires the custom launcher. All loaded transcript rows currently mount.

## Commit sequence

1. Record the prototype and native host baselines.
2. `feat(multitask): persist coordinator mode`
3. `feat(multitask): apply worker selections`
4. `feat(tui): show live multitask workers`
5. `feat(multitask): stop active workers`
6. `chore(multitask): install live integration`

The user approved full-auto implementation and local commits. Pushes and pull requests require separate approval.

## Checks

Test persistence, isolation, exit guards, selections, follow-ups, cancellation, reconnect, and read-only layout. Use small real model tasks for installed integration checks.

## Workflow improvements

- Capture the existing prototype as a baseline before live integration.
- Use Node 24 with Bun 1.4.4 for host checks that need Node module hooks.
- Verify that the type-check command reports deliberate type errors before trusting a new compiler package.
- Return declared RPC errors so users receive the actual rejection reason.
