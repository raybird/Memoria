// Existing memories a new note may have made out of date (docs/issues/issue-54).
//
// Lexical on purpose. The semantic index is filled by a separate step, so it often does not hold the
// memory being replaced yet: replaying 75 real replacements with only the vectors that existed at the
// time ranked the replaced memory in the top 3 for 52 of them, comparing words did for all 75, with no
// optional dependency and in about 0.05 s for the largest project.

import type { DbConnection } from './connection.js'
import { withDb } from './connection.js'
import { parseDecisionEvent, parseSkillEvent } from '../extract.js'
import { tokenizeQuery } from '../utils.js'
import { memoryKeyOf } from './memory-attributes.js'

/** Chosen on that replay (docs/issues/issue-54/README.md): 72 of 75 replacements are listed, and 27% of
 *  the notes that replaced nothing list something too. 0.15 would trade that for 68 and 16%. */
export const SIMILAR_MIN_SCORE = 0.12
export const SIMILAR_LIMIT = 3

export type SimilarCandidate = { id: string; timestamp: string; text: string }
export type SimilarMemory = SimilarCandidate & { score: number }

/** Rank `candidates` by the words they share with `text`: cosine similarity of the two word sets, each
 *  word weighted by how few candidates have it, so a word every note of a project repeats counts little. */
export function rankSimilar(text: string, candidates: SimilarCandidate[]): SimilarMemory[] {
    const words = new Set(tokenizeQuery(text))
    if (words.size === 0) return []
    const sets = candidates.map((candidate) => new Set(tokenizeQuery(candidate.text)))
    const holders = new Map<string, number>()
    for (const set of sets) for (const word of set) holders.set(word, (holders.get(word) ?? 0) + 1)
    const squaredWeight = (word: string): number => Math.log(1 + candidates.length / (1 + (holders.get(word) ?? 0))) ** 2
    const total = (set: Set<string>): number => {
        let sum = 0
        for (const word of set) sum += squaredWeight(word)
        return sum
    }

    const own = total(words)
    return candidates
        .map((candidate, index) => {
            let shared = 0
            for (const word of sets[index]) if (words.has(word)) shared += squaredWeight(word)
            return { ...candidate, score: shared === 0 ? 0 : shared / Math.sqrt(own * total(sets[index])) }
        })
        .filter((candidate) => candidate.score >= SIMILAR_MIN_SCORE)
        .sort((a, b) => b.score - a.score || b.timestamp.localeCompare(a.timestamp))
        .slice(0, SIMILAR_LIMIT)
}

type EventRow = { id: string; timestamp: string; event_type: string; content: string }

/** What is compared: the decision or the skill itself, without its reason. */
export const eventText = (row: Pick<EventRow, 'event_type' | 'content'>): string =>
    row.event_type === 'SkillLearned' ? parseSkillEvent(row.content).skill_name : parseDecisionEvent(row.content).decision

/** The live decisions and skills of `project`, except the event `ownId`. */
function loadCandidates(db: DbConnection, project: string, ownId: string): SimilarCandidate[] {
    const rows = db.prepare(`
      SELECT e.id, e.timestamp, e.event_type, e.content
      FROM events e JOIN sessions s ON s.id = e.session_id
      WHERE e.event_type IN ('DecisionMade', 'SkillLearned') AND s.project = ? AND e.id != ?
        AND NOT EXISTS (SELECT 1 FROM memory_attributes a WHERE a.ref_id = e.id AND a.superseded_by IS NOT NULL AND a.superseded_by != '')
    `).all(project, ownId) as EventRow[]
    return rows.map((row) => ({ id: memoryKeyOf(row.id), timestamp: row.timestamp, text: eventText(row) }))
}

/** The live memories closest to the note just written as `eventId`, nearest first; read-only. */
export function findSimilarMemories(dbPath: string, eventId: string): SimilarMemory[] {
    return withDb(dbPath, { readonly: true }, (db) => {
        const own = db.prepare(`
          SELECT e.id, e.timestamp, e.event_type, e.content, s.project
          FROM events e JOIN sessions s ON s.id = e.session_id WHERE e.id = ?
        `).get(eventId) as (EventRow & { project: string }) | undefined
        return own ? rankSimilar(eventText(own), loadCandidates(db, own.project, own.id)) : []
    })
}
