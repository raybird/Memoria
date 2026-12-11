// issue-51 步驟 1：把 capture-server 的紀錄整理成「呼叫端 × 標頭」表，並檢查判準。
// 用法：node summarize.mjs {log} {ports} [--control-only]
// 結束碼：0 判準都成立；1 有判準不成立（訊息寫在 stderr）。
// 表中 API port 寫成 P、攻擊頁 port 寫成 Q。
import { readFileSync } from 'node:fs'

const [logPath, portsPath, flag] = process.argv.slice(2)
const ports = JSON.parse(readFileSync(portsPath, 'utf8'))
const controlOnly = flag === '--control-only'

const rows = []
let caller = '(none)'
for (const line of readFileSync(logPath, 'utf8').split('\n')) {
    if (!line.trim()) continue
    const e = JSON.parse(line)
    if (e.marker) {
        caller = e.marker
        continue
    }
    rows.push({ caller, ...e })
}

const mask = (v) =>
    v === null ? '（無）' : String(v).replaceAll(`:${ports.api}`, ':P').replaceAll(`:${ports.page}`, ':Q')
const via = (url) => new URL(url, 'http://x').searchParams.get('via')

console.log('| 呼叫端 | 請求 | Origin | Host | Content-Type | Sec-Fetch-Site | Sec-Fetch-Mode |')
console.log('|---|---|---|---|---|---|---|')
for (const r of rows) {
    const label = via(r.url) ? `${r.caller}（${via(r.url)}）` : r.caller
    const reqText = `${r.method} ${new URL(r.url, 'http://x').pathname}`
    console.log(
        `| ${label} | ${reqText} | ${mask(r.origin)} | ${mask(r.host)} | ${mask(r.content_type)} | ${mask(r.sec_fetch_site)} | ${mask(r.sec_fetch_mode)} |`
    )
}

const failures = []
const of = (name) => rows.filter((r) => r.caller === name && r.listener === 'api')

// 判準對照：手動加 Origin 的 curl 必須在紀錄中看得到 Origin，否則擷取方式錯了，其他結果不算數。
const control = of('curl-origin-control')
if (!control.some((r) => r.origin === 'https://evil.example')) {
    failures.push('判準對照失敗：curl 手動加的 Origin: https://evil.example 沒有出現在紀錄中')
}

if (!controlOnly) {
    // repo 內呼叫端與下游寫法的重現：都不應帶 Origin。
    const repoCallers = [...new Set(rows.map((r) => r.caller))].filter((c) =>
        /^(curl-doc|curl-nobody|sdk-|adapter-|node-http-)/.test(c)
    )
    for (const c of repoCallers) {
        const reqs = of(c)
        if (reqs.length === 0) failures.push(`${c}：紀錄中沒有任何請求`)
        for (const r of reqs) {
            if (r.origin !== null) failures.push(`${c}：${r.method} ${r.url} 帶了 Origin: ${r.origin}`)
        }
    }

    // Chrome 跨來源三種請求：都要記到 Origin，而且不是伺服器自己的來源。
    const own = new Set([`http://localhost:${ports.api}`, `http://127.0.0.1:${ports.api}`, `http://[::1]:${ports.api}`])
    for (const v of ['fetch-nocors-textplain', 'fetch-nocors-nobody', 'form-textplain']) {
        const hit = of('chrome-cross-origin').filter((r) => via(r.url) === v)
        if (hit.length === 0) failures.push(`Chrome ${v}：紀錄中沒有這個請求`)
        for (const r of hit) {
            if (r.origin === null) failures.push(`Chrome ${v}：沒有 Origin（TBD-1 的規則擋不住）`)
            else if (own.has(r.origin)) failures.push(`Chrome ${v}：Origin 是伺服器自己的來源 ${r.origin}`)
        }
    }

    // DNS rebinding 模擬：Host 必須是攻擊者網域，SCN-004 的 Host 檢查才擋得住同源 GET。
    for (const v of ['rebind-get', 'rebind-post-json']) {
        const hit = of('chrome-rebind').filter((r) => via(r.url) === v)
        if (hit.length === 0) failures.push(`Chrome ${v}：紀錄中沒有這個請求`)
        for (const r of hit) {
            if (r.host !== `evil.example:${ports.api}`) failures.push(`Chrome ${v}：Host 是 ${r.host}`)
        }
    }
}

if (failures.length > 0) {
    for (const f of failures) console.error(`FAIL ${f}`)
    process.exit(1)
}
console.error(controlOnly ? 'OK 判準對照成立' : 'OK 所有判準成立')
