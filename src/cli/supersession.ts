import { findSimilarMemories, isDroppedBySummary, memoryRefExists, queryMemoryHistory } from '../core/index.js'
import type { MemoriaCore, RememberNoteData } from '../core/index.js'

/** A command meant to be run as printed. Imported ids can be any string: quoted when the shell would
 *  split or expand them, and after `--` when they would read as an option. */
function commandFor(verb: 'mark' | 'history', id: string, flags: string[] = []): string {
    return ['memoria', verb, ...(id.startsWith('-') ? [...flags, '--', shellWord(id)] : [shellWord(id), ...flags])].join(' ')
}
const shellWord = (id: string): string => /^\w[\w.:-]*$/.test(id) ? id : `'${id.replaceAll("'", `'\\''`)}'`

const replaceCommand = (old: string, by: string): string => commandFor('mark', old, ['--superseded-by', shellWord(by)])
export const restoreCommand = (id: string): string => commandFor('mark', id, ['--clear-superseded'])
export const historyCommand = (id: string): string => commandFor('history', id)

const OPENING_LENGTH = 120

/** The start of a memory on one line, enough to tell which one it is. */
function openingOf(text: string): string {
    const line = text.trim().replace(/\s+/g, ' ')
    return line.length > OPENING_LENGTH ? `${line.slice(0, OPENING_LENGTH)}…` : line
}

/** What `remember` and `mark` say about the memory that now replaces another (issue-54): it came back
 *  because it had itself been replaced by what it replaces, it is still hidden behind a third one, or
 *  it shares its place with one that had replaced the same memory before. */
export function standingLines(
    core: MemoriaCore,
    id: string,
    { revived, supersededBy, stillLive = [] }: Pick<RememberNoteData, 'revived' | 'supersededBy' | 'stillLive'>
): string[] {
    const lines = revived ? [`- 已恢復為現行: ${id}（它先前的取代標記已解除）`] : []
    if (supersededBy === id) {
        lines.push(`- 注意: ${id} 被標成取代自己，召回與 brief 看不到它`, `  要恢復，執行：${restoreCommand(id)}`)
    } else if (supersededBy) {
        // A replacement that was deleted cannot be marked, and the summary that dropped a decision
        // should not be: the way back is to lift the marker.
        const rival = memoryRefExists(core.paths.dbPath, supersededBy) && !isDroppedBySummary(id, supersededBy)
        const way = rival ? replaceCommand(supersededBy, id) : restoreCommand(id)
        lines.push(`- 注意: ${id} 目前被 ${supersededBy} 取代，召回與 brief 看不到它`, `  要改回 ${id}，執行：${way}`)
    }
    for (const other of stillLive) {
        const { timestamp, text } = queryMemoryHistory(core.paths.dbPath, other).entries[0]
        const opening = `${timestamp?.slice(0, 10)} ${openingOf(text ?? '')}`
        lines.push(`- 注意: ${other} 先前也取代了同一則記憶，仍是現行：${opening}`, `  若它也被 ${id} 取代，執行：${replaceCommand(other, id)}`)
    }
    return lines
}

export type SimilarHint = { id: string; timestamp: string; text: string; command: string }

/** The live memories a note just written may have made out of date (issue-54), each with the command
 *  that records it. A hint, so it never marks anything and never fails the write it follows; an
 *  identical re-run wrote nothing new and gets none. */
export function similarHints(core: MemoriaCore, note: RememberNoteData): SimilarHint[] {
    if (!note.created) return []
    try {
        return findSimilarMemories(core.paths.dbPath, note.eventId).map(({ id, timestamp, text }) =>
            ({ id, timestamp, text: openingOf(text), command: replaceCommand(id, note.sessionId) }))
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
