// issue-46 Task 1.2：node:sqlite 相容性探測。只用 Node 內建模組與 repo 的 zod／esbuild；
// better-sqlite3 只當對照組（載入不到時略過對照）。由 run-probe.sh 呼叫，每行輸出
// `<項目>\t<PASS|FAIL|INFO>\t<細節>`。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO = process.env.PROBE_REPO
const OUT = process.env.PROBE_OUT_DIR
const OLD_DB = process.env.PROBE_OLD_DB
const VECTORS_DB = process.env.PROBE_VECTORS_DB
if (!REPO || !OUT) throw new Error('PROBE_REPO and PROBE_OUT_DIR are required')
fs.mkdirSync(OUT, { recursive: true })

// 探測本身不在乎警告，先吞掉 SQLite 的那一個，讓 stderr 只剩真正的錯誤。
const origEmit = process.emitWarning
process.emitWarning = function (w, ...a) {
  const type = typeof a[0] === 'string' ? a[0] : a[0]?.type ?? w?.name
  if (type === 'ExperimentalWarning' && /SQLite/.test(String(w?.message ?? w))) return
  return origEmit.call(this, w, ...a)
}
const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
const require = createRequire(path.join(REPO, 'package.json'))
let Better = null
try { Better = require('better-sqlite3'); new Better(':memory:').close() } catch (e) { Better = null; var betterErr = String(e.message).split('\n')[0] }
const z = require('zod').z ?? require('zod')

const lines = []
const report = (item, status, detail) => {
  const line = `${item}\t${status}\t${typeof detail === 'string' ? detail : JSON.stringify(detail)}`
  lines.push(line)
  console.log(line)
}
const check = async (item, fn) => {
  try { await fn() } catch (e) { report(item, 'FAIL', `threw: ${e?.code ?? ''} ${String(e?.message ?? e).split('\n')[0]}`) }
}
const tmp = (name) => { const p = path.join(OUT, name); fs.rmSync(p, { force: true }); for (const s of ['-journal', '-wal', '-shm']) fs.rmSync(p + s, { force: true }); return p }
const errShape = (e) => ({ code: e?.code, errcode: e?.errcode, errstr: e?.errstr, message: String(e?.message).split('\n')[0] })
const tryRun = (fn) => { try { return { ok: fn() } } catch (e) { return { err: errShape(e) } } }

report('env', 'INFO', { node: process.version, sqlite: new DatabaseSync(':memory:').prepare('select sqlite_version() v').get().v, better: Better ? 'loaded' : `unavailable: ${betterErr}` })

// 0. API 可用性：22.13 是 engines 下限，這幾個在 22.x 的後期小版本才加入。
await check('api', () => {
  const db = new DatabaseSync(':memory:', { timeout: 1234 })
  const busy = db.prepare('PRAGMA busy_timeout').get()
  const p = tmp('api.db'); new DatabaseSync(p).close()
  const ro = new DatabaseSync(p, { readOnly: true })
  const roWrite = tryRun(() => ro.exec('create table t(x)'))
  const res = {
    getBuiltinModule: typeof process.getBuiltinModule,
    isOpen: 'isOpen' in db ? typeof db.isOpen : 'missing',
    timeoutOption: Object.values(busy)[0],
    readOnlyOption: roWrite.err ? 'enforced' : 'ignored',
    allowUnknownNamedParameters: typeof db.prepare('select 1').setAllowUnknownNamedParameters,
    pragmaBusyTimeout: (db.exec('PRAGMA busy_timeout = 5000'), Object.values(db.prepare('PRAGMA busy_timeout').get())[0])
  }
  const ok = res.isOpen === 'boolean' && res.allowUnknownNamedParameters === 'function' && res.timeoutOption === 1234 && res.readOnlyOption === 'enforced' && res.pragmaBusyTimeout === 5000
  report('api', ok ? 'PASS' : 'FAIL', res)
})

// 1. FTS5 trigram + bm25，用 Memoria 的 recall_fts 定義。
await check('fts5_trigram_bm25', () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE VIRTUAL TABLE recall_fts USING fts5(kind UNINDEXED, ref_id UNINDEXED, session_id UNINDEXED, body, tokenize='trigram')`)
  const ins = db.prepare('INSERT INTO recall_fts(kind, ref_id, session_id, body) VALUES (?, ?, ?, ?)')
  ins.run('decision', 'a', 's1', '資料庫改用 node:sqlite 取代原生模組')
  ins.run('decision', 'b', 's2', '資料庫備份策略與資料庫遷移，資料庫鎖')
  ins.run('decision', 'c', 's3', 'unrelated english text')
  const rows = db.prepare(`SELECT ref_id, bm25(recall_fts) AS rank FROM recall_fts WHERE recall_fts MATCH ? ORDER BY rank`).all('"資料庫"')
  const ok = rows.length === 2 && rows.every(r => r.rank < 0) && rows[0].ref_id === 'b'
  report('fts5_trigram_bm25', ok ? 'PASS' : 'FAIL', rows)
})

// 2. journal 模式：預設值要和 better-sqlite3 相同（Memoria 不設 journal_mode）；WAL 依 SCN-001 確認可用。
await check('journal_mode', () => {
  const p = tmp('journal.db')
  const def = new DatabaseSync(p).prepare('PRAGMA journal_mode').get().journal_mode
  const pb = tmp('journal-better.db')
  const betterDef = Better ? new Better(pb).pragma('journal_mode', { simple: true }) : 'n/a'
  const pw = tmp('wal.db'); const w = new DatabaseSync(pw)
  const wal = w.prepare('PRAGMA journal_mode = WAL').get().journal_mode
  w.exec('create table t(x); insert into t values (1)')
  const r = new DatabaseSync(pw, { readOnly: true }).prepare('select count(*) c from t').get().c
  const ok = def === 'delete' && (betterDef === 'n/a' || betterDef === def) && wal === 'wal' && r === 1
  report('journal_mode', ok ? 'PASS' : 'FAIL', { default: def, betterDefault: betterDef, wal, walRead: r })
})

// 3. busy_timeout + BEGIN IMMEDIATE，兩個程序競爭。反向自檢：busy_timeout=0 時立即失敗。
const holdLock = (dbPath, ms) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(HERE, 'lock-holder.mjs'), dbPath, String(ms)], { stdio: ['ignore', 'pipe', 'inherit'] })
  child.stdout.once('data', () => resolve(child))
  child.once('error', reject)
})
const waitExit = (child) => new Promise((r) => child.once('exit', r))
const contend = async (dbPath, busyMs, holdMs) => {
  const child = await holdLock(dbPath, holdMs)
  const db = new DatabaseSync(dbPath)
  db.exec(`PRAGMA busy_timeout = ${busyMs}`)
  const t0 = Date.now()
  const res = tryRun(() => { db.exec('BEGIN IMMEDIATE'); db.exec("INSERT INTO t VALUES ('contender')"); db.exec('COMMIT'); return true })
  const waited = Date.now() - t0
  await waitExit(child)
  db.close()
  return { ...res, waited }
}
await check('busy_immediate', async () => {
  const p = tmp('lock.db'); const db = new DatabaseSync(p); db.exec('create table t(x)'); db.close()
  const waits = await contend(p, 5000, 1500)
  const neg = await contend(p, 0, 1500)
  const short = await contend(p, 300, 1500)
  const rows = new DatabaseSync(p).prepare('select x from t').all().map(r => r.x)
  const ok = waits.ok && waits.waited >= 1000 && neg.err && neg.waited < 200 && short.err && short.waited >= 250 && short.waited < 1200
    && rows.filter(x => x === 'contender').length === 1 && rows.filter(x => x === 'holder').length === 3
  report('busy_immediate', ok ? 'PASS' : 'FAIL', { busy5000: waits, busy0: neg, busy300: short, rows })
})

// 4. null-prototype row 經 zod、JSON、stableStringify、展開後與一般物件相同。
await check('null_prototype_row', async () => {
  const { stableStringify } = await import(path.join(REPO, 'src/core/utils.ts'))
  const db = new DatabaseSync(':memory:')
  db.exec(`create table s(id text, n integer, meta text); insert into s values ('a', 3, '{"b":1,"a":2}')`)
  const row = db.prepare('select * from s').get()
  const plain = { id: 'a', n: 3, meta: '{"b":1,"a":2}' }
  const parsed = z.object({ id: z.string(), n: z.number(), meta: z.string() }).parse(row)
  const res = {
    proto: Object.getPrototypeOf(row) === null ? 'null' : 'object',
    json: JSON.stringify(row) === JSON.stringify(plain),
    stable: stableStringify(row) === stableStringify(plain),
    zod: JSON.stringify(parsed) === JSON.stringify(plain) && Object.getPrototypeOf(parsed) === Object.prototype,
    spread: Object.getPrototypeOf({ ...row }) === Object.prototype,
    structuredClone: JSON.stringify(structuredClone(row)) === JSON.stringify(plain),
    templateString: tryRun(() => `${row}`).err ? 'throws' : 'ok'
  }
  const ok = res.json && res.stable && res.zod && res.spread && res.structuredClone
  report('null_prototype_row', ok ? 'PASS' : 'FAIL', res)
})

// 5. better-sqlite3（v1.41.x CLI）建立的 sessions.db：node:sqlite 直接讀寫，寫完再用 better-sqlite3 讀回。
await check('legacy_db', () => {
  if (!OLD_DB) return report('legacy_db', 'FAIL', 'PROBE_OLD_DB not set')
  const p = tmp('legacy.db'); fs.copyFileSync(OLD_DB, p)
  const db = new DatabaseSync(p)
  db.exec('PRAGMA busy_timeout = 5000')
  const counts = Object.fromEntries(['sessions', 'events', 'memory_nodes'].map(t => [t, db.prepare(`select count(*) c from ${t}`).get().c]))
  const tables = db.prepare(`select count(*) c from sqlite_master where type='table' and name not like 'sqlite_%' and name not like 'recall_fts_%'`).get().c
  const fts = db.prepare(`SELECT ref_id FROM recall_fts WHERE recall_fts MATCH ?`).all('"Migration"').length
  db.exec('BEGIN')
  db.prepare(`INSERT INTO sessions (id, timestamp, project, summary) VALUES (?, ?, ?, ?)`).run('probe_session', new Date().toISOString(), 'probe', 'node:sqlite 寫入探測')
  db.exec('COMMIT')
  const ftsAfter = db.prepare(`SELECT ref_id FROM recall_fts WHERE recall_fts MATCH ?`).all('"寫入探測"').length
  const quick = db.prepare('PRAGMA quick_check').get().quick_check
  db.close()
  const back = Better ? new Better(p, { readonly: true }).prepare(`select summary from sessions where id='probe_session'`).get()?.summary : 'n/a'
  const ok = counts.sessions > 0 && fts > 0 && ftsAfter === 1 && quick === 'ok' && (back === 'n/a' || back === 'node:sqlite 寫入探測')
  report('legacy_db', ok ? 'PASS' : 'FAIL', { counts, tables, fts, ftsAfter, quick, betterReadBack: back })
})

// 6～8、10. 與 better-sqlite3 差異比對：changes 型別、具名參數、綁定值、連線預設、唯讀與不存在的檔。
const sides = { node: (p, o) => new DatabaseSync(p, o?.readonly ? { readOnly: true } : {}) }
if (Better) sides.better = (p, o) => new Better(p, o?.readonly ? { readonly: true, fileMustExist: true } : {})
const diff = (item, fn, judge) => {
  const out = {}
  for (const [k, open] of Object.entries(sides)) out[k] = tryRun(() => fn(open, k))
  report(item, judge(out) ? 'PASS' : 'FAIL', out)
}
await check('changes_type', () => diff('changes_type', (open) => {
  const db = open(':memory:'); db.exec('create table t(x)')
  const r = db.prepare('insert into t values (1)').run()
  const u = db.prepare('update t set x = 2').run()
  return { changes: typeof r.changes, rowid: typeof r.lastInsertRowid, eqOne: u.changes === 1 }
}, o => o.node.ok?.changes === 'number' && o.node.ok?.eqOne === true))
await check('named_params', () => diff('named_params', (open) => {
  const db = open(':memory:'); db.exec('create table t(a, b)')
  const st = db.prepare('insert into t values (@a, @b)')
  st.run({ a: 1, b: 2 })
  const extra = tryRun(() => st.run({ a: 3, b: 4, c: 5 }))
  const missing = tryRun(() => st.run({ a: 6 }))
  const sel = db.prepare('select * from t where a = @a').get({ a: 1 })
  return { bare: sel?.b === 2, extra: extra.err ? 'throws' : 'ok', missing: missing.err ? 'throws' : 'ok' }
}, o => o.node.ok?.bare && (!o.better || (o.better.ok.extra === o.node.ok.extra && o.better.ok.missing === o.node.ok.missing))))
await check('bind_values', () => diff('bind_values', (open) => {
  const db = open(':memory:'); db.exec('create table t(x)')
  const st = db.prepare('insert into t values (?)')
  const v = (x) => tryRun(() => { st.run(x); return typeof db.prepare('select x from t order by rowid desc limit 1').get().x })
  return { null: v(null), undefined: v(undefined), boolean: v(true), bigint: v(10n), buffer: v(Buffer.from('a')), float: v(1.5), bigText: v('x'.repeat(1e5)) }
}, o => !o.better || JSON.stringify(Object.fromEntries(Object.entries(o.node.ok).map(([k, r]) => [k, r.err ? 'throws' : r.ok]))) === JSON.stringify(Object.fromEntries(Object.entries(o.better.ok).map(([k, r]) => [k, r.err ? 'throws' : r.ok])))))
await check('connection_defaults', () => diff('connection_defaults', (open) => {
  const db = open(':memory:')
  return {
    foreign_keys: Object.values(db.prepare('PRAGMA foreign_keys').get())[0],
    dqs: tryRun(() => db.prepare('select "abc" as v').get().v).err ? 'rejected' : 'accepted',
    recursive_triggers: Object.values(db.prepare('PRAGMA recursive_triggers').get())[0],
    case_sensitive_like: tryRun(() => db.prepare("select 'A' like 'a' as v").get().v).ok
  }
}, o => !o.better || JSON.stringify(o.node.ok) === JSON.stringify(o.better.ok)))
await check('readonly_missing_file', () => diff('readonly_missing_file', (open) => {
  const p = path.join(OUT, 'does-not-exist.db'); fs.rmSync(p, { force: true })
  const r = tryRun(() => open(p, { readonly: true }))
  return { opened: !r.err, created: fs.existsSync(p), error: r.err?.message }
}, o => o.node.ok?.created === false))

// 9. libSQL 建立的向量庫：唯讀開啟、COUNT NOT INDEXED 與 better-sqlite3 相同。
await check('libsql_vectors', () => {
  if (!VECTORS_DB) return report('libsql_vectors', 'INFO', 'PROBE_VECTORS_DB not set; skipped')
  const p = tmp('vectors.db'); fs.copyFileSync(VECTORS_DB, p)
  const n = new DatabaseSync(p, { readOnly: true }).prepare('SELECT COUNT(*) AS c FROM memoria_vectors NOT INDEXED').get().c
  const b = Better ? new Better(p, { readonly: true }).prepare('SELECT COUNT(*) AS c FROM memoria_vectors NOT INDEXED').get().c : 'n/a'
  report('libsql_vectors', n > 0 && (b === 'n/a' || b === n) ? 'PASS' : 'FAIL', { node: n, better: b })
})

// 10. ExperimentalWarning：靜態 import 擋不住；過濾後再以 getBuiltinModule 延後載入才擋得住；
//     打包後一樣；其他警告照常輸出。各情境在子程序執行並收 stderr。
const FILTER = `
const __emit = process.emitWarning
process.emitWarning = function (w, ...a) {
  const type = typeof a[0] === 'string' ? a[0] : a[0]?.type ?? w?.name
  if (type === 'ExperimentalWarning' && /SQLite/.test(String(w?.message ?? w))) return
  return __emit.call(this, w, ...a)
}`
const runChild = (file) => {
  const r = spawnSync(process.execPath, [file], { encoding: 'utf8' })
  const sqliteWarn = /ExperimentalWarning: SQLite/.test(r.stderr)
  const other = /ProbeOtherWarning: still visible/.test(r.stderr)
  return { status: r.status, sqliteWarn, other, warnLine: r.stderr.split('\n').find(l => /ExperimentalWarning/.test(l)) ?? null }
}
await check('warning', async () => {
  const w = (name, src) => { const p = path.join(OUT, name); fs.writeFileSync(p, src); return p }
  const tail = `new DatabaseSync(':memory:').prepare('select 1').get(); process.emitWarning('still visible', 'ProbeOtherWarning')`
  const unfiltered = runChild(w('w-none.mjs', `import { DatabaseSync } from 'node:sqlite'\n${tail}`))
  const staticImport = runChild(w('w-static.mjs', `import { DatabaseSync } from 'node:sqlite'\n${FILTER}\n${tail}`))
  const lazy = runChild(w('w-lazy.mjs', `${FILTER}\nconst { DatabaseSync } = process.getBuiltinModule('node:sqlite')\n${tail}`))
  // 打包情境：模仿 src/cli.ts（入口）→ connection.ts（模組）。模組在頂層只宣告，第一次用到才載入。
  const srcDir = path.join(OUT, 'bundle-src'); fs.mkdirSync(srcDir, { recursive: true })
  fs.writeFileSync(path.join(srcDir, 'connection.ts'), `let mod: typeof import('node:sqlite') | undefined\nexport function open(p: string) { mod ??= process.getBuiltinModule('node:sqlite'); return new mod.DatabaseSync(p) }\n`)
  fs.writeFileSync(path.join(srcDir, 'cli.ts'), `${FILTER}\nimport { open } from './connection.js'\nopen(':memory:').prepare('select 1').get(); process.emitWarning('still visible', 'ProbeOtherWarning')\n`)
  const esbuild = require('esbuild')
  const outfile = path.join(OUT, 'bundle.mjs')
  await esbuild.build({ entryPoints: [path.join(srcDir, 'cli.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node18', outfile, logLevel: 'silent' })
  const bundled = runChild(outfile)
  // Node 24 起不再印 SQLite 的實驗性警告；有印的版本，靜態 import 必定擋不住（反向自檢），延後載入與打包後都要擋住、其他警告照常輸出。
  const ok = (unfiltered.sqliteWarn ? staticImport.sqliteWarn : true) && !lazy.sqliteWarn && lazy.other && !bundled.sqliteWarn && bundled.other
  report('warning', ok ? 'PASS' : 'FAIL', { unfiltered, staticImport, lazy, bundled })
})

fs.writeFileSync(path.join(OUT, 'result.tsv'), lines.join('\n') + '\n')
