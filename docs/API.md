# HTTP API Reference

**English** ｜ [繁體中文](API.zh-TW.md) · [README](../README.md)

Last verified: 2026-12-29 against the issue-54 source (`supersedes_count` on recall hits); 2026-12-17 against the issue-53 source (recall meta and superseded memories); 2026-11-26 against the issue-39 source (outcome `used`), the issue-38 source (`unscanned_tags` on `/v1/brief` repositories), CLI help and documentation checks; the launch line's bind address against the issue-50 source on 2026-12-11; the refused requests against the issue-51 source on 2026-12-11.

This is the local HTTP interface. See the [Install Guide](INSTALL.md) for startup and background service options.

## Quick start

```bash
memoria serve --port 3917
```

In another terminal, check health and recall memories:

```bash
curl -sf http://localhost:3917/v1/health
curl -sS -X POST http://localhost:3917/v1/recall \
  -H 'Content-Type: application/json' \
  -d '{"query":"SQLite migration","top_k":5,"project":"Memoria"}'
```

`POST /v1/remember` accepts a complete SessionData object; see [session.sample.json](../examples/session.sample.json). For an atomic text note, use [CLI remember](CLI.md).

## Endpoints and response format

Launch: `memoria serve` (port 3917, override via `MEMORIA_PORT`). It listens on `127.0.0.1` only; `--host <ip>` or `MEMORIA_HOST` (the flag wins, an empty variable counts as unset) opens another address, e.g. `MEMORIA_HOST=0.0.0.0` for a container that other containers call. There is no authentication; see [Operations](OPERATIONS.md#http-server-exposure).

| Method | Path | Description |
|--------|------|-------------|
| `GET`  | `/v1/health` | Health check |
| `GET`  | `/v1/stats` | Statistics |
| `GET`  | `/v1/telemetry/recall` | Recall routing telemetry + confidence×utility calibration (query: `window`, `limit`, `zero_utility=true` to list only recalls reported useless or with no hits; that list carries no calibration). Rows carry `query_text` only with `telemetry.storeQueryText` on |
| `GET`  | `/v1/brief` | Compiled brief — structured data **and** rendered markdown (query: `project`, `days`, `top_k`); never writes `BRIEF.md` |
| `POST` | `/v1/remember` | Write memory (body: SessionData; optional `scope`) |
| `POST` | `/v1/recall` | Recall memories (body: `{query, top_k?, project?, scope?, mode?}`; `mode:'vector'` = opt-in semantic recall, needs `LIBSQL_URL` + `skills/memoria-vector`, degrades to lexical) |
| `POST` | `/v1/recall/:id/outcome` | Report recall utility (body: `{signal, utility_score?, used?, hits?}`; UFL write-back + per-memory attribution) |
| `POST` | `/v1/sources` | Import a markdown/text source |
| `GET`  | `/v1/sources` | List raw sources |
| `POST` | `/v1/wiki/build` | Rebuild compiled wiki special pages |
| `POST` | `/v1/wiki/file-query` | File a high-value query back into a wiki page |
| `POST` | `/v1/wiki/lint` | Run wiki governance lint |
| `GET`  | `/v1/sessions/:id/summary` | Session summary |
| `POST` | `/v1/repos` | Register a git repository for read-only observation |
| `GET`  | `/v1/repos` | List observed repositories |
| `GET`  | `/v1/repos/:ref/status` | Registry + live git state |
| `POST` | `/v1/repos/:ref/sync` | Incremental git scan (`{generate_summaries?, dry_run?, ...}`); `409` `repository_sync_busy` when another process kept the same repository's sync lease past `MEMORIA_REPO_SYNC_WAIT_MS` (nothing is written) |
| `POST` | `/v1/repos/:ref/summarize` | Summarize branch/range/merge/tag |
| `GET`  | `/v1/repos/:ref/summaries/pending` | Summaries awaiting agent enrichment |
| `POST` | `/v1/repos/:ref/summaries/:summaryId` | Agent summary write-back. A merge or release write-back also dismisses the pending commit-range skeletons it covers and reports `dismissed_covered`. `promotion` says whether the summary reached recall: `promoted`, `updated`, `not_eligible`, `already_promoted`, or `failed` with `promotion_error` (the summary is written either way; `promoted` is true only for `promoted`). Re-submitting a summary already in recall updates its memories (`updated`): decisions are matched by text, so one with the same text keeps its id, utility and markers, and one no longer listed is superseded rather than deleted; `already_promoted` means nothing changed |
| `POST` | `/v1/repos/:ref/summaries/:summaryId/dismiss` | Skip a pending summary (not auto-promoted; a later `--submit` or an explicit `--promote` can still put it in recall; `409` if it is enriched or already in recall) |
| `POST` | `/v1/repos/:ref/summaries/dismiss` | Skip pending summaries by `{types}`; ones already in recall are skipped (`skipped_promoted`) |

All responses use the `MemoriaResult<T>` envelope (`evidence[]`, `confidence`, `latency_ms`).

### Requests the server refuses

Before routing, plain `serve` (not `--ui`) refuses the requests a web page could send from a browser on this machine, so a page you have open cannot write or read memory (issue-51):

| Request | Status | `error` starts with |
|---|---|---|
| Any `Origin` header, on every method and path (`Origin: null` included). Browsers add it to every cross-origin request that can write, and to same-origin `POST`s | `403` | `Forbidden: cross-origin request rejected` |
| Server bound to a loopback address (the default `127.0.0.1`, `::1`, or another one such as `127.0.0.2`): a `Host` whose name is not `localhost`, `127.0.0.1`, `[::1]` or the bound address, either as the startup line prints it (for example `127.0.0.2` or `[::ffff:127.0.0.1]`) or as a URL rewrites it, which is what `fetch`, the SDK and browsers send for the printed URL (`[::ffff:127.0.0.1]` becomes `[::ffff:7f00:1]`). Only the name is compared, case-insensitively; the port is not, so an SSH tunnel or port-forward on another local port works, but a port must be digits. Other spellings (`127.1`, `0x7f000001`, an expanded IPv6 form, another `127.x.x.x`) are refused. A DNS-rebinding page sends its own domain here. A request without `Host` passes | `403` | `Forbidden: Host header` |
| `POST` with a body whose `Content-Type` is missing or is not `application/json` (parameters such as `; charset=utf-8` are fine). A `POST` without a body, such as `/v1/wiki/build`, needs no `Content-Type` | `415` | `Unsupported Media Type` |

The checks run in that order, before the body is read, and a refused request changes nothing. The response is `{ok: false, error}` without `meta`, like the existing `400`, `404` and `413`. When the server is bound to a non-loopback address (`--host 0.0.0.0` or `MEMORIA_HOST`), the `Host` check is off because other containers connect by service name; the `Origin` and `Content-Type` checks still apply. [Operations](OPERATIONS.md#http-server-exposure) covers the remaining risk.

A caller outside a browser needs no change when it sends no `Origin` header, connects through `localhost`, `127.0.0.1`, `[::1]` or the URL `serve` prints, on the server's port or a forwarded one (the client then sends a matching `Host`), and sends JSON bodies as `application/json`. The SDK, `memoria adapter` and its hooks, and the curl examples in these docs all do.

`top_k` — in the body of `POST /v1/recall` and `POST /v1/wiki/file-query`, and as the `GET /v1/brief` query param — must be an integer from 1 to 100; a number outside that range or a non-integer is `400` naming `top_k` and the range, the same rule as the CLI's `--top-k` (a body value that is not a number fails the type check first, also `400`). Omitting it keeps the endpoint's default.

`confidence` is `0–1` **or `null`**, and recall responses carry `confidence_basis` naming where the
value came from: `lexical_coverage` (query-token coverage of the top hit), `no_hits` (nothing
matched — `confidence` is `0`), or `unavailable` (the top hit came from the semantic index alone, so
match quality is not measurable — `confidence` is `null`, which means "cannot judge", not "poor
match"). Only the opt-in vector route ever produces `null`.

Two recall meta fields say why a recall found little. Each is present only when it applies:

- `vector_hits`: in `mode:"vector"` when the helper answered, how many memories the semantic route
  contributed before fusion. It counts in the unit of `data`: a note's session and event rows count
  once, superseded memories are left out unless `include_superseded` is set, and after a refill
  (a collapsed note pair left fewer than `top_k`) it counts the deeper `2 × top_k` window that pass
  used. `0` means the semantic query ran but contributed no memory to the result. Read that from
  `vector_hits`, not from `route_mode`: that answer is labelled `keyword`, the same as a recall that
  never asked for the semantic route. A degraded route (`vector_unavailable`, `vector_timeout`) omits it, since `route_mode`
  already names the cause.
- `project_known`: with a `project` filter, whether that project has any memory at all. `false` with
  zero hits means the name is wrong or unregistered, not that nothing relevant exists. It is omitted
  if the check itself fails; recall still answers.

Superseded memories are left out before the routes pick their `top_k`, so live ones fill the result and
`route_mode`, `fallback_used` and `vector_hits` describe live candidates only (issue-53). One limit
remains: the helper returns at most 100 index rows per query, and a memory can hold several of them. When
superseded memories fill those rows, one that only the semantic index finds can still be missing. A larger
`top_k` leaves less room; from about 34 on there is none to spare.

A hit that replaced other memories carries `supersedes_count`: how many, directly or further back, a
note's session and event rows counted as one (issue-54). It is absent on a hit that replaced nothing,
and it changes neither the order nor any other field. The replaced memories themselves are listed by the
CLI's `memoria history <id>`; there is no HTTP endpoint for that.

Neither field appears when the data root has no database yet (`data: []`, `confidence: 0`) or when
the query is too trivial to run (`route_mode: "skipped"`).

`route_mode` and every other field keep their values, so `routeUtility` groupings are unaffected.

A hit from a state memory (written with `remember --verify`) carries `verify`: the read-only command
that re-checks it, verbatim. Its as-of date is the hit's own `timestamp`. In `/v1/brief`, decision
items carry the same `verify`, high-utility and pinned items carry `verify` plus `verify_as_of`,
and the rendered `markdown` adds `截至 <date>；據以行動前先跑 <command>` under each such entry,
plus one fixed note after the totals line on when to run it (only when at least one such line is
present). The field is absent on every other memory. The server stores and returns the command
and never runs it.

Each `/v1/brief` repository carries `unscanned_commits`, commits past the last sync on the
registered default branch and tags (every branch when none is registered or it is not local), and
`unscanned_tags`, the local tags no sync has seen, newest first by tag date (a lightweight
tag uses its commit's date). Both are `null` when they cannot be
measured, for example when the registered path no longer holds the repository. The markdown names
up to three of the tags on the repository line.

In `POST /v1/recall/:id/outcome`, `utility_score` is what is recorded; `used` is consulted only when
`utility_score` is absent, to derive one (`true` gives 1, `false` gives 0). `hits[]` decides which
memories accrue utility, and without it no memory's utility changes.

## UI-mode API

These routes are served only by `serve --ui`, on the exact printed loopback origin. All JSON responses retain `MemoriaResult<T>`. Unknown Host/Origin or cross-site data fetches return 403. Only an Origin-free, top-level document GET to `/ui/` may launch from another app; this shell contains no memory. Scripts, frames and data endpoints have no such exception. Non-GET requests return 405 except `POST /v1/ui/search`; no business mutation routes are exposed.

| Method | Route | Contract |
| --- | --- | --- |
| GET | `/v1/memory-facets` | `repositories` and `environment_projects`, from registry and all session projects |
| GET | `/v1/memories` | `type=decision\|skill\|session` (default decision), `project` OR `environment=true`, `durable`, `include_superseded`, `page` (1-based), `page_size` (1–50); returns `{items,total,page,page_size}` |
| GET | `/v1/memories/:ref` | Full text, rationale, original content, scope, markers, parent session and Git provenance; optional `type` disambiguates IDs; missing ref 404 |
| POST | `/v1/ui/search` | `{query,mode?:"keyword"\|"vector",project?,environment?,include_superseded?}`; max query 2000 characters, request 16 KiB, up to 50 mixed-type hits with recall routing metadata |
| GET | `/v1/brief` | Existing structured `BriefData`; optional `project`; skips initialization and does not write BRIEF.md |

Booleans must be `true` or `false`; page values must be positive integers. Invalid filters and malformed JSON return 400; search bodies exceeding 16 KiB return 413. Lists sort by parsed timestamp and stable descending ID; data inserted during pagination may change subsequent pages. Markers belong to each original ref. Decision/skill lists use events, not the aggregated skills table or vector entities. Environment search scopes each unregistered project before top-k, then merges ranked candidates; each scoped recall may record local routing telemetry. The UI performs no automatic utility feedback. Private content is visible to the local owner; this mode is not a multi-user authorization boundary.

Static `/ui/`, `/ui/style.css`, `/ui/app.js` are embedded. CSP restricts resource and data requests to this origin and disables framing. Arbitrary files, the raw DB and other API routes are not served. Assets and data use `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
