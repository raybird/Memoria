// issue-51 步驟 1：以 repo 的 SDK MemoriaClient（src/sdk.ts，Node 內建 fetch）送一個 POST 與 GET。
// 用法（repo 根目錄）：node --import tsx docs/issues/issue-51/probe/sdk-call.mts {baseUrl}
import { MemoriaClient } from '../../../../src/sdk.js'

const baseUrl = process.argv[2]
if (!baseUrl) {
    console.error('usage: sdk-call.mts {baseUrl}')
    process.exit(2)
}
const client = new MemoriaClient(baseUrl)
await client.remember({
    timestamp: '2026-12-11T00:00:00Z',
    project: 'probe',
    summary: `sdk ${process.version}`,
    events: []
} as never)
await client.recall({ query: 'probe', top_k: 1 } as never)
await client.health()
console.log(`sdk-call ${process.version}: done`)
