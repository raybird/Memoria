// issue-51 步驟 1：以 repo 的 SDK MemoriaClient（src/sdk.ts，Node 內建 fetch）送一個 POST 與 GET。
// 用法（repo 根目錄）：node --import tsx docs/issues/issue-51/probe/sdk-call.mts {baseUrl}
import { MemoriaClient } from '../../../../src/sdk.js'

const baseUrl = process.argv[2]
if (!baseUrl) {
    console.error('usage: sdk-call.mts {baseUrl}')
    process.exit(2)
}
const client = new MemoriaClient(baseUrl)
const results = {
    remember: await client.remember({
        timestamp: '2026-12-11T00:00:00Z',
        project: 'probe',
        summary: `sdk ${process.version}`,
        events: []
    } as never),
    recall: await client.recall({ query: 'probe', top_k: 1 } as never),
    health: await client.health()
}
// issue-51 步驟 4：對真的 memoria serve 跑時，三個呼叫都必須 ok（被防護擋下會是 ok:false）。
const failed = Object.entries(results).filter(([, r]) => r.ok !== true)
for (const [name, r] of failed) console.error(`sdk-call ${process.version}: ${name} not ok: ${r.error}`)
console.log(`sdk-call ${process.version}: ${failed.length === 0 ? 'all ok' : 'FAILED'}`)
if (failed.length > 0) process.exit(1)
