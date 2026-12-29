import { describe, it, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MemoriaCore, resolveMemoriaPaths } from '../src/core/index.js'
import { closeAllConnections, withDb } from '../src/core/db/connection.js'
import { discardNewNote, dropSessionFromIndex } from '../src/core/db/index.js'
import { clearSupersededBy, markSupersededBy } from '../src/core/db/memory-attributes.js'
import type { RecallFilter } from '../src/core/types.js'

// issue-54: how a decision's replacement is recorded, undone and shown. The baseline block pins what
// recall returned before the change, so that adding the replaced count cannot move anything else.

// A maintainer shell can export a real vector store (docs/agents/project.md M-4); nothing here uses one.
for (const name of ['LIBSQL_URL', 'MEMORIA_EMBED_PROVIDER', 'MEMORIA_VECTOR_RECALL_CMD', 'MEMORIA_VECTOR_TIMEOUT_MS',
    'MEMORIA_HOME', 'MEMORIA_DB_PATH', 'MEMORIA_SESSIONS_PATH', 'MEMORIA_CONFIG_PATH']) {
    delete process.env[name]
}

const QUERY = '快取層 方案'
const TEXT = { a: '快取層採用方案甲', b: '快取層採用方案乙', c: '快取層採用方案丙', d: '快取層採用方案丁' } as const
type Label = keyof typeof TEXT

class Fixture {
    readonly home = mkdtempSync(path.join(tmpdir(), 'memoria-i54-'))
    readonly paths = resolveMemoriaPaths(this.home)
    readonly core = new MemoriaCore(this.paths)
    private readonly prints = new Map<string, string>()

    async remember(label: Label, extra: { supersedes?: string; supersedeNote?: string; rationale?: string } = {}) {
        const result = await this.core.rememberNote({ text: TEXT[label], project: 'demo', ...extra })
        if (result.ok && result.data) this.prints.set(label, result.data.noteId)
        return result
    }

    /** remember() that must succeed. */
    async note(label: Label, extra: { supersedes?: string; supersedeNote?: string; rationale?: string } = {}) {
        const result = await this.remember(label, extra)
        assert.ok(result.ok && result.data, result.error)
        return result.data
    }

    session(label: Label): string { return `note-${this.prints.get(label)}` }
    event(label: Label): string { return `noteev-${this.prints.get(label)}` }

    name(id: string): string {
        const fingerprint = id.replace(/^note(ev)?-/, '')
        for (const [label, print] of this.prints) if (print === fingerprint) return label
        return id
    }

    async recall(extra: Partial<RecallFilter> = {}) {
        const result = await this.core.recall({ query: QUERY, project: 'demo', top_k: 5, mode: 'keyword', ...extra })
        assert.equal(result.ok, true, result.error)
        return result.data ?? []
    }

    /** The memories recall shows, by label, in label order: ranking is the baseline block's concern. */
    async live(): Promise<string> {
        return (await this.recall()).map((hit) => this.name(hit.id)).sort().join(',')
    }

    /** Every marker row, by label and half — what was written, not what recall makes of it. */
    markers(): string[] {
        return withDb(this.paths.dbPath, { readonly: true }, (db) => (db.prepare(
            'SELECT ref_id, superseded_by, retention, sensitivity, note, verify_cmd FROM memory_attributes'
        ).all() as Array<Record<string, string | null>>).map((row) => {
            const half = row.ref_id!.startsWith('noteev-') ? 'event' : row.ref_id!.startsWith('note-') ? 'session' : 'ref'
            const parts = [`${this.name(row.ref_id!)}.${half}`]
            // The stored form is the session id; an event id there would be a second spelling of one memory.
            if (row.superseded_by) parts.push(`by=${this.name(row.superseded_by)}${row.superseded_by.startsWith('noteev-') ? '.event' : ''}`)
            for (const key of ['retention', 'sensitivity', 'note', 'verify_cmd']) if (row[key]) parts.push(`${key}=${row[key]}`)
            return parts.join(' ')
        }).sort())
    }

    /** Write a marker the CLI would refuse today, the way an older version could have left it. */
    markRaw(target: Label, by: Label): void {
        withDb(this.paths.dbPath, (db) => {
            for (const ref of [this.session(target), this.event(target)]) {
                db.prepare(`INSERT INTO memory_attributes (ref_id, superseded_by, created_at, updated_at) VALUES (?, ?, 'x', 'x')
                    ON CONFLICT(ref_id) DO UPDATE SET superseded_by = excluded.superseded_by`).run(ref, this.session(by))
            }
        })
    }

    /** Move a note to a given day, so an order by date is not an order of writing. */
    date(label: Label, day: string): void {
        withDb(this.paths.dbPath, (db) => {
            db.prepare('UPDATE events SET timestamp = ? WHERE id = ?').run(`${day}T00:00:00.000Z`, this.event(label))
            db.prepare('UPDATE sessions SET timestamp = ? WHERE id = ?').run(`${day}T00:00:00.000Z`, this.session(label))
        })
    }

    /** Delete a note the way prune does; its marker rows stay behind. */
    forget(label: Label): void {
        dropSessionFromIndex(this.paths.dbPath, this.session(label))
        discardNewNote(this.paths.dbPath, this.session(label))
    }

    dispose(): void {
        closeAllConnections()
        rmSync(this.home, { recursive: true, force: true })
    }
}

/** One line per hit with every field a caller receives, minus what moves with the clock. */
function lines(fx: Fixture, hits: unknown[]): string[] {
    return (JSON.parse(JSON.stringify(hits)) as Array<Record<string, unknown>>).map((hit) => {
        const { id, session_id, timestamp, score, superseded_by, supersedes_count, ...rest } = hit
        assert.equal(typeof timestamp, 'string')
        assert.equal(typeof score, 'number')
        assert.equal(fx.name(String(session_id)), fx.name(String(id)))
        // supersedes_count is this issue's own addition; SCN-010 asserts it.
        void supersedes_count
        return `${fx.name(String(id))} ${JSON.stringify(rest)}${superseded_by ? ` by=${fx.name(String(superseded_by))}` : ''}`
    })
}

describe('issue-54 baseline: what recall returns does not move', () => {
    let fx: Fixture
    before(() => { fx = new Fixture() })
    after(() => fx.dispose())

    it('with nothing marked, no hit carries an extra field', async () => {
        await fx.note('a')
        await fx.note('b')
        const hits = await fx.recall()
        assert.ok(hits.every((hit) => !('supersedes_count' in hit)))
        assert.deepEqual(lines(fx, hits).sort(), [
            'a {"type":"session","project":"demo","snippet":"快取層採用方案甲 demo","relevance":1}',
            'b {"type":"session","project":"demo","snippet":"快取層採用方案乙 demo","relevance":1}'
        ])
    })

    it('with a chain a←b←c, the default view and --include-superseded keep their fields', async () => {
        await fx.note('b', { supersedes: fx.session('a') })
        await fx.note('c', { supersedes: fx.session('b') })
        assert.deepEqual(lines(fx, await fx.recall()), [
            'c {"type":"session","project":"demo","snippet":"快取層採用方案丙 demo","relevance":1}'
        ])
        assert.deepEqual(lines(fx, await fx.recall({ include_superseded: true })).sort(), [
            'a {"type":"session","project":"demo","snippet":"快取層採用方案甲 demo","relevance":1} by=b',
            'b {"type":"session","project":"demo","snippet":"快取層採用方案乙 demo","relevance":1} by=c',
            'c {"type":"session","project":"demo","snippet":"快取層採用方案丙 demo","relevance":1}'
        ])
    })
})

describe('issue-54 SCN-001: a memory cannot be replaced by itself', () => {
    let fx: Fixture
    before(async () => { fx = new Fixture(); await fx.note('a') })
    after(() => fx.dispose())

    for (const half of ['session', 'event'] as const) {
        it(`remember --supersedes its own ${half} id is refused and writes nothing`, async () => {
            const result = await fx.remember('a', { supersedes: fx[half]('a') })
            assert.equal(result.ok, false)
            assert.match(result.error ?? '', /is this memory itself/)
            assert.deepEqual(fx.markers(), [])
            assert.equal(await fx.live(), 'a')
        })
    }

    it('mark --superseded-by itself is refused, whichever halves are named', async () => {
        for (const [target, by] of [['session', 'session'], ['session', 'event'], ['event', 'session']] as const) {
            const result = await fx.core.markMemory(fx[target]('a'), { superseded_by: fx[by]('a') })
            assert.equal(result.ok, false)
            assert.match(result.error ?? '', /is this memory itself/)
        }
        assert.deepEqual(fx.markers(), [])
        assert.equal(await fx.live(), 'a')
    })
})

describe('issue-54 SCN-002: a replacement can be undone', () => {
    for (const half of ['session', 'event'] as const) {
        it(`mark --clear-superseded by ${half} id brings the memory back and leaves the other markers`, async () => {
            const fx = new Fixture()
            try {
                const a = await fx.core.rememberNote({
                    text: TEXT.a, project: 'demo', sensitivity: 'private', verify: 'git log -1'
                })
                assert.ok(a.ok)
                await fx.note('a')
                await fx.note('b', { supersedes: fx.session('a') })
                await fx.core.markMemory(fx.session('b'), { retention: 'durable' })
                assert.equal(await fx.live(), 'b')

                const result = await fx.core.markMemory(fx[half]('a'), {}, { clearSuperseded: true })
                assert.ok(result.ok && result.data, result.error)
                assert.equal(fx.name(result.data.clearedFrom ?? ''), 'b')
                assert.equal(await fx.live(), 'a,b')
                assert.deepEqual(fx.markers(), [
                    'a.event sensitivity=private verify_cmd=git log -1',
                    'a.session sensitivity=private verify_cmd=git log -1',
                    'b.event retention=durable',
                    'b.session retention=durable'
                ])
                const brief = await fx.core.brief({ days: 30 })
                assert.ok(brief.data?.decisions.some((decision) => decision.id === fx.event('a')))
            } finally {
                fx.dispose()
            }
        })
    }

    it('refuses a memory that is not superseded, and one that does not exist', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            const live = await fx.core.markMemory(fx.session('a'), {}, { clearSuperseded: true })
            assert.equal(live.ok, false)
            assert.match(live.error ?? '', /is not superseded/)
            const unknown = await fx.core.markMemory('note-missing', {}, { clearSuperseded: true })
            assert.equal(unknown.ok, false)
            assert.match(unknown.error ?? '', /memory not found: note-missing/)
            const both = await fx.core.markMemory(fx.session('a'), { superseded_by: 'note-missing' }, { clearSuperseded: true })
            assert.equal(both.ok, false)
            assert.match(both.error ?? '', /mutually exclusive/)
            assert.deepEqual(fx.markers(), [])
        } finally {
            fx.dispose()
        }
    })

    it('undoes the self-replacement that v3.1.1 could record', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            fx.markRaw('a', 'a')
            assert.equal(await fx.live(), '')
            const result = await fx.core.markMemory(fx.session('a'), {}, { clearSuperseded: true })
            assert.ok(result.ok, result.error)
            assert.equal(await fx.live(), 'a')
        } finally {
            fx.dispose()
        }
    })
})

describe('issue-54 SCN-003: going back to an earlier decision', () => {
    it('a → b → a leaves a as the live one', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            await fx.note('b', { supersedes: fx.session('a') })
            const back = await fx.note('a', { supersedes: fx.session('b') })
            assert.equal(back.created, false)
            assert.equal(back.revived, true)
            assert.equal(back.supersededBy, undefined)
            assert.equal(await fx.live(), 'a')
            assert.deepEqual(fx.markers(), ['a.event', 'a.session', 'b.event by=a', 'b.session by=a'])
        } finally {
            fx.dispose()
        }
    })

    it('a → b → c → a leaves only a, through mark as well as remember', async () => {
        for (const via of ['remember', 'mark'] as const) {
            const fx = new Fixture()
            try {
                await fx.note('a')
                await fx.note('b', { supersedes: fx.session('a') })
                await fx.note('c', { supersedes: fx.session('b') })
                if (via === 'remember') {
                    await fx.note('a', { supersedes: fx.event('c') })
                } else {
                    const result = await fx.core.markMemory(fx.event('c'), { superseded_by: fx.event('a') })
                    assert.ok(result.ok && result.data, result.error)
                    assert.equal(result.data.revived, true)
                }
                assert.equal(await fx.live(), 'a', via)
                assert.deepEqual(fx.markers(), [
                    'a.event', 'a.session', 'b.event by=c', 'b.session by=c', 'c.event by=a', 'c.session by=a'
                ], via)
            } finally {
                fx.dispose()
            }
        }
    })

    it('lifts a self-replacement or a loop an older version left on the replacing memory', async () => {
        for (const [by, live] of [['a', 'a,b'], ['b', 'a']] as const) {
            const fx = new Fixture()
            try {
                await fx.note('a')
                await fx.note('b')
                await fx.note('c')
                fx.markRaw('a', by)
                if (by === 'b') fx.markRaw('b', 'a')
                assert.equal((await fx.note('a', { supersedes: fx.session('c') })).revived, true)
                assert.equal(await fx.live(), live)
            } finally {
                fx.dispose()
            }
        }
    })

    it('names a memory that stays live because it had replaced the target first', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            assert.equal((await fx.note('b', { supersedes: fx.session('a') })).stillLive, undefined)
            await fx.note('c', { supersedes: fx.session('b') })
            // a takes over b, the middle of a → b → c: c had replaced b too, and nothing replaced c.
            const middle = await fx.note('a', { supersedes: fx.session('b') })
            assert.deepEqual(middle.stillLive?.map((id) => fx.name(id)), ['c'])
            assert.equal(await fx.live(), 'a,c')
            const marked = await fx.core.markMemory(fx.session('c'), { superseded_by: fx.session('a') })
            assert.equal(marked.data?.stillLive, undefined)
            assert.equal(await fx.live(), 'a')
            // The same through mark: d takes over b, which a had replaced.
            await fx.note('d')
            const again = await fx.core.markMemory(fx.event('b'), { superseded_by: fx.session('d') })
            assert.deepEqual(again.data?.stillLive?.map((id) => fx.name(id)), ['a'])
        } finally {
            fx.dispose()
        }
    })

    it('follows the earlier chain to its live end', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            await fx.note('b', { supersedes: fx.session('a') })
            await fx.note('c', { supersedes: fx.session('b') })
            assert.deepEqual((await fx.note('d', { supersedes: fx.session('a') })).stillLive?.map((id) => fx.name(id)), ['c'])
        } finally {
            fx.dispose()
        }
    })

    it('names no other live memory when there is none to act on', async () => {
        const fx = new Fixture()
        try {
            for (const label of ['a', 'b', 'c', 'd'] as const) await fx.note(label)
            // The same replacement again: b is the replacement, not another one beside it.
            await fx.note('b', { supersedes: fx.session('a') })
            assert.equal((await fx.note('b', { supersedes: fx.session('a') })).stillLive, undefined)
            // c replaced both a and b: it hides b, which is said once, as supersededBy.
            fx.markRaw('a', 'c')
            fx.markRaw('b', 'c')
            const hidden = await fx.note('b', { supersedes: fx.session('a') })
            assert.equal(fx.name(hidden.supersededBy ?? ''), 'c')
            assert.equal(hidden.stillLive, undefined)
            // The earlier replacement has been deleted.
            fx.markRaw('a', 'c')
            fx.forget('c')
            assert.equal((await fx.note('d', { supersedes: fx.session('a') })).stillLive, undefined)
        } finally {
            fx.dispose()
        }
    })

    it('never offers a git summary as the memory to replace', async () => {
        const fx = new Fixture()
        try {
            await fx.core.remember({
                id: 'gitsum-sum_9', project: 'demo', summary: 'merge',
                events: [{ id: 'gitdec-sum_9-0', type: 'DecisionMade', content: { decision: TEXT.a } }]
            })
            await fx.note('b')
            await fx.core.markMemory(fx.session('b'), { superseded_by: 'gitdec-sum_9-0' })
            withDb(fx.paths.dbPath, (db) => markSupersededBy(db, 'gitdec-sum_9-0', 'gitsum-sum_9'))
            // b is hidden by the decision; the summary that dropped the decision did not replace b.
            assert.equal((await fx.note('b')).supersededBy, 'gitdec-sum_9-0')
            // Neither is the summary another decision in force beside a note that replaces the dropped one.
            const taken = await fx.note('c', { supersedes: 'gitdec-sum_9-0' })
            assert.equal(taken.stillLive, undefined)
            assert.equal(taken.supersededBy, undefined)
        } finally {
            fx.dispose()
        }
    })

    it('does not call an earlier replacement live when it is hidden itself', async () => {
        const fx = new Fixture()
        try {
            for (const label of ['a', 'b', 'c'] as const) await fx.note(label)
            fx.markRaw('b', 'c')
            fx.markRaw('c', 'b')
            assert.equal((await fx.note('a', { supersedes: fx.session('b') })).stillLive, undefined)
            assert.equal(await fx.live(), 'a')
        } finally {
            fx.dispose()
        }
    })

    it('a loop further along the chain does not hang the write', async () => {
        const fx = new Fixture()
        try {
            for (const label of ['a', 'b', 'c', 'd'] as const) await fx.note(label)
            // c is replaced by a, and a and b replaced each other: c is hidden, but not in the loop.
            fx.markRaw('c', 'a')
            fx.markRaw('a', 'b')
            fx.markRaw('b', 'a')
            const result = await fx.core.markMemory(fx.session('d'), { superseded_by: fx.session('c') })
            assert.ok(result.ok && result.data, result.error)
            assert.equal(result.data.revived, undefined)
            assert.equal(fx.name(result.data.supersededBy ?? ''), 'a')
        } finally {
            fx.dispose()
        }
    })
})

describe('issue-54 SCN-004: rewriting a sentence that has been replaced', () => {
    it('says which memory hides it, and changes no marker', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            await fx.note('b', { supersedes: fx.session('a') })
            const before = fx.markers()
            const again = await fx.note('a')
            assert.equal(again.created, false)
            assert.equal(fx.name(again.supersededBy ?? ''), 'b')
            assert.equal(again.revived, undefined)
            assert.deepEqual(fx.markers(), before)
            const live = await fx.note('b')
            assert.ok(!('supersededBy' in live) && !('revived' in live))
        } finally {
            fx.dispose()
        }
    })
})

describe('issue-54 SCN-004: the memory named is the one to replace to go back', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('a')
        await fx.note('b', { supersedes: fx.session('a') })
        await fx.note('c', { supersedes: fx.session('b') })
    })
    after(() => fx.dispose())

    it('names the live end of the chain, not the first replacement', async () => {
        assert.equal(fx.name((await fx.note('a')).supersededBy ?? ''), 'c')
    })

    it('skips an end that has been deleted', async () => {
        fx.forget('c')
        assert.equal(fx.name((await fx.note('a')).supersededBy ?? ''), 'b')
    })
})

describe('issue-54 SCN-005: marking an existing memory as replaced', () => {
    it('writes what remember --supersedes would have written', async () => {
        const viaRemember = new Fixture()
        const viaMark = new Fixture()
        try {
            await viaRemember.note('a')
            await viaRemember.note('b', { supersedes: viaRemember.session('a'), supersedeNote: '換了' })
            await viaMark.note('a')
            await viaMark.note('b')
            const result = await viaMark.core.markMemory(viaMark.event('a'), { superseded_by: viaMark.event('b'), note: '換了' })
            assert.ok(result.ok && result.data, result.error)
            assert.deepEqual(viaMark.markers(), ['a.event by=b note=換了', 'a.session by=b note=換了'])
            assert.deepEqual(viaMark.markers(), viaRemember.markers())
            assert.equal(await viaMark.live(), 'b')
        } finally {
            viaRemember.dispose()
            viaMark.dispose()
        }
    })

    it('reaches a git-promoted decision, which has no second half', async () => {
        const fx = new Fixture()
        try {
            const imported = await fx.core.remember({
                id: 'gitsum-sum_1', project: 'demo', summary: 'merge',
                events: [{ id: 'gitdec-sum_1-0', type: 'DecisionMade', content: { decision: '快取層採用方案丁' } }]
            })
            assert.ok(imported.ok, imported.error)
            await fx.note('a')
            const result = await fx.core.markMemory('gitdec-sum_1-0', { superseded_by: fx.session('a') })
            assert.ok(result.ok, result.error)
            assert.deepEqual(fx.markers(), ['gitdec-sum_1-0.ref by=a'])
        } finally {
            fx.dispose()
        }
    })

    it('names the id that does not exist and writes nothing', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            const target = await fx.core.markMemory('note-gone', { superseded_by: fx.session('a') })
            assert.match(target.error ?? '', /memory not found: note-gone/)
            const by = await fx.core.markMemory(fx.session('a'), { superseded_by: 'note-gone' })
            assert.match(by.error ?? '', /--superseded-by target not found: note-gone/)
            assert.deepEqual(fx.markers(), [])
        } finally {
            fx.dispose()
        }
    })
})

describe('issue-54 TBD-5: the stored reason belongs to one replacement', () => {
    let fx: Fixture
    beforeEach(() => { fx = new Fixture() })
    afterEach(() => fx.dispose())
    const reasons = async (label: Label) => (await fx.core.memoryHistory(fx.session(label))).data?.entries
        .map((entry) => `${fx.name(entry.id)}: ${entry.note}`)

    it('a later replacement without a reason does not inherit the earlier one', async () => {
        await fx.note('a')
        await fx.note('b', { supersedes: fx.session('a'), supersedeNote: '乙比較便宜' })
        await fx.note('a', { supersedes: fx.session('b') })
        assert.ok(!fx.markers().some((row) => row.includes('note=')), fx.markers().join('\n'))
        await fx.note('d', { supersedes: fx.session('a') })
        assert.deepEqual(await reasons('d'), ['d: null', 'a: null', 'b: null'])
    })

    it('what mark --note said about the memory is not the reason it was replaced', async () => {
        await fx.note('a')
        await fx.core.markMemory(fx.session('a'), { retention: 'durable', note: '曾經造成停機' })
        await fx.note('b', { supersedes: fx.session('a') })
        assert.deepEqual(await reasons('b'), ['b: null', 'a: null'])
        assert.deepEqual(fx.markers(), ['a.event by=b retention=durable', 'a.session by=b retention=durable'])
    })

    it('undoing a replacement takes its reason along, and a new note can be given with it', async () => {
        await fx.note('a')
        await fx.core.markMemory(fx.session('a'), { retention: 'durable' })
        await fx.note('b', { supersedes: fx.session('a'), supersedeNote: '已停用，改用乙' })
        await fx.core.markMemory(fx.event('a'), {}, { clearSuperseded: true })
        assert.deepEqual(fx.markers(), ['a.event retention=durable', 'a.session retention=durable'])
        await fx.core.markMemory(fx.session('a'), { superseded_by: fx.session('b'), note: '已停用，改用乙' })
        await fx.core.markMemory(fx.session('a'), { note: '仍在使用' }, { clearSuperseded: true })
        assert.deepEqual(fx.markers(), ['a.event retention=durable note=仍在使用', 'a.session retention=durable note=仍在使用'])
    })

    it('recording the same replacement again keeps its reason, or takes the new one', async () => {
        await fx.note('a')
        await fx.note('b', { supersedes: fx.session('a'), supersedeNote: '換了' })
        await fx.note('b', { supersedes: fx.event('a') })
        assert.deepEqual(await reasons('b'), ['b: null', 'a: 換了'])
        await fx.note('b', { supersedes: fx.session('a'), supersedeNote: '換了，因為太貴' })
        assert.deepEqual(await reasons('b'), ['b: null', 'a: 換了，因為太貴'])
    })

    it('a decision its git summary no longer lists keeps its own note, which is no reason either', async () => {
        await fx.core.remember({
            id: 'gitsum-sum_9', project: 'demo', summary: 'merge',
            events: [{ id: 'gitdec-sum_9-0', type: 'DecisionMade', content: { decision: TEXT.a } }]
        })
        await fx.core.markMemory('gitdec-sum_9-0', { retention: 'durable', note: '曾經造成停機' })
        const note = async () => (await fx.core.memoryHistory('gitdec-sum_9-0')).data?.entries.find((entry) => entry.id === 'gitdec-sum_9-0')?.note
        withDb(fx.paths.dbPath, (db) => markSupersededBy(db, 'gitdec-sum_9-0', 'gitsum-sum_9'))
        assert.equal(await note(), null)
        withDb(fx.paths.dbPath, (db) => clearSupersededBy(db, 'gitdec-sum_9-0', 'gitsum-sum_9'))
        assert.deepEqual(fx.markers(), ['gitdec-sum_9-0.ref retention=durable note=曾經造成停機'])
        await fx.note('b')
        await fx.core.markMemory('gitdec-sum_9-0', { superseded_by: fx.session('b'), note: '換了' })
        assert.equal(await note(), '換了')
    })
})

describe('issue-54 SCN-010: recall says how many memories a hit replaced', () => {
    it('counts the whole chain, a note once, and only where there is something to count', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            await fx.note('b', { supersedes: fx.session('a') })
            await fx.note('c', { supersedes: fx.event('b') })
            const counts = async (extra: Partial<RecallFilter> = {}) => Object.fromEntries(
                (await fx.recall(extra)).map((hit) => [fx.name(hit.id), 'supersedes_count' in hit ? hit.supersedes_count : 'absent']))
            assert.deepEqual(await counts(), { c: 2 })
            assert.deepEqual(await counts({ include_superseded: true }), { a: 'absent', b: 1, c: 2 })
        } finally {
            fx.dispose()
        }
    })

    it('a loop in old data is counted once', async () => {
        const fx = new Fixture()
        try {
            await fx.note('a')
            await fx.note('b')
            fx.markRaw('a', 'b')
            fx.markRaw('b', 'a')
            const hits = await fx.recall({ include_superseded: true })
            assert.deepEqual(hits.map((hit) => hit.supersedes_count), [1, 1])
            fx.markRaw('a', 'a')
            fx.markRaw('b', 'b')
            assert.ok((await fx.recall({ include_superseded: true })).every((hit) => !('supersedes_count' in hit)))
        } finally {
            fx.dispose()
        }
    })
})

describe('issue-54 SCN-011/SCN-012: the history of a memory', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('a', { rationale: '單機就夠' })
        await fx.note('b', { rationale: '要多台', supersedes: fx.session('a'), supersedeNote: '流量變大' })
        await fx.note('c', { rationale: '甲乙都太貴', supersedes: fx.session('b') })
    })
    after(() => fx.dispose())

    const history = async (ref: string) => {
        const result = await fx.core.memoryHistory(ref)
        assert.ok(result.ok && result.data, result.error)
        return result.data.entries.map((entry) => ({ ...entry, id: fx.name(entry.id), superseded_by: entry.superseded_by && fx.name(entry.superseded_by) }))
    }

    it('lists the chain newest first from any id in it', async () => {
        const expected = [
            { id: 'c', type: 'decision', project: 'demo', text: TEXT.c, rationale: '甲乙都太貴', superseded_by: null, note: null },
            { id: 'b', type: 'decision', project: 'demo', text: TEXT.b, rationale: '要多台', superseded_by: 'c', note: null },
            { id: 'a', type: 'decision', project: 'demo', text: TEXT.a, rationale: '單機就夠', superseded_by: 'b', note: '流量變大' }
        ]
        for (const ref of [fx.session('a'), fx.event('b'), fx.session('c')]) {
            const entries = await history(ref)
            assert.deepEqual(entries.map(({ timestamp, ...rest }) => { assert.match(timestamp ?? '', /^20/); return rest }), expected)
        }
    })

    it('keeps the place of a memory that has been deleted', async () => {
        fx.forget('b')
        const entries = await history(fx.session('a'))
        assert.deepEqual(entries.map((entry) => [entry.id, entry.missing ?? false, entry.text]),
            [['c', false, TEXT.c], ['b', true, null], ['a', false, TEXT.a]])
        fx.forget('c')
        assert.deepEqual((await history(fx.session('a'))).map((entry) => [entry.id, entry.missing ?? false]),
            [['c', true], ['b', true], ['a', false]])
    })

    it('ends on a self-replaced memory, a loop, and a memory with no history', async () => {
        await fx.note('b')
        fx.markRaw('a', 'a')
        fx.markRaw('b', 'b')
        assert.deepEqual((await history(fx.session('a'))).map((entry) => [entry.id, entry.superseded_by]), [['a', 'a']])
        fx.markRaw('a', 'b')
        fx.markRaw('b', 'a')
        assert.deepEqual((await history(fx.session('a'))).map((entry) => [entry.id, entry.superseded_by]), [['b', 'a'], ['a', 'b']])
        const alone = await fx.core.rememberNote({ text: '圖片一律轉成縮圖', project: 'demo' })
        assert.deepEqual((await history(alone.data!.eventId)).map((entry) => entry.superseded_by), [null])
    })

    it('is newest first where two memories were replaced by the same one', async () => {
        const forked = new Fixture()
        try {
            for (const label of ['a', 'b', 'c', 'd'] as const) await forked.note(label)
            // d replaced b and c, c replaced a; a is newer than b.
            forked.markRaw('b', 'd')
            forked.markRaw('c', 'd')
            forked.markRaw('a', 'c')
            forked.date('b', '2026-01-01')
            forked.date('a', '2026-01-10')
            forked.date('c', '2026-01-15')
            forked.date('d', '2026-01-20')
            const result = await forked.core.memoryHistory(forked.session('b'))
            assert.deepEqual(result.data?.entries.map((entry) => forked.name(entry.id)), ['d', 'c', 'a', 'b'])
        } finally {
            forked.dispose()
        }
    })

    it('creates nothing in an empty data root', async () => {
        const empty = new Fixture()
        try {
            const result = await empty.core.memoryHistory('note-gone')
            assert.match(result.error ?? '', /memory not found: note-gone/)
            assert.deepEqual(readdirSync(empty.home), [])
        } finally {
            empty.dispose()
        }
    })

    it('refuses an id that does not exist', async () => {
        const result = await fx.core.memoryHistory('note-gone')
        assert.equal(result.ok, false)
        assert.match(result.error ?? '', /memory not found: note-gone/)
    })
})
