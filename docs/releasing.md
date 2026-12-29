# Build a macOS release

The release contains a compiled launcher, a patched native client, and bundled plugin files. End users need a compatible OpenCode installation.

## Build

Install development dependencies, then use the pinned Bun release:

```sh
bun install --frozen-lockfile
npm exec --yes --package="bun@$(jq -r .bun upstream.json)" -- bun run package
```

The build fetches the exact upstream commit from `upstream.json`. It applies `patches/native-transcript.patch` in an ignored cache directory.

The archive and SHA-256 checksum appear in `dist/`. The build does not depend on an adjacent OpenCode checkout.

The companion executable contains the terminal client. It omits web assets because it connects to the user's existing service.

For an Intel Mac artifact, use:

```sh
npm exec --yes --package="bun@$(jq -r .bun upstream.json)" -- bun run package --arch=x64
```

Verify each architecture on matching hardware before release.

## Update OpenCode

Every pull request runs typechecking, tests and a pinned service smoke test on Linux (`checks.yml`). The macOS `upstream.yml` workflow runs daily, on manual dispatch and on PRs affecting native builds, installation, the launcher or compatibility checks. It tests the minimum and latest services before checking the candidate patch, SDK, packaged plugin and native panel.

Passing releases share one `upgrade-opencode` branch and PR. The workflow updates the title and keeps the discussion and checklist intact. It skips identical trees and stops if the branch tip is a manual commit. Delete the automation branch after merging manual changes. Enable **Allow GitHub Actions to create and approve pull requests** under repository Actions settings for automatic PR creation. The workflow never approves or merges PRs.

Review [what OpenCode can replace](upstream.md) on each upgrade. Add evidence and deletion candidates to the log. Keep the minimum supported service independent of the native build pin.

After `bun run package`, run `bun script/verify-installed.ts` to install into a temporary home and exercise the plugin with the installed OpenCode binary. To test multiple versions, pass the extracted bundle directory followed by absolute OpenCode executable paths. Each check starts its own managed service and uses a loopback model fixture. It verifies the stop tool and frontier choices reach the provider, runs native delegation, checks the selected agent and coordinator-chosen model, and cancels a queued input. No provider credentials are needed.

Manual upgrade:

1. Update the version and commit in `upstream.json`.
2. Refresh the native transcript patch against that commit.
3. Update plugin dependencies to the matching release.
4. Run plugin tests and type checks.
5. Build and verify the installed archive.

The launcher upgrades older compatible services to the installed CLI version through OpenCode's managed-service API. It does not replace incompatible or newer services. Verify the transition with `bun script/verify-upgrade.ts /path/to/older/opencode /path/to/newer/opencode`.

## Third-party notices

The release includes OpenCode's MIT license and the license files found in installed build dependencies.

The compiled executables include the Bun runtime. Keep the upstream notices with the release archive.

`source.tar.gz` includes plugin and launcher sources, tests, build scripts, and the upstream patch. `upstream.json` identifies the corresponding OpenCode source.

The build is pinned and repeatable. The archive includes timestamps, so repeated builds are not guaranteed to produce identical bytes.

## Publish

Publish the archive and checksum together. A release upload requires separate approval.
