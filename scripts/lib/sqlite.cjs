'use strict'
// Test-only SQLite access for scripts/ (issue-46): node:sqlite behind better-sqlite3's constructor
// shape, so a test reads `new Database(path, { readonly: true })` and gets a DatabaseSync. Not
// shipped (package.json `files` leaves scripts/ out).
//
// It does not copy core's binding rules (src/core/db/connection.ts): tests bind positional values
// they wrote themselves. Rows come back with a null prototype — spread one (`{ ...row }`) before a
// deepStrictEqual against a literal.

// Loading node:sqlite prints an ExperimentalWarning on Node 22, and several tests parse stderr or
// merge it into stdout. Same filter as core: that one warning goes, every other one stays.
const emitWarning = process.emitWarning
process.emitWarning = function (warning, ...rest) {
    const opt = rest[0]
    const type = typeof opt === 'string' ? opt : (opt && opt.type) || (warning instanceof Error ? warning.name : undefined)
    const message = warning instanceof Error ? warning.message : String(warning)
    if (type === 'ExperimentalWarning' && message.includes('SQLite')) return
    return emitWarning.call(this, warning, ...rest)
}

const { DatabaseSync } = process.getBuiltinModule('node:sqlite')

function Database(file, opts = {}) {
    return new DatabaseSync(file, { readOnly: Boolean(opts.readonly) })
}

module.exports = Database
