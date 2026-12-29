// issue-54 SCN-009: replay every replacement a real database recorded against the ranking `remember`
// uses, with only the memories that were live when the replacing note was written. Prints totals, never
// memory text. Maintainer-run on a COPY of the database; CI has no such data.
//
//   node --import tsx scripts/replay-similar-hints.mts <copy of sessions.db>
//
// Two lines say what the first one is worth. "newest 3" lists the latest memories without reading them.
// "other replaced" asks how often a note lists a memory that a DIFFERENT note went on to replace, counting
// only those that were candidates, so a ranking that listed things regardless of content scores alike.

import { withDb } from '../src/core/db/connection.js'
import { memoryKeyOf } from '../src/core/db/memory-attributes.js'
import { eventText, rankSimilar, SIMILAR_LIMIT, type SimilarCandidate } from '../src/core/db/similar-notes.js'

type Row = { id: string; timestamp: string; event_type: string; content: string; project: string; by: string | null; marked_at: string | null }
type Memory = SimilarCandidate & { project: string; by: string | null; markedAt: string | null }

const dbPath = process.argv[2]
if (!dbPath) throw new Error('usage: replay-similar-hints.mts <copy of sessions.db>')

const memories: Memory[] = withDb(dbPath, { readonly: true }, (db) => db.prepare(`
  SELECT e.id, e.timestamp, e.event_type, e.content, s.project, a.superseded_by AS by, a.updated_at AS marked_at
  FROM events e JOIN sessions s ON s.id = e.session_id LEFT JOIN memory_attributes a ON a.ref_id = e.id
  WHERE e.event_type IN ('DecisionMade', 'SkillLearned')
`).all() as Row[]).map((row) => ({
    id: memoryKeyOf(row.id), timestamp: row.timestamp, project: row.project,
    text: eventText(row),
    by: row.by ? memoryKeyOf(row.by) : null, markedAt: row.marked_at
}))

const byId = new Map(memories.map((memory) => [memory.id, memory]))
const pairs = memories.flatMap((old) => {
    const next = old.by ? byId.get(old.by) : undefined
    return next && next !== old && next.project === old.project && old.timestamp < next.timestamp ? [{ old, next }] : []
})
const replacing = new Set(memories.map((memory) => memory.by))

const candidatesOf = (note: Memory): Memory[] => memories.filter((other) =>
    other !== note && other.project === note.project && other.timestamp < note.timestamp
    && (!other.by || (other.markedAt ?? '') >= note.timestamp))
const ids = (list: SimilarCandidate[]): string[] => list.map((item) => item.id)
const listedFor = (note: Memory): string[] => ids(rankSimilar(note.text, candidatesOf(note)))

const rate = (hits: number, total: number): string => `${hits}/${total} (${total ? (100 * hits / total).toFixed(1) : 'n/a'}%)`
const lists = pairs.map((pair) => listedFor(pair.next))
const caught = pairs.filter((pair, i) => lists[i].includes(pair.old.id)).length
const newest = pairs.filter(({ old, next }) => ids(candidatesOf(next)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, SIMILAR_LIMIT)).includes(old.id)).length
const strangers = pairs.flatMap(({ next }, i) => {
    const eligible = new Set(ids(candidatesOf(next)))
    return pairs.filter(({ old, next: by }) => by !== next && eligible.has(old.id)).map(({ old }) => lists[i].includes(old.id))
})
const others = memories.filter((memory) => memory.id.startsWith('note-') && !replacing.has(memory.id))
const noisy = others.filter((note) => listedFor(note).length > 0).length

console.log(`replacements listed: ${rate(caught, pairs.length)}`)
console.log(`  by newest 3:       ${rate(newest, pairs.length)}`)
console.log(`other replaced:      ${rate(strangers.filter(Boolean).length, strangers.length)}`)
console.log(`other notes hinted:  ${rate(noisy, others.length)}`)
