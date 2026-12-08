#!/usr/bin/env node
// Semantic recall query helper: embed the query, find the nearest stored vectors, print ranked names.
//
// stdin:  {"query": "...", "topK": 15}
// stdout: {"hits": [{"name": "session:abc", "kind": "session", "distance": 0.12}, ...],
//          "search": "exact" | "index"}
// Env:    LIBSQL_URL (required), LIBSQL_AUTH_TOKEN, MEMORIA_EMBED_PROVIDER,
//         MEMORIA_VECTOR_EXACT_MAX_ROWS (default 10000; tuning and tests)
//
// Order matters, distances are cosine (lower = closer). The caller (src/core/recall-vector.ts)
// treats any non-zero exit / malformed output as a fail-open condition, so errors here just exit 1
// with the reason on stderr — never a partial JSON on stdout.

import { importDep } from './deps.mjs'
import { embedTexts } from './embed.mjs'

const { createClient } = await importDep('@libsql/client')

// A local store that no ingest has switched to WAL yet still uses a rollback journal, where an
// ingest takes the exclusive lock at every commit, and failing there drops the query to the
// lexical floor with no error shown. Kept well inside the caller's 4s budget for the whole helper,
// which the model's cold load also spends. Remote clients ignore it: a remote store's journal mode
// and locking are up to its server.
const BUSY_TIMEOUT_MS = 1_500

// issue-48: libSQL's vector index (DiskANN) is approximate, and on a small store the same query
// against the same file can return a different subset each time — whole notes went missing from
// 4-row stores with both the stub and the real e5 model. An exact scan is deterministic and, below
// about 10000 rows, no slower than the index (384 dims: 1.4 ms at 1k, 11.9 ms at 10k against the
// index's steady ~10 ms; docs/issues/issue-48/implementation-plan.md step 1). Larger stores use the
// index, where its latency lead starts to grow.
const DEFAULT_EXACT_SCAN_MAX_ROWS = 10_000
const exactScanMaxRows = (() => {
  const raw = process.env.MEMORIA_VECTOR_EXACT_MAX_ROWS?.trim()
  const n = Number(raw)
  return raw && Number.isInteger(n) && n >= 0 ? n : DEFAULT_EXACT_SCAN_MAX_ROWS
})()

const raw = await new Promise((resolve) => {
  let buf = ''
  process.stdin.on('data', (c) => { buf += c })
  process.stdin.on('end', () => resolve(buf))
})
const input = JSON.parse(raw || '{}')
const query = String(input.query ?? '').trim()
const topK = Math.min(100, Math.max(1, Math.floor(Number(input.topK) || 15)))
if (!query) {
  console.log(JSON.stringify({ hits: [] }))
  process.exit(0)
}
const url = process.env.LIBSQL_URL?.trim()
if (!url) {
  console.error('LIBSQL_URL is required')
  process.exit(1)
}

const [qvec] = await embedTexts([query], 'query')
const db = createClient({ url, authToken: process.env.LIBSQL_AUTH_TOKEN, timeout: BUSY_TIMEOUT_MS })
try {
  const table = await db.execute(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'memoria_vectors' LIMIT 1`)
  if (table.rows.length === 0) {
    console.log(JSON.stringify({ hits: [] }))
    process.exit(0)
  }
  const stored = Number((await db.execute('SELECT COUNT(*) AS n FROM memoria_vectors')).rows[0].n)
  let rows
  let search = 'exact'
  if (stored > exactScanMaxRows) {
    try {
      const r = await db.execute({
        sql: `SELECT mv.name, mv.kind, vector_distance_cos(mv.v, vector32(?)) AS distance
              FROM vector_top_k('memoria_vectors_idx', vector32(?), ?) AS tk
              JOIN memoria_vectors mv ON mv.rowid = tk.id
              ORDER BY distance`,
        args: [JSON.stringify(qvec), JSON.stringify(qvec), topK]
      })
      rows = r.rows
      search = 'index'
    } catch {
      // Index missing or stale: fall through to the exact scan (correctness over speed).
    }
  }
  if (!rows) {
    const r = await db.execute({
      sql: `SELECT name, kind, vector_distance_cos(v, vector32(?)) AS distance
            FROM memoria_vectors ORDER BY distance LIMIT ?`,
      args: [JSON.stringify(qvec), topK]
    })
    rows = r.rows
  }
  console.log(JSON.stringify({
    hits: rows.map((r) => ({ name: String(r.name), kind: String(r.kind ?? ''), distance: Number(r.distance) })),
    search
  }))
} finally {
  db.close()
}
