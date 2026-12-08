import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
    assertSupportedNodeVersion, closeAllConnections, openDb, runTransaction, withDb, type DbConnection
} from '../src/core/db/connection.js'

// runTransaction is the one transaction seam (issue-46): these pin the semantics the driver swap in
// Phase 3 must keep. Each test opens its own file so a lock left behind cannot leak into the next.
describe('runTransaction', () => {
    let dir: string
    const opened: DbConnection[] = []
    const open = (name: string): DbConnection => {
        const db = openDb(path.join(dir, name))
        opened.push(db)
        return db
    }
    const fresh = (name: string): DbConnection => {
        const db = open(name)
        db.exec('CREATE TABLE t (x TEXT)')
        return db
    }
    const values = (db: DbConnection): string[] =>
        (db.prepare('SELECT x FROM t ORDER BY rowid').all() as Array<{ x: string }>).map((r) => r.x)

    before(() => { dir = mkdtempSync(path.join(tmpdir(), 'memoria-tx-')) })
    after(() => {
        for (const db of opened) if (db.isOpen) db.close()
        rmSync(dir, { recursive: true, force: true })
    })

    it('commits and returns the callback result', () => {
        const db = fresh('commit.db')
        const out = runTransaction(db, () => {
            db.prepare('INSERT INTO t VALUES (?)').run('a')
            return 42
        })
        assert.equal(out, 42)
        assert.deepEqual(values(db), ['a'])
    })

    it('rolls back every write and rethrows when the callback throws', () => {
        const db = fresh('rollback.db')
        db.prepare('INSERT INTO t VALUES (?)').run('kept')
        assert.throws(() => runTransaction(db, () => {
            db.prepare('INSERT INTO t VALUES (?)').run('discarded')
            throw new Error('boom')
        }), /boom/)
        assert.deepEqual(values(db), ['kept'])
    })

    it('takes the write lock at BEGIN in immediate mode, and only at the first write in deferred mode', () => {
        const db = fresh('lock.db')
        const other = open('lock.db')
        other.exec('PRAGMA busy_timeout = 0')
        const otherCanWrite = (): boolean => {
            try {
                other.exec('BEGIN IMMEDIATE')
                other.exec('ROLLBACK')
                return true
            } catch {
                return false
            }
        }
        assert.equal(runTransaction(db, otherCanWrite, 'deferred'), true)
        assert.equal(runTransaction(db, otherCanWrite, 'immediate'), false)
    })

    it('refuses a transaction inside another on the same connection instead of nesting it', () => {
        const db = fresh('nested.db')
        assert.throws(
            () => runTransaction(db, () => runTransaction(db, () => db.prepare('INSERT INTO t VALUES (?)').run('inner'))),
            /already inside a transaction/
        )
        assert.deepEqual(values(db), [])
    })

    // better-sqlite3 refused this too: COMMIT would run before the awaited work, outside the
    // transaction (issue-46 review N-2).
    it('refuses a function that returns a promise and keeps nothing it wrote', () => {
        const db = fresh('async.db')
        assert.throws(
            () => runTransaction(db, async () => { db.prepare('INSERT INTO t VALUES (?)').run('before-await') }),
            /returned a promise/
        )
        assert.equal(db.isTransaction, false)
        assert.deepEqual(values(db), [])
    })

    it('reports the error from fn even when rolling back fails too', () => {
        const db = fresh('rollback-fails.db')
        assert.throws(
            () => runTransaction(db, () => { db.close(); throw new Error('the original failure') }),
            /the original failure/
        )
    })
})

// Binding semantics core relies on (issue-46 technical-analysis §7). better-sqlite3 behaves this way
// natively; node:sqlite does the opposite on all three, so the connection layer has to keep them.
describe('statement binding', () => {
    let dir: string
    let db: DbConnection
    before(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'memoria-bind-'))
        db = openDb(path.join(dir, 'bind.db'))
        db.exec('CREATE TABLE t (a TEXT, b TEXT)')
    })
    after(() => {
        db.close()
        rmSync(dir, { recursive: true, force: true })
    })
    const last = (): { a: string | null; b: string | null } =>
        db.prepare('SELECT a, b FROM t ORDER BY rowid DESC LIMIT 1').get() as { a: string | null; b: string | null }

    it('binds a positional undefined as NULL', () => {
        db.prepare('INSERT INTO t VALUES (?, ?)').run('x', undefined)
        assert.deepEqual({ ...last() }, { a: 'x', b: null })
    })

    it('binds an undefined named value as NULL', () => {
        db.prepare('INSERT INTO t VALUES (@a, @b)').run({ a: 'y', b: undefined })
        assert.deepEqual({ ...last() }, { a: 'y', b: null })
    })

    it('ignores keys the statement does not use', () => {
        db.prepare('INSERT INTO t VALUES (@a, @b)').run({ a: 'z', b: 'w', unused: 1 })
        assert.deepEqual({ ...last() }, { a: 'z', b: 'w' })
    })

    it('refuses a named parameter missing from the object instead of writing NULL', () => {
        const before = (db.prepare('SELECT COUNT(*) AS c FROM t').get() as { c: number }).c
        assert.throws(() => db.prepare('INSERT INTO t VALUES (@a, @b)').run({ a: 'only-a' }), /b/)
        assert.equal((db.prepare('SELECT COUNT(*) AS c FROM t').get() as { c: number }).c, before)
    })

    it('does not take @, : or $ inside literals, quoted identifiers or comments for parameters', () => {
        db.prepare(`INSERT INTO t ("a", b) VALUES (@a, '@b :c $d') -- @e
            /* :f */`).run({ a: 'q' })
        assert.deepEqual({ ...last() }, { a: 'q', b: '@b :c $d' })
    })

    it('reports how many rows a write changed as a number', () => {
        const info = db.prepare('UPDATE t SET b = b').run()
        assert.equal(typeof info.changes, 'number')
        assert.ok(info.changes > 0)
    })
})

describe('withDb connection pool', () => {
    let dir: string
    before(() => { dir = mkdtempSync(path.join(tmpdir(), 'memoria-pool-')) })
    after(() => {
        closeAllConnections()
        rmSync(dir, { recursive: true, force: true })
    })

    it('reuses one connection per path and mode', () => {
        const file = path.join(dir, 'reuse.db')
        const a = withDb(file, (db) => db)
        const b = withDb(file, (db) => db)
        const ro = withDb(file, { readonly: true }, (db) => db)
        assert.equal(a, b)
        assert.notEqual(a, ro)
    })

    it('opens a new connection after the pooled one was closed', () => {
        const file = path.join(dir, 'reopen.db')
        const first = withDb(file, (db) => db)
        first.close()
        const second = withDb(file, (db) => db)
        assert.notEqual(second, first)
        assert.deepEqual({ ...(withDb(file, (db) => db.prepare('SELECT 1 AS one').get()) as object) }, { one: 1 })
    })

    it('fails a read-only open of a missing file without creating it', () => {
        const file = path.join(dir, 'missing.db')
        assert.throws(() => withDb(file, { readonly: true }, (db) => db))
        assert.equal(existsSync(file), false)
    })
})

// Below 22.16 node:sqlite is missing (Node 20) or lacks FTS5 and the busy timeout, and the driver's
// own error says nothing about versions (issue-46 review S-2).
describe('assertSupportedNodeVersion', () => {
    it('names the floor and the running version when Node is too old', () => {
        for (const v of ['20.19.2', '22.15.1']) {
            assert.throws(() => assertSupportedNodeVersion(v), (e: Error) => /22\.16/.test(e.message) && e.message.includes(v))
        }
    })

    it('accepts 22.16 and later', () => {
        for (const v of ['22.16.0', '22.20.0', '24.23.0']) assert.doesNotThrow(() => assertSupportedNodeVersion(v))
    })
})
