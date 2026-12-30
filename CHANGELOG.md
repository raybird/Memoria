# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Changed
- **One release package for every platform** (issue-55). Each GitHub Release now carries `memoria-vX.Y.Z.tar.gz`, its `.sha256` and `install.sh`, instead of a separate package for Linux and macOS on x64 and arm64. The four had held the same program since v2.0.0, when SQLite started coming from Node. The package also leaves out `node_modules`, which nothing used, and shrinks from 1.45 MB to 0.34 MB. The npm package is unchanged.
- `install.sh` no longer checks the platform, only the Node.js version. When a package cannot be downloaded it says how to install v3.2.0 and earlier, and an existing install is left as it was.
- Releases are built and tested on Linux only and no longer wait for macOS runners. A separate workflow installs the same package on macOS (Apple silicon) when install-related files change and once a week (issue-56). Intel Macs and Linux arm64 are no longer tested on real machines.

### Compatibility and upgrade
- Scripts that download `memoria-<os>-<arch>-vX.Y.Z.tar.gz` directly need the new name. `install.sh --platform` is still accepted but has no effect and prints a notice.
- Use the `install.sh` attached to the release you are installing: the one from v3.2.0 or earlier cannot install newer versions, and the new one cannot install v3.2.0 or earlier. Installing over an existing copy works and removes its old `node_modules`.

## [3.2.0] - 2026-12-29

### Added
- **`remember` points at memories the new note may have made out of date** (issue-54). After writing a note it lists up to 3 live memories of the same project that use similar words, each with its id, date, opening text and the `mark … --superseded-by …` command to run if the note replaces it; `--json` has the same in `data.similar`. Nothing is marked automatically. It needs no vector index, adds about 0.05 s on a project of 470 memories, and a failed comparison never fails the write. Replayed on a real database, 73 of 76 past replacements would have been listed, and 27% of the notes that replaced nothing would list something.
- **`memoria mark <old> --superseded-by <new>` and `mark <ref> --clear-superseded`** record and undo a replacement between memories that already exist. Until now a wrong `--supersedes` could not be undone.
- **`memoria history <ref>`** lists the whole chain a memory belongs to, the one in force first, with each text, reason and `--supersede-note`. Recall hits that replaced others carry `supersedes_count` (CLI, `--json` and `POST /v1/recall`), and the listing points to `history`.

### Fixed
- **Going back to an earlier decision no longer hides both** (issue-54). After A was replaced by B, writing A again with `--supersedes B` left each marked as replaced by the other, so neither was recalled and the command still reported success. The earlier memory now comes back. Writing it again without the flag says which memory hides it and how to go back.
- **A memory can no longer be replaced by itself.** `remember "<same text>" --supersedes <its own id>` was accepted and removed the memory from recall and brief; it is now refused before anything is written.

### Compatibility and upgrade
- Recording a replacement now drops the note the replaced memory had, including one from `mark --note`, instead of keeping it when no `--supersede-note` is given; undoing a replacement drops its reason. The two share one field, and keeping it made `history` show the wrong reason and `brief` print "no longer used" under a memory that was live again.
- No migration, and the semantic helper's dependencies are unchanged, so `setup --vector` need not be rerun. Rerun `memoria setup` to refresh the deployed skill, which now covers these commands. Without replacement markers, recall output is unchanged; `remember` output changes only when something similar is found.
- Memories an older version already hid this way stay hidden until you decide: `memoria history <ref>` says what happened and prints the `mark … --clear-superseded` command.

### Changed
- `commander` is upgraded to 15 (bundled into the CLI). Every command's help text is unchanged; an error for too many arguments now also lists the extra ones (`Expected 1 argument but got 3: a, b, c.`). Commander 15 needs Node 22.12, below Memoria's own 22.16 floor.
- Build and CI tooling: `esbuild` 0.28.2, `actions/checkout` and `actions/setup-node` v7. `@types/node` now follows the oldest supported runtime (22) instead of 24, so the type check rejects Node APIs that 22.16 lacks; Dependabot skips its major updates, and TypeScript's, which TypeScript 7 needs a deliberate migration for.

## [3.1.1] - 2026-12-18

### Fixed
- **Superseded memories no longer use up recall slots** (issue-53). Each route picked its `top_k` first and dropped superseded memories afterwards, leaving the freed slots empty, so the more often a topic was updated the less recall returned, down to nothing at all. All four modes now leave superseded memories out before picking, and live ones fill the result. Measured on a real database with 120 queries at `top_k` 5, answers cut short went from 14 to 0 (`keyword`), 13 to 0 (`hybrid`) and 16 to 0 (`vector`), and no answer got shorter. This covers the CLI, HTTP, SDK, the local UI's search and `wiki file-query`. Known limit: the semantic helper returns at most 100 index rows per query, and a memory can hold several of them. When superseded memories fill those rows, a memory only the semantic index finds can still be missing; from a `top_k` of about 34 on (the UI search uses 50) there is no room to spare.

### Compatibility and upgrade
- When superseded memories match a query, the other hits can change order or be replaced by better-ranked live ones, and a `keyword` query whose index matches were all superseded now falls back to the literal scan and may return weaker hits instead of none. With `--include-superseded`, or with nothing superseded, results are the same as before.
- `route_mode` and `fallback_used` now describe live candidates only: a vector recall whose lexical matches were all superseded reads `vector`, not `hybrid_vector`. Per-route figures in `routeUtility` are therefore not directly comparable across this upgrade.
- A `tree` or `hybrid` recall no longer marks the index nodes of superseded memories as recently used, so `prune --stale-days` can pick up ones that were never recalled before sooner. Its rules are unchanged.
- No migration.
- **Rerun `memoria setup --vector` once after upgrading** if semantic recall is enabled. The helper's dependencies changed (see Security), so its cache directory has a new name; until the rerun, `memoria doctor` reports the vector embedder as failing and recall falls back to lexical. The old cache directory (about 720MB) is not removed; delete it once no installed version uses it.
- Query vectors from the new embedding runtime differ slightly from the old one (cosine similarity 0.997–0.999 on 202 real memories), so an existing `vectors.db` keeps working without a rebuild. Against an index built by the old runtime, 117 of 120 real queries kept the same top hit and every query kept at least 4 of its top 5; only near-tied neighbours swapped places.

### Security
- **The semantic-recall helper's dependencies are upgraded, clearing ten Dependabot alerts in `skills/memoria-vector`.** `@huggingface/transformers` 4.2.0 → 4.3.2 brings `sharp` 0.35.6 ([GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj), [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c), [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w)), `onnxruntime-node` 1.30.0 with `adm-zip` 0.6.1 ([GHSA-xcpc-8h2w-3j85](https://github.com/advisories/GHSA-xcpc-8h2w-3j85), [GHSA-vwc7-r8mq-g2x9](https://github.com/advisories/GHSA-vwc7-r8mq-g2x9), [GHSA-7q85-xj36-vmfc](https://github.com/advisories/GHSA-7q85-xj36-vmfc), [GHSA-j5f4-cc29-5x44](https://github.com/advisories/GHSA-j5f4-cc29-5x44), [GHSA-p634-w6r4-rjp2](https://github.com/advisories/GHSA-p634-w6r4-rjp2)) and `protobufjs` 7.6.6 ([GHSA-85hq-9rm8-3w8q](https://github.com/advisories/GHSA-85hq-9rm8-3w8q)); `ws`, reached through `@libsql/client`, moves to 8.23.3 ([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)). The helper only embeds memory text and reads a local `vectors.db`, so none of these was reachable from untrusted input in the default setup, but `setup --vector` installed the vulnerable versions.
- `tsx` is upgraded to 4.23.16, whose bundled esbuild 0.28.2 fixes [GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr) (the esbuild development server could read arbitrary files). `tsx` is a development dependency; the published CLI does not include it.

## [3.1.0] - 2026-12-17

### Added
- **`memoria stats --effectiveness` says which recalled memories helped** (issue-52). Recall telemetry kept one score per recall, so it could not tell whether a useful hit came from the semantic index, or which kind of memory a useless recall returned. A recall now records the hits it returned, in order, marking those only the semantic index found (`recall_telemetry.hit_refs`), and `feedback --hits` records the named hits with their scores (`recall_telemetry.outcome_hits`). The report shows, over `--window` (default `P30D`): how many useful named hits (score ≥ 0.5) were semantic-only; per source — CLI notes, git `merge`/`release`/`commit_range`/`branch` summaries, other — how often it was returned and named useful; which sources zero-score recalls returned; and, all time, how many memories of each source were ever rated useful. Only explicit reports count, a note's two ids are one memory, rows written before this release are counted separately and left out, and an empty base prints `資料不足` (`null` in `--json`) rather than 0%. `--json` is supported, and `--effectiveness` together with `--zero-utility` is an error. Recall results, `feedback`, plain `stats` and the HTTP API are unchanged.

### Compatibility and upgrade
- Migration 19 adds two nullable `TEXT` columns to `recall_telemetry` on the first writable open. Older rows keep their scores. An older runtime can still use the upgraded database.

## [3.0.0] - 2026-12-12

### Changed
- **Breaking: `memoria serve` listens on `127.0.0.1` only by default.** The HTTP API has no authentication, yet plain `serve` listened on every interface, so anyone on the same network could read and write the memory; the docs already said it stayed on localhost. `serve`, `setup --serve` and the background service from `service install` now bind `127.0.0.1`. The new `--host <ip>` flag and `MEMORIA_HOST` environment variable choose another address: the flag wins over the variable, which wins over the default, and an empty `MEMORIA_HOST` counts as unset. Only IP literals are accepted; a host name (`localhost` included) or an address the machine does not have exits 1 before listening, naming the value and its source. The startup line prints the bound address instead of always `http://localhost:<port>`, `serve --json` and the `serve` step of `setup --serve --json` gain `host`, and a non-loopback address prints a warning on stderr. `serve --ui` still listens on `127.0.0.1`, refuses `--host` and ignores `MEMORIA_HOST` (issue-50).
- **Breaking: plain `memoria serve` refuses browser cross-origin requests and DNS rebinding.** A web page open in a browser on the same machine could write into memory (a `text/plain` POST or a form needs no CORS preflight, and the server never read `Content-Type`) and, through DNS rebinding, read it back. Before routing and without reading the body, the HTTP API now answers `403` to any request with an `Origin` header; `403` while bound to a loopback address when the name in `Host` is not `localhost`, `127.0.0.1`, `[::1]` or the bound address (the port is not compared, so SSH tunnels and port-forwards keep working; a non-loopback bind skips this check, so containers can still connect by service name); and `415` to a `POST` with a body whose `Content-Type` is missing or not `application/json`. Refusals are `{ok:false,error}` naming the failed check. `serve --ui` keeps its own checks (issue-51).
- `release.sh publish` waits up to 15 minutes, instead of 5, for npm to serve the new version (issue-49). The registry served v2.0.0 about 7m45s after the publish, so the script exited 1 although the release had succeeded. The poll interval (10 seconds) and the `NPM_POLL_ATTEMPTS` / `NPM_POLL_INTERVAL` overrides are unchanged.

### Security
- **zod is upgraded to 4.6.7, fixing [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)** (zod before 4.6.6 can exhaust memory while validating oversized constrained collections). Memoria validates HTTP request bodies and other external input with zod, and the CLI bundles zod into `dist/cli.mjs`, so an installation gets the fix only by upgrading to this release. The `zod` range in `dependencies` now starts at 4.6.6.
- The repository now has a Dependabot configuration (`.github/dependabot.yml`) that checks npm dependencies and GitHub Actions weekly. `skills/memoria-vector` is left out on purpose: the hash of its `package-lock.json` names the helper's cache directory on users' machines, so an automated lockfile update would make every installation rerun `memoria setup --vector`. Nothing shipped changes.

### Compatibility and upgrade
- **A deployment reached over HTTP from another container or host must set `MEMORIA_HOST=0.0.0.0`** (or pass `--host 0.0.0.0`) when upgrading. This covers Memoria run as an HTTP sidecar container that other containers call over the container network (the `downstream-http-sidecar` shape): without the setting the server answers only inside its own container, and callers get connection refused. Open it only on a trusted network; there is still no authentication.
- **Local callers need no change.** The SDK, `memoria adapter` and its hooks keep connecting to `http://localhost:3917`; where `localhost` resolves to `::1` first, Node falls back to `127.0.0.1` (measured on Node 22.16.0 and 22.20.0). On a system that maps `localhost` only to `::1`, or for a Node caller that turns off `autoSelectFamily`, use `http://127.0.0.1:3917` or start the server with `--host ::1` (see the known limitation in `docs/OPERATIONS.md`).
- `memoria service install` writes no host, so an installed service moves to `127.0.0.1` on its next restart after the upgrade; reinstalling is not needed.
- **A caller that sends an `Origin` header, or a request body that is not `Content-Type: application/json`, must change** (issue-51): drop the `Origin` header (only browsers need it) and send JSON bodies as `application/json`, with or without `; charset=utf-8`. A client that connects to a loopback-bound server under another name, for example a reverse proxy passing its own host name through, must send a `Host` named `localhost`, `127.0.0.1`, `[::1]` or the address the server is bound to; the port does not matter. A `POST` without a body (`/v1/wiki/build`, `.../dismiss`) needs no `Content-Type`. The SDK, `memoria adapter` and its hooks, the curl examples and the `downstream-http-sidecar` shape (server-side `node:http` with `application/json`, no `Origin`, reached by service name on a `0.0.0.0` bind) need no change.
- **`curl -d` needs `-H 'Content-Type: application/json'`.** Without it curl labels the body `application/x-www-form-urlencoded`, which now gets `415`. The curl examples in the docs already send the header.
- **A web page in a browser can no longer call the API.** Browsers add `Origin` to a page's cross-origin writes (`fetch`, including no-cors, and form posts), and every request carrying `Origin` now gets `403`. Call the API from a program instead: the SDK, `memoria adapter` and curl send no `Origin`. `memoria serve --ui` is not affected.

## [2.0.0] - 2026-12-08

### Changed
- **Breaking: Node.js 22.16 or later is required, and SQLite now comes from Node itself.** Memoria runs on Node's built-in `node:sqlite` instead of the `better-sqlite3` native addon, so installing no longer downloads a prebuilt binary or falls back to compiling one, and an install cannot break because the binary does not match the Node it runs on. 22.16 is the first release whose `node:sqlite` has FTS5 full-text search and the busy timeout. `engines.node`, `memoria preflight` and `install.sh` all enforce it; `install.sh` used to check only that `node` existed (issue-46).
- Loading `node:sqlite` on Node 22 prints `ExperimentalWarning: SQLite is an experimental feature`. The CLI, `memoria serve` and the skill scripts drop that one warning; every other warning still reaches stderr (issue-46).
- **Semantic recall returns the same rows every time on a store of up to 10,000 vectors.** libSQL's vector index is approximate, and on a small store the same query could return a different subset from one call to the next: with `multilingual-e5-small`, 2 of 12 freshly built 4-row stores sometimes left out a whole note. The helper now searches such stores exactly, which below that size is no slower than the index (about 12 ms at 10,000 rows), and keeps the index for larger ones. `MEMORIA_VECTOR_EXACT_MAX_ROWS` moves the threshold; the helper's output gains `search: "exact" | "index"` (issue-48).
- **Semantic recall no longer fails while a vector ingest is writing.** A local vector store used a rollback journal, so each of the ingest's row-by-row commits locked readers out; when the disk was slow to sync, a recall could wait past its 1.5-second limit, fail with `SQLITE_BUSY` and fall back to lexical results with no error shown. Ingest now switches a local (`file:`) store to WAL, where writing does not block reading; an existing store switches on its next ingest. Copy `vectors.db` together with its `-wal` and `-shm` files when backing it up during an ingest (issue-48).
- The skill reference shipped at `skills/memoria-memory-sync/references/REFERENCE.md` is up to date again: tests and CI point to the source repository's `AGENTS.md` by URL instead of an obsolete two-script list, and recall's `vector` mode, the data model and semantic recall are described as they are now. It also states that `MEMORIA_VECTOR_ENABLE=1` in `run-sync-with-enhancement.sh` runs only when `LIBSQL_URL` is set too, after the enhancement step, so setting it alone embeds nothing (issue-47).
- TypeScript unit tests now run with Node's built-in `node:test` through `tsx`: `pnpm run test:unit` runs every `tests/**/*.test.ts`, `pnpm run check` type-checks them, and the CI static job runs them. No new dependency; the existing `scripts/test-*.sh` end-to-end scripts stay as they are. The shipped CLI is unchanged.

### Compatibility and upgrade
- **Upgrade Node first.** On Node 20 or earlier, or 22 before 22.16, `npm install` warns about `engines`, `install.sh` refuses, and the CLI stops at its first database access with an error naming the 22.16 floor. Node 24 prints no SQLite warning at all.
- **Existing data works unchanged.** A `sessions.db` written by an earlier release is read and written as it is, with no migration or rebuild: the file format is SQLite's, not the driver's.
- **`skills/memoria-memory-sync/scripts/build-mcp-bridge-payload.mjs` and `update-mcp-sync-state.mjs` no longer need `better-sqlite3` either.** They load SQLite through `scripts/sqlite.mjs` in the same directory, which waits up to 5 seconds for another process's lock as `better-sqlite3` did; anything that copies those scripts elsewhere must copy that file too.
- **Release artifacts and Docker images carry no native module.** A `node_modules/better-sqlite3` left in an old install directory is no longer used.

## [1.41.2] - 2026-11-30

### Fixed
- **A merge summary's context holds only what the merge brought in.** A merge stores the merge-base of its parents as its base, and its context was built from `base..merge`, so when the target branch had moved on after the branch was cut, `repo summarize --pending` (and `GET /v1/repos/:ref/summaries/pending`) listed the target branch's own commits, files and diff as part of the merge, and the skeleton counted them: measured on one store, 254 of 422 merge summaries were inflated, one listing 558 commits for a merge that brought in 3. Agents writing the summary took those commits for the merge's and noted other issues it never carried, and with `--with-diff` the merge's own diff could be cut off by `maxDiffBytes`. The commits, changed files, diffstat, diff and new skeletons now cover `<merge>^1..<merge>`, the range covered-skeleton dismissal already used. The stored base and `range_fingerprint` are unchanged, so no merge gets a second summary (issue-44).

### Compatibility and upgrade
- **Summaries already written are not corrected.** A merge summary enriched from the inflated context may end with a sentence naming other issues' commits; its decisions are unaffected. To correct one, resubmit its payload. Skeletons created before the upgrade keep their old counts in the text, while `--pending` rebuilds their context with the new range.
- **`repo summarize --range A..B --type merge` follows the same rule.** A summary of type `merge` is read as "the head is a merge": its context and skeleton cover `B^1..B`, not `A..B`, which is how covered-skeleton dismissal already read it. Give a merge commit as the head, or summarize the range with another type.

## [1.41.1] - 2026-11-27

### Fixed
- **`top_k` is validated the same way on every HTTP and CLI entry.** `POST /v1/recall` and `POST /v1/wiki/file-query` accepted any number, so a negative, fractional or very large `top_k` went straight into recall: a negative one returned a meaningless count, and a huge one made a single query scan a candidate window twice its size. `GET /v1/brief` and the CLI's `--top-k` on `recall`, `brief` and `wiki file-query` refused only non-positive values. All of them now take an integer from 1 to 100 and name `top_k` and the range when refusing (issue-43).
- **`--verify` refuses Unicode format characters.** Bidi overrides and isolates (U+202A–202E, U+2066–2069) made recall and the brief display a command different from the one stored, and zero-width characters, U+FEFF and the soft hyphen were invisible. Every format character (category Cf) is now refused like a control character, and nothing is written; since these characters are invisible, the error names the first refused character and its position, e.g. `found U+200B at character 4` (issue-43).

### Compatibility and upgrade
- **Input that used to return results is now an error.** HTTP callers that send a `top_k` of 0, a negative or fractional number, or more than 100 get `400`; omitting `top_k` keeps the default. `--top-k 2.5` or `--top-k 101` on the CLI exits non-zero, and so does a `--verify` command containing a format character. The hook adapter's `--recall-top-k` goes through `POST /v1/recall`, so it must be an integer from 1 to 100 too: outside that range the recall is refused and, the adapter being fail-open, the hook injects no memories. Valid values behave exactly as before, and stored verify commands are not touched.

## [1.41.0] - 2026-11-27

### Added
- **A summary write-back says whether it reached recall.** `repo summarize --submit` and `POST /v1/repos/:ref/summaries/:summaryId` return `promotion`: `promoted`, `not_eligible`, `already_promoted` or `failed`, and a failure carries its error in `promotion_error`; the CLI prints which one happened. A failed promotion used to be swallowed into `promoted: false`, indistinguishable from a summary that was never eligible. `promoted` is unchanged (issue-41).

### Fixed
- **`repo sync` retries every promotion that failed, not only among the latest 50 enriched summaries.** A write-back whose promotion failed was meant to be picked up by the next sync, but sync looked only at the 50 most recently created enriched summaries, so after a large batch of write-backs an older failure stayed out of recall for good. One summary that still fails no longer stops the rest: sync reports it as a `memory_promotion_failed: <summary id>: <error>` warning and promotes the others (issue-41).

- **Re-submitting a summary that is already in recall updates recall.** The write-back rewrote the summary but left its recall memories — the summary text and one memory per decision — as they were, so a corrected decision stayed in recall and the brief, and the only fix was `remember --supersedes`, which could not touch the summary text. The memories now follow the new payload and `promotion` is `updated`. Decisions are matched by their text: one whose text is unchanged keeps its id, utility and markers and takes a changed reason; one no longer listed is superseded by the summary rather than deleted, and comes back under its old id if listed again; a new one gets a sequence number never used before. The full-text index, tree index and vector payload follow the new text (issue-42).

### Compatibility and upgrade
- **`already_promoted` now means nothing changed.** A re-submit with different content to a summary already in recall returns `updated` instead (issue-42).
- **The first sync after upgrading can promote older summaries.** Any enriched summary that qualifies for promotion but never got it — a past failure, or a commit range or branch summary that clears a `promoteImportanceThreshold` you lowered later — now reaches recall on the next `repo sync`, however old.

## [1.40.2] - 2026-11-27

### Fixed
- **A note's utility counts whichever half was reported.** `remember` stores a note as a session (`note-…`) and an event (`noteev-…`), and `feedback --hits` records utility under the id it is given. Recall keeps one half of a note (issue-34), and its utility weighting, stale and consolidate prune and brief's high-utility block each looked up only their own id, so utility reported on the other half was invisible: a note scored 0 kept its ranking, one scored highly could still be pruned, and consolidate kept the newest child of a topic instead of the useful one. The two halves' counts are now summed when read, so existing data takes effect without a rewrite (issue-40).

### Compatibility and upgrade
- **Rankings, prune results and brief's high-utility block can change for notes that already have utility.** Notes reported under both halves in one feedback (common before issue-34, when recall listed both) now count those observations twice; the mean is unchanged, but such a note reaches brief's two-observation threshold from a single report. The halves are summed column by column, so explicit feedback on either half overrides reuse observations on both, as it already did within one id, and brief then counts only the explicit observations.

## [1.40.1] - 2026-11-27

### Changed
- **`feedback --used` is documented as what it always was: no effect.** The CLI always sends a score, and `used` only derives one when none is given, so the flag never changed what was written; the deployed skill nonetheless told agents to set or omit it. `--help`, the CLI and API guides now say so, and the skill reports a recall run only as a test with `--score` and no `--hits`, which leaves every memory's utility unchanged. The flag is still accepted, and HTTP and SDK behaviour is unchanged (issue-39).

## [1.40.0] - 2026-11-26

### Added
- **`recall` says why it found little.** A `--mode vector` query that ran but matched nothing used to read `route_mode: keyword` with no other trace, so callers concluded semantic recall was broken; recall meta now carries `vector_hits` (`0` in that case). A `--project` naming no memory at all looked the same as an unrelated query; meta now carries `project_known` (`false`). The human listing prints a line for each, and marks hits with relevance below 0.3 as `弱命中`. Hits, ordering, `route_mode` and every other field are unchanged, and both fields are absent where they do not apply (issue-35).
- **`remember` says when semantic recall cannot see the note yet.** `remember` writes the tree index but never the vector store, so with semantic recall enabled a new note was invisible to `--mode vector` with no error until `doctor` ran at wrap-up. After the write, `remember` now checks coverage and, when the index is short, prints `- vector coverage: 缺 <n> 筆…` pointing at `doctor`'s fix; `--json` adds `data.vector_missing`, the same count `doctor` reports. It loads no model and writes nothing to the vector store; nothing changes when semantic recall is off, coverage cannot be measured, nothing is missing, or the index cannot be read (issue-37).
- **`brief` names releases nobody synced.** A tag no `repo sync` has seen is listed on the repository's line as `未掃描 tag: <names>` (newest first by tag date, up to three plus the total), and `/v1/brief` and `brief --json` carry `unscanned_tags`. A release that was published but not synced used to leave the brief's latest summary a version behind with only a commit count next to it (issue-38).

### Changed
- **`未掃描 commit` counts only what a merge or a release adds.** The count now covers the registered default branch and tags instead of every local branch and `HEAD`, so an issue branch checked out in the main worktree no longer shows as unscanned work. Without a registered default branch, or when there is no local branch by that name, it counts every branch as before. `repo sync` still scans every branch (issue-38).
- **The deployed `memoria` skill says how to read recall and when to report it.** It now spells out the `recall --json` shape (`data` is the array of hits; `recall_id`, `route_mode`, `confidence` and `confidence_basis` are in `meta`), says a `[ n/a ]` hit was found by the semantic index alone and has no lexical score rather than a low one, tells a recall run only as a test to report `--score` by hit quality without `--used`, and says a host's own memory does not replace recall. `docs/CLI.md` documents the same envelope and `n/a`. Hosts pick it up after `memoria setup` on the new release (issue-36).

### Fixed
- **`recall` gives each note one slot.** `remember` stores a note as a session (`note-<fingerprint>`) and an event (`noteev-<fingerprint>`), and recall counted both, so a top-5 could hold three distinct memories. Only the higher-ranked of the two is kept now, and the freed slots go to the next distinct memories: when collapsing leaves fewer than `top_k` and the routes filled their window, recall runs them once more at `2 × top_k`. In `vector` mode that second pass reuses the helper's overfetched candidates, so the embedder still runs once per recall. A query with no note pair to collapse returns exactly what it did before (issue-34).

### Compatibility and upgrade
- **`routeUtility` readings are not comparable across this upgrade for hybrid queries that hit a note.** The hybrid label counts only the rows a caller receives; the collapsed half no longer does, so such a query can now read `hybrid_tree` where it read `hybrid_fallback`. Compare route utility within one side of the upgrade.
- When a refill happens, the result is what the routes return at the deeper window minus the collapsed halves, so the other hits in it can differ from the previous release's.
- **`未掃描 commit` can drop after upgrading, and can now be smaller than `repo sync --dry-run`'s `new_commits`.** A repository whose registered default branch is not where work is merged will under-report; check `repo list` and re-register with `repo add <path> --default-branch <branch>`.

## [1.39.0] - 2026-11-18

### Fixed
- **Two processes syncing the same repository no longer record every git event twice.** All worktrees of one repository are a single repository in Memoria, and a skill-style deployment starts one `memoria` CLI per worktree, but `repo sync` was serialized only inside one process. Two concurrent syncs of a repository with a `--no-ff` merge and a tag recorded 17 `git_events` instead of 9 and kept every current ref twice. A sync now also holds a per-repository lease in the shared database (`git_sync_leases`): a second process waits for the first and then runs a sync that finds nothing new. The lease is renewed while a sync runs, so a long sync is not taken over; a lease left by a crashed process expires after 60 seconds and the next sync takes it over.
- **Concurrent `remember` calls no longer lose Daily note entries.** The note was read, extended and rewritten whole, so with 16 processes writing at once some rounds kept 15 of 16 entries. Entries are now appended. A new note appears by hard-linking a private file that already holds the header, so it is never visible without its header and no entry is overwritten; on a filesystem without hard links it falls back to exclusive create. The bytes written are unchanged.

### Added
- **`MEMORIA_REPO_SYNC_WAIT_MS`** (default `120000`) caps how long a sync waits for another process's lease. Past it the sync fails with `repository_sync_busy: …` naming the holder's pid and host, writes nothing, and exits 1; `POST /v1/repos/:ref/sync` answers `409`. An invalid value falls back to the default.

### Changed
- **`repo sync --dry-run` waits for a sync running in another process** before previewing, and never takes the lease itself, since taking it is a write.
- The SQLite lock wait is now set explicitly to 5 seconds (`SQLITE_BUSY_TIMEOUT_MS`), the value better-sqlite3 already used; behaviour is unchanged. A write blocked by another process's lock gives up after about 5 seconds; with the issue-31 rollback the command ends within about 5–10 seconds.

### Compatibility and upgrade
- **Migration 18 adds the `git_sync_leases` table.** The previous release can still read and write an upgraded database, but it ignores the table, so a sync from an older runtime running next to a newer one is not serialized against it. Upgrade every runtime that shares a data root.
- HTTP clients of `POST /v1/repos/:ref/sync` should treat `409 repository_sync_busy` as "retry later".
- The deployed skill and the helper's dependencies are unchanged; `memoria setup` only refreshes the version, and `--vector` does not need reinstalling.

## [1.38.0] - 2026-11-11

### Added
- **State memories carry the command that re-checks them.** `remember "<state>" --verify "<command>"` records a snapshot such as "the release branch is not merged yet" together with a read-only command that confirms it. `recall` prints `⟳ 截至 <date>；據以行動前先跑：<command>` under the hit, and `brief` adds `截至 <date>；據以行動前先跑 <command>`, with the command in a code span, under the entry in the pinned, decision, environment and high-utility blocks, with the command in full. A state memory used to read exactly like a fact, so an agent acted on a branch status or cache size that had long since changed. The date is the memory's UTC date.
- **Memoria never runs the command.** It only stores and prints the string; recall, brief, doctor, stats, mark and the HTTP endpoints were checked not to execute it. When a brief lists any such line, one fixed note after the totals line says the command is only listed, should be run only when it is a read-only check, and its output wins over the memory. A brief with no state memories has no note.
- **JSON and HTTP carry the command.** A recall hit from a state memory has `verify`; `GET /v1/brief` items have `verify` (pinned and high-utility items add `verify_as_of`). Memories without one have no such field.
- **The deployed skill tells agents when to add `--verify` and to re-check before acting.** Its completion criterion: a state the answer relies on was either re-checked with its command or, when the command is not read-only, reported as not re-checked.
- **`BRIEF.md` shows when it was generated in the body**, on the `- 範圍:` line (`｜ 產生於 <timestamp>`). The first-line `generated-by` comment is unchanged.

### Changed
- **`--verify` and `--durable` are mutually exclusive.** A durable memory stays pinned and never fades, which is wrong for a snapshot: `remember --durable --verify`, adding `--verify` to an already-durable note, and `mark <state memory> --durable` all fail and write nothing. Split a constraint and its current state into two memories.
- `--verify` rejects an empty or blank command and any line break or control character (including U+2028, U+2029 and U+0085); Tab is allowed.

### Compatibility and upgrade
- **Migration 17 adds a nullable `memory_attributes.verify_cmd`.** Databases with no state memories recall and brief exactly as before, apart from the visible generation time. A database opened read-only before migration 17 keeps its existing markers.
- **The `- 範圍:` line of `BRIEF.md` changed format** (it gains `｜ 產生於 <timestamp>`). Anything that compared or parsed that line must allow the suffix.
- The previous release can still read and write an upgraded database, but it ignores `verify_cmd` and does not enforce the mutual exclusion, so it can mark a state memory durable. Such a memory shows its verify line in the pinned block.
- Rerun `memoria setup` for your data root to refresh the deployed skill. The helper's dependencies are unchanged, so `--vector` does not need reinstalling.

## [1.37.0] - 2026-11-10

### Fixed
- **Several agents wrapping up at once no longer stall for minutes.** A `remember --type skill` note whose text was long enough failed with `ENAMETOOLONG` after its session was already in the database, leaving a memory with no tree node. The ingest command `doctor` printed could never reach it, so vector coverage stayed short and every agent's wrap-up reran a full re-embed (2183 rows: 135s and 2.6GB each). Long skill notes now get a shortened file name with a hash suffix (short names are unchanged), and a new note whose files fail to write is undone, so retrying it writes it in full.
- **Vector ingest only embeds rows that are new or changed.** Filling 2 gaps in a 2183-row corpus took 1.3s instead of 135s, and four repairs at once took 1.8s each. Rows are still committed one at a time, so semantic recall keeps answering during a large ingest.
- **`doctor` reports sessions missing from the tree index.** A `tree index` line appears only when there is a gap, and the vector coverage fix then runs `memoria index build` first. A healthy `doctor` prints what it did before.

### Compatibility and upgrade
- **`vector-ingest.mjs` output changed.** `embedded` is now the number of rows written in this run, not the number of embeddable entities in the payload; a new `unchanged` field counts rows that were already current. `skipped` is unchanged. Code that read `embedded` as the payload size must add `unchanged`. Exit codes are unchanged.
- Switching `MEMORIA_EMBED_MODEL` or `MEMORIA_EMBED_PROVIDER` no longer re-embeds anything by itself: delete the vector store and ingest the full corpus again.
- The helper's dependencies are unchanged, so `memoria setup --vector` does not need rerunning.

## [1.36.1] - 2026-11-02

### Fixed
- **Vector ingest no longer fails with `SQLITE_BUSY` when another session is using the local store.** Two ingests at once used to kill the second one immediately, leaving memories out of semantic recall until someone reran it. Ingests now wait for each other, up to 5 minutes per write.
- **Semantic recall keeps working during an ingest.** A query that arrived during an ingest's commit fell back to lexical results with no error: 52 of 134 queries in a test on 1600 rows. Recall now waits up to 1.5 seconds for the lock, and the same test had no failures in 129 queries.

### Compatibility and upgrade
- The helper's dependencies are unchanged, so `memoria setup --vector` does not need rerunning. Remote libSQL stores behave as before.

## [1.36.0] - 2026-11-02

### Added
- **`brief` and `doctor` show how far each repository is past its last `repo sync`.** A repository that stops being synced used to look the same as one with nothing new. `brief` appends `未掃描 commit: N`, `doctor` adds a `repo scan` line, and N equals what a sync would discover. `doctor` stays green: unscanned commits are normal between syncs. Brief JSON gains `repositories[].unscanned_commits` (`null` when it cannot be measured).
- **`memoria stats --zero-utility` lists recalls that helped nobody**, reported useless or with no hits, one row each. `GET /v1/telemetry/recall` takes `zero_utility=true` for the same list.
- **`telemetry.storeQueryText` in `config.json` (off by default)** keeps the query text of later recalls, with likely secrets masked and capped at 200 characters, so those rows can be read back. Without it telemetry stores the hash, as before. Rows written earlier stay hashed, and turning it off stops new writes without erasing stored text.

### Changed
- **Writing back a merge or release summary dismisses the commit-range skeletons it covers.** Those skeletons only repeat commit subjects, so nothing else ever resolved them and they stayed in 待增強 forever. Any enriched milestone in the repository counts, so the first write-back after upgrading clears the backlog; `dismissed_covered` reports how many. Skeletons no milestone covers stay pending, and a dismissed one can still be written back.

### Fixed
- **The Antigravity CLI integration now works against a real `agy`.** Checked against `agy` 1.4.4, it never had: the shipped `hooks.json` template was rejected outright, the payload names no event so every hook did nothing, and neither the injected context nor the transcript parsing matched what `agy` uses. Recall now runs once per user message and stays available through the tool loop, and `Stop` stores the model's full final answer.
- **Natural-language Korean and katakana queries find their memories.** Whole sentences such as `배포 절차가 뭐야` used to return nothing unless the query appeared verbatim. Queries with no katakana, hangul or rare ideographs from Extension A tokenize exactly as before, and hiragana stays a separator so grammatical endings cannot outrank content words.

### Compatibility and upgrade
- Migration 16 adds a nullable `recall_telemetry.query_text`. The default telemetry write path is unchanged.
- If you wired `memoria adapter antigravity` from an earlier template, replace that `hooks.json` with the new flat form in `docs/INTEGRATIONS.md`; the old form makes `agy` discard every hook in the file. The documented path is now `.agents/hooks.json`.
- No reindex is needed for the Korean and katakana change.

## [1.35.1] - 2026-10-31

### Fixed
- **`memoria setup` no longer deletes instruction text after a quoted marker.** The managed block was located by the first occurrence of its start marker anywhere in the file, so a `CLAUDE.md` or `AGENTS.md` that merely mentioned the marker lost every line between that mention and the real end marker. Only a marker alone on its line and outside a code fence now delimits the block. If an earlier setup removed text, restore it from `<memoria-home>/.agents/instruction-backups/`.

### Compatibility and upgrade
- Upgrade the runtime, then rerun `memoria setup` for your data root. Files without a quoted marker are rewired exactly as before. A marker line inside a code fence is now treated as an example, so a managed block placed inside a fence is no longer updated and a new block is appended instead. The database schema, recall and brief are unchanged.

## [1.35.0] - 2026-10-31

### Changed
- **Recent decisions in `brief` are now shared across projects.** The `--top-k` slots are dealt one per project, most recently active first, so a burst of writes in one repository no longer evicts every other project from the global brief. Slots left over go round again, and a single-project or scoped brief still lists the newest `--top-k` decisions.
- **Pinned memories keep their full text.** The pinned block now allows up to 800 characters instead of 180, so a constraint no longer loses the command at its end. The cap only stops a very long memory, such as a pinned git summary, from flooding the file every session loads.
- **The high-utility block lists fewer, better-supported memories.** An entry now needs at least 2 observations, memories already pinned are skipped, and a git summary is merged with the decisions promoted from it. Recall ranking and `prune` retention keep their existing thresholds.

### Fixed
- **The brief's decision total now counts the whole window.** `期間決策` and `totals.decisions_in_window` reported the number of listed decisions, which could never exceed `--top-k`. Both now report every live decision in the window; pinned and superseded memories are not counted.
- **Scoped high-utility lists are no longer diluted.** Out-of-scope and duplicate entries used to consume `--top-k` slots before being dropped, so a project could see fewer memories than it had.

### Compatibility and upgrade
- Upgrade the runtime, then regenerate the brief with `memoria brief --global` or `memoria brief`. The database schema is unchanged.
- HTTP `GET /v1/brief` and `brief --json` keep their shape and add `totals.utility_unproven`, the number of memories with a utility signal below the observation threshold. Callers that read `totals.decisions_in_window` as the number of listed decisions should use the length of `decisions` instead, and `high_utility` may be shorter than before.

### Docs and validation
- Updated the CLI guide (English and Traditional Chinese), operations guide, architecture notes and `AGENTS.md`. `scripts/test-brief-scope.sh` now covers slot allocation, the window total, pinned length and the high-utility rules; `scripts/test-cli-memory.sh` follows the new observation threshold.

## [1.34.0] - 2026-10-28

### Changed
- **Host agent skills now link to the data root's skill instead of copying it** (issue-29). `memoria setup --agent claude-code|codex|both` points `~/.claude/skills/memoria` and `~/.codex/skills/memoria` (or `$CODEX_HOME/skills/memoria`) at `<memoria-home>/.agents/skills/memoria` with a symlink (a junction on Windows). That directory is the only real copy, so a plain `memoria setup` for the same data root refreshes every linked host, and each host's binding is visible from the link itself.
- **Reruns, data-root switches and broken links relink without backups.** A host link whose target path ends in `.agents/skills/memoria` and is either a real directory carrying both deployment marks or no longer exists is relinked in place; the old target is never touched. An empty host directory is replaced by the link. A physical copy deployed by an earlier `setup` (both marks in its `SKILL.md` frontmatter) is backed up whole, internal symlinks included, to `<memoria-home>/.agents/skill-backups/<agent>-<timestamp>/` once, then becomes a link. If that copy cannot be removed after its backup, the error names the backup.

### Fixed
- **Unsafe host targets are refused before anything is written.** Handwritten skills, plain files, links to any other location (even a marked one), chained links, symlinked ancestors and a data-root skill directory that is itself a symlink exit non-zero naming the path and the reason, leaving the content byte-for-byte unchanged. A host path that is the data-root skill directory, lies inside it or contains it (for example `CODEX_HOME=<memoria-home>/.agents`) is refused as well; overlap is decided by device and inode, and checked again before any removal, so a host can no longer be turned into a link to itself.

### Compatibility and upgrade
- Upgrade the runtime, then rerun `memoria setup --agent both` (or the host you use) for your existing data root. Each host copy is backed up once and replaced by a link; later runs back up nothing. Edits made through a host path now land in the data-root copy and the next `setup` overwrites them without a backup, so keep customizations in a separate skill directory.
- The JSON `agent-skill` step additionally reports `link`, the canonical directory the host points at. Setup without `--agent` still never touches host directories. The database schema, recall, brief, HTTP/SDK envelope and helper paths are unchanged.

### Docs and validation
- Updated both READMEs, the install guide and the deployed skill/reference for the link layout, the replacement and backup rules and the overlap refusal. Added inner pre-check and outer CLI regression coverage for SCN-001–008 in `test-setup-onboarding.sh` and `test-bootstrap.sh`. Two independent reviews passed; acceptance, evidence and reports are under `docs/issues/issue-29/`. Windows junctions and real host discovery through a symlink were not verified on those platforms.

## [1.33.0] - 2026-10-26

### Added
- **Local read-only memory workspace** (issue-30). Run `memoria serve --ui` against an initialized data root to browse original decision and skill events or sessions, filter exact project/environment scopes, inspect durable/replaced markers, and read full content, reasons, parent sessions and Git provenance. Search is explicitly submitted and names semantic fallback; briefs use the existing scope contract. Light/dark/system themes, keyboard navigation, responsive reading, restorable URLs and recoverable errors support daily use.
- **Restricted UI-mode API and bundled assets.** The viewer binds only to `127.0.0.1`, validates Host/Origin and Fetch Metadata, uses a fixed route/asset allowlist and CSP, and renders memory content as safe text. HTML, CSS and JavaScript ship inside the CLI bundle; npm and release tar installs need no frontend server, CDN or extra runtime dependency.

### Compatibility and upgrade
- The new viewer is opt-in. Plain `memoria serve`, persisted memory schema and recall ranking retain their existing behavior. Browsing does not initialize/migrate the database or write `BRIEF.md`; explicit search may write existing local recall telemetry, without automatic utility feedback. No hooks or background services are installed.
- Upgrade the runtime to a version containing this feature, then use the existing initialized data root with `memoria serve --ui`. There is no UI-specific data migration, model download or vector rebuild. Semantic search uses the existing vector setup and falls back to keywords when unavailable. Browser history can retain query text and memory IDs; local URLs are not public sharing links.

### Docs and validation
- Updated both READMEs and CLI/API guides, installation/operations references, implemented scope and agent CI guidance. Added Core/HTTP regression coverage, isolated browser QA and npm/tar installation checks, including actual offline asset/list/detail verification. Product acceptance and independent review are recorded under `docs/issues/issue-30/`.

## [1.32.0] - 2026-10-23

### Added
- **One setup flow for a usable agent memory installation** (issue-28). Running `memoria setup` in an interactive terminal offers global/project scope, Claude Code/Codex/both integration, and optional local semantic recall. The plan previews the effective data root and file changes before confirmation. Automation can use `--scope global|project`, `--agent claude-code|codex|both|none`, `--vector` or `--no-vector`, and `--yes`; `--interactive` explicitly opens the wizard.
- **Persistent installation settings.** The CLI reads a user-level `install.json` so new processes can reuse the chosen global data root and per-root vector enablement without sourcing shell files. Explicit environment overrides remain authoritative, existing local project memory takes precedence over the saved global default, and each enabled root derives its own local vector store. Authentication tokens are not persisted. `doctor` reports the effective data-root source, including `global-config`.
- **Agent discovery and shared instructions.** Setup deploys the selected host skills and launchers, generates the brief, and wires managed AGENTS/CLAUDE sections while preserving existing rules. Instruction edits and replaced host skill copies are backed up. The complete plan checks data-root files/directories, host targets, settings and ancestor paths before writes; handwritten skills, conflicting files and unknown symlinks are refused. Standard macOS root aliases have explicit handling.
- **Complete semantic onboarding.** Choosing vectors in the wizard or complete non-interactive onboarding installs and warms the model, repairs tree coverage, ingests the whole corpus independently of old sync cursors, and verifies coverage and vector routing. Empty corpora use an isolated probe without leaving synthetic memories in the real database; pre-existing empty local vector files are initialized safely. Core, agent and vector readiness are reported separately, with non-zero failure results and retry guidance.

### Compatibility and upgrade
- Existing explicit setup/JSON automation remains non-interactive. A legacy `memoria setup --vector` call without onboarding options still installs dependencies and warms the model only; use the complete flow to persist choices and ingest existing memory.
- Upgrade the runtime, then use `memoria setup --scope global --memoria-home <existing-data-root> --agent both --vector --yes` to refresh a shared installation with both hosts and semantic recall. Choose the hosts you use; select `--no-vector` for basic mode or `--scope project` for project memory. Review existing explicit `MEMORIA_HOME`/`LIBSQL_URL` overrides, which continue to win over saved settings.
- The SQLite memory schema, recall default mode/ranking, HTTP/SDK response envelope and helper script paths/stdin/stdout are unchanged. The semantic dependency lockfile and model cache layout are unchanged, so existing matching caches can be reused. Setup does not install hooks or a background service by default.

### Docs and validation
- Updated the paired README, CLI and integration guides, installation/operations guidance, architecture contracts and deployed skill for the unified flow. Added isolated onboarding regression tests for cross-root vector isolation, explicit preview paths, per-root disablement, safe preflight, retry and deep ancestor symlink protection, alongside packed npm and tarball installation checks.

## [1.31.2] - 2026-10-23

### Fixed
- **`brief` now prints shared `AGENTS.md` read instructions alongside Claude imports.** Project-scoped output names the consuming repository's instruction files and uses an absolute brief path; global output keeps the data-root-relative Claude import. `CLAUDE.md` imports `@AGENTS.md` plus the generated brief, and spaces in import paths are escaped. The generated brief, JSON envelope, recall behavior and database schema are unchanged.

### Docs
- Shortened both READMEs and moved detailed CLI, HTTP API and SDK/agent integration examples into paired English and Traditional Chinese guides. Document sync checks now validate the guide links and required reference content in both languages.
- Unified repository instructions in `AGENTS.md`, with `CLAUDE.md` importing it. Detailed architecture and memory contracts moved to `docs/agents/architecture.md`.
- Updated installation guidance and the deployed skill/reference to distinguish the global runtime, deployed skill copies, shared project instructions and the generated brief. Corrected operations/specification descriptions for tree indexing, summary promotion and brief scope; refreshed the documented CI checklist.
- Removed accidentally tracked diagnostic archives from the repository.

### Upgrade
- After installing this version, run `memoria setup --memoria-home <existing-data-root>` to refresh the deployed skill and wrapper. Include `--agent claude-code` if you use the Claude host copy. Then regenerate the brief and follow its shared-entry instructions. npm upgrades replace the runtime package; they do not refresh previously deployed skill copies or edit project instruction files.
- The semantic helper's dependency set and cache layout have not changed; this release does not require reinstalling the model or rebuilding existing vectors solely because of the upgrade.

## [1.31.1] - 2026-10-21

No runtime, schema or recall behaviour changed: one `doctor` fix text, one test script, and docs.

### Fixed
- **`doctor`'s vector coverage fix is now a command you can paste and run** (issue-27). With `missing` above 0, the fix described a two-step ingest with paths relative to the package root (`skills/...`) and two placeholders (`<home>`, `<payload.json>`). On a global install the package lives under `$(npm root -g)`, and the payload file is named with a timestamp, so nobody could run it as printed. The deployed memoria skill's wrap-up tells the agent to run the fix doctor prints, so this was the step it had to follow. The fix now ends in `Run: (…)`, one line with this install's absolute paths and your data root, quoted for both bash and dash. It writes the payload to a temporary directory instead of the data root, runs in a subshell so it does not overwrite your shell's variables, and exits with ingest's status. Run it in the same environment as doctor (`LIBSQL_URL`, `MEMORIA_EMBED_PROVIDER`).
  - **It always covers the whole corpus.** The payload builder only takes memory nodes newer than its sync target's cursor, and `run-sync-with-enhancement.sh` advances the default target's cursor after an MCP ingest, whether or not the vector ingest kept up. With the default target, the fix would exit 0, embed nothing, and leave `missing` where it was, failing exactly the people the coverage check exists for. It now uses a dedicated target that nothing ever commits a cursor for.
  - **No runnable command when `MEMORIA_DB_PATH` points elsewhere.** The payload builder always reads `<home>/.memory/sessions.db`, so a command printed under such an override would embed a different corpus. If the counts happened to match, it would turn the check green over memories that never reached the index. doctor names both paths instead.
- **`scripts/test-bootstrap.sh` names the failing `setup --vector` call and shows its output** (issue-26). Five calls captured output with `VAR=$(…)`; under `set -e` a failure ended the script with no message, and the command's own explanation was lost into the variable. v1.31.0's first `release:publish` stopped this way on a full `/tmp` quota, with the log ending at a section heading. A small `cli_ok` wrapper now prints `✗ <step> exited <code>` and the command's output on stderr, which is the only stream that still reaches the log from inside `$(…)`.

### Docs
- `docs/OPERATIONS.md` now verifies coverage through `doctor` instead of a hand-written count. It also corrects the count it suggested: `SELECT COUNT(*) FROM memoria_vectors` needs `NOT INDEXED`, or stock SQLite counts through libSQL's vector index and returns 0 on a fully populated store.

## [1.31.0] - 2026-10-21

### Added
- **`memoria setup --vector` installs the semantic-recall helper's dependencies outside the package, so a global upgrade no longer wipes them** (issue-25). Until now the helper's dependencies (`@libsql/client`, `@huggingface/transformers`, ~723MB) and the e5 model cache lived in `skills/memoria-vector/node_modules` inside the globally installed package, and every `npm i -g` replaced that directory, silently degrading recall to lexical hits. `setup --vector` installs them into `${XDG_CACHE_HOME:-~/.cache}/memoria/vector/<hash>/`, where `<hash>` comes from the helper's `package-lock.json`, downloads the model into `${XDG_CACHE_HOME:-~/.cache}/memoria/vector/models/`, and warms it once, because the first load can outlast the recall timeout. An upgrade that keeps the same lockfile needs nothing. One that changes it resolves to a new directory, which `doctor` reports with `setup --vector` as the fix. It follows `MEMORIA_EMBED_PROVIDER`: `stub` installs only `@libsql/client` and skips the model. npm and the warm-up both run in a staging directory, and the install is marked complete only after both succeed, so a failure, Ctrl-C or kill never leaves something that reads as installed. Failures exit non-zero with npm's or the embedder's actual reason. Old hash directories are not cleaned up; delete one once no installed version uses it. **Upgrade note:** this upgrade itself still replaces the old in-package `node_modules`; if you use semantic recall, run `memoria setup --vector` once after installing this version (with `MEMORIA_HOME` set, or `--memoria-home`, since `setup` also initializes the data root).

### Changed
- **The vector helper resolves its dependencies through `skills/memoria-vector/deps.mjs`** (issue-25). A `node_modules` beside the helper still wins and loads exactly as before, including transformers.js's default model cache location, so a checkout or an image that bundles the helper with its own dependencies sees no change. Only without one does the helper look in the user cache that `setup --vector` fills, and only at a directory carrying `.complete`. The helper scripts stay at the same paths and their stdin/stdout contract is unchanged. `node deps.mjs` prints which location applies, and `doctor` asks it rather than re-deriving the lockfile hash. A relative `XDG_CACHE_HOME` is ignored, as the XDG spec requires.
- **`doctor`'s embedder fix depends on where the helper's dependencies would come from** (issue-25). With nothing beside the helper (the shape of a global install), it names the cache directory for this helper's lockfile and `memoria setup --vector`. With a `node_modules` beside the helper but no `@huggingface/transformers`, it keeps the issue-23 remedy: an in-place `npm install` without `--omit=dev`, then the warm-up.

### Docs
- `skills/memoria-vector/README.md`, `docs/INSTALL.md`, `docs/OPERATIONS.md`, `docs/MCP_INTEGRATION.md` and both READMEs now describe `setup --vector` as the install path for a global install. The upgrade steps added in 1.30.1 are replaced: re-running is needed only when an upgrade changes the helper's dependency set.

## [1.30.1] - 2026-10-21

No runtime, CLI or schema behaviour changed: one `doctor` message, the release script's last stage, and docs.

### Fixed
- **`doctor` now says that a global upgrade wipes semantic recall, and how to bring it back** (issue-23). The helper's dependencies and the e5 model cache both live in `skills/memoria-vector/node_modules` *inside* the globally installed package, and `npm i -g @raybird.chen/memoria@<new>` replaces that whole directory. Recall is fail-open by design, so after an upgrade it keeps answering with lexical hits (`vector_timeout` / `vector_unavailable`) and raises nothing. `doctor` already detected the state (`vector embedder: @huggingface/transformers missing`), but its fix blamed only `--omit=dev` / `NODE_ENV=production`, which nobody suspects right after an upgrade. The fix now names the upgrade, says to reinstall after every one, and gives the warm-up command `echo '{"query":"warm up"}' | node vector-recall.mjs`. The warm-up matters: the first run after a reinstall measured 14–17s against ~1s warm, longer than the recall timeout, so without it the first recalls still report `vector_timeout` and look as if the reinstall did not work. **Upgrade note:** if you use semantic recall, run the steps now in `docs/INSTALL.md` (Method A) after installing this version.
- **`release.sh publish` no longer reports a failed release while npm is still catching up** (issue-24). Its verification compared `npm view @raybird.chen/memoria version`, which is the `latest` dist-tag, immediately after the workflow finished. For a few minutes after a publish that tag still names the previous release, so v1.30.0 died with `npm reports 1.29.1, expected 1.30.0` after publishing successfully, and the GitHub Release and artifact-parity checks queued behind it never ran. Those two checks now run first; npm is asked last, for the exact version (`@<version>`), polled for up to 5 minutes. A timeout still fails, but it says the workflow published, that the tag must not be reused, and which command to confirm with later.

### Docs
- The semantic-recall model cache is not in `~/.cache/huggingface`: transformers.js keeps it inside its own package (`node_modules/@huggingface/transformers/.cache/`), which is why an upgrade removes it too. Corrected in `skills/memoria-vector/README.md` and `docs/OPERATIONS.md`, and upgrade steps were added to `docs/INSTALL.md` and `docs/OPERATIONS.md`.

## [1.30.0] - 2026-10-21

### Added
- **`repo summarize --dismiss <id>` and `--dismiss-pending --type <list>`, plus HTTP `POST /v1/repos/:ref/summaries/:id/dismiss` and `POST /v1/repos/:ref/summaries/dismiss`** (issue-21). Summaries had two states, and for a merge or release the only way out of `pending` was `--submit`, which always promotes into recall — so on a team repository every teammate's merge either sat in the brief's 待增強 count forever (growing with the repo) or had to be enriched into thin memories nobody wrote. `dismissed` means "looked at, not a memory": out of the pending count, never auto-promoted, shown in the brief as 已略過 N, and still reversible with a later `--submit`. Only pending rows move; dismissing an enriched summary, or a pending one already force-promoted with `--promote`, is refused (HTTP 409), and the batch form skips the latter and reports `skipped_promoted`. `--type` is required for the batch — a batch with no type would sweep everything. `isPromotable` now admits `enriched` only, which also closes the path where `sync --from/--to` handed a dismissed commit range back to promotion.
- **`memoria setup --agent claude-code`** also deploys the skill into `~/.claude/skills/memoria`, the only place Claude Code discovers user skills (issue-22). Before this the deployed copy lived under `<memoria-home>/.agents/skills/memoria`, which Claude Code never scans. Each copy now carries a `DATA_ROOT` file naming the data root it was deployed for (an exported `MEMORIA_HOME` still wins); deriving it from the skill's own path, as before, would have resolved to `$HOME` from `~/.claude/skills/memoria`. The target is written only when absent, empty, or a copy whose `SKILL.md` frontmatter carries both `deployment_mode: installed` and `repository: Memoria`; because every deployed template carries those marks, a copy someone made by hand and edited carries them too, so the existing directory is first copied to `<memoria-home>/.agents/skill-backups/claude-code-<timestamp>/` — outside the skills directory, where it would otherwise load as a second `memoria` skill. Anything else (a hand-written skill, a file, a symlink) is refused before anything is written, including the data root. Without `--agent`, `setup` never touches `~/.claude`.

### Changed
- **The deployed skill is rewritten around when to use memory, not how to import a session** (issue-22). Its description now leads with the moments — before starting an issue or feature, after a decision with a reason or a pitfall, after a merge to the main branch or a release — and the body gives each one a command and a done criterion: `recall --mode vector`, `feedback`, `remember`, `repo sync` with `repo summarize --merge` / `--submit`, and a wrap-up that checks vector coverage and regenerates the brief. The old template's triggers covered setup, `sync session.json` and stats only; over ~190 sessions on the maintainer's machine that produced 7 recalls (all keyword mode), and zero remember, feedback or repo sync.

### Fixed
- **`repo summarize --merge <sha>` no longer creates a second summary for a merge `repo sync` already summarized**, or the reverse (issue-20). `sourceRef` is part of the range fingerprint; sync parsed it from the merge message while `--merge` always stored `null`, so the two paths never matched and the extra copy stayed pending forever. Both now use one parser, deliberately unanchored like sync always was, so the fingerprints of ranges already stored do not change. Duplicates created before this version are not merged automatically — dismiss the one still pending.
- **Vector ingest embeds in batches instead of handing the whole corpus to the model at once** (issue-19). Every row in a call is padded to the longest, so peak memory grew with the corpus: one ingest over 771 entities reached 21.9GB and was OOM-killed. Batches of `MEMORIA_EMBED_BATCH` (default 32) keep one process at ~2.5GB whether the corpus is 400 or 1600 entities. Only multi-text calls read the variable, so an invalid value cannot break a single recall query — which, being fail-open, would otherwise have degraded semantic recall to lexical without an error.

## [1.29.1] - 2026-09-07

Release-pipeline only. The published package contents are byte-for-byte what v1.29.0 shipped; no runtime, CLI or schema behaviour changed. The version exists because a publish path cannot be tested without publishing.

### Changed
- **Releases authenticate to npm through trusted publishing (OIDC); `NODE_AUTH_TOKEN` is gone.** v1.29.0's publish step failed on an expired token *after* the tag was public and the GitHub Release created — the worst place in this pipeline to break, because the version number is already spent and the one thing left to do is supply a credential the workflow cannot rotate for itself. The npmjs.com side is now configured (the package's trusted publisher bound to this repository + `release.yml`), so the job authenticates with a short-lived OIDC credential and there is no long-lived secret left to expire. **Deleting the env block is part of the fix rather than tidying up after it**: `${{ secrets.NPM_TOKEN }}` expands to an *empty string* once the secret is removed, and npm then authenticates with that empty token instead of falling back to OIDC — so a half-finished migration fails in a way that reads exactly like a misconfigured trusted publisher, sending the next person to debug the wrong side. npm is upgraded to 12 in the step immediately before publish (Node 22 ships 10.9.x; OIDC needs >= 11.5.1) rather than at job start, so every step above it still builds against the stock toolchain it was tested against.

### Fixed
- **The two installation gate tests no longer inherit the developer's vector environment.** `test-npm-install.sh` and `test-no-clone-install.sh` are the only scripts that assert `doctor`'s `checks.every(ok)`, and both artifacts they exercise deliberately ship the semantic-recall helper as source with **no** `node_modules` — the ~700MB embedding runtime stays opt-in. A maintainer with semantic recall wired into their shell exports `MEMORIA_EMBED_PROVIDER=local`, the closing `doctor --json` inherits it, and the embedder check correctly reports `@huggingface/transformers missing` from an artifact that is not supposed to carry it. A correct diagnosis of the wrong subject, which `every(ok)` cannot distinguish from a real failure. `LIBSQL_URL` leaked the same way and was worse in the no-clone case: that assertion exists to pin issue-12's boundary — vector layer **off**, `every(ok)` must still hold, because an opt-in layer nobody enabled is not an unhealthy install — and the inherited variable switched on the very thing the test was written to observe switched off. In the npm case it had been measuring the maintainer's **real** vector store against the test's temp database (`embedded=92 expected=0`), passing only because the denominator happened to be zero. CI exports neither variable, so both were invisible there and surfaced by blocking this release twice. Fixed with the `unset` lines `scripts/test-vector-recall.sh` has carried for the same reason since v1.22.0; the no-clone script's own `LIBSQL_URL` probe sets it per-command and is unaffected.

- **The release workflow survives a re-run after a partial failure.** `gh release create` fails when the release already exists, which made every step *after* it unrecoverable. Hit for real on v1.29.0: the obvious remedy — fix the credential, re-run the job — died at release creation instead of reaching the publish it was re-run for, leaving a choice between deleting a published GitHub Release and burning a version number. Creation is now idempotent (create, or `upload --clobber` + `edit` when the release exists), and `--clobber` means a re-run also repairs a partial asset upload instead of leaving stale files beside fresh ones.

## [1.29.0] - 2026-08-25

### Added
- **`memoria mark <refId>`** applies long-term memory markers to a memory that already exists (issue-17). issue-5 made `remember` the only way to mark — re-running a note with identical text applies markers without rewriting, because a note id is a content fingerprint of that text. That mechanism structurally cannot reach a git-promoted decision, whose id is `gitdec-<summary>-<n>` and which no note text produces, so **the memories most worth pinning were exactly the ones no CLI could mark**. `upsertMemoryAttributes` was already ref-agnostic; this is the missing surface, not new capability, and it adds no schema. Flags mirror `remember` (`--durable` / `--episodic` / `--sensitivity`) so the two cannot drift. The ref is verified before writing, for the same reason `--supersedes` verifies it: a marker on a ref that names nothing is a silent no-op that still reads as success. This deliberately reverses the "there is no separate `mark` command" note in `AGENTS.md`/`CLAUDE.md`, both updated.
- **`brief` gained a pinned block** for `retention='durable'` memories, exempt from the `--days` window and `topK` (issue-17). The recent-decisions block is ordered by `timestamp` alone, and `impact_level` never entered it — nor could it have: `promoteSummary` hardcodes `'high'` and `rememberNote` hardcodes `'medium'`, so on the maintainer's corpus 31 of 39 decisions read `high` purely because of which code path wrote them. That field records provenance, not judgement, which is why severity now rides on an explicit marker instead. Pinned entries are one line each and leave the recency rotation entirely, so a memory whose value is "knowing it prevents an outage" no longer competes with routine ones for the same ten slots.
- **`brief` resolves the working directory to a registered repository** and writes `<knowledge>/BRIEF-<project>.md` scoped to it, plus an environment-class block that rides along into every project's file (issue-17). Longest-path matching with boundary awareness, scoped to this host. When nothing matches it falls back to the global file and **says so** rather than picking one of several repos. A memory whose `project` is not a registered repository name is environment-class; that classification is derived rather than declared — no new column, no migration — and the cost of deriving it is that registering such a project as a repo silently reclassifies its memories, so the count is reported on every run and the number moving is the signal. A per-project run also prints the exact absolute `@`-line to paste into that repo's `CLAUDE.md`, since the relative form used for the global brief does not resolve from there.

- **`doctor` reports vector index coverage** as `embedded / expected / missing` (issue-18). The failure this catches is not an empty store — it is a store that is SHORT, and it happened twice with no signal: before issue-7 the bridge payload narrowed to 3 of 10 sessions while ingest still answered `{"ok":true}`, and in 2026-08 one new memory's node existed but was never embedded, leaving semantic recall blind to it for eleven days. `missing > 0` fails the check and names the two-step ingest command; a store file that does not exist yet is a measured **zero**, not "unmeasurable", because someone who set `LIBSQL_URL` and never ingested is exactly the person whose semantic recall silently returns nothing. The denominator tracks the helper's `EMBEDDABLE_TYPES` (sessions + decision/skill events + memory nodes) and deliberately **includes** superseded memories, since ingest embeds them too — a denominator that can never be reached is a standing false alarm. Read directly from a `file:` libSQL URL rather than through the helper: that helper's stdin/stdout contract has consumers outside this repository (`docs/HANDOVER.md` §8), and widening it for a diagnostic would put a cross-repo interface at risk for a number; remote URLs report `not measured` instead of guessing. **An unset `LIBSQL_URL` still passes, and so does an overridden helper** — the same judgement issue-12 made, and it is not theoretical: adding this check turned issue-12's own "an overridden helper is not by itself an unhealthy install" assertion red, because with an override the index may not be filled by our ingest path at all, so a short count would not mean what it claims and the remedy printed alongside it would not apply.
- **`mark` now marks both halves of a CLI note** (issue-18). A note occupies two refs and `remember --durable` has always marked both; marking only the one that was named left the halves disagreeing, and recall's decay exemption is looked up per `hit.id`, so the unmarked half kept decaying silently. Refs with no counterpart (a git-promoted `gitdec-`) still get exactly one row — the pair is written only when it names an existing memory. The pairing rule is now one function instead of two copies.
- **The pinned block carries the marker's note** when one was recorded (issue-18), one indented line under the entry and nothing at all when there is none — the block earns its exemption from rotation by staying cheap.

### Changed
- **`brief` run inside a registered repository now writes `BRIEF-<project>.md` instead of `BRIEF.md`.** One global file cannot hold a cwd-filtered result: generation is manual and `CLAUDE.md` `@`-imports a fixed path, so whoever ran it last from whatever directory would decide what every project sees — unpredictable, which is worse than merely unfocused. **`--global` restores the previous single-file, all-projects behaviour in one flag.** An explicit `--project` is unaffected: only *detected* scope changes the filename, so existing callers keep writing `BRIEF.md`.

### Fixed
- **`route_mode` no longer reports `hybrid_fallback` for an answer that came entirely from the tree route.** The flag was computed on the merged candidate set, before `slice(0, topK)`, so a keyword-only row that the slice discarded still flipped the label — announcing a fallback whose results nobody received. It only fires when the tree half fills `topK` on its own, which is why it never showed on this repo's own corpus (measured: `recallTree` yields at most 3 there, because `buildMemoryIndex` writes one topic node per session and the node→session mapping collapses); a downstream whose corpus is homogeneous enough for tree to fill every query saw it on every affected query, with **identical returned ids** either side of the label change. v1.28.1 turned it from rare into common — widening the LIKE fallback gave the keyword half far more to find, nearly all of it then cut by the slice.
  **This matters because `routeUtility` groups observed utility by `route_mode`**: mislabelled queries move tree's good results into the fallback bucket, inflating exactly the comparison that metric exists to make, and `docs/HANDOVER.md` §5 lists accumulating that data as the next priority. ⚠ **Telemetry written before this fix is not comparable across the boundary** — `hybrid_fallback` rows recorded under v1.28.0/v1.28.1 include an unknown share that were pure-tree answers. The decision now uses the rows actually returned, extracted as `hybridUsedKeyword()` so the invariant can be asserted directly: the corpus conditions that trigger it cannot be built through this repo's own indexing path, so an end-to-end test would have had no failing case to pin.

## [1.28.1] - 2026-08-17

### Fixed
- **A Chinese phrase now recalls like its English counterpart** (issue-16). After v1.28.0, Chinese *words* were found and Chinese *phrases* were not, even when both halves sat in the corpus — while the same shape of question in English worked: `記憶` → 5 hits, `召回` → 3, `記憶召回` → **0**, `memory recall` → 3. English multi-word queries got OR semantics; Chinese multi-character queries got "the whole string must appear contiguously". Two mechanisms had to line up for that: a 4-character query yields only boundary-spanning 3-grams (`記憶召`, `憶召回`) that exist nowhere, while the units that carry the meaning are 2 characters and structurally unreachable in a trigram index; and the fallback that catches whatever FTS misses compared `%<entire query>%`, so it could not catch it either. Single words worked only by accident — they are filtered out of the FTS match completely, arriving at the fallback as a one-token query where `%記憶%` happens to be exactly right.
  The `LIKE` fallback now ORs over tokens, keeping the whole query as one of the terms (an exact phrase is the strongest signal on that path, and it preserves behaviour for queries that already matched). Candidates are over-fetched 4× before scoring, because widening the `WHERE` without widening the fetch is self-defeating: the SQL side can only order by recency, so a larger match set would just crowd relevant older rows out before the scorer ever saw them — the same reason `recall-vector.ts` over-fetches before fusion. Measured on the maintainer's corpus with a 12-question set: right answer present 5/12 → **10/12**, every question now returning something.
  **The precision cost is real and was accepted deliberately.** Total returned rows went 11 → 38, and it concentrates on short Chinese queries built from common words: `發版流程` went from 0 hits to 5, of which only 1 is arguably relevant, because `流程` appears all over the corpus. There is no cheap way to separate that from a genuine loose match — the noise scores `relevance` 0.33 while a *correct* hit for `停止伺服器行程要注意什麼` scores 0.18, so any fixed threshold cuts the good one first; doing better needs term-frequency weighting, which this path has no access to. It is accepted because the queries in question previously returned **nothing** (no clean state was degraded), the noise is labelled by `relevance` and `confidence`, and `topK` caps the exposure at five rows.

## [1.28.0] - 2026-08-14

### Fixed
- **Natural-language Chinese queries can find things again** (issue-15). `TOKEN_SPLIT_PATTERN` counts every CJK character as a token character, and Chinese is written without spaces, so a whole question collapsed into **one token** that then had to appear verbatim for anything to match. On the maintainer's own corpus, 12 questions whose answers demonstrably sat in the index returned the right memory 5 times; after this change, 7 — with total hits rising only from 21 to 24, so recall improved without precision collapsing. This is the default path, not a corner: `recall` defaults to `keyword`, and `vector` only runs when explicitly asked for, so nothing was masking it. The failure was invisible by construction — zero hits reads as "no relevant memory", which is indistinguishable from the truth.
  CJK runs are now expanded into overlapping n-grams, **where n is the caller's own `minLength`**. That rule is the substance of the fix, not a detail: `buildFtsMatch` asks for 3 against a **trigram** index, so 3-grams are exactly what it can match as substrings, while `tokenCoverage` and the tree route ask for 2 and compare with `includes`, where shorter windows catch more paraphrases. Simply emitting 2-grams everywhere — the shape that worked for a downstream on its own hybrid/tree route — would have made the `keyword` path **worse than before**: they fall below its length filter, the MATCH string comes out empty, FTS is skipped entirely, and recall drops to a `LIKE %whole query%` that is verbatim by definition. Latin and digit runs are left whole.
  **`confidence` follows the new tokenization** (deliberate, and the alternative was measured): computing coverage over the pre-expansion tokens keeps the old scale but reports `0.00` for hits that are exactly right, which is precisely the pathology issue-9 corrected on the semantic path, re-arriving on the lexical one. The cost is that CJK scores are diluted by windows that can never match, so they sit structurally lower than English ones — `confidence_basis` already names the scale as `lexical_coverage` and never claimed cross-language comparability, but readers should know. Queries that fail for **vocabulary** reasons still return nothing, correctly: asking about 伺服器 when the memory says "server" is not a tokenization problem, and semantic recall is the answer to that.

## [1.27.1] - 2026-08-14

### Fixed
- **`/v1/health` no longer claims the database is corrupt after another process writes to it** (issue-14). On a long-running server, any other process touching the same file — one `memoria remember` inside the same container is enough — made `PRAGMA quick_check` start reporting `malformed inverted index for FTS5 table main.recall_fts`, permanently, until restart. The database was never damaged: the same stale handle went on querying the very index it called malformed, and a freshly opened connection always answered `ok`. So *having performed routine maintenance* was what made the health endpoint report corruption forever, and since `ok` is the AND of every check, the whole signal sat at `false` — the exact "trains people to ignore it" failure this repo argued against for `doctor` in issue-12, arriving from the opposite direction. The root cause is in the driver: better-sqlite3 caches connection-level state that a cross-process write should invalidate and does not, and it is not the statement cache — re-preparing does not clear it, only closing and reopening does. Independently confirmed non-reproducible through Rust/sqlx against the same schema, the same file, and the same cross-process writer, which narrows it to the reading binding. The integrity check therefore opens its own connection and closes it, deliberately outside the pool; **that connection must never be pooled**, since doing so relocates the identical bug somewhere harder to find, and `scripts/test-http-api.sh` now fails if anyone does (long-running server + an external CLI write + `db_integrity` must still pass — verified failing against the pre-fix build).
- **`db_integrity` now reports what the check actually saw.** The failure message was the constant string `PRAGMA quick_check failed`, which discarded the evidence: `.get()` kept only the first of up to 100 result rows, and a `undefined` result collapsed into the same "fail" as genuine corruption, so the two were indistinguishable. The real message — the one quoted above — had been there the whole time and was being thrown away; recovering it took two sessions and roughly a dozen rounds of guessing at something the program already knew. Three outcomes are now distinct: `returned no rows`, `returned N row(s): …` with every row, and `threw: …`. The passing message is unchanged.
- **`verify` no longer dies on the database it was asked to diagnose.** `runVerify` called `initDatabase` outside its `try`, so a genuinely damaged file threw straight out and the operator got one opaque line — `database disk image is malformed` — with no indication of which check failed or whether anything else was intact; `verify --json` did not even emit JSON. Migration failure is now recorded as a `db_migrate` check and the run continues, so the integrity check (which opens its own connection and therefore still works) can name the damage. Exit code is unchanged: a failing check already set it to 1.
- **`db_connect` could appear twice with contradictory results, and `health()` believed the wrong one.** It was recorded the moment the handle opened, so any later statement failing appended a second entry — one `pass`, one `fail`, same id. `MemoriaCore.health()` resolves it with `.find()`, which takes the first, so a database that failed to read still reported `db: 'ok'`. It is now recorded after the schema reads succeed, so the id means what it says and there is only ever one. Found while testing the fix above; both are pinned by a new case in `scripts/test-migrations.sh` that corrupts a throwaway database and requires `verify` to enumerate its checks, each naming the actual cause.

### Corrected
- **v1.27.0's release note claimed something that was refuted minutes after it was written.** That entry ends with "the downstream consumer confirmed phase 1 alone is enough to collapse their CLI-in-container into a sidecar." It is not: once phase 1 shipped and was actually wired up, that deployment reported that endpoint coverage does not help it, because **its agent invokes the CLI rather than HTTP** — so a sidecar would still need a CLI→HTTP shim, and that shim would have to re-implement `recall`'s rendered output, which is the very thing returning `data.markdown` from `/v1/brief` was designed to avoid. The v1.27.0 section is left as written: it is a historical record, and the note is already published to npm and the GitHub Release where it cannot be edited. This entry is the correction. `docs/issues/issue-13/` carries the full reasoning, with the original claim struck through rather than deleted so anyone who read the release note can find it.
- **Two different downstream container deployments were sharing one code name** in `docs/`, which made it impossible to tell which one a passage was about — and they integrate in opposite ways. They are now `downstream-cli-container` (agent invokes the CLI, bundles the vector helper in its own image) and `downstream-http-sidecar` (pure HTTP client; needs neither the CLI nor `MEMORIA_HOME`). The distinction is load-bearing for issue-13: only the CLI-driven one has the problem phase 2 would solve, and the HTTP one already had everything it needed once `GET /v1/brief` landed.

### Changed
- **The release flow is executed by `scripts/release.sh` instead of copied out of a document.** Two commands — `pnpm run release:prepare <level>` and `pnpm run release:publish` — with the CHANGELOG edit in between, which stays manual because release notes carry your wording (`publish` *verifies* the section exists rather than describing how to write it). The reason for the change is the failure it already caused: `bump-version.mjs` printed `git tag vX.Y.Z` followed by `git push --follow-tags`, a pair that cannot trigger a release — that flag pushes only annotated tags, so a lightweight one is dropped in silence, leaving a successful push, an advanced `main`, and no release, with nothing in the output to say so. `RELEASE.md` had the correct `git tag -a` the entire time; the recipe a person follows is the one the tool just printed, not the one in a file they would have to open. `bump-version.mjs` now prints no release commands at all, so nothing is left to disagree with the script. Every guard in `publish` corresponds to a real incident: only version-bump files may be dirty (a release commit once swallowed uncommitted feature work), `build` runs before `release:docs-check` (which asserts `dist/cli.mjs` embeds the new version), the tag is annotated and pushed **by ref**, the release run must *appear* within two minutes (the tag-not-pushed case produces no other signal), and the **downloaded** artifact is re-checked for delivery parity — a green workflow proves the build passed, not that the tarball carries what it should, which is precisely how issue-10 survived three releases.
- **`RELEASE.md` no longer lists artifact contents.** It carried two hand-written inventories, both describing a tarball and an npm package from before `skills/memoria-vector` joined them (npm in v1.23.1, the tarball in v1.26.0) — a third copy of a file list to keep in sync, which is the disease `check-delivery-parity.mjs` exists to cure. It now points at `npm pack --dry-run` and `tar -tf` — asking the artifacts instead of describing them — and states the invariant the checker actually enforces.

## [1.27.0] - 2026-08-13

### Added
- **`GET /v1/brief`** (issue-13, phase 1). `brief` compiles the memory-injection artifact that `CLAUDE.md` pulls in with `@knowledge/BRIEF.md`, and it was reachable only through the CLI — so a containerised deployment could not run Memoria as a sidecar and had to ship the CLI plus the data volume inside the agent container instead. Query params `project` / `days` / `top_k`; non-numeric or non-positive `days`/`top_k` return 400 rather than silently falling back to the defaults the way `queryBrief` does. The response carries the structured `BriefData` **and** the rendered `markdown` in one envelope: the caller that needs this endpoint wants the markdown to inject at session start, and returning data alone would push every consumer into re-implementing `renderBrief` — a second renderer outside this repo, free to drift from the CLI's, which is the failure shape issue-10 and the `bump-version.mjs` recipe were both instances of. Unlike the CLI it **never writes** `<knowledge>/BRIEF.md`: in the sidecar deployment this exists for, that path belongs to the server's container, not the caller's, so the file would be one nobody reads. `GET` rather than `POST`, matching the other read routes. Phase 2 (`--server` on the main commands) is deliberately still open — the downstream consumer confirmed phase 1 alone is enough to collapse their CLI-in-container into a sidecar.

### Fixed
- **`src/server.ts`'s route header no longer carries a stale count.** It read "Routes (12 endpoints)" above a list of 19 — a hand-maintained number that nobody updates, in a file whose whole job is to be the route inventory. The count is gone; the list is the inventory.

## [1.26.2] - 2026-08-13

### Added
- **Packaging now checks delivery parity between the two install routes** (issue-10 follow-up). The fix for issue-10 put the semantic-recall helper back in the tarball; this addresses why it could go missing for three releases without anything noticing. Memoria ships through two independently maintained lists — `package.json` `"files"` for npm and `scripts/package-release-artifacts.sh` for the tarball — and nothing connected them, so v1.23.1 could add the helper to one while the other never heard about it. The tarball's own required-entry list was no defense: a must-contain list only guards entries someone remembered to add, and nobody had added the helper there either. `scripts/check-delivery-parity.mjs` now derives the npm side from `npm pack --dry-run --json` — npm's own answer, rather than a re-implementation of its glob/`.npmignore` semantics that would be one more replica free to drift — and requires every packed path to appear in the tarball or be declared in `DELIVERED_ELSEWHERE` **with a reason**. An unclassified path fails the build. The hand-written `skills/` entries were removed from the required-entry list, since keeping them would rebuild the very list this replaces. Runs inside `release:package`, which both `ci.yml` and `release.yml` already execute, so it fires on every push rather than only at release time. Verified by re-staging the exact issue-10 condition: with the helper copy removed, packaging fails and names all six missing files — including `vector-ingest.mjs`, which was never in the old hand-written list at all.

## [1.26.1] - 2026-08-13

### Fixed
- **The local embedder's error message now names the cause, not just the cure** (issue-11). `@huggingface/transformers` is a **devDependency** of `skills/memoria-vector` on purpose — it is ~850MB, and someone running `MEMORIA_EMBED_PROVIDER=stub` should not pay for a model they never load — but `local` is the **default** provider. Neither fact is a problem alone; multiplied, they mean `npm install --omit=dev` and `NODE_ENV=production` (the standard production recipes, and most container base images) install cleanly and then throw at the first query. The old message said "run `npm install` inside skills/memoria-vector", which reads as a contradiction to someone who just ran exactly that, with `--omit=dev`, and watched it succeed. It now names `--omit=dev` / `NODE_ENV=production` as the usual reason and states the cost of the `stub` escape hatch (no semantic quality), so the trade-off is explicit rather than implied. `skills/memoria-vector/README.md` carries the same warning. **The classification is unchanged** — moving the dependency into `dependencies` would contradict the helper's stated reason for existing ("Deliberately OUTSIDE Memoria's core dependencies"), and `optionalDependencies` only renames the trap from `--omit=dev` to `--omit=optional`; visibility, not relocation, is the fix, and `doctor` already provides the other half (issue-12).
- **`doctor` now says when it *skipped* the embedder probe instead of omitting the line** (issue-12 follow-up). v1.26.0 declined to probe an overridden helper's `node_modules` — correctly, since a helper bundled into someone else's image has a dependency layout we cannot assume, and guessing would manufacture a failure out of a working setup. But it expressed that by printing nothing, and an absent line reads as "nothing to report" rather than "not checked". The gap lands on exactly the wrong people: whoever sets `MEMORIA_VECTOR_RECALL_CMD` is the most likely to be missing the embedder, and they were the one group getting no answer and no hint that a question had been skipped. Found by running the shipped v1.26.0 against a real environment, where the whole check silently vanished. The probe still does not run — the fix is to report the skip (`vector embedder: not checked (helper overridden…)`, passing, since an override is not by itself unhealthy), which is the same no-silent-caps rule the context-truncation paths follow. `VectorLayerReport` gains `embedderUnknownReason` (`overridden_helper` | `provider_needs_no_embedder` | `helper_unresolved`) so the reason for a `null` is data rather than something the renderer re-derives; the addition is backward-compatible.

## [1.26.0] - 2026-08-13

### Added
- **`doctor` reports the optional vector layer** (issue-12). It was six path-existence checks, and semantic recall — the piece most likely to break across an upgrade or a redeploy — was not among them. That matters because every failure on that path is fail-open by design: a missing helper or a missing embedding backend degrades to lexical results, still answers `ok:true`, and leaves `route_mode` as the only clue. New checks cover whether the layer is enabled, whether the helper resolves, and whether `@huggingface/transformers` is present when the local provider is in use; each failure carries a `fix` naming the actual cause (`vector_unavailable` for the first, `--omit=dev` / `NODE_ENV=production` for the second). **An unset `LIBSQL_URL` passes** and reads as `not enabled` — `ok` is `checks.every(...)`, so failing an opt-in feature that was never opted into would hand a red light to every user who does not use semantic recall, which trains people to ignore doctor and is worse than not checking. (Same judgement as issue-7's on `verify`; `scripts/test-no-clone-install.sh` already asserted `checks.every(ok)` on an install with no vector layer, so that existing assertion now guards this boundary.) The diagnosis lives in `core/recall-vector.ts` as `inspectVectorLayer()`, next to the resolution it reports on — a second copy of the search order in a diagnostic would drift and then confidently describe a helper that recall never loads. `DoctorCheck` is unchanged and `--json` stays backward-compatible: "not enabled" is expressed as `ok:true` with an explanatory `value`, not a new state. Also fixes a gap the spec had missed — `resolveHelperScript()` returns `MEMORIA_VECTOR_RECALL_CMD` verbatim without probing it (the caller applies `existsSync`), so a typo'd override would have been reported as a healthy helper; `inspectVectorLayer` repeats the existence check. An overridden helper's `node_modules` is deliberately **not** probed — it may be a copy bundled into someone else's image — and the override is printed on its own line so it is clear which helper was diagnosed.

### Fixed
- **The release tarball now ships `skills/memoria-vector`** (issue-10). `package-release-artifacts.sh` copied only `memoria-memory-sync`, so anything installed through `install.sh` had no semantic-recall helper: `resolveHelperScript()` found nothing, `recallVector` returned `unavailable`, and recall fell back to lexical results **in silence** — no error, no warning, no non-zero exit. v1.23.1 fixed the identical symptom for npm installs by adding the helper to `package.json` `files`; this second install route was left behind, so the same failure survived under a different cause. Copied file-by-file rather than with `cp -R`, mirroring that `files` list, because the helper's `node_modules` is ~850MB of devDependencies that must stay opt-in — and the packaging script now asserts both directions: the three helper entries must be present, and `skills/memoria-vector/node_modules` must not be. `scripts/test-no-clone-install.sh` asserts the files exist *and* that the installed CLI resolves the helper via `doctor --json`; verified failing against the pre-fix packaging script.
- **The release recipe printed by `scripts/bump-version.mjs` could not trigger a release.** Its next-steps output paired `git tag vX.Y.Z` (lightweight, no `-a`) with `git push --follow-tags` — and that flag pushes *only annotated* tags. The lightweight tag was skipped in silence: the push reported success, `main` advanced, and `release.yml` never fired, with nothing in git's output to indicate a tag had been withheld. Hit while releasing v1.25.1. `RELEASE.md` had the correct `git tag -a` all along, which is precisely why this survived — the recipe a person actually follows is the one the script just printed, not the one in a file they would have to go open. Fixed at both ends: the script now prints `-a`, and both it and `RELEASE.md` push the tag **by ref** (`git push origin refs/tags/vX.Y.Z`) instead of relying on `--follow-tags`, so a tag's type no longer decides whether a release happens. Docs-and-tooling only; no runtime or packaged output changes.

## [1.25.1] - 2026-08-13

### Fixed
- **`brief` no longer prints superseded memories** (issue-5 follow-up). `recall` has excluded them since markers shipped, but `queryBrief` never consulted `memory_attributes` — neither the decision query nor the UFL section — so a correction written with `--supersedes` produced the worst possible output: the replaced claim and its own correction listed in the same file, two lines apart, with nothing marking which one is current. That matters more here than anywhere else because `BRIEF.md` is the one artifact loaded into *every* session via `@knowledge/BRIEF.md`, and there is no command to delete a single memory (`prune` handles runtime artifacts and duplicate skills), so filtering here was the only remedy. Reproduced on a real 1.25.0 database: `recall` returned only the current note while `BRIEF.md` listed both. Filtered **in SQL** for decisions (a post-hoc filter would have made `LIMIT topK` yield topK *minus* however many were replaced) and **before `.slice(0, topK)`** for the UFL block, for the same reason. Matching on the event id is sufficient — `remember --supersedes` marks both halves of a CLI note. Both paths are guarded by the existing `memory_attributes` table probe, so a DB predating migration 14 is untouched. No `--include-superseded` counterpart is offered: an auto-loaded derived view must show exactly one version. `scripts/test-memory-attributes.sh` (C) now asserts the brief lists the replacement and not the replaced one — verified failing against the pre-fix build.

## [1.25.0] - 2026-08-10

### Changed
- **⚠ Envelope contract: `meta.confidence` can now be `null`** (issue-9). Semantic recall returned `confidence: 0` on hits it had found *correctly* — the number came from `tokenCoverage()`, a **lexical** measure, applied to the one route whose entire purpose is answering queries that do not quote the memory. The loop was self-defeating: the better the semantic match, the lower the reported confidence. Measured on a real database, a Chinese query with zero literal overlap ranked the right memory first and reported `confidence: 0`; CJK compounds the effect, since `TOKEN_SPLIT_PATTERN` keeps all CJK characters so a whole sentence becomes a single token that must appear verbatim to score at all. The honest answer is that this route cannot measure match quality — e5 cosine is range-compressed (measured 0.017–0.049 between rank 1 and rank 2), so nothing derived from it carries absolute meaning, which is exactly why fusion ranks by position (RRF) instead. A hit found only by the vector index therefore carries **no `relevance` field**, and `confidence` is `null` — "cannot judge", as distinct from `0`, which asserts a genuinely poor match. New `meta.confidence_basis` (`lexical_coverage` | `unavailable` | `no_hits`) names where the value came from, so callers never infer it from `route_mode`. In a fused `hybrid_vector` response both kinds coexist and the basis reports whichever produced the top hit. **Affects only the opt-in vector route**: without `LIBSQL_URL` no response ever changes. Also fixes a downstream distortion — such recalls used to pile into the calibration table's lowest confidence bucket and fake a "low confidence, high utility" pattern; `buildCalibration` already skips non-numeric confidence, so they now drop out instead. Rows written before this release keep their `0` and are not rewritten (telemetry is a historical record). `RFC-semantic-recall.md` §5b had specified `confidence` as the top fused score; that was never implemented and is not adopted here either — a fused value is ~0.0164, which merely replaces one misleading number with another.

### Fixed
- **`scripts/test-vector-recall.sh` no longer inherits the developer's vector environment.** The script asserts the degradation matrix, so it must control every vector variable itself — but on a machine with semantic recall wired into the shell profile, `LIBSQL_URL` / `MEMORIA_EMBED_PROVIDER` / `MEMORIA_VECTOR_RECALL_CMD` / `MEMORIA_VECTOR_TIMEOUT_MS` are all exported. The "`LIBSQL_URL` unset → `vector_unavailable`" case then reached the developer's **real** vector store, whose ids map to no row in the test database, and fell through to `route_mode=keyword`. CI never sets these, so it only bit locally — the same failure mode as the inherited `MEMORIA_HOME` fixed in v1.22.0. Now unset at the top of the script; `MEMORIA_VECTOR_E2E_REAL` is deliberately kept, being the caller's explicit opt-in. The other four scripts that mention vector/route_mode were audited by running them in the same dirty environment: all pass, because they only reference column names or assert the tree route.

## [1.24.0] - 2026-08-10

### Fixed
- **Promoted git memories now reach the tree index** (issue-7). issue-1's design called for promotion to write into `events` so the memory "automatically enters FTS and `buildMemoryIndex`'s existing path" — but only half of that held: FTS is trigger-maintained, while the tree index is a batch command nobody was calling. Two consequences, both silent: `mode:'tree'` recall could not see git-promoted memories *at all*, and the MCP bridge payload (whose scope is derived from `memory_nodes`) quietly narrowed to whatever `remember` had written, so vector ingest covered a fraction of the corpus while still reporting `{"ok":true}`. On a real database that was 3 of 10 sessions — 17 payload entities instead of 104. Promotion now indexes the session it just wrote, at both call sites, deliberately *outside* `promoteSummary`'s transaction (that function stays a pure DB write) and best-effort (a promotion is never undone by an indexing failure). Measured cost: ~3ms per session, flat as the corpus grows.

### Added
- **`stats` reports tree-index coverage** as `memoryIndex { sessions, indexed, missing }`, and the human-readable output warns with a `memoria index build` hint only when `missing > 0`. Databases written before this fix keep their gap until that command runs — this makes the gap visible instead of leaving it to be discovered when `tree` recall or a vector ingest silently returns less than it should. Deliberately not a `verify` check: `VerifyStatus` has no `warn`, `runVerify`'s `ok` requires every check to pass, and `MemoriaCore.health()` calls it — a lagging index would have dragged `/v1/health` to unhealthy, which overstates a condition that FTS recall is unaffected by.

## [1.23.1] - 2026-08-09

### Fixed
- **The semantic-recall helper now ships with the npm package**, so `mode:'vector'` is reachable from a plain `npm install -g @raybird.chen/memoria`. Previously `files` listed only `skills/memoria-memory-sync/`, while `resolveHelperScript()` looks for `<dist>/../skills/memoria-vector/vector-recall.mjs` — so an npm-installed Memoria could *never* resolve a helper and silently degraded to `vector_unavailable` forever, no matter how correctly `LIBSQL_URL` was configured. The exclusion was there to keep the ~700MB embedding runtime out of the package, but that runtime lives in `node_modules`; the helper's own source is a few KB. Only the `.mjs` sources plus `package.json` / `package-lock.json` / `README.md` are added (npm always excludes `node_modules`), taking the published package from 1.20MB to 1.22MB. Installing the helper's dependencies stays a deliberate opt-in step — `cd .../skills/memoria-vector && npm install` — and until you do, recall still fails open to lexical. `MEMORIA_VECTOR_RECALL_CMD` continues to work for pointing at an existing checkout. `test-npm-install.sh` now asserts the helper is reachable at exactly the path `resolveHelperScript()` computes, and that `node_modules` is not packaged.

## [1.23.0] - 2026-08-09

### Added
- **`stats` and `GET /v1/telemetry/recall` now report observed utility per recall route** (`recallRouting.routeUtility`). Both halves of the semantic-vs-lexical question have been shipped for a while — the UFL ruler since v1.18.0 and the `vector` route alongside it — but the readout that actually compares them was missing: `routeCounts` said how often each route ran and `calibration` said whether confidence tracked usefulness, while nothing said which route produced *more useful* memories. This adds mean observed utility grouped by `route_mode`, sorted best-first, with `uplift` as the gap to the runner-up. `best`/`uplift` stay `null` until at least two routes have scored outcomes, because naming a winner among one contestant would imply a comparison that never happened; per-route `scoredQueries` counts are kept visible so "not enough data yet" is legible rather than hidden behind an average. Additive and presentational: the block is omitted entirely until an outcome exists, so existing `stats` output is unchanged.

### Fixed
- **`brief` no longer lists a CLI note twice in its high-utility section.** A note written by `memoria remember` occupies two refs — its synthetic session and its event — and reporting an outcome attributes utility to both, so every such note appeared as two identical lines. They now collapse on their shared content fingerprint, keeping the session half (whose snippet is the plain text rather than the event's JSON payload). Found by actually using the command against a real memory database rather than a fixture.

### Changed
- `scripts/test-pure-functions.sh` joins the CI core group. The pure ranking/retention/calibration helpers (`effectiveUtility`, `computeDecayFactor`, `tokenCoverage`, `buildCalibration`, `buildRouteUtility`) were previously covered only indirectly through e2e flows — which prove the pipeline runs but not that the reuse threshold is 2, or that an explicit signal fully overrides the reuse proxy rather than being averaged with it. Those invariants are what the RFCs commit to, so they are now asserted directly against the functions (43 assertions, tsx driver, still no test framework).

## [1.22.1] - 2026-08-09

### Fixed
- **Re-importing the same session no longer duplicates its `recall_fts` rows** (issue-6). `importSession` used `INSERT OR REPLACE`, and SQLite resolves a key conflict there as an implicit DELETE + INSERT — but that implicit DELETE does not fire the `AFTER DELETE` trigger (`recursive_triggers` defaults to OFF) while the `AFTER INSERT` trigger does fire. Every re-`sync` of the same session id therefore left a stale index row beside the fresh one, and recall returned that memory twice, burning `top_k` slots that should have gone to other hits. Both statements now use a real upsert (`ON CONFLICT(id) DO UPDATE`), which takes the UPDATE path whose trigger correctly replaces the index row; every column is listed, so stored rows are identical to what REPLACE produced. Migration 15 rebuilds `recall_fts` from `sessions`/`events` to clear duplicates that existing databases already accumulated — the index is derived data, so a full refill is lossless and also corrects unrelated drift. Only these two tables have FTS triggers; the other eight `INSERT OR REPLACE` sites in the codebase write to trigger-less tables and are unaffected.

## [1.22.0] - 2026-08-09

### Fixed
- **`scripts/test-no-clone-install.sh` no longer runs against a real memory database.** The script exercises `setup` picking its own data root, so an inherited `MEMORIA_HOME` (exported by a developer's shell profile) both failed the "separated data root" assertion and pointed the test at the developer's actual `~/.memoria` — initialising it, deploying the skill into it, and starting a server against it. CI never sets the variable, so this only bit locally. The script now unsets it up front. Audited the other 30 test scripts the same way: every one of them already scopes `MEMORIA_HOME` to a temp directory.

### Changed
- **Superseded memories no longer appear in recall by default** (issue-5 Phase 2). `memoria remember "..." --supersedes <ref_id>` marks an existing memory as replaced; recall then returns only the current version, because a memory system whose answer to "which one is current?" is "here are both" has not actually resolved the contradiction. Nothing is deleted — `recall --include-superseded` (HTTP `include_superseded: true`) returns them with a `superseded_by` field attached, and `export` never applies the filter since it is the audit path. This is a contract change, but a no-op until something is marked: on a database with no markers, recall output is unchanged.

### Added
- **`memoria recall` / `memoria remember` / `memoria feedback`** (issue-4 Phase 1). The recall, single-note write and UFL utility write-back all existed in `core/` with HTTP and SDK exits, but none of the 17 registered CLI commands could reach them. That is only an inconvenience when a server is running — under skill-style integration (no hooks, no `memoria service`) an agent has bash and nothing else, so memory could be written but never read back and explicit utility had no way in at all. `recall` mirrors `POST /v1/recall` (`--project` / `--scope` / `--top-k` / `--time-window` / `--mode`), `feedback` mirrors `POST /v1/recall/:id/outcome` (`--signal` / `--score` / `--used` / `--hits`), and both print `--json` for machine consumption — human-readable `recall` output shows `relevance` (0–1) rather than the raw bm25-derived `score`, which rounds to `0.000` for every hit. Recall ordering, ranking and envelope are untouched: these are new callers, not new behaviour.
- **Long-term memory markers** (issue-5, migration 14 `memory_attributes`). One sparse side table keyed by `ref_id` — the id space `memory_utility` already uses — carries three markers written through `remember`: `--durable` (an evergreen fact: recall undoes its time-decay and `prune --stale-days` spares it — a 90-day half-life is simply the wrong model for "the user always uses pnpm", and the existing UFL exemption cannot save such a memory until it has accrued observations it may never get), `--supersedes <ref_id>` (see Changed above), and `--sensitivity private` (see below). Re-running `remember` with identical text applies markers without rewriting the memory, which is also how an existing memory gets marked — there is no separate command. Marking is sparse and every consumer probes the table first, so on a database where nothing is marked, recall (all four modes), prune and export are byte-identical to before; verified by replaying an unmarked database against the pre-migration build. `applyMemoryAttributes` deliberately runs *before* `applyUtilityWeighting` so observed utility remains the final arbiter and a mis-marked durable memory can still be pushed down.
- **`export --redact`** (issue-5 Phase 3) code-names known entities — repository names and project tags — inside memories marked `sensitivity='private'`, turning the "version-controlled documents use code names" convention from a rule people have to remember into something the tool does. It is deliberately a lookup over entities Memoria already knows rather than proper-noun detection: no guessing and no false positives, at the cost of covering only what it knows. Code names are deterministic per database (`proj-1a82`) so exports stay diffable, and the export summary always reports the `unclassified` count so it can never be mistaken for a blanket guarantee.
- **`memoria brief`** (issue-4 Phase 2) compiles recent decisions, high-utility memories (UFL) and per-repository state into `<knowledge>/BRIEF.md`. Importing it from `CLAUDE.md` with `@knowledge/BRIEF.md` gives context injection at the start of every session with nothing to execute — the practical substitute for hook-based injection when hooks and `memoria service` are deliberately not in use. Flags: `--project` / `--days` (default 30) / `--top-k` (default 10) / `--out` / `--stdout` / `--json`. It is a derived read-only view — every run overwrites the whole file, the header says so, and generation stays manual so no write path gains a file-output side effect. Optional tables (`memory_utility`, the `git_*` family) are probed before use, so it runs unchanged on a database predating UFL or Git-Aware Memory.
- **`memoria remember <text>`** writes one atomic note without going through a session JSON file, using the same shape `promoteSummary()` writes for git summaries: a synthetic session plus one `DecisionMade` or `SkillLearned` event, so extraction, recall, export and governance pick it up unchanged. Provenance lands in `memory_sources` as `source_type='cli_note'`. Session and event ids are content fingerprints, so re-running an identical note is a no-op — deliberately a *skipped write* rather than a rewrite, because `importSession` uses `INSERT OR REPLACE` whose implicit DELETE does not fire the `recall_fts` delete trigger, and a rewrite would therefore leave a duplicate FTS row and return the note twice. (That trigger gap is pre-existing and also affects re-running `sync` on the same session id; it is recorded in `docs/issues/issue-4/README.md` and not fixed here.)

## [1.21.1] - 2026-07-28

### Fixed
- **`repo summarize --tag` with a non-semver tag no longer degrades to a whole-repository range** (issue-3). The previous-release lookup only understood `v1.2.3`-style names; anything else (date stamps, `nightly-2026.0723`, …) found no previous tag and silently fell back to root..tag — on a real repository that meant a 542-commit / 1065-file "release" whose context ran to 157 KB with the diff unavailable. Semver comparison still wins when it applies; otherwise the boundary now comes from git creatordate order (`for-each-ref`, read-only). A genuine first release keeps its root..tag meaning. `repo sync` is unchanged — it still auto-summarizes semver tags only.

### Added
- **Summary context caps**: `git.summarization.maxContextCommits` (default 200) and `maxContextFiles` (default 500) bound the `commits[]` / `changed_files[]` lists in summary context — even a correctly-based huge range measured 58 KB + 98 KB. Truncation is never silent (a warning names kept/total) and `diffstat` always reflects the full range.

## [1.21.0] - 2026-07-28

### Changed
- **`repo summarize --pending` no longer ships the diff by default** (issue-2 Phase 1). The diff was 63–67% of a measured response and enrichment rarely used it; one real request dropped from 104 KB to 2.4 KB, which is what makes an automated agent write-back loop affordable. Opt back in with `--pending --with-diff` (HTTP `?with_diff=true`, SDK `repoPendingSummaries(ref, { includeDiff: true })`). New `--limit` / `?limit=` caps the batch (default 20 as before) — each pending summary rebuilds its own context, so the count multiplies response size.
- **No `pending` summary skeleton is auto-promoted during `repo sync`** (issue-2 Phase 2 + R1). Two paths previously let one through: §7.6 passed `merge`/`release` unconditionally, and any skeleton scoring at or above `promoteImportanceThreshold` (default 0.7) passed on importance alone. A skeleton is deterministic output — commit subjects only, empty `decisions`/`known_limitations`/`risks`, confidence 0.4 — so it now has to be enriched (`--submit`) before it can reach the recall corpus, whatever its type or score. Explicit `repo summarize --promote` is unchanged: it still force-promotes regardless of eligibility, and is the intended escape hatch.

### Documentation
- `docs/OPERATIONS.md` + `AGENTS.md`: pass `project` on recall when several repositories are registered — promoted git summaries use the repository name as their project, so an unscoped query mixes repositories (measured: an unrelated repository's decision reached the top 5 at score 0.383; scoped, the right decision came back at 0.936).

## [1.20.0] - 2026-07-16

### Added
- Native no-clone release artifacts for Linux and macOS on x64 and arm64. The tag workflow packages and exercises each artifact on a matching GitHub-hosted runner before publishing; `install.sh` auto-detects the Node runtime platform, supports URL preview/explicit platform routing, and has a shell contract test for all four targets.
- Per-user background service management for macOS and Linux: `memoria service install/start/stop/status/uninstall` writes a LaunchAgent or `systemd --user` definition without sudo. Installed services use an absolute Node executable and bundled CLI path so launchd/systemd do not depend on interactive shell `PATH`; lifecycle rendering and command sequences are covered for both platforms with mock-based tests.

### Fixed
- npm/npx installed mode now deploys the agent skill wrapper against the packaged `dist/cli.mjs` launcher instead of assuming the no-clone-only `bin/memoria` layout; repo-mode detection also works when running directly through `tsx`, and generated wrappers safely quote paths containing spaces.

### Changed
- Human-readable `memoria setup` output now reports the resolved data root, database, deployed skill, and server URL without changing the existing `--json` automation contract.
- Added a packed npm installation E2E and an Ubuntu/macOS CI matrix; release tags now test the npm artifact before publishing.

## [1.19.0] - 2026-07-13

### Added
- **Git-Aware Memory v1**（issue-1，docs/issues/issue-1/）— 非侵入式 Git 專案工程記憶：
  - `repo add/list/status/sync/summarize/relocate/remove` CLI 命令與 HTTP `/v1/repos/*` endpoints；SDK 對應方法。
  - 唯讀 git 執行層（規格 §5 白名單於 runtime 強制，`GIT_OPTIONAL_LOCKS=0`）；fingerprint 身份以 root commit 為主，shallow clone 降級為 `limited_history` 並於補齊歷史後就地升級。
  - 增量掃描（`git_commits`/`git_refs`/`git_scan_runs`，Migration 9–10）、快照差異事件（`git_events`，Migration 11，含 history rewrite 偵測 + lazy patch-id、`repo sync --dry-run` 零寫入）。
  - Summary pipeline（Migration 12）：deterministic range 分組 + trivial filter（重要檔案例外）+ 敏感路徑排除/secret 遮罩；merge/release/branch 摘要；摘要為結構化輸出，`repo summarize --pending`/`--submit` 供 host agent 回寫增強（Zod 驗證）。
  - Memory promotion（Migration 13）：高價值摘要升級為既有 recall 語料（session + DecisionMade events → FTS），`memory_sources` 保存 SHA 溯源、`memory_checkpoints` 記錄里程碑；recall hits 附 `source`（repository/branch/tag/base_sha/head_sha/summary_id）。
  - `prune --git-observations-days`（`--all` 預設 90d）清理過期 ref 觀察/已消化事件/完成的 scan runs，不動 commits 與摘要。
  - `<configPath>/config.json`（`git.*` 區塊，Zod 驗證，選用）為本 repo 首個設定檔。
  - 測試：`scripts/test-repo-*.sh` 八支 e2e（CI 新增 `repo` 測試群組），含非侵入性總驗收（完整流程後 git 狀態 byte-identical）。

## [1.18.0] - 2026-07-07

### Added
- **Semantic recall (`mode:'vector'`)** — opt-in semantic retrieval on top of the MCP/libSQL optional mode (`docs/RFC-semantic-recall.md`, status `phase-1-shipped`). Memories are embedded locally (`multilingual-e5-small`, chosen by a Traditional-Chinese/English/cross-lingual spike: 5/6 vs 2/6 for English-only MiniLM) and stored as libSQL **native vectors** (`F32_BLOB` + `vector_top_k`), bypassing `mcp-memory-libsql` (text-search only). Recall = lexical floor + RRF fusion, fully fail-open: no `LIBSQL_URL`/helper/timeout ⇒ lexical-only with `route_mode: vector_unavailable|vector_timeout`. Heavy deps live in `skills/memoria-vector/` (spawned via `node:child_process`; core gains **zero** runtime dependencies; Memoria-only mode untouched). New env: `MEMORIA_EMBED_PROVIDER`, `MEMORIA_EMBED_MODEL`, `MEMORIA_VECTOR_ENABLE`, `MEMORIA_VECTOR_TIMEOUT_MS`, `MEMORIA_VECTOR_RECALL_CMD`. Covered by `scripts/test-vector-recall.sh`.
- **Recall utility feedback loop (UFL), Phases 0–3** (`docs/RFC-utility-feedback.md`, status `phase-3-shipped`):
  - Phase 1: every successful `recall()` returns `meta.recall_id`; `POST /v1/recall/:id/outcome` + SDK `recordRecallOutcome` write observed utility back (Migration 6: `utility_score`/`outcome_kind`/`observed_at` on `recall_telemetry`); adapters report lexical-reuse utility automatically (fail-open).
  - Phase 2: confidence×utility calibration (bucketed `meanConfidence`/`meanUtility` + monotonicity flag) in `memoria stats` and `GET /v1/telemetry/recall` — presentational only, hidden until outcomes exist.
  - Phase 3: per-memory utility attribution via outcome `hits[]` (Migration 7: `memory_utility`); utility-weighted recall ranking (down-weight only, ≥2 observations required, byte-identical at zero data) and prune retention (stale/consolidate spare high-utility memories); explicit host feedback (`signal:'explicit'`, Migration 8) accumulates separately and overrides the reuse proxy; SDK `markRecallUseful`. Covered by `scripts/test-utility-ranking.sh` + extended prune/http/migrations tests.
- HTTP request bodies are capped (`MEMORIA_MAX_BODY_BYTES`, default 1 MiB) — oversized requests get a clean `413` instead of unbounded buffering.
- `install.sh` verifies the release tarball's SHA256 (`.sha256` artifact published by the release workflow) and validates `--version` format; release packaging emits the checksum file.

### Changed
- CI now runs as four parallel jobs (static checks / e2e matrix core–adapters–wiki–http-mcp / Node 18 smoke / release-artifact check).
- `--version` is injected at build time (esbuild define) with a package.json fallback in dev.
- `withDb` supports read-only pooled connections (`ro:`/`rw:` pool keys); read paths open the DB read-only.
- Keyword recall internals dedup'd (`buildSnippet`/`buildScopeClause`); `tokenCoverage`/`tokenizeQuery` moved to pure `core/utils.ts` so adapters don't pull in `better-sqlite3`.

## [1.17.0] - 2026-07-03

### Fixed
- **Antigravity CLI adapter now matches the real hook contract** (it was previously guessed and effectively non-functional). Verified against Antigravity's hook docs: Antigravity delivers no `prompt` / `last_assistant_message` payload fields — both the user prompt and assistant reply are read from `transcript_path` (like Claude Code) — and its output schema rejects a nested `hookSpecificOutput` wrapper. The adapter is now transcript-based and emits **flat** top-level `additionalContext`. (The remaining assumption is the transcript line format; capture a real payload to confirm — see below.)

### Added
- `MEMORIA_ADAPTER_DEBUG=<file>`: when set, `memoria adapter <name>` appends each raw hook payload (one JSON line) to the file. Use it to capture the real stdin shape from a host CLI and verify adapter field mappings against reality.
- `src/adapter/transcript.ts`: shared JSONL transcript parsing, now used by both the Claude Code and Antigravity adapters.

### Changed
- The Codex CLI adapter's field mapping was verified against Codex's official hook docs (`hook_event_name`, `UserPromptSubmit`+`prompt`, `Stop`+`last_assistant_message` string|null, `hookSpecificOutput.additionalContext`) and confirmed correct — comment updated, no logic change.

## [1.16.3] - 2026-07-03

### Changed
- Decision/Skill event field extraction (title, rationale, impact level, skill name, success rate, examples, …) is centralized in `src/core/extract.ts` (`parseDecisionEvent` / `parseSkillEvent`), replacing three copies of the same JSON-field heuristic in sync (markdown generation), recall (tree indexing), and telemetry (governance review). Behavior is unchanged; the standalone MCP bridge script keeps its own copy (separate Node runtime).

## [1.16.2] - 2026-07-03

### Changed
- HTTP request bodies for all POST endpoints (`/v1/remember`, `/v1/recall`, `/v1/sources`, `/v1/wiki/file-query`, `/v1/wiki/lint`) are now validated with Zod at the boundary instead of ad-hoc field-presence checks plus `as` casts. Malformed payloads — a wrong-typed field, an invalid `mode` / `kind` / `type` enum value, or a non-array `events` — are rejected with a descriptive `400` before reaching core, rather than being cast through and potentially crashing it. Valid requests are unaffected. Covered by new `test-http-api.sh` assertions.

## [1.16.1] - 2026-07-03

### Fixed
- The adaptive recall gate no longer over-skips short CJK queries. Its length threshold counted every character equally, so an information-dense query like `連線池設定` (5 chars) fell under the 8-character floor and was skipped without recalling. CJK characters (ideographs, kana, hangul) are now weighted, so short meaningful CJK queries recall while short ASCII fragments, greetings, and common Chinese confirmations still skip. ASCII query behaviour is unchanged.

## [1.16.0] - 2026-07-03

### Added
- Schema migration upgrade regression test (`scripts/test-migrations.sh`) and HTTP endpoint contract test (`scripts/test-http-api.sh`), both wired into CI. The migration test exercises the previously-untested path of upgrading a *populated* pre-migration database — DDL re-application, data backfill (`recall_fts`, telemetry columns), row preservation, and idempotency. The HTTP test covers `GET /v1/sessions/:id/summary`, `POST`/`GET /v1/sources`, and `POST /v1/wiki/build|file-query|lint` plus their 400/404 error paths (also covering the `summarizeSession` / `listSources` read methods).

### Changed
- The Codex, Antigravity, and Claude Code hook adapters now share a `StdinHookAdapter` base (new SDK export) that centralizes hook-event dispatch, recall + prompt-buffering on inject, dedupe + write on stop, and injected-context formatting. Each concrete adapter now only declares its event names, conversation-id default, turn extraction, and output shape — removing the ~90% duplication between them with no behavior change.

## [1.15.1] - 2026-07-02

### Fixed
- Agent hook adapters (Codex / Antigravity / Claude Code) now deduplicate writes across hook processes. Each `memoria adapter <name>` invocation is a separate short-lived process, so the previous in-memory throttle state reset every time and a duplicate `Stop` (double-fire / re-run) re-wrote the same turn. Throttle/dedupe state now persists per conversation — under `MEMORIA_ADAPTER_STATE_DIR`, else `$MEMORIA_HOME/.memory/adapter-state`, else the system temp dir — keyed by a turn content hash: identical repeats are skipped while distinct turns always write (no turn is dropped). The previously-dead `dedupeWindowSec` config now bounds this dedupe window (0 = always skip an identical repeat).
- Codex / Antigravity `Stop` turns now carry the user prompt. The prompt from `UserPromptSubmit` / `PreInvocation` is buffered and read back on `Stop`, so persisted `ConversationTurn` events contain both `user` and `assistant` text instead of `user: ''` (which degraded later recall relevance).

## [1.15.0] - 2026-07-02

### Added
- Recall telemetry now records a privacy-preserving `query_hash`, query `token_count`, and the calibrated `top_confidence` per query (migration `recall_telemetry_add_query_metrics`). `stats.recallRouting` / `GET /v1/stats` gain `zeroHitRate` and `avgConfidence` computed over non-skipped queries; `GET /v1/telemetry/recall` rows expose the new per-query fields. `/v1/telemetry/recall` gains its first end-to-end test coverage in `test-smoke.sh`.

### Changed
- Recall `meta.confidence` is now the top hit's decay-free match quality — a new per-hit `relevance` field (fraction of query tokens matched) — decoupled from time-decay. Previously `confidence` was the ranking score, so a strong match on an old memory reported a low value, and a query whose terms appear in every indexed document reported ~0 (bm25 IDF). Ranking (`score` = relevance × time-decay) is unchanged, so ordering is unaffected.

## [1.14.0] - 2026-07-02

### Changed
- Keyword recall (`recall` mode `keyword`) now ranks with SQLite FTS5 + BM25 instead of a whole-query `LIKE '%q%'` scan plus substring scoring. A new migration (`recall_fts5_index`) adds a `trigram`-tokenized `recall_fts` virtual table over session summaries and Decision/Skill events, kept in sync by triggers with a one-time backfill for existing databases. `recallKeyword` runs FTS5 `MATCH` + `bm25()` as the primary path (folded into the existing time-decay envelope) and falls back to the original `LIKE` scan for sub-trigram (1–2 char) / CJK-short queries and any FTS miss, so behaviour is a strict superset with no regression. Multi-word queries now match on any term and rank documents containing more / rarer terms higher.

## [1.13.0] - 2026-07-02

### Added
- Codex CLI and Antigravity CLI agent adapters with zero-code hook integration. `memoria adapter codex` and `memoria adapter antigravity` read hook JSON on stdin and return JSON on stdout, mirroring `memoria adapter claude-code`. Codex dispatches `UserPromptSubmit` (recall → `additionalContext`) and `Stop` (writes the turn from `last_assistant_message`); Antigravity dispatches `PreInvocation`/`Stop` and emits `additionalContext` both top-level and nested under `hookSpecificOutput` for build compatibility. Both fail-open so a Memoria outage never disrupts the host agent. The three hook handlers now share one `registerHookHandler` in `src/cli/commands/adapter.ts`.
- `scripts/test-codex-adapter.sh` and `scripts/test-antigravity-adapter.sh` end-to-end tests, wired into `ci.yml`.
- Bundled agent hook wiring templates deployed with the skill: `resources/hooks/{claude-code,codex,antigravity}.hooks.json`, added to the deployed-skill required-asset check. `docs/INSTALL.md` gains a post-install "Agent Hook Integration" section and `SKILL.md` lists the templates.

### Changed
- The Gemini MCP config template is replaced by Codex/Antigravity ones: `resources/mcp/{antigravity-cli,codex-cli}.mcp.json` (was `gemini-cli.mcp.json`). README / README.zh-TW / docs updated to list Claude Code / Antigravity CLI / Codex CLI / OpenCode adapters.

### Removed
- **Breaking (SDK):** the `GeminiAdapter` reference adapter and its `gemini-cli.mcp.json` template are removed. Code importing `GeminiAdapter` from `src/adapter/index.js` should migrate to `CodexAdapter` / `AntigravityAdapter` / `OpenCodeAdapter`. CLI commands and stored data are unaffected.

## [1.12.0] - 2026-06-02

### Added
- Per-folder memory is now first-class: the deployed agent skill explains that runtime and data root (`MEMORIA_HOME`) are separate, so any clean folder can get its own memory by running `setup` there. Deployed `SKILL.md` adds self-location of the data root, a fail-closed "check before write" flow, and a new-folder setup walkthrough.
- `resolveMemoriaHomeInfo()` reports how `MEMORIA_HOME` was resolved (`env` / `detected` / `fallback`). `getMemoriaHome()` delegates to it with unchanged behavior and return type.

### Changed
- `doctor` no longer reports `MEMORIA_HOME` as always healthy. When the home was resolved by silent `fallback` (folder never set up, no env), the check now fails with an actionable `fix` hint, and `doctor --json` exposes a `homeSource` field.
- The deployed agent skill now installs to `<memoria-home>/.agents/skills/memoria/` (was `<memoria-home>/.agents/memoria-memory-sync/`) and is named `memoria`, so agents discover it as the **memoria** skill in `active_skills`. The repo-side source directory `skills/memoria-memory-sync/` is unchanged.
- README / README.zh-TW / docs/INSTALL.md updated for the new deployed path, skill name, and per-folder memory model.

## [1.11.1] - 2026-06-01

### Fixed
- npm-installed `setup` now deploys the full agent skill. The `files` whitelist only published `skills/memoria-memory-sync/deployed/`, so the npm tarball was missing `SKILL.md`, `scripts/`, and `resources/` — `getBundledSkillSourcePath()` found no `SKILL.md` and `deployAgentSkill` was silently skipped, leaving `.agents/memoria-memory-sync/` undeployed. Whitelist now ships the whole `skills/memoria-memory-sync/` directory.
- `setup` now logs a `✗ [skill]` step when the bundled skill source is missing, instead of skipping the step with no output.

## [1.11.0] - 2026-05-24

### Added
- Claude Code adapter: wire Memoria into Anthropic's Claude Code via its hook system without writing any code. One CLI command (`memoria adapter claude-code`) handles both `UserPromptSubmit` (injects recall as `additionalContext`) and `Stop` (writes the just-completed turn from the transcript). Both fail-open so a Memoria outage never disrupts the agent loop.
- `scripts/test-claude-code-adapter.sh` end-to-end test, wired into `ci.yml`.

### Changed
- HTTP server hot path (`recall`, `recallTelemetry`, `stats`) now reuses a cached SQLite connection across requests instead of opening + closing per call. Server SIGINT/SIGTERM handlers drain the pool via `closeAllConnections()`.
- `initDatabase()` no longer inlines `ALTER TABLE` patches. Schema upgrades are tracked in a new `schema_migrations` table, with three numbered migrations corresponding to the previous inline patches.
- `dist/` is now gitignored. Build artifacts (`dist/cli.mjs`, `dist/install/memoria`) are regenerated by `pnpm run build` and `pnpm run release:package`; `prepublishOnly` ensures `npm publish` still works. Removes ~21 k lines of binary-shaped diff from every commit.

## [1.10.0] - 2026-05-24

### Added
- npm publish target: `@raybird.chen/memoria` (scoped public package). `npx @raybird.chen/memoria setup` or `npm install -g @raybird.chen/memoria` now works on Linux / macOS / Windows.
- `scripts/build.mjs` build entry point that emits `dist/cli.mjs` with `#!/usr/bin/env node` shebang and executable permission, so npm-installed users get a working `memoria` binary.
- `scripts/bump-version.mjs` single-command version bump across `package.json`, `src/cli.ts`, `install.sh`, deployed skill, and `docs/INSTALL.md`.
- `.github/workflows/release.yml` — tag-driven release: pushing `v*` runs the pre-release checks, creates the GitHub Release with extracted CHANGELOG notes, and publishes to npm with provenance.

### Changed
- `package.json` flipped from `private: true` to public (`@raybird.chen/memoria`) with a `files` whitelist (9-file, ~148 kB tarball).
- `bin` now points to `dist/cli.mjs` directly instead of the bash wrapper `./cli`, so the npm install entrypoint works cross-platform.
- README / docs/INSTALL.md promote npm as Method A; no-clone tarball and repo dev mode move to Method B / Method C.
- RELEASE.md simplified to the new tag-driven SOP (`release:bump` → CHANGELOG edit → tag push → CI publishes).

## [1.9.0] - 2026-05-24

### Changed
- Split `src/core/db.ts` (2409 lines, 8 domains) into 11 focused modules under `src/core/db/` (`schema`, `session`, `source`, `wiki`, `lint`, `sync`, `telemetry`, `verify`, `prune-export`, `recall`, `mappers`). Public API surface (`src/core/index.ts`) is unchanged — all 32 exports remain.
- Split `src/cli.ts` (~890 lines, 16 commands) into a thin 50-line Commander registration shell, extracting each command into its own module under `src/cli/commands/`, plus shared helpers (`shared.ts`, `runtime.ts`, `preflight.ts`).
- Updated AGENTS.md, README.md, and README.zh-TW.md to reflect the new `src/core/db/` and `src/cli/` directory structure.

## [1.8.0] - 2026-04-11

### Added
- Deployed skill packaging for no-clone installs, including runtime-safe `SKILL.md` and `REFERENCE.md` deployment into `<memoria-home>/.agents/memoria-memory-sync`.
- Release-time validation for deployed skill version alignment, required asset completeness, and repo-only instruction leakage.

### Changed
- `setup` now ships a local `bin/memoria` wrapper with the deployed skill so installed agents can execute skill workflows without a cloned repo.
- README, install guide, and release SOP now document deployed skill discovery, packaging guards, and no-clone release expectations.

## [1.7.0] - 2026-04-07

### Added
- Compiled wiki workflows for Memoria, including raw source import, generated `knowledge/index.md` / `log.md` / `overview.md`, query file-back, and durable wiki lint findings.
- Focused wiki coverage in CI for ingest, build, query filing, and governance lint flows.

### Changed
- Agent guidance, operations docs, release SOP, and skill instructions now treat the compiled wiki as a first-class runtime workflow.

## [1.6.0] - 2026-04-01

### Added
- No-clone release packaging via `pnpm run release:package`, including a Linux x64 runtime tarball with packaged `better-sqlite3` dependencies.
- Artifact-based installer flow and no-clone end-to-end coverage for `preflight`, `setup --serve --json`, `remember`, and `recall`.

### Changed
- `preflight` and `setup` now distinguish repo mode from installed mode, so packaged runtimes no longer require `pnpm` or repo-local dependency installation.
- README, install guide, release SOP, and CI now document and validate the release-asset installation path.

## [1.5.1] - 2026-04-01

### Added
- Native ESM adapter runtime regression test at `scripts/test-adapter-runtime.sh` and CI coverage for bootstrap + adapter runtime verification.

### Fixed
- `./cli setup` now resolves the project install directory from the CLI entrypoint instead of `MEMORIA_HOME`, so bootstrap setup no longer runs `pnpm install` in the wrong location.
- `scripts/test-bootstrap.sh` now resolves repo root correctly.
- `BaseAdapter` now constructs `MemoriaClient` without CommonJS `require()`, so URL-string configuration works under native ESM runtime.

### Changed
- Release and operations docs now include the bootstrap + adapter runtime verification steps in the patch release SOP.

## [1.5.0] - 2026-03-17

### Added
- Adaptive retrieval gate for trivial recall queries (greetings, emoji-only messages, short confirmations) when no explicit recall mode or memory-intent phrase is present.
- Import guardrails that suppress exact duplicate events within a session and derive a better session summary from higher-signal events when the provided summary is trivial.
- Lightweight scope isolation: sessions can carry optional `scope`, which defaults to `project:<project>` or `global`, and recall/index flows can filter by scope.
- Governance review command (`memoria govern review`) for deterministic surfacing of repeated decisions and skills worth extracting.

### Changed
- Recall telemetry and stats now include `route_mode=skipped` when adaptive retrieval intentionally bypasses lookup.

## [1.4.0] - 2026-03-03

### Added
- Time-decay scoring for recall: memory relevance now decreases with age using `1 / (1 + age/halfLife)` (halfLife=90 days). Newer memories rank higher when token match is equal.
- Keyword recall (`recallKeyword`) now computes relevance scores and sorts by score instead of timestamp-only ordering.
- Recall hit tracking: `recallTree` updates `last_synced_at` on matched `memory_nodes` for stale detection.
- `prune --consolidate-days <N>`: merges old session nodes under the same topic node (keeps newest, removes ≥3 old children).
- `prune --stale-days <N>`: removes `memory_nodes` (level=2) never recalled and orphan sessions older than N days.
- `prune --all` now includes `--consolidate-days 90` and `--stale-days 180` by default.

### Changed
- `scoreNode()` accepts optional timestamp parameter for time-decay weighting.
- `recallKeyword()` return type now includes `score` field.
- `recall()` in `MemoriaCore` no longer synthesises position-based scores; uses actual computed scores.

## [1.3.0] - 2026-02-26

### Added
- Tree memory index schema (`memory_nodes`, `memory_node_sources`) and `memoria index build` command.
- Tree/hybrid recall mode with explainable `reasoning_path` metadata.
- Recall routing telemetry with aggregated stats and raw API endpoint (`GET /v1/telemetry/recall`).
- MCP sync cursor state (`memory_sync_state`) and post-ingest cursor commit script.
- Incremental MCP payload mode (`MEMORIA_MCP_PAYLOAD_MODE=incremental`, default) with compatibility fallback to `full`.

### Changed
- `memoria sync` now auto-builds incremental tree index by default (`MEMORIA_INDEX_AUTOBUILD=0` to disable).
- Hybrid MCP flow now supports true no-op second sync (entities/relations unchanged when no deltas).
- `memoria stats` now reports 7-day recall routing quality (fallback rate, route counts, latency, hit count).
- Operations and MCP docs updated for tree recall observability and incremental sync controls.

## [1.2.0] - 2026-02-14

### Added
- `memoria sync --dry-run` for validation and write-preview without mutating files.
- `memoria stats` command for sessions/events/skills summary and top skills.
- `memoria verify` command for runtime/schema/writeability validation with `--json` output.
- Agent Skill at `skills/memoria-memory-sync/SKILL.md` with references, resources, and helper scripts.
- Hybrid MCP bridge automation (`run-sync-with-enhancement.sh`) for optional `mcp-memory-libsql` ingestion.
- Installer preflight checks for common container tools (`node`, `pnpm`, `npm`, `git`, `unzip`, `python3`).
- Explicit path env support: `MEMORIA_DB_PATH`, `MEMORIA_SESSIONS_PATH`, `MEMORIA_CONFIG_PATH`.
- Bundled CLI build output at `dist/cli.mjs` with `pnpm run build`.

### Changed
- Session JSON parsing now validates schema with clearer error messages.
- README now documents dry-run and stats command usage.
- Documentation now includes agentskills integration and MCP/libSQL auto-ingest workflow.
- Installer now supports npm fallback and `--minimal`/`--no-git` modes.
- CLI launcher now works with pnpm or npm (no hard pnpm requirement at runtime).
- `./cli` now prefers built artifact (`dist/cli.mjs`) when available.

## [1.1.1] - 2026-02-13

### Added
- GitHub Actions CI workflow for TypeScript and shell validation.
- Smoke test script at `scripts/test-smoke.sh` for end-to-end `init` + `sync` verification.
- `SECURITY.md` with private reporting and open-source data safety guidance.
- MIT `LICENSE` file.

### Changed
- Documentation now includes open-source safety guidance and sample sync test flow.

## [1.1.0] - 2026-02-13

### Added
- TypeScript CLI (`cli`, `src/cli.ts`) with `init`, `sync`, and `doctor` commands.
- Sample session file at `examples/session.sample.json`.

### Changed
- Install and hook flow updated to TS-only runtime.
- Path handling aligned around `MEMORIA_HOME`.
- Ignore rules hardened for safer open-source sharing.
