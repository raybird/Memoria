import type { Command } from 'commander'
import type { MemoriaCore, MemoryHistoryEntry } from '../../core/index.js'
import { restoreCommand } from '../supersession.js'

const indented = (label: string, text: string): string => `   ${label}${text.trim().replace(/\n/g, '\n   ')}`

/** How a decision came to be what it is now (docs/issues/issue-54): the memory in force and everything
 *  it replaced, with the reasons. `recall` hides the replaced ones, so this is where they are read. */
export function registerHistoryCommand(program: Command, core: MemoriaCore): void {
    program
        .command('history')
        .description('Show what a memory replaced and what replaced it, newest first')
        .argument('<refId>', 'Memory ref id, e.g. the id of a recall hit')
        .option('--json', 'Machine-readable JSON output')
        .action(async (refId: string, options: { json?: boolean }) => {
            const result = await core.memoryHistory(refId)
            if (!result.ok || !result.data) throw new Error(result.error)
            if (options.json) {
                console.log(JSON.stringify(result))
                return
            }

            const { id, entries } = result.data
            if (entries.length === 1 && !entries[0].superseded_by) {
                console.log(`${id} 沒有取代紀錄`)
                return
            }
            console.log(`🕘 ${id} 的演變：${entries.length} 則，由新到舊`)
            entries.forEach((entry, index) => console.log(describe(entry, index + 1)))

            // Nothing in force: a loop, or a replacement that was deleted. Recall shows none of them.
            const newest = entries[0]
            const stranded = newest.missing ? firstLeft(entries) : newest.superseded_by ? [newest] : []
            for (const entry of stranded) {
                const why = newest.missing ? `取代 ${entry.id} 的記憶已不存在`
                    : entry.superseded_by === entry.id ? `${entry.id} 被標成取代自己` : '這幾則互相取代'
                console.log(`⚠ ${why}，沒有現行的一則，召回看不到。要恢復，執行：${restoreCommand(entry.id)}`)
            }
        })
}

/** The memories left at the end of a chain whose newest ones were deleted: everything after them is. */
function firstLeft(entries: MemoryHistoryEntry[]): MemoryHistoryEntry[] {
    const gone = new Set([entries[0].id])
    return entries.slice(1).filter((entry) => {
        if (!entry.superseded_by || !gone.has(entry.superseded_by)) return false
        if (entry.missing) gone.add(entry.id)
        return !entry.missing
    })
}

function describe(entry: MemoryHistoryEntry, position: number): string {
    const state = entry.superseded_by ? `被 ${entry.superseded_by} 取代` : entry.missing ? '內容已不存在' : '現行'
    const lines = [`${position}. ${entry.id} | ${entry.timestamp?.slice(0, 10) ?? '日期不明'} | ${state}`]
    if (entry.missing && entry.superseded_by) lines.push('   （內容已不存在）')
    if (entry.text) lines.push(indented('', entry.text))
    if (entry.rationale) lines.push(indented('理由：', entry.rationale))
    if (entry.note) lines.push(indented('取代說明：', entry.note))
    return lines.join('\n')
}
