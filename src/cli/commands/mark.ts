import type { Command } from 'commander'
import type { MemoriaCore } from '../../core/index.js'
import type { MemoryAttributePatch } from '../../core/index.js'
import { standingLines } from '../supersession.js'

const SENSITIVITIES = ['private', 'shareable'] as const

type MarkCommandOptions = {
    durable?: boolean
    episodic?: boolean
    sensitivity?: string
    supersededBy?: string
    clearSuperseded?: boolean
    note?: string
    json?: boolean
}

/** Apply long-term memory markers to a memory that already exists (docs/issues/issue-17).
 *
 *  Flag semantics deliberately mirror `remember`, so the two surfaces cannot drift: the same
 *  `--durable` means the same thing whether it is written at creation or applied afterwards. */
export function registerMarkCommand(program: Command, core: MemoriaCore): void {
    program
        .command('mark')
        .description('Apply long-term memory markers to an existing memory')
        .argument('<refId>', 'Memory ref id (a session id or an event id, e.g. from recall --json)')
        .option('--durable', 'Evergreen fact: exempt from time-decay and stale pruning')
        .option('--episodic', 'Explicitly time-bound')
        .option(`--sensitivity <level>`, `Mark sensitivity: ${SENSITIVITIES.join('|')} (drives export --redact)`)
        .option('--superseded-by <refId>', 'Record that another existing memory replaced this one (what remember --supersedes records)')
        .option('--clear-superseded', 'Undo a replacement and drop its reason: the memory returns to recall and brief')
        .option('--note <text>', 'Why this marker was applied; with --superseded-by, why it was replaced')
        .option('--json', 'Machine-readable JSON output')
        .action(async (refId: string, options: MarkCommandOptions) => {
            if (options.durable && options.episodic) {
                throw new Error('--durable and --episodic are mutually exclusive')
            }
            if (options.sensitivity && !SENSITIVITIES.includes(options.sensitivity as (typeof SENSITIVITIES)[number])) {
                throw new Error(`Invalid --sensitivity '${options.sensitivity}'. Use: ${SENSITIVITIES.join('|')}`)
            }

            const patch: MemoryAttributePatch = {
                ...(options.durable ? { retention: 'durable' as const } : {}),
                ...(options.episodic ? { retention: 'episodic' as const } : {}),
                ...(options.sensitivity ? { sensitivity: options.sensitivity as 'private' | 'shareable' } : {}),
                ...(options.supersededBy !== undefined ? { superseded_by: options.supersededBy } : {}),
                ...(options.note ? { note: options.note } : {})
            }

            const result = await core.markMemory(refId, patch, { clearSuperseded: options.clearSuperseded })
            if (!result.ok) throw new Error(result.error)

            if (options.json) {
                console.log(JSON.stringify(result))
            } else {
                const data = result.data
                console.log(`✓ 已標記: ${data?.refId}`)
                if (data?.clearedFrom) console.log(`- 已撤銷取代，重新出現在召回與 brief（原本被 ${data.clearedFrom} 取代）`)
                if (options.supersededBy !== undefined) {
                    console.log(`- 已被取代: ${options.supersededBy.trim()}`)
                    for (const line of standingLines(core, options.supersededBy.trim(), data ?? {})) console.log(line)
                }
                if (options.durable) console.log('- retention: durable（不衰減、不被 stale 裁剪）')
                if (options.episodic) console.log('- retention: episodic（依時間衰減）')
                if (options.sensitivity) console.log(`- sensitivity: ${options.sensitivity}`)
            }
        })
}
