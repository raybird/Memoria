import Database from 'better-sqlite3'

/** The connection type every DB module uses. Only this file names the driver (issue-46). */
export type DbConnection = Database.Database

// Cached SQLite connections keyed by "<mode>:<dbPath>" so read-write and read-only
// handles for the same file are pooled separately (a readonly caller keeps SQLite's
// write protection instead of silently borrowing a read-write handle).
const pool = new Map<string, DbConnection>()

// How long a statement waits for another process's lock before failing with SQLITE_BUSY
// ("database is locked"). Equal to better-sqlite3's default — spelled out so every connection
// in core uses the same value on purpose, and changing it is one edit (issue-33). Writes are
// synchronous millisecond transactions; 16 processes writing at once never hit it.
export const SQLITE_BUSY_TIMEOUT_MS = 5000

export interface WithDbOptions {
    readonly?: boolean
    fileMustExist?: boolean
}

/** Opens a connection with core's busy timeout. Every connection in core is built here, so the
 *  driver is named in this file only (issue-46). Callers that must not share a handle (verify's
 *  integrity check) open their own through this and close it themselves. */
export function openDb(dbPath: string, opts: WithDbOptions = {}): DbConnection {
    // better-sqlite3 rejects `undefined` for these flags — coerce to boolean.
    return new Database(dbPath, {
        readonly: Boolean(opts.readonly),
        fileMustExist: Boolean(opts.fileMustExist),
        timeout: SQLITE_BUSY_TIMEOUT_MS
    })
}

/** Whether a pooled connection can still run statements. One helper because drivers spell it
 *  differently: in node:sqlite `open` is a method and always truthy, the state is `isOpen`. */
export function isDbOpen(db: DbConnection): boolean {
    return db.open
}

/** `deferred` takes the write lock at the first write; `immediate` takes it at BEGIN, for a
 *  transaction that reads before it writes while other processes may write (a deferred one that
 *  has to upgrade its lock gets SQLITE_BUSY at once instead of waiting out the busy timeout). */
export type TransactionMode = 'deferred' | 'immediate'

/** Runs `fn` in one transaction: commits when it returns, rolls back when it throws.
 *
 *  A transaction inside another on the same connection is refused rather than nested. Core has none
 *  (measured across the full CI suite, issue-46 technical-analysis §6); better-sqlite3 would quietly
 *  turn one into a savepoint and node:sqlite fails at BEGIN, so a new one has to be designed, not
 *  inherited by accident. Pooled connections are shared per path, so calling another DB function
 *  from inside `fn` is how one would appear. */
export function runTransaction<T>(db: DbConnection, fn: () => T, mode: TransactionMode = 'deferred'): T {
    if (db.inTransaction) {
        throw new Error('runTransaction: this connection is already inside a transaction; nested transactions are not supported')
    }
    const tx = db.transaction(fn)
    return mode === 'immediate' ? tx.immediate() : tx()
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
    if (!db || !isDbOpen(db)) {
        db = openDb(dbPath, { readonly, fileMustExist: opts.fileMustExist })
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
