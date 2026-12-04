// Memory promotion (spec §7.6/§9.10/§9.11, docs/issues/issue-1 Phase 5).
//
// Promoted memories are ORDINARY rows in the existing recall corpus: one synthetic session per
// promoted summary (summary text → recall_fts via the session trigger) plus one DecisionMade
// event per decision (→ decision hits, export, governance — the whole existing machinery).
// memory_sources carries the provenance back to the git summary; memory_checkpoints marks the
// milestone. Deterministic ids + INSERT OR IGNORE make the whole promotion idempotent.

import { createHash } from 'node:crypto'
import type { DbConnection } from './connection.js'
import { withDb, runTransaction } from './connection.js'
import { clearSupersededBy, loadAttributes, markSupersededBy } from './memory-attributes.js'
import type { GitSummaryRecord, GitSummaryType, RecallHitSource } from '../types.js'

type GitSummaryDecision = GitSummaryRecord['decisions'][number]

function nowIso(): string {
    return new Date().toISOString()
}

const SOURCE_TYPE_BY_SUMMARY: Record<GitSummaryType, string> = {
    commit_range: 'git_commit_range',
    branch: 'git_branch_summary',
    merge: 'git_merge_summary',
    release: 'git_release_summary'
}

const CHECKPOINT_TYPE_BY_SUMMARY: Record<GitSummaryType, string> = {
    commit_range: 'commit_range_completed',
    branch: 'branch_progress',
    merge: 'branch_merged',
    release: 'release_created'
}

/** §7.6 eligibility: merge/release milestones, threshold importance, or substantive content.
 *
 *  A *pending* summary is a deterministic skeleton — commit subjects only, empty
 *  decisions/limitations/risks, confidence 0.4 — so nothing unenriched is worth adding to the recall
 *  corpus, whatever its type or importance (issue-2 Phase 2 + R1). Two paths previously slipped
 *  through: milestones passed unconditionally, and any skeleton scoring above the importance
 *  threshold passed on that alone. Explicit `repo summarize --promote` is unaffected: it
 *  force-promotes through `promoteEligible(force)` without consulting this gate. */
export function isPromotable(summary: GitSummaryRecord, threshold: number): boolean {
    if (summary.status !== 'enriched') return false // pending skeleton or dismissed (issue-21)
    if (summary.summary_type === 'merge' || summary.summary_type === 'release') return true
    if (summary.importance >= threshold) return true
    return summary.decisions.length > 0 || summary.known_limitations.length > 0 || summary.risks.length > 0
}

export function promotionExists(dbPath: string, summaryId: string): boolean {
    return withDb(dbPath, (db) =>
        Boolean(db.prepare('SELECT id FROM memory_sources WHERE source_id = ? LIMIT 1').get(summaryId)))
}

function buildMemoryText(summary: GitSummaryRecord): string {
    const parts = [`${summary.title}。${summary.summary}`]
    if (summary.key_changes.length > 0) parts.push(`關鍵變更: ${summary.key_changes.join('；')}`)
    if (summary.known_limitations.length > 0) parts.push(`已知限制: ${summary.known_limitations.join('；')}`)
    if (summary.risks.length > 0) parts.push(`風險: ${summary.risks.join('；')}`)
    return parts.join(' ')
}

/** The DecisionMade content a promoted decision carries — shared by promotion and its update
 *  (issue-42), so a decision added on re-submit is indistinguishable from one promoted first time. */
function decisionEventContent(decision: GitSummaryDecision): string {
    return JSON.stringify({ decision: decision.decision, rationale: decision.reason ?? '', impact_level: 'high' })
}

function memorySourceId(memoryId: string, sourceType: string, summaryId: string): string {
    return `ms_${createHash('sha256').update(`${memoryId}|${sourceType}|${summaryId}`).digest('hex').slice(0, 16)}`
}

export type PromotionOutcome = {
    promoted: boolean
    memoryIds: string[]
}

export function promoteSummary(dbPath: string, summary: GitSummaryRecord, repositoryName: string): PromotionOutcome {
    if (!summary.range) throw new Error(`summary ${summary.id} has no range; cannot promote`)
    const range = summary.range
    return withDb(dbPath, (db) => runTransaction(db, () => {
        const now = nowIso()
        const sessionId = `gitsum-${summary.id}`
        const memoryIds: string[] = []

        const sessionInsert = db.prepare(`
          INSERT OR IGNORE INTO sessions (id, timestamp, project, scope, event_count, summary)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(sessionId, now, repositoryName, `project:${repositoryName}`, summary.decisions.length, buildMemoryText(summary))
        if (sessionInsert.changes === 0) {
            return { promoted: false, memoryIds: [] } // already promoted — §18 idempotency
        }
        memoryIds.push(sessionId)

        const eventInsert = db.prepare(`
          INSERT OR IGNORE INTO events (id, session_id, timestamp, event_type, content, metadata)
          VALUES (?, ?, ?, 'DecisionMade', ?, ?)
        `)
        summary.decisions.forEach((decision, index) => {
            const eventId = `gitdec-${summary.id}-${index}`
            eventInsert.run(eventId, sessionId, now, decisionEventContent(decision),
                JSON.stringify({ source: 'git_summary', summary_id: summary.id }))
            memoryIds.push(eventId)
        })

        const sourceType = SOURCE_TYPE_BY_SUMMARY[summary.summary_type]
        const sourceInsert = db.prepare(`
          INSERT OR IGNORE INTO memory_sources
            (id, memory_id, source_type, source_id, repository_id, base_sha, head_sha, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `)
        for (const memoryId of memoryIds) {
            sourceInsert.run(memorySourceId(memoryId, sourceType, summary.id), memoryId, sourceType, summary.id, summary.repository_id,
                range.base_sha ?? null, range.head_sha, now)
        }

        const checkpointType = CHECKPOINT_TYPE_BY_SUMMARY[summary.summary_type]
        const checkpointId = `cp_${createHash('sha256')
            .update(`${summary.repository_id}|${checkpointType}|${range.base_sha ?? ''}|${range.head_sha}`)
            .digest('hex').slice(0, 16)}`
        db.prepare(`
          INSERT OR IGNORE INTO memory_checkpoints
            (id, repository_id, checkpoint_type, summary_id, base_sha, head_sha, source_ref, target_ref, tag_name, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(checkpointId, summary.repository_id, checkpointType, summary.id,
            range.base_sha ?? null, range.head_sha, range.source_ref ?? null,
            range.target_ref ?? null, range.tag_name ?? null, now)

        return { promoted: true, memoryIds }
    }))
}

export type PromotionUpdate = {
    updated: boolean
    sessionId: string
}

type StoredDecision = { id: string; seq: number; decision: string; rationale: string; content: Record<string, unknown> }

function parseContent(raw: string): Record<string, unknown> {
    try {
        const value: unknown = JSON.parse(raw)
        return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    } catch {
        return {}
    }
}

/** Bring an already-promoted summary's recall memories in line with its current content (issue-42).
 *
 *  The session text is rewritten from the summary. Decisions are matched by their text, never by
 *  position: `gitdec-<summary>-<n>` ids are positional, and utility and markers hang off them, so a
 *  dropped decision in the middle must not shift its neighbour's history onto different content.
 *    - same text → keeps its id, utility and markers; a changed reason is written in place, and a
 *      supersession this function recorded earlier is lifted (the decision came back);
 *    - new text → a new event under the next sequence number never used for this summary;
 *    - no longer listed → superseded by the summary's session: out of recall and brief, row kept.
 *  The FTS triggers follow the UPDATEs; the caller re-indexes the tree. One transaction, so a
 *  failure leaves the previous memories whole. */
export function updatePromotedSummary(dbPath: string, summary: GitSummaryRecord): PromotionUpdate {
    if (!summary.range) throw new Error(`summary ${summary.id} has no range; cannot update its promotion`)
    const range = summary.range
    const sessionId = `gitsum-${summary.id}`
    const prefix = `gitdec-${summary.id}-`
    // IMMEDIATE: this reads before it writes, and a deferred transaction that has to upgrade its lock
    // while another process writes gets SQLITE_BUSY at once instead of waiting out busy_timeout.
    return withDb(dbPath, (db) => runTransaction(db, (): PromotionUpdate => {
        const session = db.prepare('SELECT summary, event_count FROM sessions WHERE id = ?')
            .get(sessionId) as { summary: string | null; event_count: number } | undefined
        // Provenance without its session (a memory removed by hand): nothing to update, and
        // re-creating it here would undo that removal.
        if (!session) return { updated: false, sessionId }
        const now = nowIso()
        let updated = false

        const text = buildMemoryText(summary)
        if (session.summary !== text || session.event_count !== summary.decisions.length) {
            db.prepare('UPDATE sessions SET summary = ?, event_count = ? WHERE id = ?')
                .run(text, summary.decisions.length, sessionId)
            updated = true
        }

        const stored = (db.prepare(`SELECT id, content FROM events WHERE session_id = ? AND event_type = 'DecisionMade'`)
            .all(sessionId) as Array<{ id: string; content: string | null }>)
            .filter((row) => row.id.startsWith(prefix) && /^\d+$/.test(row.id.slice(prefix.length)))
            .map((row): StoredDecision => {
                const content = parseContent(row.content ?? '')
                return {
                    id: row.id,
                    seq: Number(row.id.slice(prefix.length)),
                    decision: String(content.decision ?? ''),
                    rationale: String(content.rationale ?? ''),
                    content
                }
            })
            .sort((a, b) => a.seq - b.seq)
        const attributes = loadAttributes(db, stored.map((decision) => decision.id))
        const matched = new Set<string>()
        let nextSeq = stored.reduce((max, decision) => Math.max(max, decision.seq + 1), 0)
        const sourceType = SOURCE_TYPE_BY_SUMMARY[summary.summary_type]

        for (const decision of summary.decisions) {
            const existing = stored.find((candidate) =>
                !matched.has(candidate.id) && candidate.decision.trim() === decision.decision.trim())
            if (existing) {
                matched.add(existing.id)
                const rationale = decision.reason ?? ''
                if (existing.rationale !== rationale) {
                    db.prepare('UPDATE events SET content = ? WHERE id = ?')
                        .run(JSON.stringify({ ...existing.content, rationale }), existing.id)
                    updated = true
                }
                if (attributes.get(existing.id)?.superseded_by === sessionId) {
                    updated = clearSupersededBy(db, existing.id, sessionId) || updated
                }
                continue
            }
            const eventId = `${prefix}${nextSeq}`
            nextSeq += 1
            insertDecision(db, summary, sessionId, eventId, decision, sourceType, range, now)
            updated = true
        }

        for (const decision of stored) {
            if (matched.has(decision.id)) continue
            updated = markSupersededBy(db, decision.id, sessionId) || updated
        }
        return { updated, sessionId }
    }, 'immediate'))
}

function insertDecision(
    db: DbConnection,
    summary: GitSummaryRecord,
    sessionId: string,
    eventId: string,
    decision: GitSummaryDecision,
    sourceType: string,
    range: NonNullable<GitSummaryRecord['range']>,
    now: string
): void {
    db.prepare(`
      INSERT INTO events (id, session_id, timestamp, event_type, content, metadata)
      VALUES (?, ?, ?, 'DecisionMade', ?, ?)
    `).run(eventId, sessionId, now, decisionEventContent(decision),
        JSON.stringify({ source: 'git_summary', summary_id: summary.id }))
    db.prepare(`
      INSERT OR IGNORE INTO memory_sources
        (id, memory_id, source_type, source_id, repository_id, base_sha, head_sha, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(memorySourceId(eventId, sourceType, summary.id), eventId, sourceType, summary.id,
        summary.repository_id, range.base_sha ?? null, range.head_sha, now)
}

/** Recall enrichment (§21): map hit ids (session/event) back to their git provenance. */
export function lookupGitSources(dbPath: string, memoryIds: string[]): Map<string, RecallHitSource> {
    const map = new Map<string, RecallHitSource>()
    if (memoryIds.length === 0) return map
    return withDb(dbPath, (db) => {
        const placeholders = memoryIds.map(() => '?').join(', ')
        const rows = db.prepare(`
          SELECT ms.memory_id, ms.source_type, ms.source_id, ms.base_sha, ms.head_sha,
                 r.source_ref, r.tag_name, repo.name AS repository_name
          FROM memory_sources ms
          JOIN git_summaries s ON s.id = ms.source_id
          JOIN git_summary_ranges r ON r.id = s.summary_range_id
          JOIN repositories repo ON repo.id = ms.repository_id
          WHERE ms.memory_id IN (${placeholders})
        `).all(...memoryIds) as Array<{
            memory_id: string; source_type: string; source_id: string; base_sha: string | null
            head_sha: string; source_ref: string | null; tag_name: string | null; repository_name: string
        }>
        for (const row of rows) {
            map.set(row.memory_id, {
                type: row.source_type,
                repository: row.repository_name,
                branch: row.source_ref ?? undefined,
                tag: row.tag_name ?? undefined,
                base_sha: row.base_sha ?? undefined,
                head_sha: row.head_sha,
                summary_id: row.source_id
            })
        }
        return map
    })
}
