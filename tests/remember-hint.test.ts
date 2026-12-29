import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Command } from 'commander'
import { MemoriaCore, resolveMemoriaPaths } from '../src/core/index.js'
import { closeAllConnections, withDb } from '../src/core/db/connection.js'
import { registerRememberCommand } from '../src/cli/commands/remember.js'

// issue-54 SCN-006 to SCN-008: what `remember` prints about existing memories the note may replace.

for (const name of ['LIBSQL_URL', 'MEMORIA_EMBED_PROVIDER', 'MEMORIA_VECTOR_RECALL_CMD', 'MEMORIA_VECTOR_TIMEOUT_MS',
    'MEMORIA_HOME', 'MEMORIA_DB_PATH', 'MEMORIA_SESSIONS_PATH', 'MEMORIA_CONFIG_PATH']) {
    delete process.env[name]
}

const OLD = '登入逾時設為十五分鐘，因為客服反映使用者常被登出'
const NEW = '登入逾時改成三十分鐘'

describe('remember lists the live memories a new note may have made out of date', () => {
    let home = ''
    let core: MemoriaCore
    beforeEach(() => {
        home = mkdtempSync(path.join(tmpdir(), 'memoria-i54h-'))
        core = new MemoriaCore(resolveMemoriaPaths(home))
    })
    afterEach(() => {
        closeAllConnections()
        rmSync(home, { recursive: true, force: true })
    })

    /** Run the real command and return what it printed. */
    async function remember(args: string[], using: MemoriaCore = core): Promise<string> {
        const program = new Command().exitOverride()
        registerRememberCommand(program, using)
        const printed: string[] = []
        const log = console.log
        console.log = (line: string) => { printed.push(line) }
        try {
            await program.parseAsync(['node', 'memoria', 'remember', ...args, '--project', 'demo'])
        } finally {
            console.log = log
        }
        return printed.join('\n')
    }
    const id = async (text: string, extra: string[] = []): Promise<string> =>
        JSON.parse(await remember([text, '--json', ...extra])).data.sessionId
    const markers = () => withDb(core.paths.dbPath, { readonly: true }, (db) =>
        (db.prepare('SELECT COUNT(*) AS n FROM memory_attributes').get() as { n: number }).n)
    const today = () => new Date().toISOString().slice(0, 10)

    it('SCN-006: id, date, opening text and a command for each, and marks nothing', async () => {
        const old = await id(OLD)
        const out = await remember([NEW])
        const mine = /已記住: (note-\w+)/.exec(out)?.[1]
        assert.equal(out.split('\n').slice(3).join('\n'), [
            '- 可能已過時的現行記憶（內容相近，請逐則判斷；確定被這則取代才執行）：',
            `  · ${today()} ${old}：${OLD}`,
            `    memoria mark ${old} --superseded-by ${mine}`
        ].join('\n'))
        assert.equal(markers(), 0)
    })

    it('SCN-006: --json carries the same in data.similar', async () => {
        const old = await id(OLD)
        const { data } = JSON.parse(await remember([NEW, '--json']))
        assert.equal(data.similar.length, 1)
        assert.equal(data.similar[0].timestamp.slice(0, 10), today())
        assert.deepEqual({ ...data.similar[0], timestamp: undefined }, {
            id: old, timestamp: undefined, text: OLD, command: `memoria mark ${old} --superseded-by ${data.sessionId}`
        })
    })

    it('SCN-006: a long or multi-line text is cut to its opening, on one line', async () => {
        await id(`登入逾時設為十五分鐘\n${'後面還有很長的說明'.repeat(30)}`)
        const { data } = JSON.parse(await remember([`登入逾時設為三十分鐘，${'後面還有很長的說明'.repeat(3)}`, '--json']))
        assert.equal(data.similar[0].text, `登入逾時設為十五分鐘 ${'後面還有很長的說明'.repeat(30)}`.slice(0, 120) + '…')
    })

    it('SCN-007: nothing close prints exactly what it printed before, and has no JSON field', async () => {
        await id(OLD)
        const out = await remember(['圖片一律轉成縮圖'])
        assert.match(out, /^✓ 已記住: note-\w+\n- type: decision\n- event: noteev-\w+$/)
        assert.ok(!('similar' in JSON.parse(await remember(['付款失敗時寄通知信', '--json'])).data))
    })

    it('SCN-007: the memory just replaced is not listed again, and neither is anything on a re-run', async () => {
        const old = await id(OLD)
        assert.doesNotMatch(await remember([NEW, '--supersedes', old]), /可能已過時/)
        const other = await remember(['登入逾時設為十五分鐘'])
        assert.match(other, /可能已過時/)
        assert.doesNotMatch(await remember(['登入逾時設為十五分鐘']), /可能已過時/)
    })

    it('SCN-008: a failing search leaves the write and the output alone', async () => {
        await id(OLD)
        // The write goes to the real database; everything the command reads afterwards is a broken one.
        const broken = path.join(home, 'broken.db')
        writeFileSync(broken, 'not a database')
        const using = {
            rememberNote: core.rememberNote.bind(core), paths: { ...core.paths, dbPath: broken }
        } as unknown as MemoriaCore
        const out = await remember([NEW], using)
        assert.match(out, /^✓ 已記住: note-\w+\n- type: decision\n- event: noteev-\w+$/)
        const hits = await core.recall({ query: NEW, project: 'demo' })
        assert.ok(hits.data?.some((hit) => hit.snippet.startsWith(NEW)))
    })
})
