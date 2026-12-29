import { findSimilarMemories, memoryRefExists } from '../core/index.js'
import type { MemoriaCore, RememberNoteData } from '../core/index.js'

/** An id as one shell word. Imported ids can be any string, and these commands are meant to be run. */
export const shellId = (id: string): string => /^\w[\w.:-]*$/.test(id) ? id : `'${id.replaceAll("'", `'\\''`)}'`

const replaceCommand = (old: string, by: string): string => `memoria mark ${shellId(old)} --superseded-by ${shellId(by)}`
export const restoreCommand = (id: string): string => `memoria mark ${shellId(id)} --clear-superseded`

/** What `remember` and `mark` say about the memory that now replaces another (issue-54): it came back
 *  because it had itself been replaced by what it replaces, it is still hidden behind a third one, or
 *  it shares its place with one that had replaced the same memory before. */
export function standingLines(
    core: MemoriaCore,
    id: string,
    { revived, supersededBy, stillLive = [] }: Pick<RememberNoteData, 'revived' | 'supersededBy' | 'stillLive'>
): string[] {
    const lines = revived ? [`- 已恢復為現行: ${id}（先前取代它的決定又改回來了）`] : []
    if (supersededBy === id) {
        lines.push(`- 注意: ${id} 被標成取代自己，召回與 brief 看不到它`, `  要恢復，執行：${restoreCommand(id)}`)
    } else if (supersededBy) {
        // A replacement that was deleted cannot be marked, so the way back is to lift the marker.
        const way = memoryRefExists(core.paths.dbPath, supersededBy) ? replaceCommand(supersededBy, id) : restoreCommand(id)
        lines.push(`- 注意: ${id} 目前被 ${supersededBy} 取代，召回與 brief 看不到它`, `  要改回 ${id}，執行：${way}`)
    }
    for (const other of stillLive) {
        lines.push(`- 注意: ${other} 先前也取代了同一則記憶，仍是現行`, `  若它也被 ${id} 取代，執行：${replaceCommand(other, id)}`)
    }
    return lines
}

const OPENING_LENGTH = 120

export type SimilarHint = { id: string; timestamp: string; text: string; command: string }

/** The live memories a note just written may have made out of date (issue-54), each with the command
 *  that records it. A hint, so it never marks anything and never fails the write it follows; an
 *  identical re-run wrote nothing new and gets none. */
export function similarHints(core: MemoriaCore, note: RememberNoteData): SimilarHint[] {
    if (!note.created) return []
    try {
        return findSimilarMemories(core.paths.dbPath, note.eventId).map(({ id, timestamp, text }) => {
            const line = text.trim().replace(/\s+/g, ' ')
            return {
                id,
                timestamp,
                text: line.length > OPENING_LENGTH ? `${line.slice(0, OPENING_LENGTH)}…` : line,
                command: replaceCommand(id, note.sessionId)
            }
        })
    } catch {
        return []
    }
}

export function similarLines(hints: SimilarHint[]): string[] {
    if (hints.length === 0) return []
    return [
        '- 可能已過時的現行記憶（內容相近，請逐則判斷；確定被這則取代才執行）：',
        ...hints.flatMap((hint) => [`  · ${hint.timestamp.slice(0, 10)} ${hint.id}：${hint.text}`, `    ${hint.command}`])
    ]
}
