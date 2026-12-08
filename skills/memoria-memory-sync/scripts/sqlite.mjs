// SQLite for the skill scripts (issue-46). They ship in the package and run on their own, outside
// dist/cli.mjs, so they cannot borrow core's connection layer: this is the same node:sqlite access
// with the same warning filter, kept to what the scripts use.

// Loading node:sqlite prints an ExperimentalWarning on Node 22. Drop that one warning and pass every
// other one through. Installed before the module is loaded below, which is why it is loaded with
// getBuiltinModule rather than a static import (a static import would run first).
const emitWarning = process.emitWarning
process.emitWarning = function (warning, ...rest) {
  const opt = rest[0]
  const type = typeof opt === 'string' ? opt : (opt && opt.type) || (warning instanceof Error ? warning.name : undefined)
  const message = warning instanceof Error ? warning.message : String(warning)
  if (type === 'ExperimentalWarning' && message.includes('SQLite')) return
  return emitWarning.call(this, warning, ...rest)
}

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

// How long a statement waits for another process's lock before failing with "database is locked".
// Same value as core's SQLITE_BUSY_TIMEOUT_MS (src/core/db/connection.ts), and what better-sqlite3
// waited by default; node:sqlite waits 0 unless told (issue-46 review M-1).
export const BUSY_TIMEOUT_MS = 5000

/** Opens `dbPath`; `readonly` opens it read-only and fails if the file does not exist. */
export function openDatabase(dbPath, { readonly = false } = {}) {
  return new DatabaseSync(dbPath, { readOnly: readonly, timeout: BUSY_TIMEOUT_MS })
}
