// issue-50 步驟 1：以 Node 內建 fetch 連線（SDK MemoriaClient 的傳輸方式）。
// 用法：node [--no-network-family-autoselection] client-fetch.mjs <url>
// 輸出一行 JSON：ok、status、body、錯誤碼（cause.code，AggregateError 時列出每個位址的錯誤）、耗時。
import net from 'node:net'

const url = process.argv[2]
const started = Date.now()
try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
    const body = await res.text()
    console.log(JSON.stringify({ ok: res.ok, status: res.status, body, autoSelectFamily: net.getDefaultAutoSelectFamily(), ms: Date.now() - started }))
} catch (error) {
    const cause = error?.cause
    const inner = Array.isArray(cause?.errors)
        ? cause.errors.map((e) => `${e.code ?? e.name} ${e.address ?? ''}:${e.port ?? ''}`.trim())
        : undefined
    console.log(JSON.stringify({
        ok: false,
        error: error?.name,
        code: cause?.code ?? error?.code,
        address: cause?.address,
        inner,
        autoSelectFamily: net.getDefaultAutoSelectFamily(),
        ms: Date.now() - started
    }))
    process.exitCode = 1
}
