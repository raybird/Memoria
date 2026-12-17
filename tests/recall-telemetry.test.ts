import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MemoriaCore, resolveMemoriaPaths } from '../src/core/index.js'
import { closeAllConnections, withDb } from '../src/core/db/connection.js'

// issue-52: recall telemetry learns which memories a recall returned and which a feedback named.
// The baseline block pins what callers already see, so that recording more cannot change it.

// A maintainer shell can export a real vector store (docs/agents/project.md M-4); this file decides
// every vector setting itself.
for (const name of ['LIBSQL_URL', 'MEMORIA_EMBED_PROVIDER', 'MEMORIA_VECTOR_RECALL_CMD', 'MEMORIA_VECTOR_TIMEOUT_MS',
    'MEMORIA_HOME', 'MEMORIA_DB_PATH', 'MEMORIA_SESSIONS_PATH', 'MEMORIA_CONFIG_PATH']) {
    delete process.env[name]
}

// Content fingerprints: the same note text always yields these ids.
const SMOKE = '9ebd2726e5d6cf79'
const SQLITE = '90dd38790694bbce'

type Fixture = { home: string; core: MemoriaCore; dbPath: string }

async function seed(): Promise<Fixture> {
    const home = mkdtempSync(path.join(tmpdir(), 'memoria-i52-'))
    const paths = resolveMemoriaPaths(home)
    const core = new MemoriaCore(paths)
    await core.rememberNote({ text: '部署前先跑 smoke 測試', project: 'alpha', rationale: '避免壞版上線' })
    await core.rememberNote({ text: '資料庫改用 SQLite', project: 'alpha', rationale: '單機部署' })
    return { home, core, dbPath: paths.dbPath }
}

/** Point recall at a helper that always answers with the SQLite note's decision, a memory the
 *  query "smoke 測試" cannot reach lexically — so it arrives without a `relevance`. */
function useFakeVectorHelper(home: string): void {
    const helper = path.join(home, 'fake-helper.mjs')
    writeFileSync(helper, `let s = ''
process.stdin.on('data', (d) => { s += d }).on('end', () => {
    process.stdout.write(JSON.stringify({ hits: [{ name: 'decision:noteev-${SQLITE}', distance: 0.1 }] }))
})
`)
    process.env.LIBSQL_URL = `file:${path.join(home, 'vectors.db')}`
    process.env.MEMORIA_VECTOR_RECALL_CMD = helper
}

function useNoVector(): void {
    delete process.env.LIBSQL_URL
    delete process.env.MEMORIA_VECTOR_RECALL_CMD
}

/** What a caller receives (CLI --json and HTTP both serialise), minus what varies run to run:
 *  wall-clock times, the decayed score and the generated recall id. */
function stable(result: unknown): unknown {
    const r = JSON.parse(JSON.stringify(result)) as { data?: Array<Record<string, unknown>>; meta?: Record<string, unknown> }
    for (const hit of r.data ?? []) {
        delete hit.timestamp
        delete hit.score
    }
    if (r.meta) {
        delete r.meta.timestamp
        delete r.meta.latency_ms
        delete r.meta.recall_id
    }
    return r
}

describe('baseline: recall and feedback output stay as they were', () => {
    let fx: Fixture
    before(async () => { fx = await seed() })
    after(() => {
        useNoVector()
        closeAllConnections()
        rmSync(fx.home, { recursive: true, force: true })
    })

    it('keyword recall', async () => {
        useNoVector()
        const result = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'keyword' })
        assert.ok(typeof result.meta.recall_id === 'string')
        assert.deepEqual(stable(result), {
            ok: true,
            data: [{
                type: 'session', id: `note-${SMOKE}`, session_id: `note-${SMOKE}`, project: 'alpha',
                snippet: '部署前先跑 smoke 測試 alpha', relevance: 1
            }],
            meta: {
                source: 'sqlite', evidence: [`note-${SMOKE}`], confidence: 1, confidence_basis: 'lexical_coverage',
                route_mode: 'keyword', fallback_used: false
            }
        })
    })

    it('vector recall with a semantic-only hit', async () => {
        useFakeVectorHelper(fx.home)
        const result = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'vector' })
        assert.deepEqual(stable(result), {
            ok: true,
            data: [
                {
                    type: 'session', id: `note-${SMOKE}`, session_id: `note-${SMOKE}`, project: 'alpha',
                    snippet: '部署前先跑 smoke 測試 alpha', relevance: 1
                },
                {
                    type: 'decision', id: `noteev-${SQLITE}`, session_id: `note-${SQLITE}`, project: 'alpha',
                    snippet: '{"decision":"資料庫改用 SQLite","rationale":"單機部署","impact_level":"medium"}'
                }
            ],
            meta: {
                source: 'sqlite', evidence: [`note-${SMOKE}`, `noteev-${SQLITE}`], confidence: 1,
                confidence_basis: 'lexical_coverage', route_mode: 'hybrid_vector', fallback_used: false, vector_hits: 1
            }
        })
    })

    it('feedback accrues utility to the named hits only', async () => {
        useNoVector()
        const recall = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'keyword' })
        const recallId = recall.meta.recall_id as string
        const outcome = await fx.core.recordRecallOutcome(recallId, {
            signal: 'explicit', utility_score: 0.9, hits: [{ id: `note-${SMOKE}`, utility_score: 0.9 }]
        })
        assert.equal(outcome.ok, true)
        assert.deepEqual(outcome.data, { updated: true })
        const rows = withDb(fx.dbPath, { readonly: true }, (db) => db.prepare(`
            SELECT ref_id, observations, utility_sum, explicit_observations, explicit_sum
            FROM memory_utility ORDER BY ref_id`).all().map((row) => ({ ...(row as object) })))
        assert.deepEqual(rows, [
            { ref_id: `note-${SMOKE}`, observations: 0, utility_sum: 0, explicit_observations: 1, explicit_sum: 0.9 }
        ])
        const telemetry = withDb(fx.dbPath, { readonly: true }, (db) => ({
            ...(db.prepare('SELECT utility_score, outcome_kind FROM recall_telemetry WHERE id = ?').get(recallId) as object)
        }))
        assert.deepEqual(telemetry, { utility_score: 0.9, outcome_kind: 'explicit' })
    })
})

function telemetryRow(dbPath: string, recallId: string): Record<string, unknown> {
    return withDb(dbPath, { readonly: true }, (db) => ({
        ...(db.prepare('SELECT hit_refs, outcome_hits FROM recall_telemetry WHERE id = ?').get(recallId) as object)
    }))
}

describe('SCN-001: a recall records which memories it returned and how they were found', () => {
    let fx: Fixture
    before(async () => { fx = await seed() })
    after(() => {
        useNoVector()
        closeAllConnections()
        rmSync(fx.home, { recursive: true, force: true })
    })

    it('vector recall marks the semantic-only hit, in returned order', async () => {
        useFakeVectorHelper(fx.home)
        const result = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'vector' })
        const refs = JSON.parse(telemetryRow(fx.dbPath, result.meta.recall_id as string).hit_refs as string)
        assert.deepEqual(refs, [
            { id: `note-${SMOKE}`, vector_only: false },
            { id: `noteev-${SQLITE}`, vector_only: true }
        ])
    })

    it('keyword recall marks nothing as semantic-only', async () => {
        useNoVector()
        const result = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'keyword' })
        const refs = JSON.parse(telemetryRow(fx.dbPath, result.meta.recall_id as string).hit_refs as string)
        assert.deepEqual(refs, [{ id: `note-${SMOKE}`, vector_only: false }])
    })

    it('a recall that finds nothing records an empty list, not a missing one', async () => {
        useNoVector()
        const result = await fx.core.recall({ query: '完全不存在的查詢字詞', top_k: 5, mode: 'keyword' })
        assert.deepEqual(result.data, [])
        assert.equal(telemetryRow(fx.dbPath, result.meta.recall_id as string).hit_refs, '[]')
    })
})

describe('SCN-006: a failed hit_refs write leaves recall as it was', () => {
    let fx: Fixture
    before(async () => {
        fx = await seed()
        // Warm up once so the telemetry table exists, then make every write of hit_refs fail.
        useNoVector()
        await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'keyword' })
        withDb(fx.dbPath, (db) => db.exec(`
            CREATE TRIGGER i52_fail_hit_refs BEFORE UPDATE OF hit_refs ON recall_telemetry
            BEGIN SELECT RAISE(ABORT, 'injected hit_refs failure'); END`))
    })
    after(() => {
        useNoVector()
        closeAllConnections()
        rmSync(fx.home, { recursive: true, force: true })
    })

    it('returns the baseline hits and still issues a recall_id', async () => {
        useFakeVectorHelper(fx.home)
        const result = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'vector' })
        assert.deepEqual(stable(result), {
            ok: true,
            data: [
                {
                    type: 'session', id: `note-${SMOKE}`, session_id: `note-${SMOKE}`, project: 'alpha',
                    snippet: '部署前先跑 smoke 測試 alpha', relevance: 1
                },
                {
                    type: 'decision', id: `noteev-${SQLITE}`, session_id: `note-${SQLITE}`, project: 'alpha',
                    snippet: '{"decision":"資料庫改用 SQLite","rationale":"單機部署","impact_level":"medium"}'
                }
            ],
            meta: {
                source: 'sqlite', evidence: [`note-${SMOKE}`, `noteev-${SQLITE}`], confidence: 1,
                confidence_basis: 'lexical_coverage', route_mode: 'hybrid_vector', fallback_used: false, vector_hits: 1
            }
        })
        // The row the recall_id names is still there, so feedback on it keeps working.
        const recallId = result.meta.recall_id
        assert.ok(typeof recallId === 'string')
        assert.deepEqual(telemetryRow(fx.dbPath, recallId), { hit_refs: null, outcome_hits: null })
    })
})

describe('SCN-002: feedback records the hits it named and their scores', () => {
    let fx: Fixture
    before(async () => { fx = await seed() })
    after(() => {
        useNoVector()
        closeAllConnections()
        rmSync(fx.home, { recursive: true, force: true })
    })

    async function vectorRecallId(): Promise<string> {
        useFakeVectorHelper(fx.home)
        const result = await fx.core.recall({ query: 'smoke 測試', top_k: 5, mode: 'vector' })
        return result.meta.recall_id as string
    }

    it('names two hits with score 0.9', async () => {
        const recallId = await vectorRecallId()
        await fx.core.recordRecallOutcome(recallId, {
            signal: 'explicit', utility_score: 0.9,
            hits: [{ id: `note-${SMOKE}`, utility_score: 0.9 }, { id: `noteev-${SQLITE}`, utility_score: 0.9 }]
        })
        assert.deepEqual(JSON.parse(telemetryRow(fx.dbPath, recallId).outcome_hits as string), [
            { id: `note-${SMOKE}`, score: 0.9 },
            { id: `noteev-${SQLITE}`, score: 0.9 }
        ])
    })

    it('a report without hits leaves outcome_hits NULL', async () => {
        const recallId = await vectorRecallId()
        await fx.core.recordRecallOutcome(recallId, { signal: 'explicit', utility_score: 0.4 })
        assert.equal(telemetryRow(fx.dbPath, recallId).outcome_hits, null)
    })

    it('a second report replaces the first, as utility_score does', async () => {
        const recallId = await vectorRecallId()
        await fx.core.recordRecallOutcome(recallId, {
            signal: 'explicit', utility_score: 0.9, hits: [{ id: `note-${SMOKE}`, utility_score: 0.9 }]
        })
        await fx.core.recordRecallOutcome(recallId, {
            signal: 'explicit', utility_score: 0.2, hits: [{ id: `noteev-${SQLITE}`, utility_score: 0.2 }]
        })
        assert.deepEqual(JSON.parse(telemetryRow(fx.dbPath, recallId).outcome_hits as string), [
            { id: `noteev-${SQLITE}`, score: 0.2 }
        ])
        // A re-report that names nothing clears it, so outcome_hits never belongs to an older score.
        await fx.core.recordRecallOutcome(recallId, { signal: 'explicit', utility_score: 0 })
        assert.equal(telemetryRow(fx.dbPath, recallId).outcome_hits, null)
    })
})
