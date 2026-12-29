---
name: memoria
description: Use before starting work on an issue or feature, after making a decision with a reason or hitting a pitfall, after a merge to the main branch or a release, and when asked how or why something was decided before — reads and writes Memoria cross-session memory (recall, feedback, remember, repo sync and merge-summary write-back), and sets up memory for a folder that has none yet.
license: MIT
compatibility: Designed for filesystem-based coding agents with bash access. Requires Node.js >=22.16.
version: "3.2.0"
deployment_mode: installed
repository: Memoria
---

# Memoria Memory

**You have a persistent memory.** Memoria keeps decisions, pitfalls and merge history across conversations. Two things stay separate:

- **Runtime** = the Memoria program, reached through `bin/memoria` next to this file.
- **Data root (`MEMORIA_HOME`)** = the memory itself (`.memory/`, `knowledge/`, `configs/`).

Your host may keep a memory of its own (for example Claude auto-memory). That is a separate store with different contents, so recall from Memoria at the moments below whatever it says.

## Locate your data root (do this first)

```bash
SKILL_ROOT="<the directory containing this SKILL.md>"
MEMORIA_HOME="${MEMORIA_HOME:-$(cat "$SKILL_ROOT/DATA_ROOT")}"
MEMORIA_BIN="$SKILL_ROOT/bin/memoria"
```

An exported `MEMORIA_HOME` wins: that is a shared home the user chose on purpose. Otherwise `DATA_ROOT` holds the data root `memoria setup` deployed this copy for. Pass `MEMORIA_HOME` explicitly on every command below — without it Memoria falls back to the saved global setting or the runtime root and your writes can land in the wrong place. When semantic recall was enabled for that data root during `memoria setup`, `MEMORIA_BIN` automatically attaches its local vector store (`file:<MEMORIA_HOME>/.memory/vectors.db`).

`<repo>` below is always a name from `"$MEMORIA_BIN" repo list`. A `--project` that names no registered repository files the memory as environment-wide, and it then appears in every project's brief.

## Check it is ready before writing (fail closed)

```bash
MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" doctor --json
```

- `homeSource` is `"fallback"`, or the `sessions.db` check is `ok:false` → this data root has no memory yet. Go to "Set up a folder" and write nothing until it passes.
- Every check `ok:true` → ready. A failing check carries a `fix` string; follow it.

## When to use it

### Before starting an issue or feature — recall

```bash
MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" recall "<issue id or topic>" --mode vector --project <repo>
```

`--mode vector` fuses semantic and lexical hits; the default keyword mode misses anything phrased differently. Without a vector index it falls back to lexical on its own (`route_mode: vector_unavailable`). Run it even when you expect no hits or your host's memory seems to cover the topic: only the result tells, and an empty one is reported with `--score 0`.

Keep the `recall_id` for feedback. The listing prints it on its last line, `- recall_id: <id>`. With `--json` the output is `{ok, data, meta}`:

- `data` is an array of hits. Each has `id` (what `--hits` takes), `type`, `project`, `timestamp`, `snippet` and `score`, which only orders the hits. `relevance` (0–1 lexical match) is on every hit except one the semantic index alone found; the listing prints that one as `[ n/a ]`: it has no lexical score, which is not a low score.
- `meta` holds `recall_id`, `route_mode`, `confidence` and `confidence_basis`. `confidence` is `null` with basis `unavailable` when the top hit is such a semantic-only hit.

A hit or brief line that reads `截至 <date>；據以行動前先跑 <command>` is a snapshot of a state that may have changed since. Before you state it as current or act on it, read the command; run it only if it is a read-only check, and go by its output rather than the memory text. Memoria never runs it for you.

A hit that reads `↺ 取代過 <n> 則舊記憶` replaced earlier decisions. When the question is why something changed, or you are about to propose an approach that may have been dropped before, read them with `history <hit id>`.

Done when: the relevant decisions and pitfalls among the hits are reflected in your plan or answer, and every snapshot you relied on was either re-checked with its command or, when the command is not read-only, reported as not re-checked. No hits also counts.

### After using (or ruling out) recall results — feedback

```bash
MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" feedback <recall_id> --score <0..1> --hits <comma-separated ids of the hits you used>
```

- Results went into your work: `--score` for how good they were, `--hits` for the hits you used. Those memories accrue that score, and a low one moves them down in later recalls.
- Nothing helped: `--score 0`.
- A recall you ran only as a test or a look, whose results did not go into your work: `--score` for how good the hits were, and no `--hits`. Without `--hits` no memory accrues utility, so ranking is unaffected.

This is the only utility signal Memoria gets; ranking adapts to it.

Done when: every `recall_id` from this session has been reported once.

### After a decision with a reason, or a pitfall — remember

```bash
MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" remember "<one-sentence fact>" --project <repo> --rationale "<why>"
```

Worth remembering is what the code and git history cannot tell: the reason behind a trade-off, a pitfall found by checking, a premise that turned out wrong.

- `--durable` for a constraint that must not fade; it is pinned in the brief.
- `--verify "<read-only command>"` when the fact is a current state that someone else or a later release can change: merged, deployed, an installed version, a count, a platform setting. Phrase it as of today and give the command that re-checks it; recall and the brief show both. A state note cannot be `--durable`, so write the lasting constraint and the snapshot as two notes.
- `--supersedes <old id>` corrects an older memory (the id comes from a recall hit); the old one leaves recall and the brief.

A `- 可能已過時的現行記憶…` list after the write names up to 3 live memories that use similar words. Judge each one: when this note replaces it, run the `mark <old id> --superseded-by <new id>` line printed under it through `"$MEMORIA_BIN"`, with `MEMORIA_HOME` as above; leave a memory that still holds unmarked. About one in four notes that replace nothing get a list too. `mark <id> --clear-superseded` undoes a wrong mark, but not the loss of a note the memory had from `mark --note`: marking it replaced drops that text for good.

A `- vector coverage: 缺 <n> 筆…` line after the write means semantic recall cannot see that many memories, this note likely among them, until the vector index is filled. Run the fix `doctor` prints now if you are about to recall it semantically; otherwise the wrap-up step covers it.

Done when: the text makes sense on its own outside this conversation and includes the why, and every memory the write listed was either marked as replaced or judged still true.

### After a merge to the main branch or a release — repo sync and the merge summary

1. `MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" repo sync <repo>` (register a new repository first with `repo add <path>`).
2. `MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" repo summarize <repo> --merge <merge sha> --json` returns the summary sync created for that merge (`data.summaries[0].id`). Status already `enriched` means someone wrote it; you are done.
3. Write the payload described in `REFERENCE.md` from the work you just did, then:
   ```bash
   MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" repo summarize <repo> --submit <summary id> --file <payload.json> --json
   ```

Sync also creates pending skeletons for other people's merges and releases. Write back only your own; after that, `repo summarize <repo> --dismiss-pending --type merge,release` clears the rest from the brief's pending count without putting them into recall. Commit-range skeletons inside a merge or release you write back are dismissed for you (`dismissed_covered` in the result).

Done when: the `--json` submit result shows `status: enriched` and `promotion` is `promoted`, `updated` or `already_promoted`. A `failed` carries the reason in `promotion_error`; resubmit the same payload once it is cleared.

### Wrap-up — once per session that ran remember or repo sync

1. `MEMORIA_HOME="$MEMORIA_HOME" "$MEMORIA_BIN" doctor` — when `vector coverage` shows `missing` above 0, run the fix it prints. The tree index updates itself; the vector index does not, and a memory missing from it is invisible to semantic recall without any error.
2. Regenerate the brief your agent instructions load: `brief --global` for one global `BRIEF.md`, or `brief` inside a registered repository for its `BRIEF-<repo>.md`.

3. For a new integration, follow the output: shared read instructions go in the project's `AGENTS.md`; Claude's `CLAUDE.md` imports `@AGENTS.md` and the generated brief. Keep the shared read instruction even when your host does not expand `@` imports.

Done when: `vector coverage` shows `missing=0` (or vector recall is disabled), the brief's first line carries a timestamp from just now, and the consuming project's instructions point to that brief.

## Set up a folder

When the current folder has no memory yet, give it its own data root:

```bash
"$MEMORIA_BIN" setup --memoria-home "$(pwd)/memoria"
```

Then re-run `doctor --json` against it: `homeSource` is no longer `fallback` and `sessions.db` is `ok:true`. `memoria setup --agent both` (or `--agent claude-code` / `--agent codex`) additionally links `~/.claude/skills/memoria` and `~/.codex/skills/memoria` (or `$CODEX_HOME/skills/memoria`) to this data root's skill, so a later `setup` refreshes them too; a copy an older `setup` deployed there is backed up under `<data root>/.agents/skill-backups/` once, before it becomes a link.

## Path & Safety Rules

- Use absolute paths for session, source and payload files.
- Keep Memoria SQLite as the source of truth even when MCP enhancement is enabled.
- Leave the deployed skill files as they are during normal memory operations; `memoria setup` rewrites them.

## Troubleshooting

- `doctor` shows `homeSource: fallback` → the data root was never set up; run the setup step.
- `bin/memoria` missing → rerun `memoria setup` for the same data root.
- `recall --mode vector` reports `vector_timeout` → usually a cold start; the next call is warm.

## See Also

- `REFERENCE.md` — summary payload format, command map, deployed layout
- `resources/mcp/INGEST_PLAYBOOK.md`
