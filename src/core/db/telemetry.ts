import { existsSync } from '../paths.js'
import { shortHash, normalizeSkillKey, parseCreatedAt, tokenizeQuery, buildCalibration, buildRouteUtility, noteFingerprintOf } from '../utils.js'
import { parseDecisionEvent, parseSkillEvent } from '../extract.js'
import { maskSecrets } from '../git/secret-filter.js'
import { initDatabase } from './schema.js'
import { withDb, runTransaction } from './connection.js'
import type { StatsData, RecallTelemetryData, RecallEffectivenessData, EffectivenessSource, GovernanceReviewData, GovernanceReviewItem, GovernanceReviewOptions } from '../types.js'

// Enough to read what was asked; a pasted document is not a query worth keeping.
const QUERY_TEXT_MAX = 200

function countQueryTokens(query: string): number {
    return tokenizeQuery(query).length
}

export function logRecallTelemetry(
    dbPath: string,
    // topConfidence is nullable (issue-9): a recall whose top hit came from the semantic index has
    // no measurable lexical match quality. Stored as NULL so buildCalibration skips the row rather
    // than bucketing an unmeasurable recall as a low-confidence one.
    // hits (issue-52): what the caller received, in order. `vectorOnly` marks a hit the semantic
    // index alone found — the one with no `relevance`.
    input: {
        routeMode: string; fallbackUsed: boolean; hitCount: number; latencyMs: number; query?: string
        topConfidence?: number | null; storeQueryText?: boolean; hits?: Array<{ id: string; vectorOnly: boolean }>
    }
): string | null {
    if (!existsSync(dbPath)) return null

    return withDb(dbPath, (db) => {
        db.exec(`
          CREATE TABLE IF NOT EXISTS recall_telemetry (
            id TEXT PRIMARY KEY,
            route_mode TEXT,
            fallback_used INTEGER,
            hit_count INTEGER,
            latency_ms INTEGER,
            created_at DATETIME,
            query_hash TEXT,
            token_count INTEGER,
            top_confidence REAL,
            utility_score REAL,
            outcome_kind TEXT,
            observed_at DATETIME,
            query_text TEXT,
            hit_refs TEXT,
            outcome_hits TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_recall_telemetry_created ON recall_telemetry(created_at);
          CREATE INDEX IF NOT EXISTS idx_recall_telemetry_route ON recall_telemetry(route_mode, created_at);
        `)

        const createdAt = new Date().toISOString()
        const id = `rt_${shortHash(`${createdAt}:${input.routeMode}:${input.latencyMs}:${input.hitCount}`, 24)}`
        // Store a privacy-preserving hash of the query (not the raw text) plus token count / top confidence.
        const queryHash = typeof input.query === 'string' && input.query.trim()
            ? shortHash(input.query.trim().toLowerCase(), 16)
            : null
        const tokenCount = typeof input.query === 'string' ? countQueryTokens(input.query) : null
        const topConfidence = typeof input.topConfidence === 'number' && Number.isFinite(input.topConfidence)
            ? Number(input.topConfidence)
            : null
        db.prepare(`
          INSERT OR REPLACE INTO recall_telemetry
          (id, route_mode, fallback_used, hit_count, latency_ms, created_at, query_hash, token_count, top_confidence)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            id,
            input.routeMode,
            input.fallbackUsed ? 1 : 0,
            Math.max(0, Math.floor(input.hitCount)),
            Math.max(0, Math.floor(input.latencyMs)),
            createdAt,
            queryHash,
            tokenCount,
            topConfidence
        )
        // A separate statement so the default path never names a column that a caller skipping
        // initDatabase may not have. Masked before the cap: a cut secret would no longer match.
        if (input.storeQueryText && typeof input.query === 'string' && input.query.trim()) {
            const queryText = maskSecrets(input.query.trim()).text.slice(0, QUERY_TEXT_MAX)
            db.prepare(`UPDATE recall_telemetry SET query_text = ? WHERE id = ?`).run(queryText, id)
        }
        // issue-52: its own statement and its own catch. The row above already carries the
        // recall_id the caller will report against; losing the composition must not lose that.
        if (Array.isArray(input.hits)) {
            try {
                const refs = input.hits.map((h) => ({ id: h.id, vector_only: h.vectorOnly === true }))
                db.prepare(`UPDATE recall_telemetry SET hit_refs = ? WHERE id = ?`).run(JSON.stringify(refs), id)
            } catch { /* composition is measurement only */ }
        }
        return id
    })
}

/**
 * Write back the observed utility of a prior recall (UFL). In-place UPDATE of the
 * recall_telemetry row. A recallId that does not exist (never logged, or pruned) is a no-op —
 * fail-open, so a late/duplicate outcome never errors. Returns whether a row was updated.
 */
export function recordRecallOutcome(
    dbPath: string,
    recallId: string,
    outcome: { signal: string; utilityScore?: number; used?: boolean; hits?: Array<{ id: string; utilityScore: number }> }
): boolean {
    if (!existsSync(dbPath)) return false
    initDatabase(dbPath)
    return withDb(dbPath, (db) => {
        const table = db
            .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'recall_telemetry' LIMIT 1`)
            .get() as { ok: number } | undefined
        if (!table) return false
        const nowIso = new Date().toISOString()
        const score = typeof outcome.utilityScore === 'number' && Number.isFinite(outcome.utilityScore)
            ? Math.min(1, Math.max(0, outcome.utilityScore))
            : (outcome.used === true ? 1 : outcome.used === false ? 0 : null)
        const info = db
            .prepare(`UPDATE recall_telemetry SET utility_score = ?, outcome_kind = ?, observed_at = ? WHERE id = ?`)
            .run(score, outcome.signal, nowIso, recallId)

        // issue-52: which hits this report named, beside the score it overwrote. Rewritten on every
        // report — NULL when it named none — so it always belongs to the current utility_score.
        // Measurement only: a failure here must not fail the feedback.
        const named = Array.isArray(outcome.hits)
            ? outcome.hits
                .filter((h) => h && typeof h.id === 'string' && h.id && typeof h.utilityScore === 'number' && Number.isFinite(h.utilityScore))
                .map((h) => ({ id: h.id, score: Math.min(1, Math.max(0, h.utilityScore)) }))
            : []
        try {
            db.prepare(`UPDATE recall_telemetry SET outcome_hits = ? WHERE id = ?`)
                .run(named.length > 0 ? JSON.stringify(named) : null, recallId)
        } catch { /* outcome_hits is measurement only */ }

        // UFL Phase 3: attribute per-hit utility to individual memories so recall ranking / prune
        // retention can act on it. Additive & fail-open — accrues only when hits are supplied.
        // Phase 3(a): an EXPLICIT host signal is accumulated in its OWN columns, never mixed with the
        // weak reuse proxy (RFC §2.4). `signal === 'explicit'` routes to explicit_*; anything else
        // (reuse, …) routes to the proxy columns.
        if (Array.isArray(outcome.hits) && outcome.hits.length > 0) {
            const upsert = outcome.signal === 'explicit'
                ? db.prepare(`
                    INSERT INTO memory_utility (ref_id, explicit_observations, explicit_sum, last_outcome_at)
                    VALUES (?, 1, ?, ?)
                    ON CONFLICT(ref_id) DO UPDATE SET
                      explicit_observations = explicit_observations + 1,
                      explicit_sum = explicit_sum + excluded.explicit_sum,
                      last_outcome_at = excluded.last_outcome_at
                  `)
                : db.prepare(`
                    INSERT INTO memory_utility (ref_id, observations, utility_sum, last_outcome_at)
                    VALUES (?, 1, ?, ?)
                    ON CONFLICT(ref_id) DO UPDATE SET
                      observations = observations + 1,
                      utility_sum = utility_sum + excluded.utility_sum,
                      last_outcome_at = excluded.last_outcome_at
                  `)
            const rows: Array<{ id: string; utilityScore: number }> = outcome.hits
            runTransaction(db, () => {
                for (const hit of rows) {
                    if (!hit || typeof hit.id !== 'string' || !hit.id) continue
                    if (typeof hit.utilityScore !== 'number' || !Number.isFinite(hit.utilityScore)) continue
                    upsert.run(hit.id, Math.min(1, Math.max(0, hit.utilityScore)), nowIso)
                }
            })
        }

        return info.changes > 0
    })
}

/** Tree-index coverage alone, read-only, for `doctor` (issue-31). Same counts as `queryStats`'s
 *  `memoryIndex`. A session with no node never reaches the bridge payload, so the vector repair
 *  cannot close its gap until `index build` runs; doctor has to say so instead of handing out an
 *  ingest that succeeds and leaves `missing` where it was. */
export function readMemoryIndexCoverage(dbPath: string): StatsData['memoryIndex'] {
    return withDb(dbPath, { readonly: true }, (db) => {
        const sessions = Number((db.prepare('SELECT COUNT(*) AS c FROM sessions').get() as { c: number }).c)
        const indexed = Number((db
            .prepare('SELECT COUNT(DISTINCT session_id) AS c FROM memory_node_sources')
            .get() as { c: number }).c)
        return { sessions, indexed, missing: Math.max(0, sessions - indexed) }
    })
}

export function queryStats(dbPath: string): StatsData {
    return withDb(dbPath, (db) => {
        const sessions = Number((db.prepare('SELECT COUNT(*) AS c FROM sessions').get() as { c: number }).c)
        const events = Number((db.prepare('SELECT COUNT(*) AS c FROM events').get() as { c: number }).c)
        const skills = Number((db.prepare('SELECT COUNT(*) AS c FROM skills').get() as { c: number }).c)

        // Tree-index coverage (docs/issues/issue-7). Sessions written before the promotion path
        // started indexing have no memory_node, and the gap is invisible everywhere else: `tree`
        // recall just misses them and the MCP bridge payload silently narrows its scope. Reported
        // here rather than in `verify` on purpose — a lagging index is not a broken database, and
        // verify has no 'warn' status, so a check there would drag /v1/health down to unhealthy.
        const indexedSessions = Number((db
            .prepare('SELECT COUNT(DISTINCT session_id) AS c FROM memory_node_sources')
            .get() as { c: number }).c)
        const memoryIndex = {
            sessions,
            indexed: indexedSessions,
            missing: Math.max(0, sessions - indexedSessions)
        }

        const lastSession = db
            .prepare('SELECT id, timestamp, project FROM sessions ORDER BY timestamp DESC LIMIT 1')
            .get() as { id: string; timestamp: string; project: string } | undefined

        const topSkills = db
            .prepare('SELECT name, use_count, success_rate FROM skills ORDER BY use_count DESC, name ASC LIMIT 5')
            .all() as { name: string; use_count: number; success_rate: number }[]

        const window = 'P7D'
        const sinceIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
        const recallTelemetryTable = db
            .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'recall_telemetry' LIMIT 1`)
            .get() as { ok: number } | undefined
        const telemetryRows = recallTelemetryTable
            ? db
                .prepare(`
                  SELECT route_mode, fallback_used, hit_count, latency_ms, top_confidence, utility_score
                  FROM recall_telemetry
                  WHERE created_at >= ?
                `)
                .all(sinceIso) as Array<{ route_mode: string; fallback_used: number; hit_count: number; latency_ms: number; top_confidence: number | null; utility_score: number | null }>
            : []

        const routeCounts = {
            skipped: 0,
            keyword: 0,
            tree: 0,
            hybrid_tree: 0,
            hybrid_fallback: 0,
            vector: 0,
            hybrid_vector: 0,
            vector_unavailable: 0,
            vector_timeout: 0
        }
        let fallbackCount = 0
        let hitCountSum = 0
        const latencies: number[] = []
        // Zero-hit rate and avg confidence are computed over non-skipped queries only: a skipped
        // query intentionally returns no hits (adaptive gate), so it is not a recall miss.
        let nonSkippedCount = 0
        let zeroHitCount = 0
        let confidenceSum = 0
        let confidenceCount = 0

        for (const row of telemetryRows) {
            const mode = row.route_mode
            if (mode in routeCounts) {
                routeCounts[mode as keyof typeof routeCounts] += 1
            }
            if (row.fallback_used === 1) fallbackCount += 1
            hitCountSum += Number(row.hit_count ?? 0)
            latencies.push(Number(row.latency_ms ?? 0))
            if (mode !== 'skipped') {
                nonSkippedCount += 1
                if (Number(row.hit_count ?? 0) === 0) zeroHitCount += 1
                if (row.top_confidence != null) {
                    confidenceSum += Number(row.top_confidence)
                    confidenceCount += 1
                }
            }
        }

        latencies.sort((a, b) => a - b)
        const totalQueries = telemetryRows.length
        const avgLatencyMs = totalQueries > 0
            ? Number((latencies.reduce((sum, x) => sum + x, 0) / totalQueries).toFixed(2))
            : 0
        const p95LatencyMs = totalQueries > 0
            ? latencies[Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * 0.95))]
            : 0
        const fallbackRate = totalQueries > 0 ? Number((fallbackCount / totalQueries).toFixed(4)) : 0
        const avgHitCount = totalQueries > 0 ? Number((hitCountSum / totalQueries).toFixed(2)) : 0
        const zeroHitRate = nonSkippedCount > 0 ? Number((zeroHitCount / nonSkippedCount).toFixed(4)) : 0
        const avgConfidence = confidenceCount > 0 ? Number((confidenceSum / confidenceCount).toFixed(4)) : 0

        // UFL Phase 2: confidence×utility calibration over rows that carry an observed utility_score.
        // Additive & presentational — omitted entirely when no row is scored, so existing output is unchanged.
        const calibration = buildCalibration(
            telemetryRows.map((row) => ({ confidence: row.top_confidence, utility: row.utility_score }))
        )

        // Utility grouped by route (RFC-semantic-recall §14): the readout that answers "does the
        // semantic route beat the lexical one?". Same additive discipline as calibration — absent
        // until outcomes exist, so stats output is unchanged on a database with no feedback.
        const routeUtility = buildRouteUtility(
            telemetryRows.map((row) => ({ route: row.route_mode, confidence: row.top_confidence, utility: row.utility_score }))
        )

        const recallRouting = {
            window,
            totalQueries,
            routeCounts,
            fallbackRate,
            avgLatencyMs,
            p95LatencyMs,
            avgHitCount,
            zeroHitRate,
            avgConfidence,
            ...(calibration.scoredQueries > 0 ? { calibration } : {}),
            ...(routeUtility.scoredQueries > 0 ? { routeUtility } : {})
        }

        return { sessions, events, skills, memoryIndex, lastSession, topSkills, recallRouting }
    })
}

export function queryRecallTelemetry(
    dbPath: string,
    options?: { window?: string; limit?: number; zeroUtility?: boolean }
): RecallTelemetryData {
    return withDb(dbPath, (db) => {
        const window = options?.window && /^P\d+D$/.test(options.window) ? options.window : 'P7D'
        const limitRaw = options?.limit ?? 100
        const limit = Math.min(500, Math.max(1, Math.floor(limitRaw)))
        const days = Number(/^P(\d+)D$/.exec(window)?.[1] ?? '7')
        const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

        const tableExists = db
            .prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'recall_telemetry' LIMIT 1`)
            .get() as { ok: number } | undefined

        if (!tableExists) {
            return { window, total: 0, rows: [] }
        }

        // Recalls that helped nobody: reported useless, or found nothing at all. A skipped query
        // returned nothing on purpose (adaptive gate), so it is not a miss.
        const zeroUtilityClause = options?.zeroUtility
            ? `AND (utility_score = 0 OR (hit_count = 0 AND route_mode <> 'skipped'))`
            : ''

        const rows = db
            .prepare(`
              SELECT id, route_mode, fallback_used, hit_count, latency_ms, created_at, query_hash, query_text, token_count, top_confidence,
                     utility_score, outcome_kind, observed_at
              FROM recall_telemetry
              WHERE created_at >= ? ${zeroUtilityClause}
              ORDER BY created_at DESC
              LIMIT ?
            `)
            .all(sinceIso, limit) as Array<{
            id: string
            route_mode: string
            fallback_used: number
            hit_count: number
            latency_ms: number
            created_at: string
            query_hash: string | null
            query_text: string | null
            token_count: number | null
            top_confidence: number | null
            utility_score: number | null
            outcome_kind: string | null
            observed_at: string | null
        }>

        // UFL Phase 2: calibration over the returned window. Additive; omitted when nothing is scored.
        // A filtered list holds only failures, so any aggregate over it would read as a real curve.
        const scored = options?.zeroUtility ? [] : rows
        const calibration = buildCalibration(
            scored.map((r) => ({ confidence: r.top_confidence, utility: r.utility_score }))
        )
        const routeUtility = buildRouteUtility(
            scored.map((r) => ({ route: r.route_mode, confidence: r.top_confidence, utility: r.utility_score }))
        )

        return {
            window,
            total: rows.length,
            ...(calibration.scoredQueries > 0 ? { calibration } : {}),
            ...(routeUtility.scoredQueries > 0 ? { routeUtility } : {}),
            rows: rows.map((r) => ({
                id: r.id,
                route_mode: r.route_mode,
                fallback_used: r.fallback_used === 1,
                hit_count: Number(r.hit_count ?? 0),
                latency_ms: Number(r.latency_ms ?? 0),
                created_at: r.created_at,
                query_hash: r.query_hash ?? undefined,
                query_text: r.query_text ?? undefined,
                token_count: r.token_count == null ? undefined : Number(r.token_count),
                top_confidence: r.top_confidence == null ? undefined : Number(r.top_confidence),
                utility_score: r.utility_score == null ? undefined : Number(r.utility_score),
                outcome_kind: r.outcome_kind ?? undefined,
                observed_at: r.observed_at ?? undefined
            }))
        }
    })
}

// issue-52: a named hit at or above this score counts as useful (approved 2026-12-16).
const USEFUL_SCORE = 0.5
const EFFECTIVENESS_SOURCES: EffectivenessSource[] =
    ['note', 'git:merge', 'git:release', 'git:commit_range', 'git:branch', 'git:unknown', 'other']

/** One memory per key: a note's session and event share one, everything else is its own id. */
function memoryKey(id: string): string {
    const fp = noteFingerprintOf(id)
    return fp === null ? id : `note:${fp}`
}

/** The summary a git-promoted id hangs off: `gitsum-<summary>` or `gitdec-<summary>-<n>`. */
function gitSummaryIdOf(id: string): string | null {
    if (id.startsWith('gitsum-')) return id.slice('gitsum-'.length)
    const dec = /^gitdec-(.+)-\d+$/.exec(id)
    return dec ? dec[1] : null
}

function parseJsonArray<T>(text: string | null): T[] | null {
    if (text === null) return null
    try {
        const value: unknown = JSON.parse(text)
        return Array.isArray(value) ? value as T[] : null
    } catch {
        return null
    }
}

const rate = (num: number, den: number): number | null => den > 0 ? Number((num / den).toFixed(4)) : null

/**
 * `stats --effectiveness` (issue-52). Reads the composition `recall()` and `feedback` now store
 * (hit_refs / outcome_hits) to say which recalled memories helped: how many useful hits only the
 * semantic index found, and how each source fares. Utility figures count explicit reports only —
 * the adapter's reuse proxy writes outcome_hits too, and mixing the two is what UFL keeps apart.
 * Sources are classified here, at report time, so recall never pays for a lookup.
 */
export function queryRecallEffectiveness(dbPath: string, options?: { window?: string }): RecallEffectivenessData {
    return withDb(dbPath, { readonly: true }, (db) => {
        const window = options?.window && /^P\d+D$/.test(options.window) ? options.window : 'P30D'
        const days = Number(/^P(\d+)D$/.exec(window)?.[1] ?? '30')
        const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

        const summaryTypes = new Map<string, string>()
        for (const row of db.prepare('SELECT id, summary_type FROM git_summaries').all() as Array<{ id: string; summary_type: string }>) {
            summaryTypes.set(row.id, row.summary_type)
        }
        const sourceOf = (id: string): EffectivenessSource => {
            if (noteFingerprintOf(id) !== null) return 'note'
            const summaryId = gitSummaryIdOf(id)
            if (summaryId === null) return 'other'
            const type = summaryTypes.get(summaryId)
            const source = `git:${type}` as EffectivenessSource
            return type !== undefined && EFFECTIVENESS_SOURCES.includes(source) && source !== 'git:unknown' ? source : 'git:unknown'
        }
        const tally = () => new Map<EffectivenessSource, number>(EFFECTIVENESS_SOURCES.map((s) => [s, 0]))
        const bump = (m: Map<EffectivenessSource, number>, s: EffectivenessSource): void => { m.set(s, (m.get(s) ?? 0) + 1) }

        const rows = db.prepare(`
            SELECT utility_score, outcome_kind, hit_refs, outcome_hits
            FROM recall_telemetry
            WHERE created_at >= ? AND route_mode <> 'skipped'
        `).all(sinceIso) as Array<{ utility_score: number | null; outcome_kind: string | null; hit_refs: string | null; outcome_hits: string | null }>

        const sample = { recalls: rows.length, with_hit_refs: 0, legacy: 0, explicit_scored: 0, with_outcome_hits: 0, named_not_returned: 0 }
        let usefulHits = 0
        let vectorOnly = 0
        const returned = tally()
        const returnedScored = tally()
        const useful = tally()
        const zeroReturned = tally()
        let zeroRecalls = 0

        for (const row of rows) {
            const refs = parseJsonArray<{ id?: unknown; vector_only?: unknown }>(row.hit_refs)
            if (refs === null) {
                sample.legacy += 1
                continue
            }
            sample.with_hit_refs += 1
            // A recall returns a note pair once (issue-34); keyed anyway so a pair can never count twice.
            const byKey = new Map<string, { source: EffectivenessSource; vectorOnly: boolean }>()
            for (const ref of refs) {
                if (typeof ref?.id !== 'string' || !ref.id) continue
                const key = memoryKey(ref.id)
                if (!byKey.has(key)) byKey.set(key, { source: sourceOf(ref.id), vectorOnly: ref.vector_only === true })
            }
            for (const hit of byKey.values()) bump(returned, hit.source)

            const scored = row.outcome_kind === 'explicit' && row.utility_score !== null
            if (!scored) continue
            sample.explicit_scored += 1
            for (const hit of byKey.values()) bump(returnedScored, hit.source)
            if (Number(row.utility_score) === 0) {
                zeroRecalls += 1
                for (const hit of byKey.values()) bump(zeroReturned, hit.source)
            }

            const named = parseJsonArray<{ id?: unknown; score?: unknown }>(row.outcome_hits)
            if (named === null) continue
            sample.with_outcome_hits += 1
            const counted = new Set<string>()
            for (const n of named) {
                if (typeof n?.id !== 'string' || !n.id || typeof n.score !== 'number') continue
                const key = memoryKey(n.id)
                if (counted.has(key)) continue
                counted.add(key)
                const hit = byKey.get(key)
                if (!hit) {
                    sample.named_not_returned += 1
                    continue
                }
                if (n.score < USEFUL_SCORE) continue
                usefulHits += 1
                if (hit.vectorOnly) vectorOnly += 1
                bump(useful, hit.source)
            }
        }

        // All time: every memory recall can return (recall_fts), and the explicit utility each has
        // accrued — summed over a note's pair, since that is one memory.
        const memories = new Map<string, EffectivenessSource>()
        for (const row of db.prepare('SELECT DISTINCT ref_id FROM recall_fts').all() as Array<{ ref_id: string }>) {
            const key = memoryKey(row.ref_id)
            if (!memories.has(key)) memories.set(key, sourceOf(row.ref_id))
        }
        const explicit = new Map<string, { n: number; sum: number }>()
        for (const row of db.prepare('SELECT ref_id, explicit_observations, explicit_sum FROM memory_utility WHERE explicit_observations > 0')
            .all() as Array<{ ref_id: string; explicit_observations: number; explicit_sum: number }>) {
            const key = memoryKey(row.ref_id)
            if (!memories.has(key)) continue
            const acc = explicit.get(key) ?? { n: 0, sum: 0 }
            acc.n += Number(row.explicit_observations)
            acc.sum += Number(row.explicit_sum)
            explicit.set(key, acc)
        }
        const memoryCount = tally()
        const usefulMemories = tally()
        for (const [key, source] of memories) {
            bump(memoryCount, source)
            const acc = explicit.get(key)
            if (acc && acc.sum / acc.n >= USEFUL_SCORE) bump(usefulMemories, source)
        }

        // git:unknown is listed only where something landed in it; every other source always is.
        const listed = (...maps: Array<Map<EffectivenessSource, number>>) =>
            EFFECTIVENESS_SOURCES.filter((s) => s !== 'git:unknown' || maps.some((m) => (m.get(s) ?? 0) > 0))

        return {
            window,
            useful_threshold: USEFUL_SCORE,
            sample,
            semantic: { useful_hits: usefulHits, vector_only: vectorOnly, vector_only_rate: rate(vectorOnly, usefulHits) },
            sources: listed(returned, returnedScored, useful).map((source) => ({
                source,
                returned: returned.get(source) ?? 0,
                returned_scored: returnedScored.get(source) ?? 0,
                useful: useful.get(source) ?? 0,
                useful_rate: rate(useful.get(source) ?? 0, returnedScored.get(source) ?? 0)
            })),
            zero_utility: {
                recalls: zeroRecalls,
                sources: listed(zeroReturned).map((source) => ({ source, returned: zeroReturned.get(source) ?? 0 }))
            },
            coverage: listed(memoryCount, usefulMemories).map((source) => ({
                source,
                memories: memoryCount.get(source) ?? 0,
                useful: usefulMemories.get(source) ?? 0,
                useful_rate: rate(usefulMemories.get(source) ?? 0, memoryCount.get(source) ?? 0)
            }))
        }
    })
}

export function queryGovernanceReview(
    dbPath: string,
    options: GovernanceReviewOptions = {}
): GovernanceReviewData {
    initDatabase(dbPath)
    return withDb(dbPath, (db) => {
        const projectFilter = options.project?.trim()
        const scopeFilter = options.scope?.trim()
        const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 20)))

        const decisionRows = db.prepare(`
          SELECT e.id, e.session_id, e.timestamp, e.content, s.project, s.scope
          FROM events e JOIN sessions s ON s.id = e.session_id
          WHERE e.event_type = 'DecisionMade'
            ${projectFilter ? 'AND s.project = ?' : ''}
            ${scopeFilter ? 'AND s.scope = ?' : ''}
          ORDER BY e.timestamp DESC
        `).all(...[...(projectFilter ? [projectFilter] : []), ...(scopeFilter ? [scopeFilter] : [])]) as Array<{
            id: string
            session_id: string
            timestamp: string
            content: string
            project: string
            scope: string
        }>

        const skillRows = db.prepare(`
          SELECT e.id, e.session_id, e.timestamp, e.content, s.project, s.scope
          FROM events e JOIN sessions s ON s.id = e.session_id
          WHERE e.event_type = 'SkillLearned'
            ${projectFilter ? 'AND s.project = ?' : ''}
            ${scopeFilter ? 'AND s.scope = ?' : ''}
          ORDER BY e.timestamp DESC
        `).all(...[...(projectFilter ? [projectFilter] : []), ...(scopeFilter ? [scopeFilter] : [])]) as Array<{
            id: string
            session_id: string
            timestamp: string
            content: string
            project: string
            scope: string
        }>

        type CandidateAccum = {
            kind: 'decision' | 'skill'
            title: string
            normalized_title: string
            latest_session_id: string
            latest_timestamp: string
            sessionIds: Set<string>
            highImpact: boolean
        }

        const byKey = new Map<string, CandidateAccum>()

        for (const row of decisionRows) {
            const fields = parseDecisionEvent(row.content)
            const title = fields.decision.trim()
            if (!title) continue
            const normalized = normalizeSkillKey(title)
            const key = `decision:${normalized}`
            const impact = fields.impact_level.toLowerCase() === 'high'
            const existing = byKey.get(key)
            if (!existing) {
                byKey.set(key, {
                    kind: 'decision',
                    title,
                    normalized_title: normalized,
                    latest_session_id: row.session_id,
                    latest_timestamp: row.timestamp,
                    sessionIds: new Set([row.session_id]),
                    highImpact: impact
                })
                continue
            }
            existing.sessionIds.add(row.session_id)
            existing.highImpact = existing.highImpact || impact
            if (parseCreatedAt(row.timestamp) > parseCreatedAt(existing.latest_timestamp)) {
                existing.latest_timestamp = row.timestamp
                existing.latest_session_id = row.session_id
                existing.title = title
            }
        }

        for (const row of skillRows) {
            const fields = parseSkillEvent(row.content)
            const title = fields.skill_name.trim()
            if (!title) continue
            const normalized = normalizeSkillKey(title)
            const key = `skill:${normalized}`
            const existing = byKey.get(key)
            if (!existing) {
                byKey.set(key, {
                    kind: 'skill',
                    title,
                    normalized_title: normalized,
                    latest_session_id: row.session_id,
                    latest_timestamp: row.timestamp,
                    sessionIds: new Set([row.session_id]),
                    highImpact: false
                })
                continue
            }
            existing.sessionIds.add(row.session_id)
            if (parseCreatedAt(row.timestamp) > parseCreatedAt(existing.latest_timestamp)) {
                existing.latest_timestamp = row.timestamp
                existing.latest_session_id = row.session_id
                existing.title = title
            }
        }

        const items: GovernanceReviewItem[] = Array.from(byKey.values())
            .map((entry) => {
                const sourceCount = entry.sessionIds.size
                const repeated = sourceCount >= 2
                const rationale: GovernanceReviewItem['rationale'] | null = repeated
                    ? 'repeated'
                    : entry.kind === 'decision' && entry.highImpact
                        ? 'high-impact'
                        : null
                if (!rationale) return null
                const score = sourceCount * 10 + (entry.highImpact ? 5 : 0)
                return {
                    id: `${entry.kind}:${entry.normalized_title}`,
                    kind: entry.kind,
                    title: entry.title,
                    normalized_title: entry.normalized_title,
                    source_count: sourceCount,
                    latest_session_id: entry.latest_session_id,
                    latest_timestamp: entry.latest_timestamp,
                    rationale,
                    score
                }
            })
            .filter((item): item is GovernanceReviewItem => item !== null)
            .sort((a, b) => {
                if (b.score !== a.score) return b.score - a.score
                return parseCreatedAt(b.latest_timestamp) - parseCreatedAt(a.latest_timestamp)
            })
            .slice(0, limit)

        return {
            total: items.length,
            items
        }
    })
}
