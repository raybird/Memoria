// issue-54 SCN-009: replay every replacement a real database recorded against the ranking `remember`
// uses, with only the memories that were live when the replacing note was written. Prints totals, never
// memory text. Maintainer-run on a COPY of the database; CI has no such data.
//
//   node --import tsx scripts/replay-similar-hints.mts <copy of sessions.db>
//
// The shuffled line is the control: the same notes, each checked for a memory some OTHER note replaced.
// A ranking or a script that listed things regardless of content would score as well there.

import { withDb } from '../src/core/db/connection.js'
import { memoryKeyOf } from '../src/core/db/memory-attributes.js'
import { rankSimilar, type SimilarCandidate } from '../src/core/db/similar-notes.js'
import { parseDecisionEvent, parseSkillEvent } from '../src/core/extract.js'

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
    text: row.event_type === 'SkillLearned' ? parseSkillEvent(row.content).skill_name : parseDecisionEvent(row.content).decision,
    by: row.by ? memoryKeyOf(row.by) : null, markedAt: row.marked_at
}))

const byId = new Map(memories.map((memory) => [memory.id, memory]))
const pairs = memories.flatMap((old) => {
    const next = old.by ? byId.get(old.by) : undefined
    return next && next !== old && next.project === old.project && old.timestamp < next.timestamp ? [{ old, next }] : []
})
const replacing = new Set(pairs.map((pair) => pair.next.id))

const listedFor = (note: Memory): string[] => rankSimilar(note.text, memories.filter((other) =>
    other !== note && other.project === note.project && other.timestamp < note.timestamp
    && (!other.by || (other.markedAt ?? '') >= note.timestamp))).map((item) => item.id)

const rate = (hits: number, total: number): string => `${hits}/${total} (${total ? (100 * hits / total).toFixed(1) : 'n/a'}%)`
const lists = pairs.map((pair) => listedFor(pair.next))
const caught = pairs.filter((pair, i) => lists[i].includes(pair.old.id)).length
const shuffled = pairs.filter((_, i) => lists[i].includes(pairs[(i + 1) % pairs.length].old.id)).length
const others = memories.filter((memory) => memory.id.startsWith('note-') && !replacing.has(memory.id))
const noisy = others.filter((note) => listedFor(note).length > 0).length

console.log(`replacements listed: ${rate(caught, pairs.length)}`)
console.log(`control, shuffled:   ${rate(shuffled, pairs.length)}`)
console.log(`other notes hinted:  ${rate(noisy, others.length)}`)
