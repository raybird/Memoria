// issue-46 Task 1.2：偵測產品程式是否依賴 better-sqlite3 與 node:sqlite 綁定行為不同的地方：
// 綁定 undefined（better-sqlite3 當 NULL、node:sqlite 拋錯）、布林（兩者在 Node 22 都拋錯），
// 以及具名參數物件多給的鍵（better-sqlite3 忽略、node:sqlite 拋錯）。
// I46_REPO=<repo> I46_BIND_LOG=<log> NODE_OPTIONS="--import <本檔絕對路徑>" bash scripts/test-*.sh
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(process.env.I46_REPO + '/package.json')
const Database = require('better-sqlite3')
const log = process.env.I46_BIND_LOG
const probe = new Database(':memory:')
const Statement = probe.prepare('select 1').constructor
probe.close()
const named = (sql) => new Set([...sql.matchAll(/[@:$]([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]))
for (const method of ['run', 'get', 'all', 'iterate']) {
  const orig = Statement.prototype[method]
  Statement.prototype[method] = function (...args) {
    const findings = []
    for (const a of args) {
      if (a === undefined) findings.push('undefined')
      else if (typeof a === 'boolean') findings.push('boolean')
      else if (a && typeof a === 'object' && !Buffer.isBuffer(a) && !Array.isArray(a)) {
        const names = named(this.source)
        for (const [k, v] of Object.entries(a)) {
          if (!names.has(k)) findings.push(`extra-key:${k}`)
          if (v === undefined) findings.push(`undefined-key:${k}`)
          if (typeof v === 'boolean') findings.push(`boolean-key:${k}`)
        }
      }
    }
    if (findings.length) fs.appendFileSync(log, JSON.stringify({ f: findings, sql: this.source.replace(/\s+/g, ' ').slice(0, 160), s: new Error().stack.split('\n').slice(2, 5).map(l => l.trim()) }) + '\n')
    return orig.apply(this, args)
  }
}
