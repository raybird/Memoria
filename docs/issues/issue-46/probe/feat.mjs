// issue-46 Task 1.2：逐一檢查 node:sqlite 功能在各 Node 版本的有無。用法：<node> feat.mjs
process.emitWarning = () => {}
const { DatabaseSync, StatementSync } = process.getBuiltinModule('node:sqlite')
const db = new DatabaseSync(':memory:', { timeout: 1234 })
const t = (f) => { try { return f() } catch (e) { return 'ERR ' + e.message.split('\n')[0] } }
const st = db.prepare('select 1')
console.log([process.version,
  'fts5=' + t(() => (db.exec("create virtual table f using fts5(b, tokenize='trigram')"), 'yes')),
  'isOpen=' + typeof db.isOpen,
  'timeout=' + Object.values(db.prepare('PRAGMA busy_timeout').get())[0],
  'allowUnknown=' + typeof st.setAllowUnknownNamedParameters,
  'bool=' + t(() => (db.prepare('select ? v').get(true).v)),
  'sqlite=' + db.prepare('select sqlite_version() v').get().v].join(' '))
