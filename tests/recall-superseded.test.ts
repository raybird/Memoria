import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MemoriaCore, resolveMemoriaPaths } from '../src/core/index.js'
import { closeAllConnections, withDb } from '../src/core/db/connection.js'
import type { RecallFilter, RecallHit } from '../src/core/types.js'

// issue-53: a superseded memory must not spend a recall slot. The baseline block pins what recall
// returned before the change wherever no superseded memory is being hidden.

// A maintainer shell can export a real vector store (docs/agents/project.md M-4); this file decides
// every vector setting itself.
for (const name of ['LIBSQL_URL', 'MEMORIA_EMBED_PROVIDER', 'MEMORIA_VECTOR_RECALL_CMD', 'MEMORIA_VECTOR_TIMEOUT_MS',
    'MEMORIA_HOME', 'MEMORIA_DB_PATH', 'MEMORIA_SESSIONS_PATH', 'MEMORIA_CONFIG_PATH']) {
    delete process.env[name]
}

const QUERY = 'pangolin survey'
/** The note that supersedes others. It shares no word with QUERY, so it never takes a slot itself. */
const REPLACEMENT = 'replacement entry'
type Mode = NonNullable<RecallFilter['mode']>

class Fixture {
    readonly home = mkdtempSync(path.join(tmpdir(), 'memoria-i53-'))
    readonly paths = resolveMemoriaPaths(this.home)
    readonly core = new MemoriaCore(this.paths)
    /** fingerprint → the short label the assertions use */
    private readonly labels = new Map<string, string>()
    private readonly prints = new Map<string, string>()

    async note(label: string, text: string): Promise<void> {
        const result = await this.core.rememberNote({ text, project: 'alpha' })
        assert.ok(result.ok && result.data, result.error)
        this.labels.set(result.data.noteId, label)
        this.prints.set(label, result.data.noteId)
    }

    async supersede(label: string): Promise<void> {
        await this.supersedeRef(`note-${this.prints.get(label)}`)
    }

    async supersedeRef(ref: string): Promise<void> {
        const result = await this.core.rememberNote({ text: REPLACEMENT, project: 'alpha', supersedes: ref })
        assert.ok(result.ok, result.error)
    }

    /** An imported session: unlike a note, superseding it marks one ref, not two. */
    async imported(id: string, summary: string): Promise<void> {
        const result = await this.core.remember({ id, project: 'alpha', summary, events: [] })
        assert.ok(result.ok, result.error)
    }

    /** Every tree node whose source is `sessionId`, by the name the vector index gives it. */
    nodes(sessionId: string): string[] {
        return withDb(this.paths.dbPath, { readonly: true }, (db) => (db.prepare(
            'SELECT node_id FROM memory_node_sources WHERE session_id = ? ORDER BY node_id'
        ).all(sessionId) as Array<{ node_id: string }>).map((row) => `mem_node:${row.node_id}`))
    }

    /** Make `sessionId` one more source of the node, linked in `year` — before the ones it has. */
    addOlderSource(node: string, sessionId: string, year: number): void {
        withDb(this.paths.dbPath, (db) => db.prepare(
            "INSERT INTO memory_node_sources (node_id, session_id, created_at) VALUES (?, ?, ?)"
        ).run(node.slice('mem_node:'.length), sessionId, `${year}-01-01T00:00:00.000Z`))
    }

    session(label: string): string { return `session:note-${this.prints.get(label)}` }
    event(label: string): string { return `decision:noteev-${this.prints.get(label)}` }

    label(id: string): string {
        const match = /^note(ev)?-(.+)$/.exec(id)
        return match ? `${this.labels.get(match[2])}${match[1] ? '.e' : '.s'}` : id
    }

    /** A helper that answers with `names` and logs every topK it was asked for. It honours topK unless
     *  `overrun`, which a replacement set through MEMORIA_VECTOR_RECALL_CMD may do. */
    semantic(names: string[], overrun = false): void {
        const helper = path.join(this.home, 'fake-helper.mjs')
        writeFileSync(path.join(this.home, 'names.json'), JSON.stringify(names))
        writeFileSync(helper, `import { appendFileSync, readFileSync } from 'node:fs'
const OVERRUN = ${overrun}
let s = ''
process.stdin.on('data', (d) => { s += d }).on('end', () => {
    const { topK } = JSON.parse(s)
    appendFileSync(new URL('./calls.log', import.meta.url), topK + '\\n')
    const names = JSON.parse(readFileSync(new URL('./names.json', import.meta.url), 'utf8'))
    process.stdout.write(JSON.stringify({ hits: (OVERRUN ? names : names.slice(0, Math.min(100, topK))).map((name, i) => ({ name, distance: i / 1000 })) }))
})
`)
        rmSync(path.join(this.home, 'calls.log'), { force: true })
        process.env.LIBSQL_URL = `file:${path.join(this.home, 'vectors.db')}`
        process.env.MEMORIA_VECTOR_RECALL_CMD = helper
    }

    helperCalls(): number[] {
        const log = path.join(this.home, 'calls.log')
        return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(Number) : []
    }

    async recall(mode: Mode, extra: Partial<RecallFilter> = {}) {
        const result = await this.core.recall({ query: QUERY, mode, top_k: 5, ...extra })
        assert.equal(result.ok, true, result.error)
        return { hits: (result.data ?? []) as RecallHit[], meta: result.meta }
    }

    /** What a caller sees, one line per hit, with the parts that move with the clock rounded away. */
    async seen(mode: Mode, extra: Partial<RecallFilter> = {}): Promise<string[]> {
        const { hits, meta } = await this.recall(mode, extra)
        const { route_mode, fallback_used, vector_hits, confidence, confidence_basis } = meta
        return [
            JSON.stringify({ route_mode, fallback_used, vector_hits, confidence, confidence_basis }),
            ...hits.map((hit) => `${this.label(hit.id)} score=${hit.score.toFixed(4)} relevance=${hit.relevance ?? 'none'}${hit.superseded_by ? ' superseded' : ''}`)
        ]
    }

    dispose(): void {
        delete process.env.LIBSQL_URL
        delete process.env.MEMORIA_VECTOR_RECALL_CMD
        closeAllConnections()
        rmSync(this.home, { recursive: true, force: true })
    }
}

const FIVE = [1, 2, 3, 4, 5]

/** Five notes that match QUERY on one word, then five that match it on both and so outrank them. */
async function seedSurvey(): Promise<Fixture> {
    const fx = new Fixture()
    await fx.note('other', REPLACEMENT)
    for (const n of FIVE) await fx.note(`live${n}`, `night log ${n} mentions one pangolin near the river bank`)
    for (const n of FIVE) await fx.note(`old${n}`, `pangolin survey ${n}`)
    fx.semantic([
        ...FIVE.flatMap((n) => [fx.event(`old${n}`), fx.session(`old${n}`)]),
        ...FIVE.flatMap((n) => [fx.event(`live${n}`), fx.session(`live${n}`)])
    ])
    return fx
}


/** Recall output of the code before issue-53, for the survey corpus above. `mark` is what a
 *  superseded hit shows when the caller asked for superseded memories. */
function before53(mark: string): Record<Mode, string[]> {
    const lexical = (route_mode: string, fallback_used: boolean) =>
        JSON.stringify({ route_mode, fallback_used, confidence: 1, confidence_basis: 'lexical_coverage' })
    return {
        keyword: [
            lexical('keyword', false),
            `old5.s score=0.1926 relevance=1${mark}`,
            `old4.s score=0.1926 relevance=1${mark}`,
            `old3.s score=0.1926 relevance=1${mark}`,
            `old2.s score=0.1926 relevance=1${mark}`,
            `old1.s score=0.1926 relevance=1${mark}`
        ],
        tree: [
            lexical('tree', false),
            `old5.s score=1.0000 relevance=1${mark}`,
            `old4.s score=1.0000 relevance=1${mark}`,
            `old3.s score=1.0000 relevance=1${mark}`
        ],
        hybrid: [
            lexical('hybrid_fallback', true),
            `old5.s score=1.0000 relevance=1${mark}`,
            `old4.s score=1.0000 relevance=1${mark}`,
            `old3.s score=1.0000 relevance=1${mark}`,
            `old2.s score=0.1926 relevance=1${mark}`,
            `old1.s score=0.1926 relevance=1${mark}`
        ],
        vector: [
            JSON.stringify({ route_mode: 'hybrid_vector', fallback_used: false, vector_hits: 5, confidence: 1, confidence_basis: 'lexical_coverage' }),
            `old1.s score=0.0315 relevance=1${mark}`,
            `old2.s score=0.0313 relevance=1${mark}`,
            `old3.s score=0.0310 relevance=1${mark}`,
            `old4.s score=0.0308 relevance=1${mark}`,
            `old5.s score=0.0307 relevance=1${mark}`
        ]
    }
}

const MODES: Mode[] = ['keyword', 'tree', 'hybrid', 'vector']

describe('SCN-006: nothing superseded, nothing changes', () => {
    let fx: Fixture
    before(async () => { fx = await seedSurvey() })
    after(() => fx.dispose())
    for (const mode of MODES) {
        it(mode, async () => assert.deepEqual(await fx.seen(mode), before53('')[mode]))
    }
    it('the helper is asked for as many rows as before', async () => {
        fx.semantic([])
        await fx.recall('vector')
        assert.deepEqual(fx.helperCalls(), [15])
    })
})

describe('SCN-005: include_superseded returns what it did before', () => {
    let fx: Fixture
    before(async () => {
        fx = await seedSurvey()
        for (const n of FIVE) await fx.supersede(`old${n}`)
    })
    after(() => fx.dispose())
    for (const mode of MODES) {
        it(mode, async () => assert.deepEqual(await fx.seen(mode, { include_superseded: true }), before53(' superseded')[mode]))
    }
})

describe('SCN-008: unreadable markers leave recall answering as before', () => {
    let fx: Fixture
    before(async () => {
        fx = await seedSurvey()
        for (const n of FIVE) await fx.supersede(`old${n}`)
        withDb(fx.paths.dbPath, (db) => db.exec('DROP TABLE memory_attributes'))
    })
    after(() => fx.dispose())
    for (const mode of MODES) {
        it(`${mode}, table missing`, async () => assert.deepEqual(await fx.seen(mode), before53('')[mode]))
    }
    it('a table that cannot be queried', async () => {
        withDb(fx.paths.dbPath, (db) => db.exec('CREATE TABLE memory_attributes (ref_id TEXT PRIMARY KEY)'))
        for (const mode of MODES) assert.deepEqual(await fx.seen(mode), before53('')[mode], mode)
    })
})

/** Labels without the session/event half: which memories came back, in order. */
function memories(fx: Fixture, hits: RecallHit[]): string[] {
    return hits.map((hit) => fx.label(hit.id).replace(/\.[es]$/, ''))
}

describe('SCN-001: live memories take the slots superseded ones used to hold', () => {
    let fx: Fixture
    before(async () => {
        fx = await seedSurvey()
        for (const n of FIVE) await fx.supersede(`old${n}`)
    })
    after(() => fx.dispose())
    for (const mode of ['keyword', 'hybrid', 'vector'] as const) {
        it(mode, async () => {
            const { hits } = await fx.recall(mode)
            assert.deepEqual(memories(fx, hits).sort(), ['live1', 'live2', 'live3', 'live4', 'live5'])
        })
    }
    it('short queries the text index cannot serve (LIKE path)', async () => {
        const { hits } = await fx.recall('keyword', { query: 'pa ng' })
        assert.deepEqual(memories(fx, hits).sort(), ['live1', 'live2', 'live3', 'live4', 'live5'])
    })
})

describe('SCN-002: a tree node whose sources are all superseded takes no slot', () => {
    let fx: Fixture
    before(async () => {
        fx = await seedSurvey()
        for (const n of FIVE) await fx.supersede(`old${n}`)
    })
    after(() => fx.dispose())
    it('with top_k equal to the number of superseded nodes', async () => {
        const nodes = withDb(fx.paths.dbPath, { readonly: true }, (db) => (db.prepare(`
            SELECT COUNT(DISTINCT s.node_id) AS n FROM memory_node_sources s JOIN memory_nodes m ON m.id = s.node_id
            WHERE m.level >= 1 AND s.session_id IN (SELECT ref_id FROM memory_attributes WHERE superseded_by IS NOT NULL)
        `).get() as { n: number }).n)
        assert.ok(nodes >= 5, `premise: ${nodes} superseded nodes`)
        const { hits } = await fx.recall('tree', { top_k: nodes })
        assert.deepEqual(memories(fx, hits).sort(), ['live1', 'live2', 'live3', 'live4', 'live5'])
    })
})

describe('SCN-003: superseded rows cannot crowd out a memory only the semantic index finds', () => {
    let fx: Fixture
    before(async () => {
        fx = await seedSurvey()
        await fx.note('paraphrase', 'armored anteater headcount')
        for (const n of FIVE) await fx.supersede(`old${n}`)
        // top_k 3 asks the helper for 9 rows: ten superseded ones come first.
        fx.semantic([...FIVE.flatMap((n) => [fx.event(`old${n}`), fx.session(`old${n}`)]), fx.event('paraphrase')])
    })
    after(() => fx.dispose())
    it('is returned, from a single helper run', async () => {
        const { hits } = await fx.recall('vector', { top_k: 3 })
        assert.ok(memories(fx, hits).includes('paraphrase'), memories(fx, hits).join(' '))
        assert.equal(hits.length, 3)
        assert.equal(fx.helperCalls().length, 1)
    })
    it('never asks for more than the helper can return', async () => {
        fx.semantic([])
        await fx.recall('vector', { top_k: 30 })
        const [asked] = fx.helperCalls()
        assert.ok(asked >= 90 && asked <= 100, String(asked))
    })
})

describe('SCN-004: too few live memories means a shorter answer, never a superseded one', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('other', REPLACEMENT)
        for (const n of [1, 2]) await fx.note(`live${n}`, `night log ${n} mentions one pangolin near the river bank`)
        for (const n of [1, 2, 3]) {
            await fx.note(`old${n}`, `pangolin survey ${n}`)
            await fx.supersede(`old${n}`)
        }
        fx.semantic([...[1, 2, 3].map((n) => fx.event(`old${n}`)), fx.event('live1'), fx.event('live2')])
    })
    after(() => fx.dispose())
    for (const mode of ['keyword', 'hybrid', 'vector'] as const) {
        it(mode, async () => {
            const { hits } = await fx.recall(mode)
            assert.deepEqual(memories(fx, hits).sort(), ['live1', 'live2'])
        })
    }
})

describe('SCN-007: meta describes the candidates that were left', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('other', REPLACEMENT)
        await fx.note('paraphrase', 'armored anteater headcount')
        await fx.note('weekly', '每週記錄整理')
        await fx.note('old1', 'pangolin survey 1')
        await fx.supersede('old1')
        fx.semantic([fx.event('old1'), fx.event('paraphrase')])
    })
    after(() => fx.dispose())
    it('a lexical route that only matched superseded memories is not credited', async () => {
        const { hits, meta } = await fx.recall('vector')
        assert.deepEqual(memories(fx, hits), ['paraphrase'])
        assert.equal(meta.route_mode, 'vector')
        assert.equal(meta.vector_hits, 1)
        assert.equal(meta.confidence, null)
    })
    it('a text index left with nothing falls through to the literal scan, as when it matches nothing', async () => {
        const { hits } = await fx.recall('keyword', { query: 'pangolin 記錄' })
        assert.deepEqual(memories(fx, hits), ['weekly'])
    })
})

describe('every kind of name the vector index holds is excluded through the memory it stands for', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('other', REPLACEMENT)
        await fx.note('paraphrase', 'armored anteater headcount')
        for (let n = 1; n <= 9; n += 1) {
            await fx.imported(`s-old${n}`, `pangolin survey ${n}`)
            await fx.supersedeRef(`s-old${n}`)
        }
    })
    after(() => fx.dispose())

    it('SCN-003: imported sessions, indexed under three names but superseded by one ref', async () => {
        const names = Array.from({ length: 9 }, (_, i) => `s-old${i + 1}`).flatMap((id) => [`session:${id}`, ...fx.nodes(id)])
        assert.equal(names.length, 27, 'premise: session + topic node + session node')
        fx.semantic([...names, fx.event('paraphrase')])
        const { hits, meta } = await fx.recall('vector', { top_k: 3 })
        assert.deepEqual(memories(fx, hits), ['paraphrase'])
        assert.equal(meta.vector_hits, 1)
        assert.equal(fx.helperCalls().length, 1)
    })

    it('skipped names do not use up the rows read from the helper', async () => {
        // top_k 1 reads 3 rows. Nine superseded node names first, then two unknown ones, then the hit.
        const nodes = ['s-old1', 's-old2', 's-old3', 's-old4', 's-old5'].flatMap((id) => fx.nodes(id)).slice(0, 9)
        fx.semantic([...nodes, 'session:gone1', 'session:gone2', fx.event('paraphrase')])
        assert.deepEqual(memories(fx, (await fx.recall('vector', { top_k: 1 })).hits), ['paraphrase'])
        // A third unknown name uses the last row, exactly as it would with nothing superseded.
        fx.semantic([...nodes, 'session:gone1', 'session:gone2', 'session:gone3', fx.event('paraphrase')])
        assert.deepEqual((await fx.recall('vector', { top_k: 1 })).hits, [])
    })
})

describe('a name shared by a superseded memory and a live one leads to the live one', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('other', REPLACEMENT)
        await fx.imported('s-live', 'armored anteater headcount')
        await fx.imported('s-old', 'pangolin survey')
        // recallTree follows three sources per node, newest first: all three are superseded here.
        for (const id of ['s-old2', 's-old3']) await fx.imported(id, 'unrelated')
        for (const node of fx.nodes('s-old')) {
            fx.addOlderSource(node, 's-old2', 2022)
            fx.addOlderSource(node, 's-old3', 2021)
            fx.addOlderSource(node, 's-live', 2020)
        }
        for (const id of ['s-old', 's-old2', 's-old3']) await fx.supersedeRef(id)
        for (const [id, at] of [['s-skill-live', '2026-01-01T00:00:00.000Z'], ['s-skill-old', '2026-02-01T00:00:00.000Z']]) {
            const result = await fx.core.remember({
                id, timestamp: at, project: 'alpha', summary: 'unrelated',
                events: [{ id: `${id}-ev`, timestamp: at, type: 'SkillLearned', content: { skill_name: 'Counting Anteaters', category: 'general', success_rate: 0, pattern: '' } }]
            })
            assert.ok(result.ok, result.error)
        }
        await fx.supersedeRef('s-skill-old-ev')
    })
    after(() => fx.dispose())

    it('tree node whose newest sources are superseded', async () => {
        assert.deepEqual((await fx.recall('tree')).hits.map((hit) => hit.id), ['s-live'])
    })
    it('the same node found by the semantic index', async () => {
        fx.semantic([fx.nodes('s-old')[0]])
        assert.deepEqual((await fx.recall('vector')).hits.map((hit) => hit.id), ['s-live'])
    })
    it('a skill name whose newest event is superseded', async () => {
        fx.semantic(['skill:counting_anteaters'])
        assert.deepEqual((await fx.recall('vector')).hits.map((hit) => hit.id), ['s-skill-live-ev'])
    })
})

describe('SCN-006: a helper that answers with more rows than asked is still read in full', () => {
    let fx: Fixture
    before(async () => {
        fx = new Fixture()
        await fx.note('paraphrase', 'armored anteater headcount')
    })
    after(() => fx.dispose())
    it('with nothing superseded', async () => {
        fx.semantic(['session:gone1', 'session:gone2', 'session:gone3', fx.event('paraphrase')], true)
        assert.deepEqual(memories(fx, (await fx.recall('vector', { top_k: 1 })).hits), ['paraphrase'])
    })
})
