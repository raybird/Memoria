import type { Command } from 'commander'
import { measureVectorCoverage } from '../../core/index.js'
import type { MemoriaCore } from '../../core/index.js'
import { similarHints, similarLines, standingLines } from '../supersession.js'

const NOTE_TYPES = ['decision', 'skill'] as const
type NoteType = (typeof NOTE_TYPES)[number]

const SENSITIVITIES = ['private', 'shareable'] as const

type RememberCommandOptions = {
    type?: string
    project?: string
    scope?: string
    rationale?: string
    category?: string
    durable?: boolean
    episodic?: boolean
    sensitivity?: string
    supersedes?: string
    supersedeNote?: string
    verify?: string
    json?: boolean
}

export function registerRememberCommand(program: Command, core: MemoriaCore): void {
    program
        .command('remember')
        .description('Write a single atomic note into memory')
        .argument('<text>', 'Note text')
        .option(`--type <type>`, `Note type: ${NOTE_TYPES.join('|')}`, 'decision')
        .option('--project <name>', 'Project tag written on the note')
        .option('--scope <scope>', 'Memory scope for the note')
        .option('--rationale <text>', 'Why (decision) or pattern (skill)')
        .option('--category <name>', 'Skill category (--type skill only)')
        .option('--durable', 'Evergreen fact: exempt from time-decay and stale pruning')
        .option('--episodic', 'Explicitly time-bound (the default when neither flag is given)')
        .option(`--sensitivity <level>`, `Mark sensitivity: ${SENSITIVITIES.join('|')} (drives export --redact)`)
        .option('--supersedes <refId>', 'Mark an existing memory as replaced by this note')
        .option('--supersede-note <text>', 'Why the superseded memory was replaced')
        .option('--verify <command>', 'State memory: the read-only command that re-checks it; recall and brief show it, Memoria never runs it (not with --durable)')
        .option('--json', 'Machine-readable JSON output')
        .action(async (text: string, options: RememberCommandOptions) => {
            const type = (options.type ?? 'decision') as NoteType
            if (!NOTE_TYPES.includes(type)) {
                throw new Error(`Invalid --type '${options.type}'. Use: ${NOTE_TYPES.join('|')}`)
            }

            if (options.durable && options.episodic) {
                throw new Error('--durable and --episodic are mutually exclusive')
            }
            if (options.sensitivity && !SENSITIVITIES.includes(options.sensitivity as (typeof SENSITIVITIES)[number])) {
                throw new Error(`Invalid --sensitivity '${options.sensitivity}'. Use: ${SENSITIVITIES.join('|')}`)
            }

            const result = await core.rememberNote({
                text,
                type,
                project: options.project,
                scope: options.scope,
                rationale: options.rationale,
                category: options.category,
                retention: options.durable ? 'durable' : options.episodic ? 'episodic' : undefined,
                sensitivity: options.sensitivity as 'private' | 'shareable' | undefined,
                supersedes: options.supersedes,
                supersedeNote: options.supersedeNote,
                verify: options.verify
            })
            if (!result.ok) throw new Error(result.error)

            // issue-37: remember never writes the vector store, so until the gap is filled semantic
            // recall cannot see this note, with no error anywhere. Say so now, in doctor's own number.
            // The check runs after the write and is optional: a store it cannot read leaves the
            // write and the exit code alone, and prints nothing.
            let vectorMissing: number | undefined
            try {
                const missing = measureVectorCoverage(core.paths.dbPath).coverage?.missing ?? 0
                if (missing > 0) vectorMissing = missing
            } catch { /* optional hint */ }
            const similar = result.data ? similarHints(core, result.data) : []

            if (options.json) {
                console.log(JSON.stringify(vectorMissing === undefined && similar.length === 0 ? result
                    : {
                        ...result,
                        data: {
                            ...result.data,
                            ...(similar.length > 0 ? { similar } : {}),
                            ...(vectorMissing === undefined ? {} : { vector_missing: vectorMissing })
                        }
                    }))
            } else {
                const data = result.data
                console.log(`${data?.created ? '✓ 已記住' : '✓ 已存在（內容相同，未新增）'}: ${data?.sessionId}`)
                console.log(`- type: ${data?.type}`)
                console.log(`- event: ${data?.eventId}`)
                if (options.durable) console.log('- retention: durable（不衰減、不被 stale 裁剪）')
                if (options.sensitivity) console.log(`- sensitivity: ${options.sensitivity}`)
                if (options.verify !== undefined) console.log(`- verify: ${options.verify.trim()}（狀態類，據以行動前先跑；Memoria 不執行）`)
                if (data?.superseded?.length) console.log(`- 已標記取代: ${data.superseded.join(', ')}`)
                if (data) for (const line of standingLines(core, data.sessionId, data)) console.log(line)
                for (const line of similarLines(similar)) console.log(line)
                if (vectorMissing !== undefined) {
                    console.log(`- vector coverage: 缺 ${vectorMissing} 筆，語意召回查不到它們；補法見 \`memoria doctor\` 的 vector coverage（現在補或留到收尾都可以）`)
                }
            }
        })
}
