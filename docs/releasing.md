# Build a macOS release

The release contains a compiled launcher, a patched native client, and bundled plugin files. End users need a compatible OpenCode installation.

## Build

Install development dependencies, then use the pinned Bun release:

```sh
bun install --frozen-lockfile
npm exec --yes --package=bun@1.4.4 -- bun run package
```

The build fetches the exact upstream commit from `upstream.json`. It applies `patches/native-transcript.patch` in an ignored cache directory.

The archive and SHA-256 checksum appear in `dist/`. The build does not depend on an adjacent OpenCode checkout.

The companion executable contains the terminal client. It omits web assets because it connects to the user's existing service.

For an Intel Mac artifact, use:

```sh
npm exec --yes --package=bun@1.4.4 -- bun run package --arch=x64
```

Verify each architecture on matching hardware before release.

## Update OpenCode

1. Update the version and commit in `upstream.json`.
2. Refresh the native transcript patch against that commit.
3. Update plugin dependencies to the matching release.
4. Run plugin tests and type checks.
5. Build and verify the installed archive.

The launcher checks the service version before connection. It does not replace an incompatible running service.

## Third-party notices

The release includes OpenCode's MIT license and the license files found in installed build dependencies.

The compiled executables include the Bun runtime. Keep the upstream notices with the release archive.

`source.tar.gz` includes plugin and launcher sources, tests, build scripts, and the upstream patch. `upstream.json` identifies the corresponding OpenCode source.

The build is pinned and repeatable. The archive includes timestamps, so repeated builds are not guaranteed to produce identical bytes.

## Publish

Publish the archive and checksum together. A release upload requires separate approval.
