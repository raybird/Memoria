import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MemoriaCore, resolveMemoriaPaths } from '../src/core/index.js'
import { closeAllConnections } from '../src/core/db/connection.js'
import { findSimilarMemories, rankSimilar } from '../src/core/db/similar-notes.js'

// issue-54 SCN-006/SCN-007: which existing memories a new note is compared with, and how they rank.

for (const name of ['LIBSQL_URL', 'MEMORIA_EMBED_PROVIDER', 'MEMORIA_VECTOR_RECALL_CMD', 'MEMORIA_VECTOR_TIMEOUT_MS',
    'MEMORIA_HOME', 'MEMORIA_DB_PATH', 'MEMORIA_SESSIONS_PATH', 'MEMORIA_CONFIG_PATH']) {
    delete process.env[name]
}

const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`
const scores = (list: Array<{ id: string; score: number }>) => list.map((item) => `${item.id} ${item.score.toFixed(3)}`)

describe('rankSimilar', () => {
    it('scores shared words, rarer ones higher', () => {
        // 3 candidates: alpha is in 2 of them, the rest in 1. Weights ln(1 + 3 / (1 + df)):
        // alpha ln 2 = 0.6931, beta and gamma ln 2.5 = 0.9163.
        // same: identical words, 1. half: 0.6931² / (0.6931² + 0.9163²) = 0.4805 / 1.3201 = 0.364.
        assert.deepEqual(scores(rankSimilar('Alpha, beta', [
            { id: 'half', timestamp: at(3), text: 'alpha gamma' },
            { id: 'none', timestamp: at(2), text: 'delta' },
            { id: 'same', timestamp: at(1), text: 'beta alpha' }
        ])), ['same 1.000', 'half 0.364'])
    })

    it('leaves out what is below the threshold', () => {
        // One candidate, one shared word out of 9 on each side, every weight ln 1.5 except the 8 words
        // the candidate lacks (ln 2): 0.1644 / sqrt((0.1644 + 8 × 0.4805) × (9 × 0.1644)) = 0.0675.
        const mine = 'shared q1 q2 q3 q4 q5 q6 q7 q8'
        assert.deepEqual(rankSimilar(mine, [{ id: 'far', timestamp: at(1), text: 'shared z1 z2 z3 z4 z5 z6 z7 z8' }]), [])
    })

    it('keeps three, and puts the newer first on a tie', () => {
        const same = (id: string, day: number) => ({ id, timestamp: at(day), text: 'alpha beta' })
        assert.deepEqual(rankSimilar('alpha beta', [same('d1', 1), same('d4', 4), same('d2', 2), same('d3', 3)])
            .map((item) => item.id), ['d4', 'd3', 'd2'])
    })

    it('compares Chinese by its two-character windows', () => {
        const ranked = rankSimilar('登入逾時改成三十分鐘', [
            { id: 'topic', timestamp: at(1), text: '登入逾時設為十五分鐘' },
            { id: 'other', timestamp: at(2), text: '圖片一律轉成縮圖' }
        ])
        assert.deepEqual(ranked.map((item) => item.id), ['topic'])
    })

    it('returns nothing for a text without words, or without candidates', () => {
        assert.deepEqual(rankSimilar('！？', [{ id: 'x', timestamp: at(1), text: 'alpha' }]), [])
        assert.deepEqual(rankSimilar('alpha', []), [])
    })
})

describe('findSimilarMemories', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'memoria-i54s-'))
    const paths = resolveMemoriaPaths(home)
    const core = new MemoriaCore(paths)
    const add = async (text: string, extra: { project?: string; supersedes?: string; type?: 'decision' | 'skill' } = {}) => {
        const result = await core.rememberNote({ text, project: 'demo', ...extra })
        assert.ok(result.ok && result.data, result.error)
        return result.data
    }
    let kept = ''
    let skill = ''
    let replacedNow = ''
    // Every memory that must be left out is closer to the new note than the three that must be listed,
    // so one that slipped past its filter would take a slot.
    before(async () => {
        await add('登入逾時改成三十分鐘整', { project: 'elsewhere' })
        const old = await add('登入逾時改成三十分鐘好了')
        kept = (await add('登入逾時設為十五分鐘', { supersedes: old.sessionId })).sessionId
        skill = (await add('登入逾時改成三十分鐘後，測試要調快時鐘', { type: 'skill' })).sessionId
        replacedNow = (await add('登入逾時改成三十分鐘吧')).sessionId
        await core.remember({
            id: 'gitsum-sum_1', project: 'demo', summary: 'merge',
            events: [{ id: 'gitdec-sum_1-0', type: 'DecisionMade', content: { decision: '三十分鐘的登入逾時由伺服器決定' } }]
        })
        await add('圖片一律存成縮圖')
        await add('排程每天凌晨執行')
    })
    after(() => {
        closeAllConnections()
        rmSync(home, { recursive: true, force: true })
    })

    it('looks at live decisions and skills of the same project only', async () => {
        const mine = await add('登入逾時改成三十分鐘', { supersedes: replacedNow })
        const found = findSimilarMemories(paths.dbPath, mine.eventId)
        assert.deepEqual(found.map((item) => item.id).sort(), ['gitdec-sum_1-0', kept, skill].sort())
        assert.equal(found.find((item) => item.id === kept)?.text, '登入逾時設為十五分鐘')
    })

    it('finds nothing for a note on another subject', async () => {
        const mine = await add('付款失敗時寄通知信')
        assert.deepEqual(findSimilarMemories(paths.dbPath, mine.eventId), [])
    })
})
