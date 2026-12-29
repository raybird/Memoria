# Memoria Specification (Implemented)

This document is the source of truth for what Memoria currently implements.

Last verified: 2026-12-29 against the issue-54 source (replacement markers, `history`); 2026-11-11 against v1.38.0 source and CLI help (setup onboarding, host skill links, brief, state memories, vector ingest, telemetry and summary write-back). Other sections were last checked against v1.31.1.

Local UI and complete setup/onboarding notes verified: 2026-10-26 against the issue-30 implementation on main; the UI requires v1.33.0 or later.

## Implemented Scope

- TypeScript CLI commands:
  - `init`
  - `sync` (`--dry-run`)
  - `recall`, `remember`, `mark`, `history`, `feedback`, `brief` (local, no server required)
  - `source add/list`, `wiki build/file-query/lint`
  - `serve`, `preflight`, `setup` (`--scope global|project`, `--agent claude-code|codex|both|none`, `--vector`/`--no-vector`, `--yes`, `--interactive`; see *Setup and agent wiring* below)
  - `service install/start/stop/status/uninstall`, `adapter claude-code/codex/antigravity`
  - `stats` (`--zero-utility`, `--effectiveness`)
  - `doctor`
  - `verify` (`--json`)
  - `index build`
  - `govern review`
  - `prune`
  - `export`
  - `repo add/list/status/sync/summarize/relocate/remove` (Git-Aware Memory, see below)
- SQLite persistence (`schema_migrations`, `sessions`, `events`, `skills`, `memory_nodes`, `memory_node_sources`, `memory_sync_state`, `recall_telemetry`, `memory_utility`, `memory_attributes`; wiki tables `sources`, `wiki_pages`, `wiki_page_sources`, `wiki_page_links`, `wiki_lint_runs`, `wiki_lint_findings`, `wiki_query_artifacts`; plus Git-Aware Memory tables: `repositories`, `repository_instances`, `git_worktrees`, `git_commits`, `git_refs`, `git_scan_runs`, `git_events`, `git_summary_ranges`, `git_summaries`, `memory_checkpoints`, `memory_sources`)
- Lightweight scope isolation:
  - `SessionData.scope` optional at write time
  - if omitted, scope defaults to `project:<project>` or `global`
  - `recall` and `index build` support scope filtering
- Atomic CLI notes and long-term markers:
  - `remember` writes one content-addressed note; identical text is idempotent, and can apply markers without rewriting it
  - `memory_attributes` stores retention, supersession and sensitivity; `mark <ref_id>` updates retention/sensitivity/replacement on an existing session or event, including git-promoted decisions
  - replacement (issue-54): `remember --supersedes` and `mark --superseded-by` record it, `mark --clear-superseded` undoes it; a memory cannot replace itself, and replacing what replaced it brings the earlier memory back. The stored reason belongs to one replacement: recording one drops the replaced memory's earlier note, and undoing it drops the reason. A new note lists up to 3 live memories of the same project with similar words and the command to mark each (`data.similar` in JSON); nothing is marked automatically and a failed comparison never fails the write. Recall hits carry `supersedes_count`, and `history <ref_id>` lists the whole chain with reasons
  - durable memories bypass time-decay and stale pruning; superseded memories leave default recall and brief; `export --redact` code-names known entities in private memories
  - state memories (issue-32, migration 17 `memory_attributes.verify_cmd`): `remember --verify "<command>"` stores a read-only re-check command; recall hits carry `verify` and print `⟳ 截至 <UTC date>；據以行動前先跑：<command>`. Memoria only stores and prints the command and never runs it on any path. `--verify` and `--durable` are mutually exclusive (`remember` and `mark` both refuse); an empty or blank command, a line break (including U+2028, U+2029, U+0085) or a control character other than Tab is rejected and nothing is written
  - a skill note whose file name would exceed 200 bytes is shortened with a hash suffix; a new note whose markdown files fail to write is undone, so retrying writes it in full (issue-31)
- Compiled brief:
  - recent decisions, high-utility memories and repository state, plus durable memories pinned outside the `days`/`topK` limits
  - recent-decision and pinned `topK` slots are dealt one per project, most recently active first; pinned entries keep up to 800 characters; a high-utility entry needs at least 2 observations, skips memories already pinned and merges a git summary with the decisions promoted from it
  - repository lines append `未掃描 commit: N` (commits a `repo sync` would discover; JSON `repositories[].unscanned_commits`, `null` when unmeasurable)
  - state memories add `截至 <date>；據以行動前先跑 <command>` (command in a code span, never truncated) under their entry in the pinned, decision, environment and high-utility blocks, and one fixed note after the totals line when any such line is present; JSON items carry `verify` (pinned and high-utility items add `verify_as_of`)
  - the body shows the generation time on the `- 範圍:` line (`｜ 產生於 <timestamp>`), alongside the unchanged first-line `generated-by` comment
  - cwd detection scopes a registered repository to `BRIEF-<project>.md`; explicit `--project` keeps `BRIEF.md`, and `--global` selects all projects
  - environment-class memories (project not a registered repository name) accompany project briefs; superseded memories are excluded
  - CLI generation is manual and overwrites the derived file; `GET /v1/brief` returns structured data and rendered markdown without writing a file
- Setup and agent wiring (issue-28, issue-29):
  - complete onboarding (interactive wizard, or explicit `--scope` with `--yes`) initializes the data root, deploys the skill, compiles the brief, wires agent instructions and, with `--vector`, installs, warms, ingests and verifies coverage; global setup saves the default data root and vector settings to the user `install.json`
  - the one real skill copy is `<memoria-home>/.agents/skills/memoria`; `--agent` links `~/.claude/skills/memoria` and `~/.codex/skills/memoria` (or `$CODEX_HOME/skills/memoria`) to it, so later setups refresh every linked host. An older deployed copy is backed up once under `<memoria-home>/.agents/skill-backups/` before it becomes a link; hand-written skills, foreign links and a host directory that is or contains the canonical copy are refused before any write
  - shared `AGENTS.md` and `CLAUDE.md` receive a `memoria:managed` block after backup under `<memoria-home>/.agents/instruction-backups/`; only a marker alone on its line and outside a code fence delimits the block (v1.35.1)
- Markdown sync outputs:
  - `knowledge/Daily/`
  - `knowledge/Decisions/`
  - `knowledge/Skills/`
- Path overrides via environment variables:
  - `MEMORIA_DB_PATH`
  - `MEMORIA_SESSIONS_PATH`
  - `MEMORIA_CONFIG_PATH`
- Deterministic fallback IDs for idempotent re-sync behavior
- Memory-quality guardrails during import:
  - exact duplicate events within the same session are suppressed before persistence
  - trivial session summaries are replaced with the first higher-signal event text when available
- Local memory workspace (issue-30):
  - opt-in `serve --ui` serves the read-only browser and restricted same-origin API on `127.0.0.1`; ordinary serve remains unchanged
  - paged original decision/skill events and sessions, exact project/environment scopes, markers, full detail and provenance; explicit keyword/vector search and existing structured brief
  - embedded offline assets, light/dark/system themes, keyboard/mobile navigation and restorable local URLs; no UI service, schema migration or business-write routes
  - browsing writes no business data or brief; explicit searches retain existing recall telemetry without automatic utility feedback; see [UI-mode API](docs/API.md#ui-mode-api)
- Tree memory index build and recall modes:
  - `recall` supports `mode: keyword | tree | hybrid | vector`
  - recall metadata includes `reasoning_path`, `route_mode`, `fallback_used`, `recall_id`
- Recall utility feedback loop (UFL):
  - every successful `recall()` carries `meta.recall_id`
  - `POST /v1/recall/:id/outcome` (`{signal, utility_score?, used?, hits?}`) writes observed utility back to `recall_telemetry`; `hits[]` attributes it per memory into `memory_utility`
  - `signal:'explicit'` (SDK `markRecallUseful`) accumulates separately from the lexical-reuse proxy and overrides it (`effectiveUtility`: explicit needs 1 observation, reuse needs 2)
  - utility-weighted ranking: accrued per-memory utility down-weights recall `score` (factor ∈ [0.5, 1], never boosts); byte-identical with no observations
  - utility-weighted retention: `prune --stale-days` spares memories with effective utility ≥ 0.5; `--consolidate-days` keeps the highest-utility child (falls back to newest)
  - confidence×utility calibration (buckets + monotonicity flag) exposed in `stats.recallRouting.calibration` and `GET /v1/telemetry/recall`, hidden until outcomes exist; adapters report reuse outcomes automatically (fail-open)
- Semantic recall (`mode:'vector'`, opt-in):
  - gated by `LIBSQL_URL` + the out-of-core `skills/memoria-vector` helper (spawned via `node:child_process`; core gains no runtime dependency)
  - local embeddings (`multilingual-e5-small` q8 by default; `MEMORIA_EMBED_PROVIDER=local|stub`), vectors stored as libSQL native `F32_BLOB` + `vector_top_k`
  - lexical floor always runs; results fuse via Reciprocal Rank Fusion; authoritative fields re-read from local SQLite
  - fail-open degradation: `route_mode = vector_unavailable | vector_timeout | keyword | hybrid_vector | vector`; `MEMORIA_VECTOR_TIMEOUT_MS` (default 4000) bounds the helper
  - sync-flow ingest step behind `MEMORIA_VECTOR_ENABLE=1` (default off)
  - `setup --vector` installs dependencies/model into the user cache and warms the model; sibling helper dependencies take precedence, otherwise the cache is keyed by the helper lockfile and survives global upgrades
  - local-model ingest is batched (`MEMORIA_EMBED_BATCH`, default 32); legacy bare `setup --vector` installs/warms only, while complete onboarding (`--scope` and related options, or the wizard) also ingests the corpus and verifies coverage
  - `doctor` reports helper/embedder readiness and local vector coverage; missing coverage gets a runnable one-line ingest fix unless a custom database path differs from the builder's data-root database. When sessions are missing from the tree index, a `tree index` line appears and the fix runs `memoria index build` first
  - `vector-ingest` embeds only rows whose kind or text changed (`embedded` = rows written this run, `unchanged` = rows already current) and commits row by row; ingest waits up to 300 seconds for a busy store and semantic recall up to 1.5 seconds, inside the helper timeout
- Adaptive retrieval gate:
  - skips trivial/greeting recall requests when no explicit recall mode or memory intent is present
  - telemetry records skipped requests with `route_mode=skipped`
- Governance review:
  - deterministic review queue for repeated decisions / skills
  - exposed via `memoria govern review`
- Time-decay recall scoring:
  - `scoreNode()` applies `1 / (1 + ageDays / halfLife)` decay (halfLife=90 days)
  - `recallKeyword()` ranks with SQLite FTS5 + `bm25()` over a `trigram`-indexed corpus (× decay), falling back to a `LIKE` scan for sub-trigram / CJK-short queries and any FTS miss
  - CJK runs are split into overlapping n-grams sized by the caller (3 for FTS, 2 for coverage and tree); katakana and hangul are tokenized, while hiragana stays a separator
  - recall hit tracking: `recallTree` updates `last_synced_at` on matched nodes
- Prune memory management:
  - `--consolidate-days <N>`: merges old session nodes under same topic
  - `--stale-days <N>`: removes never-recalled nodes and orphan sessions
  - `--git-observations-days <N>`: removes superseded git ref observations, consumed git events, and finished scan runs (never `git_commits`/`git_summaries`/promotion artifacts)
  - `--all` includes consolidate (90d), stale (180d), and git-observations (90d) by default
- Git-Aware Memory (issue-1, spec + design in `docs/issues/issue-1/`):
  - read-only observation of existing git repositories: the §5 subcommand allowlist is enforced at runtime (`src/core/git/git-exec.ts`, `GIT_OPTIONAL_LOCKS=0`); `scripts/test-repo-noninvasive.sh` asserts byte-identical git state after the full flow
  - repository identity: root-commit-based fingerprint (remote URL is metadata); shallow clones register as `limited_history` with a remote+boundary fallback fingerprint and upgrade in place after unshallow (no duplicate logical repository); linked worktrees share the repository identity with per-instance state
  - incremental scan (`repo sync`): new commits/refs/tags only (`--not <previous tips>`); first scan capped at 200 commits (`repo add --scan-history` / `--history-limit <n>` override); idempotent re-sync inserts nothing
  - inferred events: snapshot diffs produce `repository_added`, `commit_discovered`, `merge_commit_discovered`, `branch_discovered/head_moved/disappeared`, `tag_discovered`, `head_changed`, `history_rewritten` (non-fast-forward moves; lazy `patch-id` pairs equivalent commits, abandoned commits marked unreachable, never deleted), `working_tree_dirty/clean` (edge-triggered), `repository_relocated`
  - `repo sync --dry-run` reports would-be commits/events/summaries and writes nothing (DB byte-identical)
  - summary pipeline: deterministic commit-range grouping (time window + top-level-dir domains) → trivial filter (lockfile/generated/snapshot noise skipped; migration/schema/auth/security/deploy-class files always summarized) → context assembly per §17 priority (messages → file list → diffstat → capped diff), sensitive paths excluded and secret-like values masked; merge summaries (merge-base..merge), release summaries (`v1.2.0`-style tags, previous-release..tag or root..tag), branch summaries (`repo summarize --branch`, merge-base(default,branch)..head)
  - summaries are structured (title/summary/key_changes/decisions/known_limitations/risks/affected_domains/importance/confidence) and start as deterministic skeletons (`generator:'deterministic'`, `status:'pending'`); the host agent enriches them in place via `repo summarize --pending` → `--submit <id>` (Zod-validated payload; same row, `generator:'agent'`, `status:'enriched'`)
  - idempotency keys: `(repository_id, commit_sha)` for commits, `range_fingerprint` for ranges, `(repository_id, summary_range_id, prompt_version)` for summaries, deterministic ids + `INSERT OR IGNORE` for promotion
  - memory promotion: only `enriched` summaries automatically qualify; merge/release summaries, importance ≥ `promoteImportanceThreshold` (default 0.7), or substantive decisions/limitations/risks promote into the existing recall corpus (synthetic session + `DecisionMade` events → FTS, followed by best-effort tree indexing); `memory_sources` keeps SHA-level provenance, `memory_checkpoints` records milestones; the same summary never promotes twice
  - `repo summarize --dismiss <id>` or `--dismiss-pending --type <list>` skips unpromoted pending skeletons; enriched/promoted rows cannot be individually dismissed (batch skips promoted rows). Dismissed rows leave the pending queue and can later be submitted; explicit `--promote` bypasses the automatic eligibility gate
  - explicit `repo summarize --merge` and sync reuse the same merge summary range
  - writing back a merge or release summary dismisses the pending commit-range skeletons it covers (`dismissed_covered` in the result)
  - recall provenance: hits from promoted summaries carry `hit.source` = `{type, repository, branch?, tag?, base_sha?, head_sha, summary_id}`
  - HTTP: `POST/GET /v1/repos`, `GET /v1/repos/:ref/status`, `POST /v1/repos/:ref/sync|summarize`, `GET /v1/repos/:ref/summaries/pending`, `POST /v1/repos/:ref/summaries/:summaryId`; SDK: `repoAdd/repoList/repoStatus/repoSync/repoSummarize/repoPendingSummaries/repoSubmitSummary`
  - configuration: `<configPath>/config.json` (`git.*` and `telemetry.*` blocks, Zod-validated, optional; the repo's only config file) — `summarization.{enabled,minimumCommits,minimumChangedLines,branchIdleHours,promoteImportanceThreshold,includeDiff,maxDiffBytes}`, `filters.{excludePaths,sensitivePaths}`
  - syncs are serialized per repository, in-process and across processes (issue-33): a lease in `git_sync_leases` makes a second process wait up to `MEMORIA_REPO_SYNC_WAIT_MS` (default 120000), after which it fails with `repository_sync_busy` and writes nothing
  - deferred to v1.1 by decision: fast-forward merge inference, agent-session integration (spec §22), MCP `repo_*` tools (HTTP endpoints ship instead)
- Recall routing observability:
  - aggregated in `stats.recallRouting`
  - raw endpoint: `GET /v1/telemetry/recall?window=P7D&limit=100`
  - `stats --zero-utility` (HTTP `zero_utility=true`) lists recalls reported useless or with no hits
  - telemetry stores a query hash by default; opt-in `telemetry.storeQueryText` in `config.json` keeps masked query text up to 200 characters for later recalls (migration 16 `recall_telemetry.query_text`)
- Optional MCP/libSQL enhancement flow:
  - bridge payload generation
  - request bundle generation
  - auto-ingest with strict/non-strict mode
  - incremental cursor tracking via `memory_sync_state`
  - payload modes: `incremental` (default) / `full`

## Validation Commands

```bash
pnpm run check
pnpm run build
node dist/cli.mjs --help
bash scripts/test-smoke.sh
bash scripts/test-mcp-e2e.sh
bash scripts/test-repo-noninvasive.sh   # Git-Aware Memory end-to-end + non-invasive contract
```

## Added in Phase 1 & 1.5 (2026-02-23)

- `src/core/` library: `types`, `paths`, `utils`, `db`, `memoria`, `index`
- `MemoriaCore` class: `remember()`, `recall()`, `summarizeSession()`, `health()`, `stats()`
- `MemoriaResult<T>` response envelope with `evidence[]`, `confidence` (`number | null`), `source`, `latency_ms`; recall adds `confidence_basis` (`lexical_coverage` | `unavailable` | `no_hits`) naming what produced the value — `null` means the route cannot measure match quality, as distinct from `0`
- HTTP API server (`src/server.ts`, node:http): initially 6 endpoints on default port 3917; the current endpoint table is in the [API Reference](docs/API.md)
- Node.js SDK client (`src/sdk.ts`): `MemoriaClient` with `waitUntilReady()`
- CLI refactored to thin shell; new commands: `serve`, `preflight`, `setup`
- `--json` flag added to all major commands
- Bootstrap test: `scripts/test-bootstrap.sh`

## Out of Scope (Current)

- Built-in context condensation engine
- Semantic/vector retrieval engine **inside Memoria core** (shipped instead as the opt-in out-of-core `skills/memoria-vector` helper — core stays dependency-free; see `mode:'vector'` above)
- First-party OpenCode plugin implementation

## Architectural Non-Goals

To preserve Memoria's local-first and explainable design, these are explicit non-goals for the core system today:

- Embedding-first / rerank-heavy retrieval as a required dependency for baseline recall
- Turning MCP/libSQL or any external vector store into the source-of-truth datastore
- Deep coupling to a single agent runtime's internal plugin lifecycle
- Large retrieval config surfaces that make the default install hard to understand or operate
- Replacing auditable SQLite + markdown memory with opaque ranking-only infrastructure

Those items are tracked in planning docs (`RFC.md`, legacy spec notes).
