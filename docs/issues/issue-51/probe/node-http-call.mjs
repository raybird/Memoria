// issue-51 步驟 1：照 downstream-http-sidecar 的寫法（TBD-4）重現它送出的請求：
// 有 body 的 POST 以 node:http 的 request 送出，只設 Content-Type 與 Content-Length；
// 無 body 的 GET /v1/health 用 fetch。這是重現寫法，不是下游程式本身。
// 用法：node node-http-call.mjs {baseUrl}
import http from 'node:http'

const baseUrl = process.argv[2]
if (!baseUrl) {
    console.error('usage: node-http-call.mjs {baseUrl}')
    process.exit(2)
}

function post(path, payload) {
    const body = JSON.stringify(payload)
    const url = new URL(path, baseUrl)
    return new Promise((resolve, reject) => {
        const req = http.request(
            url,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
            },
            (res) => {
                res.resume()
                res.on('end', resolve)
            }
        )
        req.on('error', reject)
        req.end(body)
    })
}

await post('/v1/remember', { timestamp: '2026-12-11T00:00:00Z', project: 'probe', summary: 'node:http', events: [] })
await post('/v1/recall', { query: 'probe', top_k: 1 })
await (await fetch(new URL('/v1/health', baseUrl))).text()
console.log(`node-http-call ${process.version}: done`)
