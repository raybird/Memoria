// Semantic recall via the optional libSQL vector index (docs/RFC-semantic-recall.md).
//
// Design contract (RFC §2): libSQL is a semantic INDEX, not a store. The helper returns ranked
// prefixed Memoria ids only; every authoritative field (timestamp, project, snippet) is re-read
// from the local SQLite source of truth. The whole path is opt-in (mode:'vector'), gated by
// LIBSQL_URL, and fail-open — any failure degrades to the lexical floor, never blocks recall().
//
// The embedding helper lives OUTSIDE core deps (skills/memoria-vector, spawned via
// node:child_process): Memoria-only mode stays dependency-free. Spawn-per-query is viable because
// the Phase 0' spike measured ~950ms cached model load + ~3ms inference (multilingual-e5-small q8).

import { spawn, spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from './paths.js'
import { withDb } from './db/connection.js'
import { maybeParseJson, parseCreatedAt } from './utils.js'
import { parseSkillEvent } from './extract.js'

export type VectorRecallStatus = 'ok' | 'unavailable' | 'timeout' | 'error'

export type VectorRow = {
    type: 'session' | 'decision' | 'skill'
    id: string
    session_id: string
    timestamp: string
    project: string
    snippet: string
    score: number
    // Deliberately never set on this path (issue-9). `relevance` means LEXICAL match quality, and a
    // vector hit is precisely the case where that measure is meaningless — the query paraphrases the
    // memory instead of quoting it. Leaving it absent is what lets recall() report
    // `confidence: null` ("cannot judge") rather than 0 ("judged, and it is bad").
    relevance?: never
    node_id?: string
}

const DEFAULT_TIMEOUT_MS = 4000
const OVERFETCH_FACTOR = 3
// vector-recall.mjs answers with at most this many rows, whatever it is asked for.
const HELPER_MAX_ROWS = 100

// Same display-snippet semantics as the keyword path: compact JSON if it parses, else raw text.
function toSnippet(content: string): string {
    const parsed = maybeParseJson(content)
    return typeof parsed === 'object' && parsed !== null
        ? JSON.stringify(parsed).slice(0, 200)
        : String(content).slice(0, 200)
}

// The bridge's skill entity slug transform (build-mcp-bridge-payload.mjs): NOT slugify().
function bridgeSkillSlug(name: string): string {
    return name.toLowerCase().replace(/\s+/g, '_')
}

function resolveHelperScript(): string | null {
    const override = process.env.MEMORIA_VECTOR_RECALL_CMD?.trim()
    if (override) return override
    const here = dirname(fileURLToPath(import.meta.url))
    // dist/cli.mjs → ../skills; tsx on src/core/*.ts → ../../skills.
    for (const rel of ['../skills/memoria-vector/vector-recall.mjs', '../../skills/memoria-vector/vector-recall.mjs']) {
        const p = resolve(here, rel)
        if (existsSync(p)) return p
    }
    return null
}

/** What `doctor` needs to say something true about the optional semantic layer (issue-12).
 *
 * Lives beside `resolveHelperScript` rather than in the doctor command on purpose: a diagnostic that
 * re-implements the search order drifts from it, and then confidently reports on a helper that
 * recall never loads. Reusing the resolution is the whole point of the check.
 *
 * Every field describes an OPT-IN layer. `enabled:false` is a healthy state, not a failure — the
 * renderer must not turn it into one (`scripts/test-no-clone-install.sh` asserts every doctor check
 * passes on an install that has no vector layer at all).
 */
export type VectorLayerReport = {
    /** LIBSQL_URL is what gates the whole path; without it recall never reaches the helper. */
    enabled: boolean
    helperPath: string | null
    /** MEMORIA_VECTOR_RECALL_CMD, when the caller points us at their own helper. */
    override: string | null
    provider: string
    /** null = not probed; `embedderUnknownReason` says why. */
    embedderInstalled: boolean | null
    /** Where the helper loads its dependencies from (issue-25): next to it, or the user cache that
     *  `setup --vector` fills. null when neither holds an install. */
    embedderSource: 'sibling' | 'cache' | null
    embedderDir: string | null
    /** The cache directory for this helper's dependency set, installed or not. */
    embedderCacheDir: string | null
    /** Why the embedder was not probed, so a renderer can say the check was SKIPPED rather than
     *  quietly omitting a line — the same no-silent-caps rule the truncation paths follow. */
    embedderUnknownReason: 'overridden_helper' | 'provider_needs_no_embedder' | 'helper_unresolved' | null
    /** issue-18: how much of the corpus actually reached the vector index. null = not measured;
     *  `coverageUnknownReason` says why, so a missing line never reads as "nothing to report". */
    coverage: { embedded: number; expected: number; missing: number } | null
    coverageUnknownReason: 'not_enabled' | 'overridden_helper' | 'remote_libsql' | 'no_local_db' | 'read_failed' | null
}

/** How many entities `vector-ingest.mjs` would embed for this corpus.
 *
 *  Must stay aligned with the helper's EMBEDDABLE_TYPES (`session` / `decision` / `skill` /
 *  `memory_node`); a denominator that counts anything else can never reach 100%, and a coverage
 *  number that is permanently short is a standing false alarm — worse than no number at all.
 *  Superseded memories are counted because ingest embeds them too: the filter is applied at recall,
 *  not at index time. */
export function countEmbeddableEntities(dbPath: string): number {
    return withDb(dbPath, { readonly: true }, (db) => {
        const one = (sql: string): number => {
            try {
                return Number((db.prepare(sql).get() as { c: number } | undefined)?.c ?? 0)
            } catch {
                return 0
            }
        }
        return one('SELECT COUNT(*) AS c FROM sessions')
            + one(`SELECT COUNT(*) AS c FROM events WHERE event_type IN ('DecisionMade', 'SkillLearned')`)
            + one('SELECT COUNT(*) AS c FROM memory_nodes')
    })
}

/** Rows actually in the vector index.
 *
 *  Read directly rather than through the helper: the helper's stdin/stdout contract has consumers
 *  outside this repository (docs/HANDOVER.md §8), and widening it for a diagnostic would put a
 *  cross-repo interface at risk for a number. The cost is that only `file:` URLs can be measured —
 *  a remote libSQL reports `remote_libsql` rather than guessing.
 *
 *  ⚠ `NOT INDEXED` is load-bearing. better-sqlite3 is stock SQLite, which happily uses libSQL's
 *  vector index as a covering index for COUNT(*) — and that b-tree looks empty to it, so a plain
 *  COUNT(*) returns 0 on a fully populated store. That artifact was once read as "the vector store
 *  is empty" and turned into a bug report (docs/issues/issue-18). */
function countEmbeddedRows(libsqlUrl: string): { embedded: number } | { reason: 'remote_libsql' | 'read_failed' } {
    if (!libsqlUrl.startsWith('file:')) return { reason: 'remote_libsql' }
    const filePath = libsqlUrl.slice('file:'.length)
    // A store file that does not exist yet is not "unmeasurable" — it is a measured zero. Someone
    // who set LIBSQL_URL and never ingested is exactly the person whose semantic recall silently
    // returns nothing, and calling that "not measured" would hide the state the check exists for.
    if (!existsSync(filePath)) return { embedded: 0 }
    try {
        return withDb(filePath, { readonly: true }, (db) => {
            const row = db.prepare(`SELECT COUNT(*) AS c FROM memoria_vectors NOT INDEXED`).get() as { c: number } | undefined
            return { embedded: Number(row?.c ?? 0) }
        })
    } catch {
        return { reason: 'read_failed' }
    }
}

/** The coverage half of `inspectVectorLayer`, on its own so `remember` can report a gap right after a
 *  write (issue-37) without the embedder probe, which spawns a process. One function, so the number
 *  `remember` prints is the one `doctor` prints. */
export function measureVectorCoverage(dbPath?: string): Pick<VectorLayerReport, 'coverage'> & { reason: VectorLayerReport['coverageUnknownReason'] } {
    const libsqlUrl = process.env.LIBSQL_URL?.trim()
    if (!libsqlUrl) return { coverage: null, reason: 'not_enabled' }
    // Same judgement as the embedder probe: with an override we cannot assume the store at
    // LIBSQL_URL is filled by OUR ingest pipeline, so a short count would not mean what the
    // number claims — and the fix we would print names a two-step that may not be theirs.
    // Reporting a red light plus an inapplicable remedy is how a working setup gets turned into
    // a manufactured failure (issue-12).
    if (process.env.MEMORIA_VECTOR_RECALL_CMD?.trim()) return { coverage: null, reason: 'overridden_helper' }
    if (!dbPath || !existsSync(dbPath)) return { coverage: null, reason: 'no_local_db' }
    const counted = countEmbeddedRows(libsqlUrl)
    if ('reason' in counted) return { coverage: null, reason: counted.reason }
    const expected = countEmbeddableEntities(dbPath)
    return { coverage: { embedded: counted.embedded, expected, missing: Math.max(0, expected - counted.embedded) }, reason: null }
}

export function inspectVectorLayer(dbPath?: string): VectorLayerReport {
    const override = process.env.MEMORIA_VECTOR_RECALL_CMD?.trim() || null
    // `resolveHelperScript` hands back an override verbatim without probing it — recallVector is the
    // one that applies `existsSync` (:206). Repeat that here, or a typo'd override would be reported
    // as a healthy helper while recall quietly degrades, which is the exact failure being diagnosed.
    const resolved = resolveHelperScript()
    const helperPath = resolved !== null && existsSync(resolved) ? resolved : null
    const provider = (process.env.MEMORIA_EMBED_PROVIDER ?? 'local').trim()
    const measured = measureVectorCoverage(dbPath)
    const report: VectorLayerReport = {
        enabled: Boolean(process.env.LIBSQL_URL?.trim()),
        helperPath,
        override,
        provider,
        embedderInstalled: null,
        embedderSource: null,
        embedderDir: null,
        embedderCacheDir: null,
        embedderUnknownReason: null,
        coverage: measured.coverage,
        coverageUnknownReason: measured.reason
    }

    // Only the helper we ship has a dependency layout we can reason about. An override may name a
    // bare command, or a copy bundled into someone else's image — probing a sibling node_modules
    // there would manufacture a failure out of a working setup. Each skip names itself, because the
    // people most likely to hit the missing-embedder failure are exactly the ones running an
    // override, and a check that silently does not run is worse for them than no check at all.
    if (helperPath === null) {
        report.embedderUnknownReason = 'helper_unresolved'
        return report
    }
    if (override !== null) {
        report.embedderUnknownReason = 'overridden_helper'
        return report
    }
    if (provider !== 'local') {
        report.embedderUnknownReason = 'provider_needs_no_embedder'
        return report
    }
    const helperDir = dirname(helperPath)
    // A helper that cannot answer — older layout, broken copy — is judged the pre-issue-25 way, by its
    // sibling node_modules alone.
    const location = probeDepsLocation(helperDir) ?? (existsSync(resolve(helperDir, 'node_modules'))
        ? { source: 'sibling', dir: helperDir, cacheDir: null }
        : { source: 'none', dir: null, cacheDir: null })
    report.embedderSource = location.source === 'none' ? null : location.source
    report.embedderCacheDir = location.cacheDir
    // With nothing installed, name the helper's own directory: that is where an in-place
    // `npm install` would go, and the renderer offers the cache path separately.
    const dir = location.dir ?? helperDir
    report.embedderDir = dir
    report.embedderInstalled = location.source !== 'none' &&
        existsSync(resolve(dir, 'node_modules', '@huggingface', 'transformers'))
    return report
}

export type DepsLocation = { source: 'sibling' | 'cache' | 'none'; dir: string | null; cacheDir: string | null }

/** Ask the helper's own `deps.mjs` where its dependencies resolve (issue-25), so the lockfile-hash
 *  rule lives in one file — doctor and `setup --vector` both come through here. null when the helper
 *  cannot answer (no deps.mjs, or it failed). */
export function probeDepsLocation(helperDir: string): DepsLocation | null {
    const script = resolve(helperDir, 'deps.mjs')
    if (!existsSync(script)) return null
    const run = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 10_000 })
    if (run.status !== 0) return null
    try {
        const parsed = JSON.parse(run.stdout) as Partial<DepsLocation>
        if (parsed.source !== 'sibling' && parsed.source !== 'cache' && parsed.source !== 'none') return null
        return { source: parsed.source, dir: parsed.dir ?? null, cacheDir: parsed.cacheDir ?? null }
    } catch {
        return null
    }
}

function runHelper(
    script: string,
    query: string,
    topK: number,
    timeoutMs: number
): Promise<{ status: VectorRecallStatus; hits: Array<{ name: string; distance: number }> }> {
    return new Promise((resolvePromise) => {
        const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'] })
        let stdout = ''
        let settled = false
        const finish = (status: VectorRecallStatus, hits: Array<{ name: string; distance: number }> = []) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            resolvePromise({ status, hits })
        }
        const timer = setTimeout(() => {
            try { child.kill('SIGKILL') } catch { /* already gone */ }
            finish('timeout')
        }, timeoutMs)
        child.stdout.on('data', (c) => { stdout += c })
        child.stderr.resume()
        child.on('error', () => finish('error'))
        child.on('close', (code) => {
            if (code !== 0) return finish('error')
            try {
                const parsed = JSON.parse(stdout) as { hits?: Array<{ name?: unknown; distance?: unknown }> }
                const hits = (Array.isArray(parsed.hits) ? parsed.hits : [])
                    .filter((h) => typeof h?.name === 'string' && h.name)
                    .map((h) => ({ name: String(h.name), distance: Number(h.distance ?? 0) }))
                finish('ok', hits)
            } catch {
                finish('error')
            }
        })
        child.stdin.end(JSON.stringify({ query, topK }))
    })
}

// Map ranked prefixed names back to authoritative local rows (RFC §5a). Unknown ids, filtered-out
// rows, and unmappable prefixes are silently dropped — the index may lag the source of truth.
// issue-53: a name that resolves to an excluded ref is skipped as if the index did not hold it, and
// only `maxNames` of the others are read, so over-asking the helper never widens the candidate list.
function mapNamesToRows(
    dbPath: string,
    names: string[],
    maxNames: number,
    excludeRefs: ReadonlySet<string>,
    projectFilter?: string,
    scopeFilter?: string,
    afterDate?: Date
): VectorRow[] {
    if (!existsSync(dbPath)) return []
    return withDb(dbPath, { readonly: true }, (db) => {
        const sessionStmt = db.prepare('SELECT id, timestamp, project, scope, summary FROM sessions WHERE id = ?')
        const eventStmt = db.prepare(`
          SELECT e.id, e.session_id, e.timestamp, e.content, s.project, s.scope
          FROM events e JOIN sessions s ON s.id = e.session_id
          WHERE e.id = ? AND e.event_type = ?
        `)
        // A node stands for its newest source that is not excluded; only when all are, for an excluded one.
        const nodeSourceStmt = db.prepare('SELECT session_id FROM memory_node_sources WHERE node_id = ? ORDER BY created_at DESC')
        const nodeSession = (nodeId: string): string | undefined => {
            const sources = (nodeSourceStmt.all(nodeId) as Array<{ session_id: string }>).map((row) => row.session_id)
            return sources.find((id) => !excludeRefs.has(id)) ?? sources[0]
        }

        // skill:<slug> entities carry the bridge's name slug, not an event id — build a slug map
        // over recent SkillLearned events once, only if any skill: name is present. The newest event
        // that is not excluded wins the slug, by the same rule as nodeSession.
        let skillBySlug: Map<string, { id: string; session_id: string; timestamp: string; content: string; project: string; scope: string }> | null = null
        const loadSkillMap = () => {
            if (skillBySlug) return skillBySlug
            skillBySlug = new Map()
            const rows = db.prepare(`
              SELECT e.id, e.session_id, e.timestamp, e.content, s.project, s.scope
              FROM events e JOIN sessions s ON s.id = e.session_id
              WHERE e.event_type = 'SkillLearned'
              ORDER BY e.timestamp DESC LIMIT 500
            `).all() as Array<{ id: string; session_id: string; timestamp: string; content: string; project: string; scope: string }>
            for (const row of rows) {
                const slug = bridgeSkillSlug(parseSkillEvent(row.content).skill_name.trim())
                const held = skillBySlug.get(slug)
                if (slug && (!held || (excludeRefs.has(held.id) && !excludeRefs.has(row.id)))) skillBySlug.set(slug, row)
            }
            return skillBySlug
        }

        const passesFilters = (project: string, scope: string, timestamp: string): boolean => {
            if (projectFilter && project !== projectFilter) return false
            if (scopeFilter && scope !== scopeFilter) return false
            if (afterDate && parseCreatedAt(timestamp) < afterDate.getTime()) return false
            return true
        }

        const rows: VectorRow[] = []
        const seen = new Set<string>()
        const push = (row: VectorRow) => {
            const key = `${row.id}:${row.session_id}`
            if (seen.has(key)) return
            seen.add(key)
            rows.push(row)
        }

        let remaining = maxNames
        for (const name of names) {
            const sep = name.indexOf(':')
            const prefix = name.slice(0, Math.max(0, sep))
            const ref = name.slice(sep + 1)
            const memoryId = prefix === 'mem_node' ? nodeSession(ref) : prefix === 'skill' ? loadSkillMap().get(ref)?.id : ref
            if (memoryId !== undefined && excludeRefs.has(memoryId)) continue
            if (remaining-- <= 0) break
            if (sep <= 0) continue

            if (prefix === 'session') {
                const s = sessionStmt.get(ref) as { id: string; timestamp: string; project: string; scope: string; summary: string | null } | undefined
                if (!s || !passesFilters(s.project, s.scope, s.timestamp)) continue
                const content = s.summary ?? ''
                push({ type: 'session', id: s.id, session_id: s.id, timestamp: s.timestamp, project: s.project, snippet: toSnippet(content), score: 0 })
            } else if (prefix === 'decision') {
                const e = eventStmt.get(ref, 'DecisionMade') as { id: string; session_id: string; timestamp: string; content: string; project: string; scope: string } | undefined
                if (!e || !passesFilters(e.project, e.scope, e.timestamp)) continue
                push({ type: 'decision', id: e.id, session_id: e.session_id, timestamp: e.timestamp, project: e.project, snippet: toSnippet(e.content), score: 0 })
            } else if (prefix === 'skill') {
                const e = loadSkillMap().get(ref)
                if (!e || !passesFilters(e.project, e.scope, e.timestamp)) continue
                push({ type: 'skill', id: e.id, session_id: e.session_id, timestamp: e.timestamp, project: e.project, snippet: toSnippet(e.content), score: 0 })
            } else if (prefix === 'mem_node') {
                if (memoryId === undefined) continue
                const s = sessionStmt.get(memoryId) as { id: string; timestamp: string; project: string; scope: string; summary: string | null } | undefined
                if (!s || !passesFilters(s.project, s.scope, s.timestamp)) continue
                const content = s.summary ?? ''
                push({ type: 'session', id: s.id, session_id: s.id, timestamp: s.timestamp, project: s.project, snippet: toSnippet(content), score: 0, node_id: ref })
            }
            // project: / skill_profile / anything else → not a RecallHit type; drop.
        }
        return rows
    })
}

/**
 * Query the optional semantic index. Returns ranked authoritative rows plus a status for the
 * RFC §6 degradation matrix. Never throws — every failure maps to a status the caller can route.
 * `candidates` is the same ranking before the top-k cut (up to topK × OVERFETCH_FACTOR rows), so
 * a caller that needs a deeper list (issue-34 refill) reuses this helper run instead of a second one.
 * `excludeRefs` (issue-53) never reach either list. The index still holds them, so when there are any the
 * one helper run asks for all HELPER_MAX_ROWS rows (no slower: loading the model dominates). Their names
 * can fill even that, and then still crowd out a memory only the semantic index finds.
 */
export async function recallVector(
    dbPath: string,
    query: string,
    projectFilter?: string,
    scopeFilter?: string,
    topK = 5,
    afterDate?: Date,
    excludeRefs: ReadonlySet<string> = new Set()
): Promise<{ rows: VectorRow[]; candidates: VectorRow[]; status: VectorRecallStatus }> {
    if (!process.env.LIBSQL_URL?.trim()) return { rows: [], candidates: [], status: 'unavailable' }
    const script = resolveHelperScript()
    if (!script || !existsSync(script)) return { rows: [], candidates: [], status: 'unavailable' }
    const timeoutMs = Math.max(100, Number(process.env.MEMORIA_VECTOR_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS)
    try {
        const wanted = Math.max(1, topK) * OVERFETCH_FACTOR
        const asked = excludeRefs.size > 0 ? Math.max(wanted, HELPER_MAX_ROWS) : wanted
        const { status, hits } = await runHelper(script, query, asked, timeoutMs)
        if (status !== 'ok') return { rows: [], candidates: [], status }
        const candidates = mapNamesToRows(dbPath, hits.map((h) => h.name), asked > wanted ? wanted : hits.length, excludeRefs, projectFilter, scopeFilter, afterDate)
        return { rows: candidates.slice(0, Math.max(1, topK)), candidates, status: 'ok' }
    } catch {
        return { rows: [], candidates: [], status: 'error' }
    }
}

/**
 * Reciprocal Rank Fusion (RFC §5b): rank-position based, so lexical relevance×decay scores and
 * vector cosine distances never need to share a scale. Ties keep first-list (lexical) precedence
 * via stable sort + insertion order. The fused value replaces `score` (ordering only — confidence
 * still derives from `relevance`).
 */
export function rrfFuse<T extends { id: string; session_id: string; score?: number }>(
    lists: T[][],
    topK: number,
    k = 60
): T[] {
    const acc = new Map<string, { row: T; score: number }>()
    for (const list of lists) {
        list.forEach((row, rank) => {
            const key = `${row.id}:${row.session_id}`
            const inc = 1 / (k + rank + 1)
            const entry = acc.get(key)
            if (entry) entry.score += inc
            else acc.set(key, { row, score: inc })
        })
    }
    return Array.from(acc.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.max(1, topK))
        .map((e) => ({ ...e.row, score: e.score }))
}
