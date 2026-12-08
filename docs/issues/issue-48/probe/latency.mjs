#!/usr/bin/env node
// issue-48 步驟 1：在 384 維隨機單位向量上比較精確掃描與近似索引（vector_top_k）的查詢延遲。
// 用法（在 skills/memoria-vector 目錄下執行，讓 deps.mjs 找得到 @libsql/client）：
//   node <本檔> <scratch 目錄> [列數,...]
// 每種列數建一個新庫（schema 與 vector-ingest.mjs 相同），各跑 QUERIES 次查詢，k = 15
// （recall 的 top_k 5 × overfetch 3）。輸出每種列數的平均與 p95 延遲，以及近似索引前 15 名與精確結果的重合率。
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const helperDir = process.cwd()
const { importDep } = await import(pathToFileURL(path.join(helperDir, 'deps.mjs')).href)
const { createClient } = await importDep('@libsql/client')

const DIM = 384
const QUERIES = 30
const K = 15
const scratch = process.argv[2]
const sizes = (process.argv[3] ?? '1000,5000,10000,20000,50000').split(',').map(Number)
if (!scratch) { console.error('usage: latency.mjs <scratch dir> [sizes]'); process.exit(2) }
mkdirSync(scratch, { recursive: true })

let seed = 48
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5 }
const unit = () => { const v = Array.from({ length: DIM }, rand); const n = Math.hypot(...v); return v.map((x) => x / n) }
const stats = (xs) => { const s = [...xs].sort((a, b) => a - b); return { avg: s.reduce((a, b) => a + b, 0) / s.length, p95: s[Math.floor(s.length * 0.95)] } }

for (const n of sizes) {
  const file = path.join(scratch, `lat-${n}.db`)
  rmSync(file, { force: true })
  const db = createClient({ url: `file:${file}` })
  await db.execute(`CREATE TABLE memoria_vectors (name TEXT PRIMARY KEY, kind TEXT, text TEXT, updated_at TEXT, v F32_BLOB(${DIM}))`)
  await db.execute(`CREATE INDEX memoria_vectors_idx ON memoria_vectors (libsql_vector_idx(v))`)
  const t0 = performance.now()
  for (let start = 0; start < n; start += 500) {
    const batch = []
    for (let i = start; i < Math.min(n, start + 500); i++) {
      batch.push({ sql: `INSERT INTO memoria_vectors (name, kind, text, updated_at, v) VALUES (?, 'session', '', '', vector32(?))`, args: [`session:r${i}`, JSON.stringify(unit())] })
    }
    await db.batch(batch, 'write')
  }
  const buildMs = performance.now() - t0
  const ann = [], exact = []
  let overlap = 0
  for (let q = 0; q < QUERIES; q++) {
    const qv = JSON.stringify(unit())
    let s = performance.now()
    const a = (await db.execute({ sql: `SELECT mv.name, vector_distance_cos(mv.v, vector32(?)) AS distance FROM vector_top_k('memoria_vectors_idx', vector32(?), ?) AS tk JOIN memoria_vectors mv ON mv.rowid = tk.id ORDER BY distance`, args: [qv, qv, K] })).rows.map((r) => r.name)
    ann.push(performance.now() - s)
    s = performance.now()
    const e = (await db.execute({ sql: `SELECT name, vector_distance_cos(v, vector32(?)) AS distance FROM memoria_vectors ORDER BY distance LIMIT ?`, args: [qv, K] })).rows.map((r) => r.name)
    exact.push(performance.now() - s)
    overlap += e.filter((x) => a.includes(x)).length / e.length
  }
  const sa = stats(ann), se = stats(exact)
  console.log(JSON.stringify({ rows: n, buildMs: Math.round(buildMs), annAvgMs: +sa.avg.toFixed(1), annP95Ms: +sa.p95.toFixed(1), exactAvgMs: +se.avg.toFixed(1), exactP95Ms: +se.p95.toFixed(1), annRecallAt15: +(overlap / QUERIES).toFixed(3) }))
  db.close()
  rmSync(file, { force: true })
}
