// issue-51 步驟 1：只記錄請求標頭的本機伺服器。
//
// 用法：node capture-server.mjs {log 檔} {ports 檔}
// - API 監聽器（模擬 memoria serve，綁 127.0.0.1）：每個請求記一行 JSON 到 log 檔，回 200 與
//   MemoriaResult 形狀的空結果；不送任何 CORS 標頭，與一般模式相同。
//   GET /__probe/rebind.html 回 DNS rebinding 探測頁（瀏覽器以 evil.example:{port} 開它）。
// - 頁面監聽器（另一個本機 port）：GET /attack.html 回跨來源攻擊頁。
// 兩個 port 都由系統指派，啟動完成後寫進 ports 檔：{"api":P,"page":Q,"pid":N}。
// 環境變數 PROBE_DROP_ORIGIN=1 讓紀錄丟掉 Origin，只用於失敗對照（證明判準抓得到壞掉的擷取）。

import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [logPath, portsPath] = process.argv.slice(2)
if (!logPath || !portsPath) {
    console.error('usage: node capture-server.mjs {log} {ports}')
    process.exit(2)
}
const here = path.dirname(fileURLToPath(import.meta.url))
const dropOrigin = process.env.PROBE_DROP_ORIGIN === '1'

function header(req, name) {
    const v = req.headers[name]
    return v === undefined ? null : Array.isArray(v) ? v.join(', ') : v
}

function record(listener, req, body) {
    const entry = {
        listener,
        method: req.method,
        url: req.url,
        origin: dropOrigin ? null : header(req, 'origin'),
        host: header(req, 'host'),
        content_type: header(req, 'content-type'),
        content_length: header(req, 'content-length'),
        transfer_encoding: header(req, 'transfer-encoding'),
        sec_fetch_site: header(req, 'sec-fetch-site'),
        sec_fetch_mode: header(req, 'sec-fetch-mode'),
        sec_fetch_dest: header(req, 'sec-fetch-dest'),
        user_agent: header(req, 'user-agent'),
        body_bytes: body.length,
        body_preview: body.toString('utf8').slice(0, 160)
    }
    appendFileSync(logPath, JSON.stringify(entry) + '\n')
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = []
        req.on('data', (c) => chunks.push(c))
        req.on('end', () => resolve(Buffer.concat(chunks)))
        req.on('error', reject)
    })
}

function sendJson(res) {
    const payload = JSON.stringify({
        ok: true,
        data: [],
        meta: { source: 'probe', evidence: [], confidence: null, timestamp: new Date().toISOString(), latency_ms: 0 }
    })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(payload)
}

function sendHtml(res, file, replacements) {
    let html = readFileSync(path.join(here, file), 'utf8')
    for (const [k, v] of Object.entries(replacements)) html = html.replaceAll(k, String(v))
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(html)
}

const ports = { api: 0, page: 0, pid: process.pid }

const api = http.createServer(async (req, res) => {
    const body = await readBody(req)
    record('api', req, body)
    if (req.method === 'GET' && req.url === '/__probe/rebind.html') {
        sendHtml(res, 'rebind.html', {})
        return
    }
    sendJson(res)
})

const page = http.createServer(async (req, res) => {
    const body = await readBody(req)
    record('page', req, body)
    if (req.method === 'GET' && req.url === '/attack.html') {
        sendHtml(res, 'attack.html', { __API_PORT__: ports.api })
        return
    }
    res.writeHead(404)
    res.end()
})

function listen(server) {
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

ports.api = await listen(api)
ports.page = await listen(page)
writeFileSync(portsPath, JSON.stringify(ports))

for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
        api.close()
        page.close()
        process.exit(0)
    })
}
