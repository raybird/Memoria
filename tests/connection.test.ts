import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDb, runTransaction, type DbConnection } from '../src/core/db/connection.js'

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
        for (const db of opened) db.close()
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
})
