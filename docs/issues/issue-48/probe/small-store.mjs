#!/usr/bin/env node
// issue-48 步驟 1：照 issue-35 的資料形狀（2 則筆記、4 列）重建小向量庫，比較近似索引與精確掃描的回傳列數。
// 用法（在 skills/memoria-vector 目錄下執行）：
//   MEMORIA_EMBED_PROVIDER=stub|local node <本檔> <scratch 目錄> [建庫次數=12] [每庫查詢次數=10]
// 每次建庫都以 vector-ingest.mjs 寫入（與正式路徑相同），查詢以 embed.mjs 嵌入一次後直接下 SQL，
// k = 15。輸出每次建庫的列數序列，例如 ann=2442424224 exact=4444444444。
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const helperDir = process.cwd()
const { importDep } = await import(pathToFileURL(path.join(helperDir, 'deps.mjs')).href)
const { embedTexts } = await import(pathToFileURL(path.join(helperDir, 'embed.mjs')).href)
const { createClient } = await importDep('@libsql/client')

const scratch = process.argv[2]
const builds = Number(process.argv[3] ?? 12)
const queries = Number(process.argv[4] ?? 10)
if (!scratch) { console.error('usage: small-store.mjs <scratch dir> [builds] [queries]'); process.exit(2) }
mkdirSync(scratch, { recursive: true })

const entities = []
for (const i of [1, 2]) {
  entities.push({ id: `session:note-x${i}`, type: 'session', name: `note ${i}`, text: `okapi grassland census ${i}` })
  entities.push({ id: `decision:noteev-x${i}`, type: 'decision', name: `note ${i}`, text: `okapi grassland census record ${i}` })
}
const payload = path.join(scratch, 'small-payload.json')
writeFileSync(payload, JSON.stringify({ entities }))
const [qvec] = await embedTexts(['okapi grassland census'], 'query')
const qv = JSON.stringify(qvec)

let unstable = 0
for (let b = 1; b <= builds; b++) {
  const file = path.join(scratch, 'small.db')
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(file + suffix, { force: true })
  execFileSync(process.execPath, [path.join(helperDir, 'vector-ingest.mjs'), payload], { env: { ...process.env, LIBSQL_URL: `file:${file}` }, stdio: ['ignore', 'ignore', 'inherit'] })
  const db = createClient({ url: `file:${file}` })
  let ann = '', exact = ''
  for (let q = 0; q < queries; q++) {
    ann += (await db.execute({ sql: `SELECT mv.name FROM vector_top_k('memoria_vectors_idx', vector32(?), 15) AS tk JOIN memoria_vectors mv ON mv.rowid = tk.id`, args: [qv] })).rows.length
    exact += (await db.execute({ sql: `SELECT name FROM memoria_vectors ORDER BY vector_distance_cos(v, vector32(?)) LIMIT 15`, args: [qv] })).rows.length
  }
  db.close()
  if (/[^4]/.test(ann)) unstable++
  console.log(`build ${b}: ann=${ann} exact=${exact}`)
}
console.log(JSON.stringify({ provider: process.env.MEMORIA_EMBED_PROVIDER ?? 'local', builds, queries, annUnstableBuilds: unstable }))
