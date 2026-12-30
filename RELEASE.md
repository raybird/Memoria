# Release Guide

Standard release workflow for Memoria. Releases are **tag-driven** — push a `v*` tag and GitHub Actions handles GitHub Release creation and npm publish.

## SOP

Two commands. Everything between them is executed, not retyped:

```bash
pnpm run release:prepare <patch|minor|major|X.Y.Z>
$EDITOR CHANGELOG.md      # move [Unreleased] under the new [X.Y.Z] - YYYY-MM-DD heading
pnpm run release:publish
```

`prepare` checks the tree is clean, on `main`, and synced with origin, then bumps the version.
`publish` runs every guard and gate test, commits, tags (annotated), pushes, **waits for the release
workflow to appear and finish**, and then inspects the *published* artifact. The steps live in
`scripts/release.sh` — deliberately as code rather than as a list to copy, because a printed list is
a second copy of the truth and this one drifted twice in a single day (see *Why this is a script*).

CHANGELOG editing stays manual on purpose: release notes carry your wording. `publish` refuses to run
without a matching `## [X.Y.Z] - …` section, since `release.yml` extracts it for the notes and a
missing section fails *after* the tag is public.

Guards `publish` enforces, each from something that actually went wrong:

| Guard | Prevents |
|---|---|
| only version-bump files dirty | a release commit swallowing uncommitted feature work |
| `docs/HANDOVER.md` §2 has a row for the version | the shipping log falling silently behind — it was three releases stale before a downstream noticed |
| `build` before `release:docs-check` | docs-check asserting a `dist/cli.mjs` that predates the bump |
| annotated tag, pushed **by ref** | `--follow-tags` silently skipping a lightweight tag |
| release run must appear within 2 min | a successful push, an advanced `main`, and no release at all |
| parity check against the **downloaded** artifact | a green workflow that shipped the wrong contents (issue-10) |
| npm checked **last**, by exact version (`@<version>`), polled up to 15 min | the registry lagging the publish: `latest` still names the previous release for a few minutes, and v1.30.0 failed here after a successful publish, skipping the checks queued behind it (issue-24). The limit was 5 min until v2.0.0, which the registry served about 7m45s after the publish (issue-49). A timeout still fails, naming the command to confirm later; the tag stays used |

After the tag lands, the `release.yml` workflow:

1. Verifies the tag matches `package.json` version.
2. Re-runs docs-check / check / build plus smoke, bootstrap, installer, service, and packed npm tests.
3. Packages the tarball once, on Linux, and runs the no-clone install test on it.
4. Extracts the matching `[X.Y.Z]` section from `CHANGELOG.md` as release notes, then uploads the tarball, its checksum, and `install.sh` to the GitHub Release.
5. Publishes `@raybird.chen/memoria` to npm with provenance.

Every job runs on Linux (issue-55). macOS has its own workflow, `macos.yml` (issue-56): it installs
the package built on Linux and the npm package when an install-related file changes, every Monday, or
by hand. Neither it nor CI blocks a release, so look at both before running `release:publish`:

```bash
gh run list --branch main --workflow ci.yml --commit "$(git rev-parse origin/main)"   # the newest commit on main: has to be a success
gh run list --branch main --workflow macos.yml -L 1                                   # the latest macOS result; may be an older commit
```

A macOS `failure` may only mean that GitHub had no runner to give. `gh run view <run id>` then shows
`The job was not acquired by Runner of type hosted` for `Install on macOS`; re-run it with
`gh run rerun <run id> --failed`. Without that line, treat it as a real failure. Start one with
`gh workflow run macos.yml` when the last result is older than the install changes you are about to
release. Until v3.2.0 the release workflow built one package per platform and waited for all four;
that release took 43 minutes because GitHub had no macOS runner to give it.

**npm authentication**: **trusted publishing (OIDC)** since v1.29.1 — there is no token. The
package's trusted publisher on npmjs.com is bound to this repository and `release.yml`, the publish
job carries `id-token: write`, and npm is upgraded to 12 in the step immediately before publish
(OIDC needs >= 11.5.1 and Node 22 ships 10.9.x). A publish is verifiable from the registry side: the
version's `_npmUser` reads `GitHub Actions <npm-oidc-no-reply@github.com>` and carries
`trustedPublisher.id = "github"`. Nothing in this path expires.

**`NODE_AUTH_TOKEN` must be absent, not empty.** `${{ secrets.NPM_TOKEN }}` expands to an empty
string once the secret is gone, and npm authenticates with that empty token rather than falling back
to OIDC — so leaving the env block behind turns a deleted secret into a failure that reads like a
misconfigured trusted publisher, sending the next person to debug the wrong side. `actions/setup-node`
with `registry-url` still places a placeholder `XXXXX-XXXXX-XXXXX-XXXXX` in the step environment;
that is its normal behaviour and not a leftover.

This migration was worth finishing. v1.29.0 failed at exactly this point: the token had been
invalidated with no notice, and npm reported it as `E404 Not Found` on the `PUT` — an error about
the package not existing, for a problem that was purely authentication. A credential that expires
silently and fails misleadingly is the thing trusted publishing removes.

**Optional hardening, still open**: npmjs.com → the package → Settings → Publishing access →
*Require two-factor authentication and disallow tokens*. That closes the token path at the registry
rather than merely not using it, and npm documents it as the recommended companion to trusted
publishing — OIDC publishes are unaffected. It needs an interactive npmjs.com login, which is why it
is not done yet.

## Release Types

- Patch (`x.y.Z`): bug fixes and small docs updates
- Minor (`x.Y.z`): backward-compatible features and workflow improvements
- Major (`X.y.z`): breaking CLI/data behavior changes

## Files Touched by `release:bump`

| File | Field |
|------|-------|
| `package.json` | `version` |
| `install.sh` | `VERSION="…"` |
| `skills/memoria-memory-sync/deployed/DEPLOYED_SKILL.md` | `version: "…"` |
| `docs/INSTALL.md` | `vX.Y.Z` in install commands |

`CHANGELOG.md` is **not** auto-edited — you must add the section by hand so release notes carry your wording.

## Pre-Release Guards

Release should stop immediately if any of these fail (they all run in CI as well):

- `pnpm run release:docs-check` — version alignment + CHANGELOG section + core doc sync
- `pnpm run release:package` — deployed skill packaging contract (`DEPLOYED_SKILL.md` version + required assets + no repo-only instructions)
- `bash scripts/test-bootstrap.sh` — bootstrap deployed skill checks
- `bash scripts/test-no-clone-install.sh` — no-clone deployed skill checks
- `bash scripts/test-installer-platform.sh` — every platform resolves to the same package URL; Node version floor
- `bash scripts/test-service-manager.sh` — mocked systemd user and LaunchAgent lifecycle
- `bash scripts/test-npm-install.sh` — packed npm layout and installed runtime checks
- `bash scripts/test-memory-browser.sh` and `bash scripts/test-ui-http.sh` — paged read-only memory contracts, local UI routes and access boundaries (CI `http-mcp` group)

For UI changes, also complete the isolated browser matrix in `docs/issues/issue-30/verification.md`: invalid URLs, stale sources, cross-type reconnection, keyboard/viewport/theme checks and explicit search fallback. npm/tar UI assets are embedded in the CLI bundle; use the existing installed-UI checks rather than a separate frontend deployment. Before publishing, replace README's unreleased-workspace notice with the actual released version and add the real version row to `docs/HANDOVER.md` §2 alongside the CHANGELOG entry.

## Release Artifacts

One tarball plus its `.sha256` sidecar, a standalone `install.sh`, and `@raybird.chen/memoria` on npm:

```
dist/release/memoria-vX.Y.Z.tar.gz
```

The same tarball serves every platform. SQLite comes from Node (issue-46) and the npm dependencies are
bundled into `cli.mjs`, so it holds no native code and no `node_modules`; `release:package` fails if
one gets in. Adding a native dependency would bring per-platform packages back.

**Contents are not listed here.** This document used to carry two hand-written inventories, and both
were wrong: they still described a tarball and an npm package from before `skills/memoria-vector`
joined them — the npm side in v1.23.1, the tarball in v1.26.0. A third copy of a file list is a third
thing to keep in sync, which is the disease `check-delivery-parity.mjs` was written to cure. Ask the
artifacts instead:

```bash
npm pack --dry-run          # what npm ships (authoritative: package.json "files")
tar -tf dist/release/memoria-vX.Y.Z.tar.gz   # what the tarball ships
```

The two are not identical by design — the tarball uses a `bin/` + `lib/` layout, while npm
ships `dist/cli.mjs` and the docs. What *is* guaranteed is that nothing npm
ships is missing from the tarball unless it is declared, with a reason, in `DELIVERED_ELSEWHERE`
inside `scripts/check-delivery-parity.mjs`. That check runs in `release:package`, which both
`ci.yml` and `release.yml` execute, and again against the **downloaded** artifact in
`release.sh publish`.

## Why this is a script

The flow used to be a list of commands to retype. On 2026-08-13 that cost two releases' worth of
debugging, both from the same cause — a printed instruction is a second copy of the truth, free to
disagree with the first:

- `bump-version.mjs` printed `git tag vX.Y.Z` (lightweight) followed by `git push --follow-tags`, a
  pair that **cannot** trigger a release: the flag pushes only annotated tags, so the tag is dropped
  in silence — the push succeeds, `main` advances, the workflow never fires, and nothing in the output
  says so. `RELEASE.md` had the correct `git tag -a` the whole time. The recipe a person follows is
  the one the tool just printed, not the one in a file they would have to open.
- This document's artifact inventories had been stale for three releases, as above.

A step that runs cannot disagree with a step that is documented, because there is only one of it.
Where a step genuinely cannot be executed (the CHANGELOG wording), it stays manual and `publish`
*verifies* it instead of describing it.

## Rollback

If the tag is wrong and not yet consumed:

```bash
git tag -d vX.Y.Z
git push --delete origin vX.Y.Z
# GitHub Release can be deleted via `gh release delete vX.Y.Z`
# npm publish cannot be undone after 72h — bump and re-release if needed
```

Do not force-push `main` unless explicitly approved.

## Manual Fallback (if CI is unavailable)

```bash
gh release create vX.Y.Z dist/release/memoria-vX.Y.Z.tar.gz dist/release/memoria-vX.Y.Z.tar.gz.sha256 install.sh --notes-file <(awk '...' CHANGELOG.md)
npm publish --provenance --access public
```
