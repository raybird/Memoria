import { findSimilarMemories, memoryRefExists } from '../core/index.js'
import type { MemoriaCore, RememberNoteData } from '../core/index.js'

/** What `remember` and `mark` say about the memory that now replaces another (issue-54): it came back
 *  because it had itself been replaced by what it replaces, or it is still hidden behind a third one. */
export function standingLines(
    core: MemoriaCore,
    id: string,
    standing: { revived?: true; supersededBy?: string }
): string[] {
    if (standing.revived) return [`- 已恢復為現行: ${id}（先前取代它的決定又改回來了）`]
    if (!standing.supersededBy) return []
    // A replacement that was deleted cannot be marked, so the way back is to lift the marker.
    const way = memoryRefExists(core.paths.dbPath, standing.supersededBy)
        ? `memoria mark ${standing.supersededBy} --superseded-by ${id}`
        : `memoria mark ${id} --clear-superseded`
    return [
        `- 注意: ${id} 目前被 ${standing.supersededBy} 取代，召回與 brief 看不到它`,
        `  要改回 ${id}，執行：${way}`
    ]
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
                command: `memoria mark ${id} --superseded-by ${note.sessionId}`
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
