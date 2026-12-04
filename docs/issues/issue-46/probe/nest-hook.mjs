// Task 1.1：偵測 better-sqlite3 的巢狀交易。用法見 technical-analysis.md 第六節。
// I46_REPO=<repo> I46_NEST_LOG=<log> NODE_OPTIONS="--import <本檔絕對路徑>" bash scripts/test-*.sh
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(process.env.I46_REPO + '/package.json')
const Database = require('better-sqlite3')
const log = process.env.I46_NEST_LOG
const orig = Database.prototype.transaction
Database.prototype.transaction = function (fn) {
  const db = this
  const t = orig.call(this, fn)
  const wrap = (variant, name) => function (...a) {
    fs.appendFileSync(log, JSON.stringify({ k: db.inTransaction ? 'NESTED' : 'top', v: name, s: new Error().stack.split('\n').slice(2, 7).map(l => l.trim()) }) + '\n')
    return variant.apply(this, a)
  }
  const w = wrap(t, 'default')
  for (const k of ['deferred', 'immediate', 'exclusive']) w[k] = wrap(t[k], k)
  return w
}
