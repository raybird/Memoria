# Operations Guide

Last verified: 2026-11-10 against the issue-32 source and CLI help for brief, markers (including `--verify`) and migration 17; vector recovery last checked against v1.31.1, with `remember`'s gap hint checked against the issue-37 source and the scan-lag scope against the issue-38 source on 2026-11-26; utility-weighted retention for notes against the issue-40 source on 2026-11-27; HTTP server exposure (bind address, `--host`, `MEMORIA_HOST`, the `::1` limitation) against the issue-50 source on 2026-12-11, and its browser cross-origin and DNS-rebinding guard against the issue-51 source on 2026-12-11; `stats --effectiveness` and migration 19 against the issue-52 source on 2026-12-17.

## Runtime Health Commands

```bash
./cli stats
./cli doctor
./cli verify
./cli verify --json
./cli index build
./cli index build --project my-project --dry-run
./cli source list --json
./cli wiki build
./cli wiki lint --json
./cli prune --all --dry-run
./cli prune --consolidate-days 90 --dry-run
./cli prune --stale-days 180 --dry-run
./cli export --type all --format json
```

### `doctor` and the semantic layer

`doctor` reports the optional vector layer alongside the path checks (since v1.26.0, issue-12). It is
the only command that says which state semantic recall is actually in, because every failure on that
path is **fail-open by design**: a missing helper or a missing embedding backend degrades to lexical
results and still answers `ok:true`, with `route_mode` the only clue and nothing raised to the user.

| state | reported as |
|---|---|
| `LIBSQL_URL` unset | `vector recall: not enabled` — **passing**. An opt-in feature that is switched off is not an unhealthy install |
| enabled, helper resolves | `vector helper: <path>` plus `vector embedder` when the local provider is in use |
| enabled, helper missing | **fails**, with a fix naming `route_mode=vector_unavailable` as the symptom to expect |
| enabled, `@huggingface/transformers` missing, nothing beside the helper | **fails**, naming the user-cache directory for this helper's lockfile and `memoria setup --vector` as the fix (issue-25) — the shape of a global install, and of an upgrade that changed the helper's dependencies |
| enabled, `node_modules` beside the helper but no `@huggingface/transformers` | **fails**, with a fix naming the causes — `--omit=dev` / `NODE_ENV=production` — and the in-place `npm install` plus warm-up (issue-23). A sibling `node_modules` wins over the cache, so this is judged on its own |
| `MEMORIA_VECTOR_RECALL_CMD` set | printed as `vector helper (overridden)` so it is clear *which* helper was diagnosed. Its dependency layout is not probed — an overridden helper may be bundled elsewhere — and the embedder line **says so** (`not checked`, passing) rather than going missing, so the skip is visible to the people most likely to be affected by it |

## Memory Quality & Pruning

Memoria applies time-decay scoring to recall results: newer memories rank higher when token relevance is equal. The decay follows `1 / (1 + ageDays / 90)` — a 90-day-old memory scores at 50% of an equivalent new one, but never reaches zero.

Prune strategies for long-running instances:

```bash
# Consolidate: merge old session nodes under same topic (keeps newest, removes rest)
./cli prune --consolidate-days 90 --dry-run

# Stale: remove memory_nodes never recalled and orphan sessions older than N days
./cli prune --stale-days 180 --dry-run

# All-in-one: exports 30d + checkpoints 30d + dedupe + consolidate 90d + stale 180d
./cli prune --all --dry-run
```

Note: `--consolidate-days` only removes `memory_nodes` (level=2) — original `sessions` and `events` rows are preserved for audit trail and keyword recall. `--stale-days` removes both stale nodes and orphan sessions.

**Utility-weighted retention (UFL Phase 3)**: once a memory has accrued utility observations (via recall outcome write-backs), pruning respects them — `--stale-days` spares memories whose effective utility is ≥ 0.5 (explicit host feedback needs 1 observation, the lexical-reuse proxy needs 2), and `--consolidate-days` keeps the highest-utility child instead of merely the newest. A CLI note's utility counts whether it was reported under its session (`note-`) or event (`noteev-`) id; the two are summed, for both the stale exemption and the consolidate keeper. With no utility data, behavior is exactly as described above.

## Tree Index Notes

- Memoria now auto-builds a lightweight tree index after each successful `sync`.
- Disable auto-build by setting `MEMORIA_INDEX_AUTOBUILD=0`.
- Manual incremental rebuild remains available via `./cli index build`.

### ⚠ `memory_nodes` holds its own copy of the text, and `index build` will not refresh it

`memory_nodes` is not a view over `sessions`. It carries **independent `title` / `summary` / `scope` /
`project` columns**, populated once from the session at index time. `recallTree` (and therefore
`mode: 'tree'`, the tree half of `hybrid`, and the MCP bridge payload, whose scope is derived from
`memory_nodes`) reads that copy — never `sessions`.

That matters because `buildMemoryIndex` selects sessions with

```sql
AND id NOT IN (SELECT DISTINCT session_id FROM memory_node_sources)
```

**unconditionally** — it indexes sessions that have *never* been indexed, not sessions that have
*changed*. Three consequences, in the order they bite:

1. **Editing `sessions.summary` in place never reaches tree recall.** The keyword path picks the change
   up immediately (FTS is trigger-maintained), so recall appears to work — while `tree` keeps serving
   the old text indefinitely.
2. **Re-running `index build` does not fix it**, because the session is already listed in
   `memory_node_sources` and is therefore skipped. `--session-id` does **not** override this; the
   `NOT IN` clause applies to it too.
3. **The output looks like success.** A skipped session leaves `sessionsConsidered: 0`, which is
   indistinguishable from "everything is already up to date".

A real instance: a downstream backfilled ~900 memories by rewriting `sessions`, re-ran the index
build, and got **0 recall hits** — the nodes still held the pre-backfill text and nothing said so.

**Recovery: delete the link rows only, then re-index.** `buildMemoryIndex` upserts with
`INSERT OR REPLACE`, so the node itself does not need removing — the only thing holding the refresh
back is the `NOT IN` check against `memory_node_sources`:

```bash
sqlite3 "$MEMORIA_HOME/.memory/sessions.db" \
  "DELETE FROM memory_node_sources WHERE session_id = '<id>';"
./cli index build --session-id '<id>'
# → sessionsConsidered: 1, sessionsIndexed: 1, nodesUpserted: 3
```

**Do not try to delete the nodes as well.** `memory_nodes.parent_id` is self-referencing (a session
node hangs off a topic node), so deleting a node while its children — or its `memory_node_sources`
rows — still exist fails with `FOREIGN KEY constraint failed`. Deleting them in the right order is
possible but pointless: the upsert already overwrites the row. (Both facts here were measured; the
first draft of this section prescribed the node deletion and got the constraint error.)

**Not yet addressed**: `index build` has no `--rebuild` / `--force`, and no change detection (there is
no content hash on the node to compare against). Adding either would remove the need for the manual
delete above; it has not been scoped. Until then, any tool that rewrites `sessions` — a backfill, a
migration, a repair script — has to treat node invalidation as part of its own job.

## Import Guardrails

- Memoria suppresses exact duplicate events within the same imported session.
- If a session summary is trivial (for example greetings or very short acknowledgements), Memoria derives a better summary from the first higher-signal event when possible.

## Scope Filtering

- You can attach `scope` to imported session JSON (for example `agent:main`, `user:alice`, `project:Memoria`, `global`).
- If omitted, Memoria defaults to `project:<project>` when `project` exists, otherwise `global`.
- Use `scope` in recall requests to isolate memory reads.
- **With multiple repositories registered, always pass `project` on recall.** Promoted git summaries
  carry `project = <repository name>`, so an unscoped query ranks every repository's memories
  together. Measured on a two-repo store, an unscoped question pulled an unrelated repository's
  decision into the top 5 (score 0.383); the same question scoped to one `project` returned the
  right decision at 0.936 with nothing foreign in the list. The bundled adapters already pass it
  (`BaseAdapter.recallForContext`); direct HTTP/SDK callers must do so themselves.

## Governance Review

- Use `./cli govern review --json` to inspect repeated decisions and skills worth promoting into durable rules/skills.
- Current governance review is deterministic and read-only; it does not mutate memory state.

## Compiled Wiki Operations

Use the wiki workflow when you need durable, human-browsable knowledge artifacts on top of session/source memory.

```bash
./cli source add notes/research.md
./cli wiki build
./cli wiki file-query --query "TS CLI migration" --title "TS CLI Migration Brief" --kind synthesis --scope project:Memoria
./cli wiki lint --json
```

Operational guidance:

- `source add` stores immutable raw text under `.memory/sources/` and generates `knowledge/Sources/*.md`
- `wiki build` refreshes `knowledge/index.md`, `knowledge/log.md`, and `knowledge/overview.md`
- `wiki file-query` should be reserved for high-value synthesis/comparison outputs, not trivial Q&A
- `wiki lint` writes durable governance findings so follow-up cleanup can be reviewed later

## Memory Access Without a Server (issue-4)

Under skill-style integration — no hooks, no `memoria service` — the CLI is the only way in, and all
three memory actions have direct commands. Nothing here needs `./cli serve`:

```bash
./cli remember "改用 pnpm" --project Memoria --rationale "lockfile 是權威"
./cli recall "為什麼用 pnpm" --project Memoria --json     # meta.recall_id feeds the next command
./cli feedback <recall_id> --signal explicit --score 0.9 --hits <hit_id,hit_id>
```

Notes that matter in practice:

- `remember` writes **one atomic note**, not a session. Ids are content fingerprints, so re-running an
  identical note is a skipped write (not a rewrite — a rewrite would leave a duplicate `recall_fts`
  row, see the trigger caveat in `docs/issues/issue-4/README.md` R1).
- Human-readable `recall` output shows `relevance` (0–1). The raw ranking `score` is bm25-derived and
  rounds to `0.000` for every hit, which is why it is not displayed; `--json` still carries both.
- A very short query can be skipped by the adaptive gate (`route_mode=skipped`) — **no `recall_id` is
  issued**, so a `feedback` call against it is a silent no-op. If utility is not landing in
  `memory_utility`, check that first.
- `feedback` on an unknown or pruned `recall_id` exits 0 with `updated:false` by design.

### Context injection via BRIEF.md

`brief` compiles the high-value slice of memory into a derived markdown file:

```bash
./cli brief --project Memoria --days 30      # writes <knowledge>/BRIEF.md
./cli brief                                 # registered cwd → <knowledge>/BRIEF-<project>.md
./cli brief --global                        # all projects → <knowledge>/BRIEF.md
./cli brief --stdout                         # print instead of writing
```

Keep shared read instructions in `AGENTS.md`; Claude's `CLAUDE.md` imports `@AGENTS.md` and the generated brief for launch-time context. Follow the paths printed by `brief`. The complete setup is in [Shared project instructions and brief](INTEGRATIONS.md#shared-project-instructions-and-brief) ([繁體中文](INTEGRATIONS.zh-TW.md#共用專案規範與-brief)). This requires no hooks or server. Operational caveats:

- It is a **derived view**. Each run overwrites the whole file; do not edit it by hand.
- Generation is **manual by design** — no write path regenerates it. Re-run `brief` after a batch of
  `remember` / `repo sync` work, otherwise the file silently ages. The scope line in the body ends
  with `｜ 產生於 <ISO time>` (issue-32), so an agent that loaded it through `@` import, which drops
  the header comment, can still tell how old it is.
- With no explicit `--project` or `--global`, the working directory determines scope when it belongs
  to a registered repository. Use the printed read instruction in that project's `AGENTS.md` and the absolute import path in
  `CLAUDE.md`. Outside registered repositories it falls back to the all-projects `BRIEF.md`.
- Memories whose project is not a registered repository name are environment-class and accompany
  each project's brief. Their count is reported on every run; registering a repository can change
  that classification.
- Durable memories have a separate pinned block, exempt from `--days` and `--top-k`. Superseded
  memories are excluded from all memory sections, including pinned and high-utility entries.
- Recent decisions deal their `--top-k` slots one per project, most recently active first. The
  `期間決策` total counts every live decision in the window, not only the listed ones.
- The UFL section lists memories with at least 2 observations, skips pinned ones and merges a git
  summary with its decisions. It stays empty until then, which is expected on a fresh database.

### Long-term memory markers (issue-5)

Three markers, all optional. Re-running `remember` with identical text applies markers **without**
rewriting the note. To change retention, sensitivity or replacement on any existing memory, including a
git-promoted decision, use `mark` with a ref from `recall --json`:

```bash
./cli remember "使用者一律用 pnpm" --project Memoria --durable
./cli remember "資料庫改用 SQLite" --supersedes note-abc123 --supersede-note "單機部署不需要 PG"
./cli remember "內部部署細節" --sensitivity private
./cli mark <ref_id> --durable --note "Keep this constraint in every brief"
./cli mark <ref_id> --episodic              # restore time-bound retention
./cli mark <old_ref> --superseded-by <new_ref>   # both already exist (issue-54)
./cli mark <ref_id> --clear-superseded      # undo a replacement
./cli history <ref_id>                      # the whole chain, newest first, with reasons
./cli remember "release 分支已併入 main" --verify "git log main --oneline -1"   # state memory (issue-32)
```

| marker | effect | escape hatch |
|---|---|---|
| `--durable` | recall undoes time-decay; `prune --stale-days` spares it; `brief` pins it outside the recency/size limits | `--episodic` marks it explicitly time-bound |
| `--supersedes <ref>` | the old memory stops appearing in recall and brief, and takes no recall slot (issue-53) | `mark <ref> --clear-superseded` undoes it; `history <ref>` and `recall --include-superseded` show it; `export` never filters |
| `--sensitivity private` | `export --redact` code-names known entities inside it | — |
| `--verify "<command>"` | recall and `brief` show `截至 <date>；據以行動前先跑 <command>` under it; Memoria never runs the command | `--supersedes` with a fresh snapshot replaces it |

Operational notes:

- **Nothing marked = nothing changed.** Every consumer probes `memory_attributes` first, so a
  database where no marker exists behaves exactly as it did before issue-5.
- **`durable` does not make a memory immortal in ranking.** It only removes time-decay; UFL utility
  weighting still runs afterwards, so a wrongly-marked memory with poor observed utility sinks anyway.
- **Superseding is explicit, never inferred.** A `--supersedes` target that does not exist is rejected
  before anything is written, and so is the memory itself. Chains (A←B←C) work without recursion — each
  row records only its own replacement, so a cycle cannot hang recall.
- **A new note is checked against live ones, and you decide** (issue-54). `remember` lists up to 3 live
  memories of the same project that use similar words, each with its `mark … --superseded-by …` command.
  It compares words, not meaning, so it needs no vector index and also misses a rewrite that shares none.
  Replayed on one real database it listed the replaced memory for 73 of 76 past replacements, and listed
  something for 27% of the notes that replaced nothing: read an entry as a question.
- **Going back to an earlier decision** (issue-54). After A was replaced by B, `remember "<A's text>"
  --supersedes B` or `mark B --superseded-by A` brings A back and hides B. Repeating A's text without the
  flag changes nothing, and the output says which memory hides it and the command that goes back. In a
  longer chain (A→B→C), replace the live end C: replacing B leaves both A and C live, and the output says so.
- **A reason belongs to one replacement** (issue-54). `--supersede-note`, or `--note` with
  `mark --superseded-by`, is stored in the same field as `mark --note`. Recording a replacement therefore
  drops the note the replaced memory had, and undoing it, or going back, drops the reason: `history` never
  shows the reason of another replacement, and `brief` never prints one under a memory that is live again.
  Recording the same replacement again keeps the reason unless a new one is given.
- **Memories hidden by an older version.** Up to v3.1.1 a memory could be marked as replaced by itself, or
  two could replace each other, and all of them left recall. `history <ref>` says so and prints the
  `mark … --clear-superseded` command that restores one.
- **`--redact` is an aid, not a guarantee.** It replaces only entities Memoria already knows
  (repository names, project tags) and only inside memories explicitly marked `private`. The export
  summary always reports the `unclassified` count — memories exported verbatim because nobody marked
  them. Code names are deterministic per database (`proj-1a82`), so two exports stay diffable.
- **A state memory is a snapshot, not a fact.** `--verify` (issue-32) is for what someone else or a
  later release can change: merged, deployed, an installed version, a count, a platform setting. It
  cannot be combined with `--durable` on any write path (`remember`, an identical re-run, `mark
  --durable`), because a pinned snapshot that never fades is how a stale state stays in every brief.
  Write the lasting constraint and the snapshot as two notes. The command is stored and shown
  verbatim, on a single line, and Memoria never executes it.
- **Migration 17 adds `memory_attributes.verify_cmd`** (nullable `TEXT`) the first time a writable
  open meets an older database. A runtime older than issue-32 can still read and write the upgraded
  file; it ignores the column. Read-only paths on a pre-17 file treat every memory as having no
  verify command.

## Recall Quality Checks

Start server and inspect tree/hybrid routing metadata:

```bash
./cli serve --port 3917

curl -sS -X POST http://localhost:3917/v1/recall \
  -H 'Content-Type: application/json' \
  -d '{"query":"StreamVue pricing","mode":"tree"}'

curl -sS -X POST http://localhost:3917/v1/recall \
  -H 'Content-Type: application/json' \
  -d '{"query":"StreamVue pricing","mode":"hybrid"}'
```

Look at `meta.route_mode`, `meta.fallback_used`, and `meta.reasoning_path`.

- `route_mode=skipped` means adaptive retrieval intentionally bypassed memory lookup for a trivial query.

You can also inspect aggregated telemetry in stats:

```bash
./cli stats
./cli stats --json
```

Check `recallRouting` for 7-day route counts, fallback rate, and latency percentiles. Once recall outcomes have been reported (adapters do this automatically), a `calibration` block appears — confidence buckets vs mean observed utility, with a monotonicity flag that tells you whether `confidence` actually tracks usefulness. Vector-route counters (`vector` / `hybrid_vector` / `vector_unavailable` / `vector_timeout`) show up once `mode:'vector'` has been used.

Recalls whose top hit came from the semantic index alone record `top_confidence` as NULL and are **excluded from `calibration`** (since v1.25.0, issue-9) — there is no lexical match quality to bucket them by. Before that release they were recorded as `0` and piled into the lowest bucket, which manufactured a "low confidence, high utility" pattern; those rows were not rewritten, so a calibration table spanning the upgrade still contains them. `routeUtility` is unaffected either way — it reads observed utility, not confidence.

A `routeUtility` block appears alongside it once outcomes exist — **this is the one that answers "is semantic recall actually better than lexical?"**:

```
- route_utility: scored=24, best=vector (+0.18)
  - vector: n=11, mean_utility=0.78, mean_conf=0.61
  - keyword: n=13, mean_utility=0.6, mean_conf=0.55
```

Read it carefully:

- `best` and `uplift` are `null` until **two** routes have scored outcomes. One route has nothing to be better than, and reporting it as the winner would imply a comparison that never happened.
- The per-route `n` is the whole basis of the claim. A `+0.18` uplift over `n=2` versus `n=3` means nothing; give it dozens of outcomes per route before drawing conclusions.
- Nothing here is a significance test. It is a readout, not a verdict — the numbers are for you to judge.
- To get `vector` rows at all you need `LIBSQL_URL` plus the `skills/memoria-vector` helper, and queries actually issued with `mode:'vector'`.

For raw recall telemetry rows (HTTP; rows carry `utility_score` / `outcome_kind` / `observed_at` when an outcome was written back):

```bash
curl -sS "http://localhost:3917/v1/telemetry/recall?window=P7D&limit=50"
```

To see which recalls helped nobody, without a server:

```bash
./cli stats --zero-utility --window P30D --limit 20
```

It lists recalls reported with utility 0 or that found nothing; skipped queries are left out. Telemetry stores a query hash by default, so such a row can only be grouped with repeats of the same query. To read later queries back, set this in `<configPath>/config.json`:

```json
{ "telemetry": { "storeQueryText": true } }
```

The text is masked with the same best-effort patterns as git summaries and capped at 200 characters, in `recall_telemetry.query_text`, and it appears in `GET /v1/telemetry/recall` rows. Turning the setting off stops new writes; rows already written keep their text, and no command clears them yet.

To see which recalled memories helped, by how they were found and where they came from (issue-52):

```bash
./cli stats --effectiveness --window P30D
```

A recall now records the memories it returned, in order, and marks the ones only the semantic index found (`recall_telemetry.hit_refs`); a `feedback` that names hits records them with their scores (`recall_telemetry.outcome_hits`, rewritten on every report and `NULL` when a report names none). The report reads those two columns:

- **Sample**: recalls in the window (adaptive-gate skips excluded), how many carry a composition, and how many are older rows without one. Older rows are counted and left out of every figure — they cannot say what they returned. Recalls made by other commands are recorded like any other: the local UI's memory search (`serve --ui`) runs one recall per project at `top_k` 50, and `wiki file-query` runs one. They raise the recall count and the `returned` counts, but nobody reports on them, so they never reach `returned_scored` or any rate.
- **Semantic contribution**: named hits scoring at least 0.5, and how many of them only the semantic index found. This is the figure `routeUtility` cannot give, because the skill sends every recall with `--mode vector` and the keyword route then sees a different set of queries.
- **Sources**: per source (`note`, `git:merge`, `git:release`, `git:commit_range`, `git:branch`, `other`; `git:unknown` when a promoted summary is gone), how often it was returned, how often in explicitly reported recalls, how often named useful, and the rate. Only explicit reports count; the adapter's reuse proxy is left out. A note's `note-`/`noteev-` pair is one memory. Also: which sources the zero-score recalls returned.
- **Coverage**, all time: per source, the recallable memories whose explicit utility averages at least 0.5, out of all recallable memories of that source.

A rate whose base is empty prints `資料不足` in the listing and `null` in `--json`, never 0%. `--effectiveness` and `--zero-utility` are separate reports and refuse to run together. There is no HTTP endpoint for it, and `GET /v1/telemetry/recall` rows do not carry the two columns.

- **Migration 19 adds `recall_telemetry.hit_refs` and `recall_telemetry.outcome_hits`** (nullable `TEXT`, JSON) the first time a writable open meets an older database. Existing rows keep their scores and get `NULL` in both, which is what makes them "older rows" above. An older runtime can still read and write the upgraded file; it ignores the columns.

## Semantic Recall Operations (optional)

`mode:'vector'` is gated by `LIBSQL_URL` and the `skills/memoria-vector` helper. The helper ships as
**source only**; its embedding runtime is an optional separate install:

```bash
# from a checkout
cd skills/memoria-vector && npm install

# from an npm install: dependencies + model go to ${XDG_CACHE_HOME:-~/.cache}/memoria/vector (issue-25)
memoria setup --vector

export LIBSQL_URL="file:/path/to/vectors.db"
export MEMORIA_VECTOR_ENABLE=1              # sync flow embeds each bridge payload into vectors
```

`npm install --omit=dev` in a checkout installs only `@libsql/client` (~24MB) — enough for the `stub`
provider and for ingest plumbing, but the `local` provider needs the full install. `setup --vector`
follows `MEMORIA_EMBED_PROVIDER` the same way: `stub` installs only `@libsql/client` and skips the model.

- Where the helper loads its dependencies from is decided by `skills/memoria-vector/deps.mjs`, and `node deps.mjs` prints the answer: a `node_modules` beside the helper wins (checkout, or an image that bundles it), otherwise `${XDG_CACHE_HOME:-~/.cache}/memoria/vector/<hash>/`, where `<hash>` is taken from the helper's `package-lock.json` and only a directory carrying `.complete` counts.
- First `local` embedding downloads the model (~120MB). With cache-installed dependencies it goes to `${XDG_CACHE_HOME:-~/.cache}/memoria/vector/models/` and `setup --vector` downloads it up front. With a sibling `node_modules`, transformers.js keeps it **inside its own package**, at `node_modules/@huggingface/transformers/.cache/` under the helper, so it goes wherever that `node_modules` goes. A query that hits the download window fails open to lexical (`vector_timeout`) and recovers afterwards.
- `MEMORIA_VECTOR_TIMEOUT_MS` (default 4000) bounds the recall-side helper; warm-cache spawn measures ~1s.
- Compare utility uplift across `route_mode` groups (telemetry + UFL outcomes) to judge whether semantic recall beats lexical for your corpus.

### Three things that will silently give you no semantic recall

**1. The helper's dependencies are never installed for you.** `resolveHelperScript()` finds the
packaged helper at `<dist>/../skills/memoria-vector/vector-recall.mjs`, but installing `memoria`
does not install *that* directory's `package.json` — it is a separate npm project on purpose, so the
~700MB embedding runtime stays opt-in. Until you run `memoria setup --vector` (or `npm install`
inside a checkout's helper), `mode:'vector'` degrades to `vector_unavailable` (fail-open: lexical
recall still answers).

On **v1.23.0 and earlier** the helper was not packaged at all, so an npm install could never resolve
it. There the only route is pointing at a checkout:

```bash
export MEMORIA_VECTOR_RECALL_CMD="/path/to/Memoria/skills/memoria-vector/vector-recall.mjs"
```

That override still works on current versions — useful when you already have a checkout with the
runtime installed and would rather not download it twice.

**2. The runtime is ready, but memories have not reached the vector index.** Choosing semantic recall during interactive `memoria setup`, or running the complete non-interactive flow with `memoria setup --scope global --memoria-home <existing-data-root> --agent none --vector --yes`, builds the tree index, ingests your existing corpus into `<memoria-home>/.memory/vectors.db` (or your explicit `LIBSQL_URL`), and verifies vector coverage and recall routing. A legacy `memoria setup --vector` call without onboarding options still only installs dependencies and warms the model; it does not ingest the corpus or save onboarding settings. Memories added *after* setup via `remember` or `repo sync` are not automatically embedded unless `run-sync-with-enhancement.sh` is used; since issue-37 `remember` says so right after the write, printing the gap with the same count `doctor` reports. The bridge payload derives its scope from `memory_nodes`, so missing tree nodes must be indexed before vector ingest. Since v1.24.0, git promotion automatically indexes its session (best-effort); older databases or a failed auto-build can still have gaps. `memoria stats` reports tree-index coverage. First repair any gap:

```bash
memoria index build                     # picks up every session that has no node yet
memoria doctor                          # with LIBSQL_URL set, inspect vector coverage and its fix
```

Verify coverage rather than assuming it: `memoria doctor` (in a shell with `LIBSQL_URL` set) reports
`vector coverage: embedded=… expected=… missing=…`. When `missing` is above 0, its fix ends in
`Run: <command>` — one line with this install's absolute paths and your data root, which you can paste
as printed (issue-27). It writes the payload to a temporary directory rather than the data root,
uses a dedicated sync target without a cursor so the whole corpus is covered, and exits with ingest's
status. Keep the same `LIBSQL_URL` and `MEMORIA_EMBED_PROVIDER` as the doctor invocation, then run
doctor again to verify `missing=0`.

The payload is the whole corpus, but ingest only embeds rows that are new or whose text changed;
the rest are counted as `unchanged`. On a 2183-row corpus with 2 rows missing, the repair took 1.3s
where it used to re-embed everything (issue-31). Since issue-48 ingest switches a local (`file:`)
store to WAL, where writing never locks semantic recall out; before that a local store used a
rollback journal, each commit blocked readers, and with a slow fsync a recall could wait past its
1.5s limit and fall back to lexical results. A store written by an older release switches on its
next ingest. Rows are still committed one at a time. A remote store's journal mode is
set by its server, and the recall's 1.5s busy timeout applies only to a local store. Back up a local store by copying `vectors.db`
together with its `-wal` and `-shm` files, or while no ingest is running.

When a session has no tree node yet, doctor also reports `tree index` as failing, and the vector
fix starts with `memoria index build`: the payload only carries sessions that have a node, so an
ingest alone would succeed and leave `missing` where it was.

Several sessions can run this at once. Ingests into a local store queue for the file lock, up to 5
minutes per write, so overlap costs time rather than failing; four repairs at once on the same corpus
each finished in 1.8s. An ingest that still ends in `SQLITE_BUSY` has lost those 5 minutes to a
process holding the lock; rerun it after that process finishes.

Switching `MEMORIA_EMBED_MODEL`, or `MEMORIA_EMBED_PROVIDER` between `stub` and `local`, leaves every
text unchanged, so ingest would keep the old vectors. Delete the vector store and ingest the full
corpus again after either change.

With `MEMORIA_DB_PATH` pointing outside `<home>/.memory/sessions.db`, doctor names the path mismatch
and prints no ingest command: the payload builder reads the data root's default database. Use a data
root whose `.memory/sessions.db` is the intended database. Remote libSQL and overridden helpers report
coverage as `not measured`; `read_failed` and `no_local_db` also mean coverage is unknown, not complete.

Counting the store by hand needs `SELECT COUNT(*) FROM memoria_vectors
NOT INDEXED`: without `NOT INDEXED`, stock SQLite counts through libSQL's vector index and returns 0
on a fully populated store.

**3. An upgrade that changes the helper's dependencies needs `setup --vector` again.** `npm i -g
@raybird.chen/memoria@<new>` replaces the whole package directory. Dependencies that `setup --vector`
put in the user cache survive that, and so does the model (issue-25); what moves is the directory
name, which hashes the helper's `package-lock.json`. A release that changes it looks for a directory
that does not exist yet, so recall keeps answering with lexical hits (`vector_unavailable` /
`vector_timeout`) and `doctor` reports the embedder missing, naming the new directory. Run it in a
shell that has `LIBSQL_URL` set — without it `doctor` reports `vector recall: not enabled` as
passing, which reads like all green:

```bash
memoria setup --vector     # installs the new dependency set, reuses the cached model, warms it
memoria doctor             # embedder installed; ingest separately if vector coverage has gaps
```

The warm-up matters: a cold first load measured ~14–17s against ~1s warm, longer than
`MEMORIA_VECTOR_TIMEOUT_MS`, so `setup --vector` pays it rather than leaving the first recalls to
report `vector_timeout`. The previous hash directory (~720MB) stays behind; delete it once no
installed version uses it. Before issue-25 the dependencies lived beside the helper, so **every**
global upgrade wiped them together with the model — a `node_modules` someone installed there by hand
still behaves that way, and still wins over the cache while it exists. The vectors themselves live
in `LIBSQL_URL`, outside the package, and survive any upgrade — no re-ingest is needed.

### Reading vector distances

e5 compresses its cosine range, so **absolute distances mean nothing across queries** — in one real
corpus an unrelated hit scored 0.1485 while a near-paraphrase of a different memory scored 0.1068.
Judge only the *relative* spread within a single query: a genuine match sits visibly below the rest,
whereas a query with no good answer returns a flat band of near-identical distances. This is why
fusion is rank-based (RRF) and why nothing thresholds on raw cosine.

## Git-Aware Memory Operations

Read-only observation of existing git repositories (`docs/issues/issue-1/`). Memoria never
mutates a managed repo: only an allowlisted set of read subcommands runs against it
(`GIT_OPTIONAL_LOCKS=0`), and `scripts/test-repo-noninvasive.sh` asserts byte-identical state.

```bash
./cli repo add /path/to/project          # register (initial scan: recent 200 commits; --scan-history lifts)
./cli repo sync <repo> [--dry-run]       # incremental scan → events → summaries → promotion
./cli repo status <repo>                 # registry + live head/dirty/shallow state
./cli repo summarize <repo> --pending --json     # summary requests awaiting agent enrichment (no diff)
./cli repo summarize <repo> --pending --with-diff --limit 5      # opt back into the diff, cap the batch
./cli repo summarize <repo> --submit <id> --file payload.json   # agent write-back (auto-promotes if eligible)
./cli repo relocate <repo> <new-path>    # re-bind a moved clone (same history required)
./cli repo remove <repo>                 # stop scanning; memories/summaries kept unless --delete-* flags
```

- **Sync cadence**: run `repo sync` at session start/end or on demand; unchanged repos complete
  fast (incremental `--not <previous tips>` walk) and insert nothing.
- **Concurrent syncs (issue-33)**: syncs of one repository take turns, also across processes — one
  CLI per worktree all syncing the same registered repository. Before issue-33 two processes each
  recorded every event (17 `git_events` where one sync records 9). A process takes a lease row in
  `git_sync_leases` (migration 18) for the whole sync, renews it every 15s, and deletes it when done;
  a row nobody renewed for 60s — its holder died — is taken over. A second sync polls for the lease
  up to `MEMORIA_REPO_SYNC_WAIT_MS` (default 120000; a value that is not a positive number of
  milliseconds falls back to the default), then fails with `repository_sync_busy` and
  writes nothing. `--dry-run` waits the same way but never takes the lease: taking it is a write.
  Inside one process (an HTTP server) syncs still queue in memory first.
- **Scan lag**: `brief` shows `未掃描 commit: N` on a repository with commits past its last `repo sync`, and `doctor` lists them under `repo scan`. Since issue-38 N counts only the registered default branch and tags, the changes a merge or a release adds, so it can be smaller than `repo sync --dry-run`'s `new_commits`, which also counts unmerged branches; without a registered default branch, or when that branch is not local, it counts every branch and matches `new_commits`. `brief` also names tags no sync has seen as `未掃描 tag: <names>` (`unscanned_tags` in JSON). It never fails `doctor`: unscanned commits are normal between syncs. `doctor`'s `repo scan` counts commits only, so a repository whose only unscanned change is a tag reads as up to date there; the brief is where unscanned tags are named. An unmeasurable repository is named as `not measured` and stays `null` in brief JSON. A registered default branch that is not where work is merged makes the count miss that work; check it with `repo list` and fix it with `repo add <path> --default-branch <branch>`.
- **Commit-range skeletons**: writing back a merge or release summary dismisses every pending commit-range skeleton whose head falls inside any enriched milestone in that repository (a merge counts only the commits it brought in, `<merge>^1..<merge>`). Skeletons no milestone covers stay pending on purpose; there is no age limit, because one may be work still unwritten. Use `--dismiss-pending --type commit_range` to clear those by hand.
- **Config**: `<configPath>/config.json`, `git.*` block (optional; Zod-validated). Tunables:
  `summarization.{minimumCommits,minimumChangedLines,branchIdleHours,promoteImportanceThreshold,includeDiff,maxDiffBytes,maxContextCommits,maxContextFiles}`,
  `filters.{excludePaths,sensitivePaths}`. `maxContextCommits` (200) / `maxContextFiles` (500) cap
  the summary context lists; truncation is never silent (a warning names the dropped count) and
  `diffstat` always reflects the full range.
- **Release tags**: the previous-release boundary prefers semver comparison; tags that don't parse
  as semver (date stamps, `nightly-2026.0723`, …) fall back to git creatordate order, so an
  explicit `repo summarize --tag` no longer degrades to a whole-repository root..tag range. Note
  `repo sync` still auto-summarizes **semver tags only**.
- **Retention**: `prune --git-observations-days <N>` (in `--all` at 90d) removes superseded ref
  observations, consumed events, and finished scan runs — never `git_commits`, summaries, or
  promoted memories, so SHA traceability survives pruning.
- **Enrichment payload size**: `--pending` omits the diff by default (issue-2 Phase 1). Measured on
  a real branch, the diff was 63–67% of the response — dropping it took one request from 104 KB to
  2.4 KB, which is what makes an automated write-back loop affordable. Add `--with-diff` when the
  commit messages and file list genuinely are not enough, and `--limit` to cap the batch (each
  pending summary rebuilds its own context, so the count multiplies response size).
- **Promotion gate**: a `pending` skeleton is *not* auto-promoted during `repo sync` — regardless of
  summary type or importance, it must be enriched via `--submit` first (empty decisions at
  confidence 0.4 would only dilute the corpus). Explicit `repo summarize --promote` still
  force-promotes regardless, and is the intended escape hatch.
- **Secrets**: sensitive paths are excluded from summary context and secret-like values in diffs
  are masked (best-effort, pattern-based); masking leaves a `sensitive_content_detected` warning
  in the summary metadata. Raw diffs are never persisted. Note masking only applies to diff text —
  it is only exercised when the diff is actually requested (`--with-diff`).
- **Troubleshooting**:
  - `repository_not_found` on sync after moving a clone → `repo relocate`.
  - `repository_identity_mismatch` → the path now holds a different history; re-check the path or `repo add` it as a new repository.
  - Shallow clones register as `limited_history`; after `git fetch --unshallow`, re-run `repo add` — the identity upgrades in place (no duplicate).
  - Failed scans keep their reason in `git_scan_runs` (`status='failed'`); the next sync resumes from the last good state.
  - `repository_sync_busy` → another process is syncing the same repository and did not finish within `MEMORIA_REPO_SYNC_WAIT_MS`; the busy sync wrote nothing, and the message names the holder's pid, host and start time. Rerun after it finishes. (HTTP: `409`.)

## Test Commands (see also `scripts/test-cli-memory.sh` for the no-server memory loop)

```bash
bash scripts/test-smoke.sh
bash scripts/test-bootstrap.sh
bash scripts/test-adapter-runtime.sh
bash scripts/test-no-clone-install.sh
bash scripts/test-mcp-e2e.sh
bash scripts/test-wiki-ingest.sh
bash scripts/test-wiki-build.sh
bash scripts/test-wiki-query-fileback.sh
bash scripts/test-wiki-lint.sh
bash scripts/test-repo-git-exec.sh
bash scripts/test-repo-registry.sh
bash scripts/test-repo-sync.sh
bash scripts/test-repo-events.sh
bash scripts/test-repo-summary.sh
bash scripts/test-repo-promotion.sh
bash scripts/test-repo-edge.sh
bash scripts/test-repo-noninvasive.sh
```

## CI Parity (Local)

```bash
pnpm install
pnpm run check
pnpm run build
node dist/cli.mjs --help
bash -n install.sh
bash scripts/test-smoke.sh
bash scripts/test-bootstrap.sh
bash scripts/test-adapter-runtime.sh
bash scripts/test-no-clone-install.sh
bash scripts/test-mcp-e2e.sh
bash scripts/test-wiki-ingest.sh
bash scripts/test-wiki-build.sh
bash scripts/test-wiki-query-fileback.sh
bash scripts/test-wiki-lint.sh
bash scripts/test-repo-git-exec.sh
bash scripts/test-repo-registry.sh
bash scripts/test-repo-sync.sh
bash scripts/test-repo-events.sh
bash scripts/test-repo-summary.sh
bash scripts/test-repo-promotion.sh
bash scripts/test-repo-edge.sh
bash scripts/test-repo-noninvasive.sh
```

## Release SOP

Patch release flow lives in `RELEASE.md`.

Use it when docs, verification steps, runtime packaging, or release metadata change.

## Backup

```bash
tar -czf ai-memory-backup-$(date +%Y%m%d).tar.gz "$MEMORIA_HOME"
```

## Security Basics

```bash
chmod 700 "$MEMORIA_HOME/.memory"
chmod 600 "$MEMORIA_HOME/.memory/sessions.db"
```

### HTTP server exposure

The `serve` HTTP API has **no authentication, CORS, or rate limiting** by design — it is meant
for local/self-host use. `memoria serve`, `memoria setup --serve` and the background service from
`memoria service install` listen on **`127.0.0.1` only** by default (issue-50; before that release
plain `serve` listened on every interface), so other machines and containers cannot connect.

To accept connections from elsewhere, choose the address explicitly:

```bash
memoria serve --host 0.0.0.0 --port 3917        # flag
MEMORIA_HOST=0.0.0.0 memoria serve --port 3917  # environment (also read by setup --serve)
```

- Precedence: `--host`, then a non-empty `MEMORIA_HOST`, then `127.0.0.1`. An empty `MEMORIA_HOST`
  counts as unset.
- Only IP literals are accepted (`127.0.0.1`, `0.0.0.0`, `::1`, an interface address). A host name,
  `localhost` included, or an address this machine does not have exits 1 before anything listens,
  naming the value and whether it came from `--host` or `MEMORIA_HOST`.
- The startup line prints the bound address (`http://127.0.0.1:3917`, `http://[::1]:3917`), and
  `--json` adds `host` to the `serve` line, as `setup --serve --json` does to its `serve` step.
- When the address is not loopback (anything outside `127.0.0.0/8` and `::1`, including `0.0.0.0`
  and `::`), a warning goes to stderr, also in `--json` mode: there is no authentication, so anyone
  who can reach that address can read and write the memory. Open it only on a trusted network such as
  a container network, or behind a reverse proxy / firewall that enforces access control.
- A container that other containers reach over the container network (the `downstream-http-sidecar`
  deployment) must set `MEMORIA_HOST=0.0.0.0` or pass `--host 0.0.0.0`; without it the API answers only
  inside its own container.
- `memoria serve --ui` always listens on `127.0.0.1`: it refuses `--host` and ignores `MEMORIA_HOST`.
- `memoria service install` writes no host, so the service follows the `127.0.0.1` default.

#### Browser cross-origin requests and DNS rebinding

Listening on `127.0.0.1` keeps other machines out, but a web page open in a browser on this machine can
still reach `http://localhost:3917`. Whatever it writes into memory is later read by agents as context
(recall, brief, the hooks' `additionalContext`), and `POST /v1/sources` makes the server read any local
file it can open. Plain `serve` therefore refuses, before routing (issue-51; status codes and messages in
[API](API.md#requests-the-server-refuses)):

- any request with an `Origin` header (`403`): browsers add it to every cross-origin request that can
  write, including no-cors `fetch` and form posts, while the SDK, `memoria adapter` and curl never send it;
- while bound to a loopback address, a `Host` whose name is not `localhost`, `127.0.0.1`, `[::1]` or the
  address the server is bound to, as its startup line prints it (`403`). A DNS-rebinding page has the
  browser treat the attacker's domain as this server, and its same-origin `GET`s (`/v1/brief`,
  `/v1/repos/{ref}/summaries/pending?with_diff=true`) carry no `Origin`, only that domain in `Host`. Only
  the name is compared, not the port, so an SSH tunnel or `kubectl port-forward` from another local port
  (`ssh -L 9000:localhost:3917`, which sends `Host: localhost:9000`) works unchanged, and so does the
  printed URL of a bind such as `--host 127.0.0.2`;
- a `POST` body without `Content-Type: application/json` (`415`), so any cross-origin write would need a
  CORS preflight, which the server never answers.

Remaining risk, which these checks do not cover:

- **Bound to a non-loopback address** (`--host 0.0.0.0`, `MEMORIA_HOST`), the `Host` check is off so that
  other containers can connect by service name. A DNS-rebinding page in a browser that can reach that
  address can then read memory with `GET`; its writes are still refused, because they carry `Origin`.
  Expose the API only on a network where nobody browses, such as a container network, or behind a
  reverse proxy that enforces access control.
- A reverse proxy in front of a loopback-bound server must send a `Host` named `localhost`, `127.0.0.1`,
  `[::1]` or the bound address (any port) and must not forward the browser's `Origin`; otherwise its
  requests get `403`. Plain port forwarding needs nothing, since its `Host` keeps the local name.
- There is still no authentication: any local program that is not a browser can read and write memory.
- The browser behaviour was measured with Chrome 159 only (issue-51 step 1 and the step-3 rerun);
  Firefox and Safari were not measured. The checks rely on browsers sending `Origin` on cross-origin
  writes and the real host name in `Host`, which the Fetch and HTTP standards require.

#### Known limitation: `localhost` that resolves only to `::1`

Clients default to `http://localhost:3917` (SDK `MemoriaClient`, `memoria adapter` and its hooks,
the curl examples). Where `localhost` resolves to both `::1` and `127.0.0.1`, Node's `fetch` tries
`::1`, is refused, and falls back to `127.0.0.1` through the default `autoSelectFamily` (measured on
Node 22.16.0 and 22.20.0 with `::1` listed first; curl falls back too). Two cases do not connect to a
server on `127.0.0.1`:

- A system whose hosts file maps `localhost` only to `::1`: Node callers such as the SDK and
  `memoria adapter` fail with `ECONNREFUSED ::1`, because there is no IPv4 address to fall back to.
- A Node caller that turns `autoSelectFamily` off (`node --no-network-family-autoselection`, or
  `net.setDefaultAutoSelectFamily(false)` in the program), on a system where `localhost` resolves to
  `::1` first: it tries only `::1`.

Either point the client at `http://127.0.0.1:3917` (`--server` on `memoria adapter`,
`MEMORIA_SERVER_URL`, or `new MemoriaClient('http://127.0.0.1:3917')`), or start the server with
`--host ::1`. macOS was not measured; its default hosts file lists both addresses.

Request bodies are capped at **1 MiB** by default to avoid unbounded memory growth; oversized
requests get `413`. Override with `MEMORIA_MAX_BODY_BYTES` (in bytes) if you legitimately ingest
larger payloads.

## Read-only memory workspace

Run `MEMORIA_HOME=/path/to/data-root memoria serve --ui`. Missing/unreadable schemas fail before listening: initialize or repair deliberately, never point the viewer at another root to hide an error. Use the exact printed 127.0.0.1 address. Browser history may retain query text and ref IDs; theme preferences stay in localStorage. Browsing does not migrate the DB or write BRIEF.md. Explicit search retains local recall telemetry, but performs no utility feedback. `/v1/health` is not exposed by this restricted router and is not a vector-doctor diagnosis. Stop the foreground process to close the viewer.

Cancelling search immediately stops UI updates from that request; an already running Core recall may continue computing, particularly across multiple environment projects. A semantic fallback message means keyword results remain available; use `memoria doctor --json` against the same root to diagnose vector readiness. Reconnecting from an error preserves the selected memory and resolves its actual type rather than treating a temporary disconnection as deletion.
