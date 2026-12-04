// issue-46 Task 1.2：另一個程序以 BEGIN IMMEDIATE 持有寫鎖 <ms> 毫秒。
// 用法：node lock-holder.mjs <db> <ms>；拿到鎖後在 stdout 印一行 locked。
const [dbPath, ms] = process.argv.slice(2)
process.emitWarning = () => {}
const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
const db = new DatabaseSync(dbPath)
db.exec('PRAGMA busy_timeout = 5000')
db.exec('BEGIN IMMEDIATE')
db.exec("INSERT INTO t VALUES ('holder')")
process.stdout.write('locked\n')
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(ms))
db.exec('COMMIT')
db.close()
