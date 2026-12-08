'use strict'
// Test-only SQLite access for scripts/ (issue-46): node:sqlite behind better-sqlite3's constructor
// shape, so a test reads `new Database(path, { readonly: true })` and gets a DatabaseSync. Not
// shipped (package.json `files` leaves scripts/ out).
//
// The connection comes from the skill scripts' helper, so the warning filter (only SQLite's
// ExperimentalWarning is dropped) and the busy timeout exist once for everything outside core.
// It does not copy core's binding rules (src/core/db/connection.ts): tests bind positional values
// they wrote themselves. Rows come back with a null prototype — spread one (`{ ...row }`) before a
// deepStrictEqual against a literal.
const { openDatabase } = require('../../skills/memoria-memory-sync/scripts/sqlite.mjs')

function Database(file, opts = {}) {
    return openDatabase(file, { readonly: Boolean(opts.readonly) })
}

module.exports = Database
