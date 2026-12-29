import { memoryRefExists } from '../core/index.js'
import type { MemoriaCore } from '../core/index.js'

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
