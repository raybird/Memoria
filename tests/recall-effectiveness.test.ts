import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MemoriaCore, resolveMemoriaPaths } from '../src/core/index.js'
import { closeAllConnections, withDb } from '../src/core/db/connection.js'

// issue-52 SCN-003/004/005: `stats --effectiveness`. Every expected number below was worked out by
// hand from the fixture, row by row, and is written as a literal; nothing here re-runs the report's
// own arithmetic. The derivation is in docs/issues/issue-52/implementation-plan.md, step 5.

for (const name of ['LIBSQL_URL', 'MEMORIA_EMBED_PROVIDER', 'MEMORIA_VECTOR_RECALL_CMD', 'MEMORIA_VECTOR_TIMEOUT_MS',
    'MEMORIA_HOME', 'MEMORIA_DB_PATH', 'MEMORIA_SESSIONS_PATH', 'MEMORIA_CONFIG_PATH']) {
    delete process.env[name]
}

const DAY = 24 * 60 * 60 * 1000
const daysAgo = (n: number): string => new Date(Date.now() - n * DAY).toISOString()

type Ref = [id: string, vectorOnly: boolean]
type Named = [id: string, score: number]
type Row = {
    id: string; route: string; ageDays: number; refs: Ref[] | null
    score: number | null; kind: string | null; named: Named[] | null
}

/** Memories (what recall can return) and the all-time utility each has accrued. */
function seedMemories(dbPath: string): void {
    withDb(dbPath, (db) => {
        const session = db.prepare('INSERT INTO sessions (id, timestamp, project, scope, event_count, summary) VALUES (?, ?, ?, ?, ?, ?)')
        const event = db.prepare('INSERT INTO events (id, session_id, timestamp, event_type, content, metadata) VALUES (?, ?, ?, ?, ?, ?)')
        const now = daysAgo(1)
        // Two CLI notes, each a session + decision pair sharing one fingerprint.
        for (const fp of ['aaa', 'bbb']) {
            session.run(`note-${fp}`, now, 'alpha', null, 1, `note ${fp}`)
            event.run(`noteev-${fp}`, `note-${fp}`, now, 'DecisionMade', `{"decision":"note ${fp}"}`, '{}')
        }
        // A merge summary (session + one decision) and a release summary (session only).
        db.prepare(`INSERT INTO git_summary_ranges (id, repository_id, summary_type, head_sha, range_fingerprint) VALUES (?, 'repo', ?, 'h', ?)`)
            .run('rng_m', 'merge', 'fp_m')
        db.prepare(`INSERT INTO git_summary_ranges (id, repository_id, summary_type, head_sha, range_fingerprint) VALUES (?, 'repo', ?, 'h', ?)`)
            .run('rng_r', 'release', 'fp_r')
        db.prepare(`INSERT INTO git_summaries (id, repository_id, summary_range_id, summary_type, prompt_version, status) VALUES (?, 'repo', ?, ?, 'v1', 'enriched')`)
            .run('sum_m', 'rng_m', 'merge')
        db.prepare(`INSERT INTO git_summaries (id, repository_id, summary_range_id, summary_type, prompt_version, status) VALUES (?, 'repo', ?, ?, 'v1', 'enriched')`)
            .run('sum_r', 'rng_r', 'release')
        session.run('gitsum-sum_m', now, 'alpha', null, 1, 'merge summary')
        event.run('gitdec-sum_m-0', 'gitsum-sum_m', now, 'DecisionMade', '{"decision":"merge decision"}', '{}')
        session.run('gitsum-sum_r', now, 'alpha', null, 0, 'release summary')
        // An imported session.
        session.run('s-other', now, 'alpha', null, 0, 'imported session')

        const utility = db.prepare(`INSERT INTO memory_utility (ref_id, observations, utility_sum, explicit_observations, explicit_sum) VALUES (?, ?, ?, ?, ?)`)
        utility.run('note-aaa', 0, 0, 1, 0.9) //       pair aaa: (0.9 + 0.5) / 2 = 0.7 → useful, counted once
        utility.run('noteev-aaa', 0, 0, 1, 0.5)
        utility.run('note-bbb', 0, 0, 1, 0.2) //       0.2 → not useful
        utility.run('gitdec-sum_m-0', 0, 0, 1, 0.8) // 0.8 → useful
        utility.run('gitsum-sum_m', 0, 0, 1, 0.3) //   0.3 → not useful
        utility.run('s-other', 3, 3, 0, 0) //          reuse proxy only, no explicit signal → not useful
        utility.run('gitdec-sum_gone-0', 0, 0, 1, 1) // no longer recallable → not counted anywhere
    })
}

function seedTelemetry(dbPath: string, rows: Row[]): void {
    withDb(dbPath, (db) => {
        const insert = db.prepare(`
            INSERT INTO recall_telemetry (id, route_mode, fallback_used, hit_count, latency_ms, created_at,
                                          utility_score, outcome_kind, hit_refs, outcome_hits)
            VALUES (?, ?, 0, ?, 1, ?, ?, ?, ?, ?)`)
        for (const r of rows) {
            insert.run(
                r.id, r.route, r.refs?.length ?? 0, daysAgo(r.ageDays), r.score, r.kind,
                r.refs === null ? null : JSON.stringify(r.refs.map(([id, vectorOnly]) => ({ id, vector_only: vectorOnly }))),
                r.named === null ? null : JSON.stringify(r.named.map(([id, score]) => ({ id, score })))
            )
        }
    })
}

const ROWS: Row[] = [
    // R1 useful; names both halves of note aaa (one memory) and the semantic-only merge decision.
    { id: 'R1', route: 'hybrid_vector', ageDays: 1, refs: [['note-aaa', false], ['gitdec-sum_m-0', true], ['s-other', false]],
        score: 0.9, kind: 'explicit', named: [['note-aaa', 0.9], ['noteev-aaa', 0.9], ['gitdec-sum_m-0', 0.9]] },
    // R2 named a hit, below the 0.5 threshold.
    { id: 'R2', route: 'vector', ageDays: 2, refs: [['noteev-bbb', true], ['gitsum-sum_r', true]],
        score: 0.4, kind: 'explicit', named: [['noteev-bbb', 0.4]] },
    // R3 a zero-score recall.
    { id: 'R3', route: 'keyword', ageDays: 3, refs: [['gitsum-sum_m', false], ['note-bbb', false]],
        score: 0, kind: 'explicit', named: null },
    // R4 never reported; its second hit's summary is gone.
    { id: 'R4', route: 'hybrid_vector', ageDays: 4, refs: [['noteev-aaa', true], ['gitdec-sum_gone-0', true]],
        score: null, kind: null, named: null },
    // R5 written before issue-52: no composition.
    { id: 'R5', route: 'keyword', ageDays: 5, refs: null, score: 0.8, kind: 'explicit', named: null },
    // R6 skipped by the adaptive gate: not a recall at all.
    { id: 'R6', route: 'skipped', ageDays: 1, refs: [], score: null, kind: null, named: null },
    // R7 outside the 30-day window.
    { id: 'R7', route: 'keyword', ageDays: 40, refs: [['note-aaa', false]], score: 1, kind: 'explicit', named: [['note-aaa', 1]] },
    // R8 a reuse-proxy report (adapter utility-shadow), not an explicit one.
    { id: 'R8', route: 'keyword', ageDays: 2, refs: [['note-bbb', false]], score: 0.7, kind: 'reuse', named: [['note-bbb', 0.7]] },
    // R9 named a memory it never returned.
    { id: 'R9', route: 'keyword', ageDays: 2, refs: [['gitsum-sum_r', false]], score: 0.6, kind: 'explicit', named: [['note-zzz', 0.6]] }
]

describe('SCN-003/004/005: recall effectiveness report', () => {
    let home: string
    let core: MemoriaCore
    before(async () => {
        home = mkdtempSync(path.join(tmpdir(), 'memoria-i52e-'))
        const paths = resolveMemoriaPaths(home)
        core = new MemoriaCore(paths)
        await core.init()
        seedMemories(paths.dbPath)
        seedTelemetry(paths.dbPath, ROWS)
    })
    after(() => {
        closeAllConnections()
        rmSync(home, { recursive: true, force: true })
    })

    it('reports the hand-derived figures for the default 30-day window', async () => {
        const result = await core.recallEffectiveness({})
        assert.equal(result.ok, true)
        assert.deepEqual(result.data, {
            window: 'P30D',
            useful_threshold: 0.5,
            // SCN-003 sample + SCN-005: R1 R2 R3 R4 R5 R8 R9 (R6 skipped, R7 too old); R5 is legacy.
            sample: { recalls: 7, with_hit_refs: 6, legacy: 1, explicit_scored: 4, with_outcome_hits: 3, named_not_returned: 1 },
            // SCN-003: useful named hits are note aaa and gitdec-sum_m-0 (both R1); only the latter was semantic-only.
            semantic: { useful_hits: 2, vector_only: 1, vector_only_rate: 0.5 },
            // SCN-004: returned over R1 R2 R3 R4 R8 R9; returned_scored over R1 R2 R3 R9.
            sources: [
                { source: 'note', returned: 5, returned_scored: 3, useful: 1, useful_rate: 0.3333 },
                { source: 'git:merge', returned: 2, returned_scored: 2, useful: 1, useful_rate: 0.5 },
                { source: 'git:release', returned: 2, returned_scored: 2, useful: 0, useful_rate: 0 },
                { source: 'git:commit_range', returned: 0, returned_scored: 0, useful: 0, useful_rate: null },
                { source: 'git:branch', returned: 0, returned_scored: 0, useful: 0, useful_rate: null },
                { source: 'git:unknown', returned: 1, returned_scored: 0, useful: 0, useful_rate: null },
                { source: 'other', returned: 1, returned_scored: 1, useful: 0, useful_rate: 0 }
            ],
            // SCN-004: only R3 scored 0.
            zero_utility: {
                recalls: 1,
                sources: [
                    { source: 'note', returned: 1 },
                    { source: 'git:merge', returned: 1 },
                    { source: 'git:release', returned: 0 },
                    { source: 'git:commit_range', returned: 0 },
                    { source: 'git:branch', returned: 0 },
                    { source: 'other', returned: 0 }
                ]
            },
            // SCN-004 all-time: recallable memories per source, a note pair counted once.
            coverage: [
                { source: 'note', memories: 2, useful: 1, useful_rate: 0.5 },
                { source: 'git:merge', memories: 2, useful: 1, useful_rate: 0.5 },
                { source: 'git:release', memories: 1, useful: 0, useful_rate: 0 },
                { source: 'git:commit_range', memories: 0, useful: 0, useful_rate: null },
                { source: 'git:branch', memories: 0, useful: 0, useful_rate: null },
                { source: 'other', memories: 1, useful: 0, useful_rate: 0 }
            ]
        })
    })

    it('a 3-day window keeps only R1 R2 R6 R8 R9, and the all-time coverage does not move', async () => {
        const result = await core.recallEffectiveness({ window: 'P3D' })
        assert.equal(result.ok, true)
        const data = result.data!
        assert.equal(data.window, 'P3D')
        // R3 is 3 days old to the millisecond plus the time the test took, so it falls outside.
        assert.deepEqual(data.sample, { recalls: 4, with_hit_refs: 4, legacy: 0, explicit_scored: 3, with_outcome_hits: 3, named_not_returned: 1 })
        assert.deepEqual(data.zero_utility.recalls, 0)
        assert.deepEqual(data.coverage[0], { source: 'note', memories: 2, useful: 1, useful_rate: 0.5 })
    })
})

describe('SCN-005: no data is reported as no data, not 0%', () => {
    let home: string
    let core: MemoriaCore
    before(async () => {
        home = mkdtempSync(path.join(tmpdir(), 'memoria-i52e-'))
        const paths = resolveMemoriaPaths(home)
        core = new MemoriaCore(paths)
        await core.init()
        // Only a legacy row: nothing in the window can be measured.
        seedTelemetry(paths.dbPath, [{ id: 'L1', route: 'keyword', ageDays: 1, refs: null, score: 0.5, kind: 'explicit', named: null }])
    })
    after(() => {
        closeAllConnections()
        rmSync(home, { recursive: true, force: true })
    })

    it('every rate is null and the legacy row is counted', async () => {
        const data = (await core.recallEffectiveness({})).data!
        assert.deepEqual(data.sample, { recalls: 1, with_hit_refs: 0, legacy: 1, explicit_scored: 0, with_outcome_hits: 0, named_not_returned: 0 })
        assert.deepEqual(data.semantic, { useful_hits: 0, vector_only: 0, vector_only_rate: null })
        assert.ok(data.sources.every((s) => s.useful_rate === null))
        assert.ok(data.coverage.every((s) => s.memories === 0 && s.useful_rate === null))
        assert.equal(data.zero_utility.recalls, 0)
    })
})
