import type { DatabaseSync, StatementSync } from 'node:sqlite'

/** What a write reports. `changes` is always a number (node:sqlite may hand back a bigint). */
export interface DbRunResult {
    changes: number
    lastInsertRowid: number | bigint
}

/** A prepared statement. Rows come back as objects with a null prototype (issue-46 §7): JSON,
 *  zod and spreading treat them like plain objects; calling Object.prototype methods on one does not. */
export interface DbStatement {
    run(...params: unknown[]): DbRunResult
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
}

/** The connection every DB module uses. Only this file names the driver (issue-46). */
export interface DbConnection {
    prepare(sql: string): DbStatement
    exec(sql: string): void
    close(): void
    readonly isOpen: boolean
    readonly isTransaction: boolean
}

// node:sqlite is loaded on first use rather than imported: on Node 22 loading it prints an
// ExperimentalWarning, and the filter below has to be in place before that happens (issue-46 §7 —
// a static import is evaluated before any code of the importing module can run, so it cannot be
// filtered). Doing it here covers every entry point that opens a database: the CLI, `serve`, and
// code that imports core directly.
let sqlite: typeof import('node:sqlite') | undefined

/** The oldest Node whose node:sqlite has everything core uses: FTS5 and the busy timeout (issue-46 §7). */
export const MIN_NODE_VERSION = '22.16'

/** Whether `version` (as in `process.versions.node`) is MIN_NODE_VERSION or later. */
export function isSupportedNodeVersion(version: string): boolean {
    const [major = 0, minor = 0] = version.split('.').map(Number)
    const [minMajor, minMinor] = MIN_NODE_VERSION.split('.').map(Number)
    return major > minMajor || (major === minMajor && minor >= minMinor)
}

/** Throws an error naming the floor when `version` is below it. `npm install` only warns about
 *  `engines`, and below the floor the driver fails with messages like "Cannot read properties of
 *  undefined (reading 'DatabaseSync')" that point nowhere near a Node upgrade (issue-46 review S-2). */
export function assertSupportedNodeVersion(version: string): void {
    if (isSupportedNodeVersion(version)) return
    throw new Error(`Memoria needs Node.js >= ${MIN_NODE_VERSION} for its built-in SQLite (node:sqlite with FTS5); `
        + `this is Node.js ${version}. Upgrade Node.js, for example with nvm or fnm.`)
}

// Drops the one warning a supported driver prints on every run and that a user can do nothing
// about; every other warning, ExperimentalWarnings about anything else included, goes through.
function loadSqlite(): typeof import('node:sqlite') {
    assertSupportedNodeVersion(process.versions.node)
    const emitWarning = process.emitWarning
    process.emitWarning = function (this: NodeJS.Process, warning: string | Error, ...rest: unknown[]) {
        const opt = rest[0]
        const type = typeof opt === 'string' ? opt
            : (opt as { type?: string } | undefined)?.type ?? (warning instanceof Error ? warning.name : undefined)
        const message = warning instanceof Error ? warning.message : String(warning)
        if (type === 'ExperimentalWarning' && message.includes('SQLite')) return
        return (emitWarning as (...args: unknown[]) => void).call(this, warning, ...rest)
    } as typeof process.emitWarning
    return process.getBuiltinModule('node:sqlite')
}

// Named parameters a statement uses. String literals, quoted identifiers and comments are removed
// first so '@' or ':' inside them is not mistaken for a parameter.
function namedParameters(sql: string): Set<string> {
    const code = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
    return new Set([...code.matchAll(/[@:$]([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))
}

function isNamedObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value)
}

// Core was written against better-sqlite3's binding rules, and node:sqlite reverses all three
// (issue-46 §7): undefined binds as NULL instead of throwing; an object key the SQL does not use is
// ignored instead of rejected; a named parameter missing from the object is an error instead of a
// silent NULL. Kept here so no call site has to know which driver runs underneath.
class Statement implements DbStatement {
    private names: Set<string> | undefined

    constructor(private readonly stmt: StatementSync) {
        stmt.setAllowUnknownNamedParameters(true)
    }

    private bind(params: unknown[]): never[] {
        return params.map((value) => {
            if (value === undefined) return null
            if (!isNamedObject(value)) return value
            this.names ??= namedParameters(this.stmt.sourceSQL)
            for (const name of this.names) {
                if (!(name in value)) throw new RangeError(`Missing named parameter "${name}"`)
            }
            const bound: Record<string, unknown> = {}
            for (const [key, v] of Object.entries(value)) bound[key] = v === undefined ? null : v
            return bound
        }) as never[]
    }

    run(...params: unknown[]): DbRunResult {
        const result = this.stmt.run(...this.bind(params))
        return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid }
    }

    get(...params: unknown[]): unknown {
        return this.stmt.get(...this.bind(params))
    }

    all(...params: unknown[]): unknown[] {
        return this.stmt.all(...this.bind(params))
    }
}

class Connection implements DbConnection {
    constructor(private readonly db: DatabaseSync) {}

    prepare(sql: string): DbStatement {
        return new Statement(this.db.prepare(sql))
    }

    exec(sql: string): void {
        this.db.exec(sql)
    }

    close(): void {
        this.db.close()
    }

    get isOpen(): boolean {
        return this.db.isOpen
    }

    get isTransaction(): boolean {
        return this.db.isTransaction
    }
}

// Cached SQLite connections keyed by "<mode>:<dbPath>" so read-write and read-only
// handles for the same file are pooled separately (a readonly caller keeps SQLite's
// write protection instead of silently borrowing a read-write handle).
const pool = new Map<string, DbConnection>()

// How long a statement waits for another process's lock before failing with SQLITE_BUSY
// ("database is locked"). Spelled out so every connection in core uses the same value on purpose,
// and changing it is one edit (issue-33). Writes are synchronous millisecond transactions; 16
// processes writing at once never hit it.
export const SQLITE_BUSY_TIMEOUT_MS = 5000

export interface WithDbOptions {
    /** Open read-only. A read-only open of a missing file fails instead of creating it. */
    readonly?: boolean
}

/** Opens a connection with core's busy timeout. Every connection in core is built here, so the
 *  driver is named in this file only (issue-46). Callers that must not share a handle (verify's
 *  integrity check) open their own through this and close it themselves. */
export function openDb(dbPath: string, opts: WithDbOptions = {}): DbConnection {
    sqlite ??= loadSqlite()
    return new Connection(new sqlite.DatabaseSync(dbPath, {
        readOnly: Boolean(opts.readonly),
        timeout: SQLITE_BUSY_TIMEOUT_MS
    }))
}

/** `deferred` takes the write lock at the first write; `immediate` takes it at BEGIN, for a
 *  transaction that reads before it writes while other processes may write (a deferred one that
 *  has to upgrade its lock gets SQLITE_BUSY at once instead of waiting out the busy timeout). */
export type TransactionMode = 'deferred' | 'immediate'

/** Runs `fn` in one transaction: commits when it returns, rolls back when it throws.
 *
 *  A transaction inside another on the same connection is refused rather than nested. Core has none
 *  (measured across the full CI suite, issue-46 technical-analysis §6); SQLite fails a second BEGIN,
 *  so a nested one has to be designed (as a savepoint), not inherited by accident. Pooled
 *  connections are shared per path, so calling another DB function from inside `fn` is how one
 *  would appear. */
export function runTransaction<T>(db: DbConnection, fn: () => T, mode: TransactionMode = 'deferred'): T {
    if (db.isTransaction) {
        throw new Error('runTransaction: this connection is already inside a transaction; nested transactions are not supported')
    }
    db.exec(mode === 'immediate' ? 'BEGIN IMMEDIATE' : 'BEGIN')
    try {
        const out = fn()
        // COMMIT would run before the awaited work, which then lands outside the transaction.
        if (typeof (out as { then?: unknown } | null)?.then === 'function') {
            throw new TypeError('runTransaction: fn returned a promise; a transaction function must be synchronous')
        }
        db.exec('COMMIT')
        return out
    } catch (error) {
        // COMMIT itself can fail (a lock it could not get in time); either way nothing is kept.
        // If rolling back fails as well (the connection is gone), the error worth reporting is the
        // one that caused it, so that one is rethrown.
        try {
            if (db.isTransaction) db.exec('ROLLBACK')
        } catch {
            // see above
        }
        throw error
    }
}

function poolKey(dbPath: string, readonly: boolean): string {
    return `${readonly ? 'ro' : 'rw'}:${dbPath}`
}

export function withDb<T>(dbPath: string, fn: (db: DbConnection) => T): T
export function withDb<T>(dbPath: string, opts: WithDbOptions, fn: (db: DbConnection) => T): T
export function withDb<T>(
    dbPath: string,
    optsOrFn: WithDbOptions | ((db: DbConnection) => T),
    maybeFn?: (db: DbConnection) => T
): T {
    const opts = typeof optsOrFn === 'function' ? {} : optsOrFn
    const fn = typeof optsOrFn === 'function' ? optsOrFn : maybeFn as (db: DbConnection) => T
    const readonly = Boolean(opts.readonly)

    const key = poolKey(dbPath, readonly)
    let db = pool.get(key)
    if (!db || !db.isOpen) {
        db = openDb(dbPath, { readonly })
        pool.set(key, db)
    }
    return fn(db)
}

export function closeAllConnections(): void {
    for (const db of pool.values()) {
        try { db.close() } catch { /* ignore */ }
    }
    pool.clear()
}
