# AGENTS.md

Shared guidance for coding agents operating in this repository. `CLAUDE.md` imports this file with `@AGENTS.md`; maintain common rules here and Claude-specific additions in `CLAUDE.md`.

Last verified: 2026-12-30 for the CI command list against `.github/workflows/ci.yml` and `macos.yml` (issue-56); local UI references last checked 2026-10-26 against the issue-30 implementation.

## Project Snapshot

- Stack: TypeScript CLI (Node.js).
- Package manager: `pnpm` (lockfile: `pnpm-lock.yaml`).
- Entry point: `cli` -> `src/cli.ts` via `tsx`.
- Core domains: session import, SQLite persistence, markdown sync, compiled wiki maintenance.
- SQLite: Node's built-in `node:sqlite`, reached only through `src/core/db/connection.ts` (issue-46). Runtime dependencies are `commander` and `zod`.
- Validation library: `zod`.

## Source of Truth for Commands

- `package.json` scripts
- `.github/workflows/ci.yml`
- `scripts/test-smoke.sh`

If local docs disagree with CI, follow CI.

## Environment Requirements

- Node.js `>=22.16`: the first release whose `node:sqlite` has FTS5 and the busy timeout (CI runs Node 22, and `min-node-smoke` runs 22.16.0).
- `pnpm` available on PATH.
- Optional but common: `MEMORIA_HOME` pointing at repo root.
- Optional explicit path overrides:
  - `MEMORIA_DB_PATH`
  - `MEMORIA_SESSIONS_PATH`
  - `MEMORIA_CONFIG_PATH`

## Setup Commands

- Install deps: `pnpm install`
- Run CLI in dev: `pnpm run memoria -- --help`
- Initialize memory dirs/db: `MEMORIA_HOME=$(pwd) ./cli init`

`dist/` is gitignored. The `./cli` wrapper prefers `dist/cli.mjs` when present and otherwise falls back to `tsx`; rebuild after source changes when using the bundle.

## Build, Lint, and Test Commands

There is an optional distribution build step and no dedicated ESLint/Prettier config.

- Type check (primary static check): `pnpm run check`
- Direct type check equivalent: `pnpm exec tsc --noEmit`
- Build distributable CLI artifact: `pnpm run build`
- Unit tests (`tests/**/*.test.ts`, Node's built-in `node:test` run through `tsx`): `pnpm run test:unit`
- Validate shell script syntax: `bash -n install.sh`
- Smoke/integration test: `bash scripts/test-smoke.sh`

## Single-Test Guidance (Important)

This repo currently has explicit runtime and wiki test scripts:

- `scripts/test-smoke.sh`
- `scripts/test-pure-functions.sh`
- `scripts/test-cli-memory.sh`
- `scripts/test-memory-attributes.sh`
- `scripts/test-brief-scope.sh`
- `scripts/test-migrations.sh`
- `scripts/test-prune.sh`
- `scripts/test-utility-ranking.sh`
- `scripts/test-bootstrap.sh`
- `scripts/test-setup-onboarding.sh`
- `scripts/test-adapter-runtime.sh`
- `scripts/test-claude-code-adapter.sh`
- `scripts/test-codex-adapter.sh`
- `scripts/test-antigravity-adapter.sh`
- `scripts/test-utility-shadow.sh`
- `scripts/test-no-clone-install.sh`
- `scripts/test-installer-platform.sh`
- `scripts/test-npm-install.sh`
- `scripts/test-service-manager.sh`
- `scripts/test-mcp-e2e.sh`
- `scripts/test-memory-browser.sh`: read-only browser Core scopes/markers/detail/legacy DB and 10000-record benchmark.
- `scripts/test-ui-http.sh`: local UI router, static assets, Host/Origin boundaries and legacy API compatibility.
- `scripts/test-http-api.sh`
- `scripts/test-vector-recall.sh`
- `scripts/test-wiki-ingest.sh`
- `scripts/test-wiki-build.sh`
- `scripts/test-wiki-query-fileback.sh`
- `scripts/test-wiki-lint.sh`
- `scripts/test-repo-git-exec.sh`
- `scripts/test-repo-registry.sh`
- `scripts/test-repo-sync.sh`
- `scripts/test-repo-events.sh`
- `scripts/test-repo-summary.sh`
- `scripts/test-repo-promotion.sh`
- `scripts/test-repo-edge.sh`
- `scripts/test-repo-noninvasive.sh`

- Run smoke test: `bash scripts/test-smoke.sh`
- Run schema migration regression test: `bash scripts/test-migrations.sh`
- Run prune deletion path test: `bash scripts/test-prune.sh`
- Run utility-weighted ranking test (UFL Phase 3): `bash scripts/test-utility-ranking.sh`
- Run bootstrap/self-install test: `bash scripts/test-bootstrap.sh`
- Run unified setup onboarding test: `bash scripts/test-setup-onboarding.sh`
- Run adapter native ESM runtime test: `bash scripts/test-adapter-runtime.sh`
- Run utility-shadow spike plumbing test: `bash scripts/test-utility-shadow.sh`
- Run no-clone install test: `bash scripts/test-no-clone-install.sh`
- Run installer platform routing test: `bash scripts/test-installer-platform.sh`
- Run packed npm install test: `bash scripts/test-npm-install.sh`
- Run macOS/Linux user service lifecycle test: `bash scripts/test-service-manager.sh`
- Run MCP/libSQL e2e test: `bash scripts/test-mcp-e2e.sh`
- Run HTTP API contract test: `bash scripts/test-http-api.sh`
- Run semantic vector recall contract test: `bash scripts/test-vector-recall.sh`
- Run wiki source ingest test: `bash scripts/test-wiki-ingest.sh`
- Run wiki build test: `bash scripts/test-wiki-build.sh`
- Run wiki query file-back test: `bash scripts/test-wiki-query-fileback.sh`
- Run wiki lint test: `bash scripts/test-wiki-lint.sh`
- Run git read-only exec layer test: `bash scripts/test-repo-git-exec.sh`
- Run repository registry test: `bash scripts/test-repo-registry.sh`
- Run incremental git scan test: `bash scripts/test-repo-sync.sh`
- Run git events / dry-run / rewrite test: `bash scripts/test-repo-events.sh`
- Run summary pipeline test: `bash scripts/test-repo-summary.sh`
- Run promotion + recall provenance + HTTP repos test: `bash scripts/test-repo-promotion.sh`
- Run shallow/worktree/prune edge test: `bash scripts/test-repo-edge.sh`
- Run non-invasive acceptance test: `bash scripts/test-repo-noninvasive.sh`
- Unit tests: write new pure-function and module tests as `tests/**/*.test.ts` with `node:test` and `node:assert/strict`; `pnpm run test:unit` finds them, so neither CI nor this list needs a new entry. Run one file with `node --import tsx --test tests/<name>.test.ts`. `tsconfig.json` includes `tests/`, so `pnpm run check` type-checks them. No Jest/Vitest — `node:test` is built into Node. Name files `*.test.ts`: any other name is skipped without a warning, and a run that finds no test file still exits 0.
- Keep cross-process, CLI-bundle, install and non-invasive contracts in `scripts/test-*.sh`; the existing scripts stay as they are.
- `node --test` expands the `tests/**` glob only on Node 21+; every supported runtime has it, and CI runs `test:unit` in the static job and in `min-node-smoke`.
- For focused verification, run one CLI flow manually:
  - `TMP=$(mktemp -d)`
  - `MEMORIA_HOME="$TMP" ./cli init`
  - `MEMORIA_HOME="$TMP" ./cli sync examples/session.sample.json`

## CI Parity Checklist

Mirror `.github/workflows/ci.yml`: run static checks first, then each E2E group in its listed order. CI runs the groups as independent jobs.

1. `pnpm install`
2. `pnpm run check`
3. `pnpm run build`
4. `node dist/cli.mjs --help`
5. `pnpm run test:unit`
6. `bash -n install.sh`
7. `pnpm run release:docs-check`

Run each script below with `bash scripts/<name>.sh`:

| CI group | Scripts in execution order |
| --- | --- |
| core | `test-pure-functions`, `test-smoke`, `test-cli-memory`, `test-migrations` |
| core-setup | `test-memory-attributes`, `test-brief-scope`, `test-prune`, `test-utility-ranking`, `test-bootstrap`, `test-setup-onboarding` |
| adapters | `test-adapter-runtime`, `test-claude-code-adapter`, `test-codex-adapter`, `test-antigravity-adapter`, `test-utility-shadow` |
| wiki | `test-wiki-ingest`, `test-wiki-build`, `test-wiki-query-fileback`, `test-wiki-lint` |
| http-mcp | `test-memory-browser`, `test-ui-http`, `test-http-api`, `test-mcp-e2e`, `test-vector-recall` |
| repo | `test-repo-git-exec`, `test-repo-registry`, `test-repo-sync`, `test-repo-events`, `test-repo-summary`, `test-repo-promotion`, `test-repo-edge`, `test-repo-noninvasive` |

Additional CI jobs:

- npm-install: `test-installer-platform`, `test-service-manager`, `test-npm-install` in that order, after install/build.
- min-node-smoke: install/check the built entrypoint, then run `test:unit` and `test-smoke` under Node 22.16.0 (the minimum supported runtime).
- release: build, `pnpm run release:package`, then `bash scripts/test-no-clone-install.sh`.

`ci.yml` runs on Linux only. `.github/workflows/macos.yml` runs the three `npm-install` scripts and
`test-no-clone-install` (against a package built on Linux) on one macOS runner: when a file in its
`paths` list changes, every Monday, or by hand with `gh workflow run macos.yml`. Add a file to that
list when its behavior differs on macOS. A failed run there may only mean that GitHub had no macOS runner
within 15 minutes: `gh run view <run id>` then shows `The job was not acquired by Runner of type hosted`.
Re-run it with `gh run rerun <run id> --failed`.

## Repository Layout

- `src/cli.ts`: CLI registration shell (~50 lines); imports each command module and calls its `register*Command()`.
- `src/cli/`: Per-command modules + shared helpers (`shared.ts`, `runtime.ts`, `preflight.ts`, `commands/`).
- `src/core/`: Core library (types / paths / utils / db/ / memoria / index).
- `tests/`: `node:test` unit tests (`tests/**/*.test.ts`, run by `pnpm run test:unit`, type-checked by `pnpm run check`).
- `src/server.ts`: HTTP API server (node:http, zero extra deps).
- `src/sdk.ts`: Node.js SDK client (`MemoriaClient`).
- `cli`: executable shim (`pnpm tsx`).
- `dist/cli.mjs`: esbuild bundle (production).
- `src/core/source-import.ts`: raw source import for markdown/text inputs.
- `src/core/wiki-build.ts`: compiled wiki special-page builder.
- `src/core/wiki-query.ts`: query file-back into synthesis/comparison pages.
- `src/core/wiki-lint.ts`: wiki governance finding generation.
- `src/core/config.ts`: `<configPath>/config.json` loader (`git.*` block, Zod-validated, optional).
- `src/core/git/`: Git-Aware Memory read layer — `git-exec.ts` (runtime allowlist), `identity.ts` (fingerprint), `scanner.ts`, `change-detector.ts`, `range-planner.ts`, `summary-context.ts`, `summary-generator.ts`, `summary-pipeline.ts`, `summary-schema.ts`, `secret-filter.ts`, `host.ts`.
- `src/core/db/git-repo.ts` / `git-scan.ts` / `git-summary.ts` / `git-promote.ts`: registry, scan persistence, summaries, memory promotion + `lookupGitSources`.
- `scripts/test-smoke.sh`: smoke test (CLI full flow).
- `scripts/test-migrations.sh`: schema migration upgrade regression on a populated pre-migration DB.
- `scripts/test-prune.sh`: destructive prune path regression — consolidate/stale/dedupe delete exactly the right rows (dry-run deletes nothing); utility-weighted retention spares high-utility memories.
- `scripts/test-utility-ranking.sh`: UFL Phase 3 — utility-weighted recall ranking (zero-data stable / below-threshold unchanged / threshold flips ordering / explicit overrides reuse).
- `scripts/test-http-api.sh`: HTTP endpoint contract test (sources / wiki / session summary / recall outcome write-back + calibration + error paths).
- `scripts/test-mcp-e2e.sh`: MCP/libSQL hybrid + incremental sync test.
- `scripts/test-vector-recall.sh`: semantic recall (`mode:'vector'`) contract — embed→store→top_k→map→fuse plumbing, degradation matrix, stats counters (stub provider; `MEMORIA_VECTOR_E2E_REAL=1` adds a live-model assertion).
- `scripts/test-bootstrap.sh`: bootstrap test (AI Agent self-install flow).
- `scripts/test-installer-platform.sh`: installer contract: the same release URL on every platform, `--platform` accepted without effect, Node version floor.
- `scripts/test-npm-install.sh`: packs and installs the published npm layout, then verifies installed mode and the deployed skill launcher (Ubuntu/macOS CI).
- `scripts/test-service-manager.sh`: mock-based Linux systemd user + macOS LaunchAgent definition/lifecycle test.
- `scripts/test-wiki-ingest.sh`: raw source ingest + source-summary page test.
- `scripts/test-wiki-build.sh`: compiled wiki special pages test.
- `scripts/test-wiki-query-fileback.sh`: query filing test.
- `scripts/test-wiki-lint.sh`: wiki governance/lint test.
- `skills/memoria-memory-sync/SKILL.md`: Agent Skill entrypoint.
- `skills/memoria-vector/`: optional semantic-recall helper (embedding + libSQL native vectors; own npm deps, spawned by core — never imported; `deps.mjs` loads them from a sibling `node_modules`, else from the user cache `setup --vector` fills, issue-25). **Not an Agent Skill** despite living under `skills/` — no `SKILL.md`, not deployed by `setup`; `memoria-memory-sync` is the only skill here.
- `examples/session.sample.json`: sample input for sync flow.
- `.github/workflows/ci.yml`: canonical validation pipeline.

## Core Architecture (Phase 1)

All business logic lives in `src/core/`; CLI, HTTP server and SDK share that core. Before changing core modules, recall, markers, brief generation or Git memory, read [Architecture and Memory Contracts](docs/agents/architecture.md) for module responsibilities, index invalidation, utility ordering and downstream contracts.

**MemoriaCore API** (all return `MemoriaResult<T>`):
- `remember(sessionData)` – import + sync daily/decisions/skills
- `addSource(input)` – import markdown/text source and generate `source-summary`
- `listSources(filter)` – inspect imported raw sources
- `recall(filter)` – supports `keyword | tree | hybrid | vector` retrieval plus adaptive skip for trivial queries; results are ranked by relevance × time-decay (halfLife=90 days), then down-weighted by accrued per-memory utility (UFL); a CLI note's `note-`/`noteev-` pair takes one slot and the freed slots are refilled (issue-34); success meta carries a `recall_id` for utility write-back. `vector` is opt-in semantic recall (LIBSQL_URL + `skills/memoria-vector`; degrades to lexical, fail-open)
- `memoryHistory(refId)` – the chain of replacements a memory belongs to, the one in force first (issue-54); CLI `history` only. Recall hits that replaced others carry `supersedes_count`
- `recordRecallOutcome(recallId, outcome)` – UFL write-back: `{signal, utility_score?, used?, hits?}`; `hits[]` attributes utility per memory; `signal:'explicit'` is the high-fidelity host signal that overrides the reuse proxy
- `buildWiki()` – refresh compiled wiki special pages (`index/log/overview`)
- `fileQuery(input)` – file a high-value recall result into `synthesis` or `comparison` page
- `wikiLint(options)` – generate durable wiki governance findings
- `summarizeSession(id)` – structured session + decisions + skills
- `health()` – verify DB + dirs
- `stats()` – session/event/skill counts
- `recallTelemetry({ window, limit, zeroUtility })` – raw recall routing telemetry rows; `zeroUtility` keeps only recalls reported useless or with no hits
- `recallEffectiveness({ window })` – which recalled memories helped (issue-52): useful named hits found only semantically, returned/useful counts per memory source, all-time coverage; reads `recall_telemetry.hit_refs`/`outcome_hits`, rows without them counted as legacy; CLI `stats --effectiveness` only
- `governanceReview({ project, scope, limit })` – deterministic governance candidate review
- `repoAdd(input)` / `repoList()` / `repoStatus(ref)` / `repoRelocate(ref, path)` / `repoRemove(ref, opts)` – git repository registry (read-only observation; fingerprint identity)
- `repoSync(ref, opts)` – incremental scan → events → deterministic summaries → promotion (`dryRun` writes nothing; serialized per repository in-process and, through a lease in `git_sync_leases`, across processes — `repository_sync_busy` after `MEMORIA_REPO_SYNC_WAIT_MS`)
- `repoSummarize(ref, opts)` – branch/range/merge/tag summaries; `promote` forces promotion
- `repoPendingSummaries(ref)` / `repoSubmitSummary(ref, summaryId, payload)` – agent enrichment loop (deterministic skeleton → validated write-back → auto-promotion); a merge or release write-back also dismisses the commit-range skeletons it covers; recall hits from promoted summaries carry `hit.source`

## HTTP API (Phase 1)

Start with `./cli serve` (default port 3917, override via `MEMORIA_PORT`; listens on `127.0.0.1` only unless `--host <ip>` or `MEMORIA_HOST` says otherwise, the flag winning over the variable — a container serving other containers sets `MEMORIA_HOST=0.0.0.0`; `--ui` always stays on `127.0.0.1` and refuses `--host`):

| Method | Path | Description |
|--------|------|-------------|
| `GET`  | `/v1/health` | Health check |
| `GET`  | `/v1/stats` | Stats |
| `GET`  | `/v1/telemetry/recall` | Recall routing telemetry + confidence×utility calibration (`zero_utility=true` lists failed recalls only) |
| `GET`  | `/v1/brief` | Compiled brief (query: `project`, `days`, `top_k`). Returns `BriefData` **plus** the rendered `markdown`, so a caller never re-implements `renderBrief`. Unlike the CLI it **never writes** `<knowledge>/BRIEF.md` — in a sidecar deployment that path is the server's filesystem, not the caller's (issue-13) |
| `POST` | `/v1/remember` | Write session memory |
| `POST` | `/v1/recall` | Recall memories (`mode`: `keyword\|tree\|hybrid\|vector`) |
| `POST` | `/v1/recall/:id/outcome` | UFL utility write-back (`{signal, utility_score?, used?, hits?}`) |
| `POST` | `/v1/sources` | Import raw source |
| `GET`  | `/v1/sources` | List raw sources |
| `POST` | `/v1/wiki/build` | Rebuild compiled wiki pages |
| `POST` | `/v1/wiki/file-query` | File query result into wiki page |
| `POST` | `/v1/wiki/lint` | Run wiki governance lint |
| `GET`  | `/v1/sessions/:id/summary` | Session summary |
| `POST` | `/v1/repos` | Register a git repository for read-only observation (`{path, name?, ...}`) |
| `GET`  | `/v1/repos` | List observed repositories |
| `GET`  | `/v1/repos/:ref/status` | Registry + live git state (`:ref` = id, name, or path) |
| `POST` | `/v1/repos/:ref/sync` | Incremental scan (`{generate_summaries?, dry_run?, force_summary?, from?, to?}`); `409` `repository_sync_busy` when another process holds the repository's sync lease past `MEMORIA_REPO_SYNC_WAIT_MS` |
| `POST` | `/v1/repos/:ref/summarize` | Summarize branch/range/merge/tag or pending events |
| `GET`  | `/v1/repos/:ref/summaries/pending` | Summary requests awaiting agent enrichment (`?with_diff=true&limit=20`; diff omitted by default) |
| `POST` | `/v1/repos/:ref/summaries/:summaryId` | Agent write-back of a structured summary payload; `promotion` says whether it reached recall (`promoted` / `updated` / `not_eligible` / `already_promoted` / `failed` + `promotion_error`); re-submitting a promoted summary updates its recall memories, matching decisions by text |
| `POST` | `/v1/repos/:ref/summaries/:summaryId/dismiss` | Mark a pending summary `dismissed` (not auto-promoted — an explicit `summarize --promote` still can; `409` if enriched or already in recall) |
| `POST` | `/v1/repos/:ref/summaries/dismiss` | Dismiss every pending summary of `{types: [...]}` (required, non-empty; `400` otherwise); ones already in recall are skipped and counted in `skipped_promoted` |

All responses are `MemoriaResult<T>` JSON with `evidence[]`, `confidence`, `latency_ms`. Preserve this envelope when adding endpoints or public core methods.

Plain `serve` (not `--ui`) refuses, before routing and without reading the body (issue-51): any `Origin` header → `403`; while bound to a loopback address, a `Host` whose name is not `localhost`, `127.0.0.1`, `[::1]` or the bound address → `403` (the port is not compared; a non-loopback bind skips this check); a `POST` with a body whose `Content-Type` is not `application/json` → `415`. These are `{ok:false,error}` like the existing `400`/`404`/`413`. Callers in this repo (SDK, adapters, curl examples, `scripts/test-*.sh`) send no `Origin` and JSON bodies as `application/json`; keep new callers that way. Details in `docs/API.md` §Requests the server refuses.

Recall hits promoted from git summaries additionally carry `hit.source` (`{type, repository, branch?, tag?, base_sha?, head_sha, summary_id}`).
A hit from a state memory (`remember --verify`, issue-32) carries `verify`, the re-check command verbatim; its as-of date is the hit's `timestamp`, and the server never runs it. `/v1/brief` items carry the same `verify` (high-utility and pinned items add `verify_as_of`).

`confidence` is `number | null`, and recall adds `confidence_basis` — `lexical_coverage` |
`no_hits` | `unavailable` — so a caller never has to infer the scale from `route_mode`. A hit found
only by the semantic index carries **no `relevance` field** and yields `confidence: null`: token
coverage is a lexical measure, and the vector route exists precisely for queries that paraphrase
rather than quote, so reporting `0` there asserted a poor match about a hit that was correct.
Treat `null` as "unmeasurable", never as a low score — sorting or thresholding on it is a bug.
Without `LIBSQL_URL` no response ever carries `null`.

Recall meta also says why a recall found little (issue-35), each field present only when it applies:
`vector_hits` (vector mode with the helper answering: memories the semantic route contributed, in the unit
of `data`; `0` means it ran but contributed nothing — read it here, not from `route_mode`, which then
reads `keyword`) and `project_known` (with a `project` filter: whether
that project has any memory). `route_mode` keeps its values — `routeUtility` groups by it.

With more than one repository registered, pass `project` on recall — promoted git summaries use the
repository name as their project, so an unscoped query mixes repositories (see `docs/OPERATIONS.md`
§Scope Filtering for the measured before/after).

## Bootstrap Flow for AI Agents (Phase 1.5)

Agents can self-install Memoria without human intervention:

```bash
# 1. Clone repo
git clone https://github.com/raybird/Memoria && cd Memoria

# 2. One-shot setup (preflight → install → init → verify)
./cli setup --json

# 3. Or: setup + start server in one step
./cli setup --serve --port 3917 --json

# 4. Poll until ready (SDK)
# const client = new MemoriaClient()
# await client.waitUntilReady()
```

Machine-readable step log (JSON lines):
```
{"step":"preflight","ok":true,"ms":120}
{"step":"install","ok":true,"ms":3400}
{"step":"init","ok":true,"ms":85}
{"step":"verify","ok":true,"ms":42}
{"step":"serve","ok":true,"port":3917}
```

Preflight checks: `./cli preflight --json` → Node.js version, pnpm, disk space, write permission.

Test the bootstrap flow: `bash scripts/test-bootstrap.sh`

## Agent Runtime Quickstart

For agents that need a deterministic install-and-use path, follow this exact sequence:

1. Setup and serve:

```bash
./cli setup --serve --port 3917 --json
```

2. Wait until healthy:

```bash
curl -sf http://localhost:3917/v1/health
```

3. Write memory:

```bash
curl -sS -X POST http://localhost:3917/v1/remember \
  -H 'Content-Type: application/json' \
  -d @examples/session.sample.json
```

Optional: add `scope` to session JSON (for example `agent:main`, `user:alice`, `project:Memoria`).

4. Recall memory (`mode` supports `keyword|tree|hybrid|vector`; `vector` needs `LIBSQL_URL` + the `skills/memoria-vector` helper and degrades to lexical otherwise):

```bash
curl -sS -X POST http://localhost:3917/v1/recall \
  -H 'Content-Type: application/json' \
  -d '{"query":"TS migration","top_k":5,"mode":"hybrid","scope":"project:Memoria"}'
```

4b. Report recall utility back (UFL — closes the loop; adapters do this automatically):

```bash
curl -sS -X POST http://localhost:3917/v1/recall/<recall_id>/outcome \
  -H 'Content-Type: application/json' \
  -d '{"signal":"explicit","used":true}'
```

5. Observe routing quality (includes confidence×utility calibration once outcomes exist):

```bash
curl -sS "http://localhost:3917/v1/telemetry/recall?window=P7D&limit=50"
```

6. Review governance candidates:

```bash
MEMORIA_HOME=$(pwd) ./cli govern review --json
```

7. Import raw source and refresh compiled wiki:

```bash
MEMORIA_HOME=$(pwd) ./cli source add notes/research.md
MEMORIA_HOME=$(pwd) ./cli wiki build
```

8. File a high-value query back into the wiki:

```bash
MEMORIA_HOME=$(pwd) ./cli wiki file-query \
  --query "TS CLI migration" \
  --title "TS CLI Migration Brief" \
  --kind synthesis \
  --scope project:Memoria
```

9. Run wiki governance checks:

```bash
MEMORIA_HOME=$(pwd) ./cli wiki lint --json
```

### No-server path (skill-style deployment)

If no server is running — a skill-style integration with no hooks and no `memoria service` — steps 3, 4
and 4b have direct CLI equivalents (issue-4 Phase 1). Use these instead of starting a server for a
one-off read or write:

```bash
./cli remember "switched to pnpm" --project Memoria --rationale "lockfile is authoritative"
./cli recall "why pnpm" --project Memoria --json     # meta.recall_id feeds the next command
./cli feedback <recall_id> --signal explicit --score 0.9 --hits <hit_id,hit_id>
./cli brief --project Memoria          # compile knowledge/BRIEF.md
```

Long-term markers (issue-5) ride on the same command:

```bash
./cli remember "使用者一律用 pnpm" --durable                    # evergreen: no decay, survives prune
./cli remember "資料庫改用 SQLite" --supersedes <old_ref_id>    # old memory drops out of recall + brief
./cli mark <old_ref_id> --superseded-by <new_ref_id>           # both already exist; undo with --clear-superseded (issue-54)
./cli history <ref_id>                                         # what it replaced and what replaced it, with reasons
./cli remember "內部部署細節" --sensitivity private             # export --redact will code-name it
./cli recall "..." --include-superseded                        # see replaced versions too
./cli export --redact                                          # code-name private memories
./cli mark gitdec-sum_abc-0 --durable                          # pin an EXISTING memory (issue-17)
./cli remember "release 分支已併入 main" --verify "git log main --oneline -1"  # state memory (issue-32): never --durable, never executed
```

Re-running `remember` with identical text applies markers without rewriting the memory — that is how
a note marks **itself**. It cannot reach a git-promoted decision, whose id is `gitdec-<summary>-<n>`
and which no note text produces, so `mark` is the surface for marking any existing memory (issue-17).
It verifies the ref names something first: a marker on a ref that names nothing is a silent no-op
that still reads as success.

`remember` writes ONE atomic note (synthetic session + a single `DecisionMade`/`SkillLearned` event),
not a whole session — no session JSON file needed. Its ids are content fingerprints, so re-running the
same note is a no-op. Human-readable `recall` output prints `relevance` (0–1); use `--json` for the
full envelope. `feedback` on an unknown/pruned `recall_id` exits 0 with `updated:false`.

`brief` compiles recent decisions, high-utility memories and repository state into
`<knowledge>/BRIEF.md`. Put a read instruction in the consuming project's `AGENTS.md`; for Claude, import `@AGENTS.md` and the generated brief from `CLAUDE.md`. Use the paths printed by `brief`; see [Operations](docs/OPERATIONS.md#context-injection-via-briefmd) for the shared-entry setup.

Since issue-17 it also emits a **pinned block** for `retention='durable'` memories, which is exempt
from the `--days` window and `topK` — the recent-decisions block ranks by time, never by severity, so
without this a memory whose value is "knowing it prevents an outage" loses its slot to routine ones.
That block deals its `topK` slots one per project, most recently active first, so one busy repository
cannot evict the others. Run
inside a registered repository, `brief` scopes to it and writes `<knowledge>/BRIEF-<project>.md`
instead; memories whose `project` is not a registered repository name are environment-class and ride
along into every project's file, with their count reported on every run so that classification does
not shift silently. `--global` restores the single-file, all-projects behaviour.
It is a derived view: whole-file overwrite each run, never edit it by hand, and re-run it after a
batch of writes because nothing regenerates it automatically. Superseded memories are excluded from
both of its memory sections — being the one artifact that loads automatically, it must never print a
replaced claim next to its own correction with nothing to tell them apart.

Optional enhancement (not required):

```bash
export LIBSQL_URL="file:/path/to/memory-tool.db"
bash skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh examples/session.sample.json
```

## Agent Skill and MCP Notes

- Primary skill path: `skills/memoria-memory-sync/SKILL.md`.
- Hybrid runner: `skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh`.
- MCP integration is optional and gated by `LIBSQL_URL`.
- Default MCP server launch for automation is `npx -y mcp-memory-libsql`.

## Code Style: General

- Keep changes minimal and targeted; avoid broad refactors.
- Prefer clarity over cleverness.
- Preserve existing architecture and command-line UX.
- Do not introduce new tooling unless explicitly requested.
- Avoid adding dependencies unless justified by clear need.

## Code Style: TypeScript

- TS config is strict (`"strict": true`); keep code type-safe.
- Prefer explicit narrow types for external/untrusted data.
- Use `unknown` at boundaries, then validate (current pattern: Zod).
- Keep helper functions small and single-purpose.
- Maintain existing function-oriented style (no unnecessary classes).
- Use async fs APIs from `node:fs/promises`.
- Use `path.join/resolve` for filesystem paths.

## Imports and Module Conventions

- Use ESM imports (project has `"type": "module"`).
- Keep import groups consistent with current file style:
  1. Node built-ins
  2. Third-party packages
  3. Local modules (if added)
- Keep side-effect imports explicit and rare.
- New callers of core use the `src/core/index.ts` barrel rather than deep module imports.

## Naming Conventions

- Functions/variables: `camelCase`.
- Types/interfaces/type aliases: `PascalCase`.
- Constants: `UPPER_SNAKE_CASE` only for true constants; otherwise `camelCase`.
- Filenames: existing style is lowercase with separators as needed.
- IDs/slugs: sanitize before filesystem usage.

## Error Handling and Reliability

- Validate external input before use (JSON parse + schema parse).
- Throw informative `Error` messages for user-facing failures.
- Use `try/finally` for DB open/close lifecycle.
- Avoid swallowing errors silently; explicit fallbacks are acceptable.
- Keep CLI exit behavior consistent (`run().catch(...); process.exit(1)`).

## SQLite and Data Handling

- Keep schema changes backward-compatible unless requested.
- Prefer prepared statements for inserts/queries.
- Preserve current upsert semantics (`INSERT OR REPLACE`).
- Serialize structured fields with `JSON.stringify` before persistence.
- Be careful with timestamp parsing; use safe date fallback pattern.
- Preserve backward-compatible schema upgrades (`initDatabase()` currently patches older DBs).

## File and Markdown Output Rules

- Ensure directories exist before writing.
- Keep deterministic, sanitized filenames (`slugify`/sanitize pattern).
- Preserve markdown document section structure when extending templates.
- Use UTF-8 when writing text files.

## Shell Style in This Repo

- Shell scripts should use `set -euo pipefail` when practical.
- Quote variable expansions in shell paths.

## Commit Messages

Use `type(scope): 中文摘要`. Git commit 訊息絕對不可包含 `Co-Authored-By: Claude` 或任何 AI 署名資訊；只寫功能描述。提交與交付細節見 [專案客製規範](docs/agents/project.md#提交與交付)。

## What Not to Change Implicitly

- Preserve CLI command names and subcommands unless explicitly requested. This includes `init`, `sync`, `recall`, `remember`, `mark`, `history`, `feedback`, `brief`, `stats`, `doctor`, `verify`, `index`, `source`, `repo`, `wiki`, `govern`, `prune`, `export`, `serve`, `service`, `preflight`, `setup`, `adapter`; `sync` imports sessions while `repo sync` scans git.
- Do not change persisted table names/columns without migration plan.
- `prune --all` includes consolidate (90d), stale (180d) and git-observations (90d). Use the corresponding `--*-days` flags for custom thresholds. Stale pruning spares memories with high accrued utility or durable retention; those exemptions keep the thresholds unchanged.
- Do not alter sample file formats unless all readers are updated.

## Agent Workflow Recommendations

- Read `package.json` and CI workflow before coding.
- Implement smallest viable change.
- Run relevant checks from the CI parity checklist.
- Update docs when command behavior or flags change.

## Cursor and Copilot Rules

- `.cursor/rules/`: not present at time of writing.
- `.cursorrules`: not present at time of writing.
- `.github/copilot-instructions.md`: not present at time of writing.
- If these files are later added, treat them as higher-priority agent rules.

## Definition of Done for Agent Changes

- Code compiles with `pnpm run check`.
- `pnpm run build` succeeds and `node dist/cli.mjs --help` runs.
- `pnpm run test:unit` passes.
- Smoke test (`bash scripts/test-smoke.sh`) and relevant `scripts/test-*.sh` pass for flow changes.
- Script syntax remains valid for touched shell files.
- Behavior and output remain consistent with existing CLI expectations.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **Memoria** (4160 symbols, 6780 relationships, 300 execution flows). Use the GitNexus MCP tools to understand code, assess impact, and navigate safely.

> If any GitNexus tool warns the index is stale, run `npx gitnexus analyze` in terminal first.

## Always Do

- **MUST run impact analysis before editing any symbol.** Before modifying a function, class, or method, run `gitnexus_impact({target: "symbolName", direction: "upstream"})` and report the blast radius (direct callers, affected processes, risk level) to the user.
- **MUST run `gitnexus_detect_changes()` before committing** to verify your changes only affect expected symbols and execution flows.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- When exploring unfamiliar code, use `gitnexus_query({query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `gitnexus_context({name: "symbolName"})`.

## Never Do

- NEVER edit a function, class, or method without first running `gitnexus_impact` on it.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis.
- NEVER rename symbols with find-and-replace — use `gitnexus_rename` which understands the call graph.
- NEVER commit changes without running `gitnexus_detect_changes()` to check affected scope.

## Resources

| Resource | Use for |
|----------|---------|
| `gitnexus://repo/Memoria/context` | Codebase overview, check index freshness |
| `gitnexus://repo/Memoria/clusters` | All functional areas |
| `gitnexus://repo/Memoria/processes` | All execution flows |
| `gitnexus://repo/Memoria/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
|------|---------------------|
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->

## Local memory workspace

When modifying the UI, browse queries or UI delivery, read `docs/agents/architecture.md` §Local memory UI and `docs/API.md` §UI-mode API. `memoria serve --ui` uses a separate restricted loopback router; ordinary serve retains its existing API contract. Run `bash scripts/test-memory-browser.sh` and `bash scripts/test-ui-http.sh`, plus affected HTTP/recall/brief/install regressions. Browser QA must use real isolated data, not `work/ui-concept/`.
