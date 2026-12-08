# Memoria Skill Reference

This reference supports `SKILL.md` for deeper implementation details.

## Repository Facts

- Runtime: TypeScript CLI (`src/cli.ts`)
- Package manager: `pnpm`
- DB: SQLite via Node's built-in `node:sqlite`
- Validation: `zod`
- Canonical CI: `.github/workflows/ci.yml`

## Commands and Intent

- Install dependencies:
  - `pnpm install`
- Type check:
  - `pnpm run check`
- Initialize base folders + DB:
  - `MEMORIA_HOME=$(pwd) ./cli init`
- Import and sync one session:
  - `MEMORIA_HOME=$(pwd) ./cli sync <session.json>`
- Preview sync only:
  - `MEMORIA_HOME=$(pwd) ./cli sync --dry-run <session.json>`
- Show aggregate stats:
  - `MEMORIA_HOME=$(pwd) ./cli stats`
- Run environment health checks:
  - `MEMORIA_HOME=$(pwd) ./cli doctor`
- Run runtime/schema verification:
  - `MEMORIA_HOME=$(pwd) ./cli verify`
  - `MEMORIA_HOME=$(pwd) ./cli verify --json`
- Build incremental tree index:
  - `MEMORIA_HOME=$(pwd) ./cli index build`
- Review governance candidates:
  - `MEMORIA_HOME=$(pwd) ./cli govern review --json`
- Query recall routing telemetry API:
  - `curl -sS "http://localhost:3917/v1/telemetry/recall?window=P7D&limit=50"`

Recall/runtime notes:

- `recall` supports `mode=keyword|tree|hybrid|vector`; `vector` is opt-in semantic recall that needs `LIBSQL_URL` and the `skills/memoria-vector` helper, which ships with the package and whose dependencies and model `memoria setup --vector` installs, and otherwise falls back to lexical recall with `meta.route_mode=vector_unavailable` (or `vector_timeout`)
- trivial recall queries may return `meta.route_mode=skipped`
- imported sessions can include optional `scope` (for example `agent:main`, `user:alice`, `project:Memoria`)

Skill validation (if available):

- `skills-ref validate skills/memoria-memory-sync`

## Tests and CI

The test and CI commands live in the source repository, not in the installed package. Follow the
"CI Parity Checklist" in https://github.com/raybird/Memoria/blob/main/AGENTS.md, which mirrors
`.github/workflows/ci.yml`; when the two disagree, follow CI.

Tests come in two kinds:

- `tests/**/*.test.ts` (Node's built-in `node:test`, run by `pnpm run test:unit`): pure-function and
  module tests. New tests of that kind go here.
- `scripts/test-*.sh`: cross-process, CLI-bundle, install and non-invasive contracts.

## Data Model Notes

The schema is created and upgraded by `initDatabase()` in `src/core/db/schema.ts`
(https://github.com/raybird/Memoria/blob/main/src/core/db/schema.ts; source files are not in the
installed package); read the tables there rather than from a list here.

Writes use `INSERT OR REPLACE`, `INSERT ... ON CONFLICT ... DO UPDATE` and `INSERT OR IGNORE`; keep
whichever a statement already uses unless requested. Never turn the `sessions` or `events` upsert
back into `REPLACE`: both tables carry an `AFTER DELETE` trigger, and `REPLACE` deletes the old row
without firing it, which left a stale full-text row behind and made recall return a re-imported
memory twice (issue-6, `src/core/db/session.ts`).

Current import guardrails:

- exact duplicate events within the same session are suppressed before persistence
- trivial summaries are replaced with the first higher-signal event text when available

## Output Contracts

- Daily notes: `knowledge/Daily/YYYY-MM-DD.md`
- Decision docs: `knowledge/Decisions/*.md`
- Skill docs: `knowledge/Skills/*.md`

When modifying sync logic:

- Keep deterministic filenames and content sections
- Preserve UTF-8 text output
- Avoid breaking links between session/event metadata and markdown

## Error Handling Expectations

- Invalid JSON input should fail with clear user-facing error
- Schema validation should report actionable field-level issues
- DB lifecycle should always close connections (`try/finally`)
- CLI should terminate with non-zero exit on fatal failure

## Optional MCP/libSQL Integration Pattern

libSQL is an optional enhancement layer on top of the local SQLite store, gated by `LIBSQL_URL`:

- The local SQLite store stays the default path and the source of truth; libSQL never replaces it.
- MCP/libSQL ingest (`mcp-memory-libsql`) adds graph-style entities and relations (see below).
- Semantic recall is available through `recall --mode vector`: the `skills/memoria-vector` helper
  embeds memories into libSQL native vectors and answers queries from them. It is fail-open — when
  `LIBSQL_URL` or the helper is missing, or the helper times out, recall falls back to lexical.
  Details and environment variables: `skills/memoria-vector/README.md`.

When extending this layer, keep it behind explicit configuration and document the required
environment variables and network assumptions.

## Complementary Strategy (How both systems help each other)

Use this architecture when user wants memory to "evolve" without losing reliability:

- Memoria tracks canonical event history and markdown outputs
- MCP/libSQL provides semantic indexing and relationship traversal

Practical split of responsibility:

- Memoria answers: "What exactly happened?"
- MCP/libSQL answers: "What is similar or related?"

Golden rule:

- Persist first, enrich second

Additional local-first rule:

- Memoria SQLite remains the source-of-truth even when MCP/libSQL enhancement is enabled

This avoids data loss risk while still enabling advanced retrieval.

Suggested runtime pattern:

1. `./cli sync <session.json>`
2. Build bridge payload: `node skills/memoria-memory-sync/scripts/build-mcp-bridge-payload.mjs --memoria-home <path>`
3. Optional enhancement command if `LIBSQL_URL` is set
4. Optional semantic ingest if `MEMORIA_VECTOR_ENABLE=1`: embeds the same payload with
   `skills/memoria-vector/vector-ingest.mjs`. It runs only when `LIBSQL_URL` is set too, after
   step 3 (the custom enhancement command or the built-in MCP ingest); under the default
   `MEMORIA_MCP_STRICT=1` a failed step 3 exits before it. A failure of this step is logged and the
   run continues
5. Report enhancement status explicitly (ran/skipped/failed)

Helper wrapper in this skill:

- `scripts/run-sync-with-enhancement.sh`
- `scripts/build-mcp-tool-requests.mjs`
- `scripts/ingest-mcp-libsql.mjs`

Bridge payload contract:

- Output file is JSON with `entities` and `relations`
- Payload path is exposed as `MEMORIA_MCP_PAYLOAD`
- Default location: `.memory/exports/mcp-bridge/`

MCP request bundle contract:

- Output file includes `create_entities`, `create_relations`, and verify requests
- File path is exposed as `MEMORIA_MCP_REQUESTS`
- Designed to match `mcp-memory-libsql` tool names and argument shape
- Includes `_meta.sync` for incremental cursor/debug context

Example MCP server config:

```json
{
  "mcpServers": {
    "mcp-memory-libsql": {
      "command": "npx",
      "args": ["-y", "mcp-memory-libsql"],
      "env": {
        "LIBSQL_URL": "file:/path/to/your/database.db"
      }
    }
  }
}
```

Client templates in this skill:

- Antigravity CLI: `resources/mcp/antigravity-cli.mcp.json`
- Codex CLI: `resources/mcp/codex-cli.mcp.json`
- OpenCode: `resources/mcp/opencode.mcp.json`

These are intentionally template-first (similar to `ts-cli-skill` resource pattern):

- keep reusable config skeletons in `resources/`
- keep runtime orchestration in `scripts/`
- keep reasoning and constraints in `SKILL.md` and `references/`

Example enhancement command:

```bash
export LIBSQL_URL="libsql://your-db.turso.io"
export LIBSQL_AUTH_TOKEN="your-token"
export MEMORIA_MCP_ENHANCE_CMD='cat "$MEMORIA_MCP_PAYLOAD" | your-ingest-command'
bash skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh examples/session.sample.json
```

Automatic mode (no custom command):

- If `LIBSQL_URL` is set and `MEMORIA_MCP_ENHANCE_CMD` is not set,
  `run-sync-with-enhancement.sh` auto-runs `scripts/ingest-mcp-libsql.mjs`.
- Default server launch is equivalent to:
  - command: `npx`
  - args: `-y mcp-memory-libsql`
- Override with:
  - `MEMORIA_MCP_SERVER_COMMAND`
  - `MEMORIA_MCP_SERVER_ARGS`
- Incremental sync controls:
  - `MEMORIA_MCP_SYNC_TARGET` (cursor namespace)
  - `MEMORIA_MCP_PAYLOAD_MODE` (`incremental` default, `full` optional)
- Failure policy:
  - `MEMORIA_MCP_STRICT=1` (default): fail fast on MCP ingest errors
  - `MEMORIA_MCP_STRICT=0`: continue after logging MCP ingest failure

If your agent can call MCP tools directly, use `MEMORIA_MCP_REQUESTS` as the argument source:

1. Read `create_entities` from the request bundle and call `create_entities`
2. Read `create_relations` and call `create_relations`
3. Optionally call `read_graph` or `search_nodes` for verification
