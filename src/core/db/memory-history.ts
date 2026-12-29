// What a memory replaced, and what replaced it (docs/issues/issue-54): the replaced count recall
// attaches to a hit, and the chain `memoria history` prints. Read-only over `superseded_by`; every walk
// remembers where it has been, since older versions could record a memory as replaced by itself.

import type { DbConnection } from './connection.js'
import { withDb } from './connection.js'
import { parseDecisionEvent, parseSkillEvent } from '../extract.js'
import type { MemoryHistoryData, MemoryHistoryEntry } from '../types.js'
import { notePairOf } from '../utils.js'
import { attributesTableExists, memoryKeyOf } from './memory-attributes.js'

type Replacements = {
    /** memory → what replaced it */
    by: Map<string, string>
    /** memory → what it replaced directly */
    replaced: Map<string, Set<string>>
    /** memory → why it was replaced */
    notes: Map<string, string>
}

function loadReplacements(db: DbConnection): Replacements {
    const all: Replacements = { by: new Map(), replaced: new Map(), notes: new Map() }
    if (!attributesTableExists(db)) return all
    const rows = db.prepare(`
      SELECT ref_id, superseded_by, note FROM memory_attributes WHERE superseded_by IS NOT NULL AND superseded_by != ''
    `).all() as Array<{ ref_id: string; superseded_by: string; note: string | null }>
    for (const row of rows) {
        const memory = memoryKeyOf(row.ref_id)
        const replacement = memoryKeyOf(row.superseded_by)
        all.by.set(memory, replacement)
        // Git promotion replaces a decision its summary no longer lists by that summary and gives no
        // reason, so a note there is the memory's own, from `mark --note`.
        const dropped = memory.startsWith(`gitdec-${replacement.replace(/^gitsum-/, '')}-`)
        if (row.note && !dropped) all.notes.set(memory, row.note)
        const known = all.replaced.get(replacement)
        if (known) known.add(memory)
        else all.replaced.set(replacement, new Set([memory]))
    }
    return all
}

/** `memory` and everything it replaced, directly or further back. */
function withReplaced(memory: string, replaced: Replacements['replaced']): Set<string> {
    const found = new Set([memory])
    for (const at of found) for (const older of replaced.get(at) ?? []) found.add(older)
    return found
}

/** How many memories each of `refIds` replaced, directly or further back; a note's two refs are one
 *  memory. Refs that replaced nothing are absent. */
export function countReplaced(dbPath: string, refIds: string[]): Map<string, number> {
    return withDb(dbPath, { readonly: true }, (db) => {
        const { replaced } = loadReplacements(db)
        const counts = new Map<string, number>()
        for (const refId of refIds) {
            const count = withReplaced(memoryKeyOf(refId), replaced).size - 1
            if (count > 0) counts.set(refId, count)
        }
        return counts
    })
}

function readMemory(db: DbConnection, id: string): Omit<MemoryHistoryEntry, 'superseded_by' | 'note'> {
    // A note is read from its event, the half that holds the reason.
    for (const ref of [...notePairOf(id), id]) {
        const event = db.prepare(`
          SELECT e.event_type, e.timestamp, e.content, s.project FROM events e JOIN sessions s ON s.id = e.session_id WHERE e.id = ?
        `).get(ref) as { event_type: string; timestamp: string; content: string; project: string } | undefined
        if (!event) continue
        if (event.event_type === 'SkillLearned') {
            const skill = parseSkillEvent(event.content)
            return { id, type: 'skill', project: event.project, timestamp: event.timestamp, text: skill.skill_name, rationale: skill.pattern }
        }
        const { decision, rationale } = parseDecisionEvent(event.content)
        return { id, type: 'decision', project: event.project, timestamp: event.timestamp, text: decision || event.content, rationale }
    }
    const session = db.prepare('SELECT timestamp, project, summary FROM sessions WHERE id = ?')
        .get(id) as { timestamp: string; project: string; summary: string | null } | undefined
    return session
        ? { id, type: 'session', project: session.project, timestamp: session.timestamp, text: session.summary ?? '', rationale: '' }
        : { id, type: null, project: null, timestamp: null, text: null, rationale: null, missing: true }
}

/** The whole chain `refId` belongs to: the memory in force first, then what it replaced, newest first.
 *  One entry when it neither replaced nor was replaced. A deleted memory keeps its place as `missing`. */
export function queryMemoryHistory(dbPath: string, refId: string): MemoryHistoryData {
    return withDb(dbPath, { readonly: true }, (db) => {
        const { by, replaced, notes } = loadReplacements(db)
        const id = memoryKeyOf(refId)
        const climbed = new Set([id])
        let newest = id
        for (let next = by.get(newest); next !== undefined && !climbed.has(next); next = by.get(next)) {
            climbed.add(next)
            newest = next
        }
        const memories = new Map<string, ReturnType<typeof readMemory>>()
        const read = (memory: string) => {
            const entry = memories.get(memory) ?? readMemory(db, memory)
            memories.set(memory, entry)
            return entry
        }
        // Newest first, but never ahead of what replaced it: a decision that went back to an earlier one
        // is older than what it replaced. A deleted memory has no date and holds nothing back.
        const date = (memory: string): string => read(memory).timestamp ?? '9999'
        const listed = new Set([newest])
        const ready = new Set(replaced.get(newest))
        for (let at: string | undefined = newest; at !== undefined;) {
            for (const older of replaced.get(at) ?? []) if (!listed.has(older)) ready.add(older)
            at = [...ready].sort((a, b) => date(b).localeCompare(date(a)) || a.localeCompare(b))[0]
            if (at === undefined) break
            ready.delete(at)
            listed.add(at)
        }
        return {
            id,
            entries: [...listed].map((memory) => ({
                ...read(memory), superseded_by: by.get(memory) ?? null, note: notes.get(memory) ?? null
            }))
        }
    })
}
