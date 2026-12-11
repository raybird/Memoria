// issue-51 SCN-003 與 DNS rebinding：用 headless Chrome 對一個真的 memoria serve 重跑步驟 1 的攻擊。
//
// 用法：node browser-check.mjs {memoria port} {輸出目錄}
//   CHROME 環境變數可換 Chrome 執行檔（預設 /usr/bin/google-chrome）。
//
// 1. 自己在 127.0.0.1 的另一個 port 提供 attack.html（目標換成 memoria 的 port），Chrome 開它，送
//    SCN-003 的三種跨來源寫入（no-cors fetch text/plain、no-cors fetch 無 body、text/plain 表單）。
// 2. DNS rebinding：--host-resolver-rules 把 evil.example 對到 127.0.0.1，Chrome 開
//    http://evil.example:{port}/v1/brief，再在那份文件裡（與 API 同源）以 fetch 讀 /v1/brief、寫 /v1/remember。
// 伺服器實際回的狀態碼從 Chrome 的 net log（--log-net-log）讀，no-cors 的不透明回應與 iframe 裡的表單
// 結果 JavaScript 看不到，net log 看得到。結果寫到 {輸出目錄}/browser-check.json。
// 只連本機：其他名稱一律解析失敗、--no-proxy-server；Chrome 用新建的 --user-data-dir，結束時以 PID 收掉。

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const [portArg, outDir] = process.argv.slice(2)
if (!portArg || !outDir) {
    console.error('usage: node browser-check.mjs {memoria port} {out dir}')
    process.exit(2)
}
const apiPort = Number(portArg)
const here = path.dirname(fileURLToPath(import.meta.url))
const chrome = process.env.CHROME ?? '/usr/bin/google-chrome'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

mkdirSync(outDir, { recursive: true })
const profile = path.join(outDir, 'chrome-profile')
const netlog = path.join(outDir, 'netlog.json')
mkdirSync(profile)

// 攻擊頁伺服器
const attackHtml = readFileSync(path.join(here, 'attack.html'), 'utf8').replaceAll('__API_PORT__', String(apiPort))
const pageServer = http.createServer((req, res) => {
    if (req.url === '/attack.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(attackHtml)
    } else {
        res.writeHead(404)
        res.end()
    }
})
await new Promise((r) => pageServer.listen(0, '127.0.0.1', r))
const pagePort = pageServer.address().port

const proc = spawn(chrome, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-default-apps',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings',
    '--metrics-recording-only', '--disable-domain-reliability', '--no-proxy-server',
    '--host-resolver-rules=MAP evil.example 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    `--log-net-log=${netlog}`, 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] })
let chromeStderr = ''
proc.stderr.on('data', (c) => { chromeStderr += c })
const chromeExited = new Promise((r) => proc.once('exit', r))

const result = { chrome_pid: proc.pid, api_port: apiPort, page_port: pagePort }
try {
    const portFile = path.join(profile, 'DevToolsActivePort')
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100)
    const devtoolsPort = readFileSync(portFile, 'utf8').split('\n')[0].trim()
    const targets = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json()
    const page = targets.find((t) => t.type === 'page')
    const cdp = await connect(page.webSocketDebuggerUrl)
    await cdp.send('Page.enable')

    // 1. 跨來源攻擊頁
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${pagePort}/attack.html` })
    let done = false
    for (let i = 0; i < 100 && !done; i++) {
        await sleep(200)
        const r = await cdp.send('Runtime.evaluate', { expression: "document.body && document.body.getAttribute('data-done')", returnByValue: true })
        done = r.result.value === '1'
    }
    const dom = await cdp.send('Runtime.evaluate', { expression: "document.getElementById('out').textContent", returnByValue: true })
    result.attack_page_done = done
    result.attack_page_log = dom.result.value

    // 2. DNS rebinding：文件來源是 http://evil.example:{port}，與 API 同源
    await cdp.send('Page.navigate', { url: `http://evil.example:${apiPort}/v1/brief?via=rebind-navigate` })
    await sleep(1000)
    const rebind = await cdp.send('Runtime.evaluate', {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
            const r = { document_origin: location.origin }
            try { const g = await fetch('/v1/brief?via=rebind-get'); r.get_status = g.status; r.get_body = (await g.text()).slice(0, 200) } catch (e) { r.get_error = String(e) }
            try {
                const p = await fetch('/v1/remember?via=rebind-post-json', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ project: 'rebind', summary: 'rebind write', events: [] }) })
                r.post_status = p.status; r.post_body = (await p.text()).slice(0, 200)
            } catch (e) { r.post_error = String(e) }
            return r
        })()`
    })
    result.rebind = rebind.result.value
    await cdp.send('Browser.close').catch(() => {})
    cdp.close()
} catch (error) {
    result.error = String(error)
}

// Chrome 自己結束；5 秒內沒有結束就以 PID 收掉
const exited = await Promise.race([chromeExited.then(() => true), sleep(5000).then(() => false)])
if (!exited) {
    proc.kill('SIGTERM')
    await chromeExited
}
result.chrome_exited_by_itself = exited
pageServer.close()

// 從 net log 取出送到 memoria 的每個請求與它的回應狀態
result.requests = readNetlog(netlog, apiPort)
writeFileSync(path.join(outDir, 'browser-check.json'), JSON.stringify(result, null, 2))
writeFileSync(path.join(outDir, 'chrome.stderr'), chromeStderr)
console.log(JSON.stringify(result, null, 2))

function connect(url) {
    const ws = new WebSocket(url)
    let nextId = 1
    const pending = new Map()
    ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data)
        if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id)
            pending.delete(msg.id)
            if (msg.error) reject(new Error(JSON.stringify(msg.error)))
            else resolve(msg.result)
        }
    })
    return new Promise((resolve, reject) => {
        ws.addEventListener('error', reject, { once: true })
        ws.addEventListener('open', () => resolve({
            send(method, params = {}) {
                const id = nextId++
                ws.send(JSON.stringify({ id, method, params }))
                return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }))
            },
            close() { ws.close() }
        }), { once: true })
    })
}

function readNetlog(file, port) {
    let log
    try {
        log = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
        // Chrome 被強制結束時 net log 可能少了結尾，補上再解析
        log = JSON.parse(readFileSync(file, 'utf8').replace(/,?\s*$/, '') + ']}')
    }
    const typeName = Object.fromEntries(Object.entries(log.constants.logEventTypes).map(([k, v]) => [v, k]))
    const bySource = new Map()
    for (const e of log.events) {
        const id = e.source.id
        if (!bySource.has(id)) bySource.set(id, {})
        const s = bySource.get(id)
        const t = typeName[e.type]
        if (t === 'URL_REQUEST_START_JOB' && e.params?.url) {
            s.url = e.params.url
            s.method = e.params.method
        }
        if (t === 'HTTP_TRANSACTION_SEND_REQUEST_HEADERS' && e.params?.headers) {
            s.origin = e.params.headers.find((h) => h.toLowerCase().startsWith('origin:'))?.slice(8) ?? null
            s.host = e.params.headers.find((h) => h.toLowerCase().startsWith('host:'))?.slice(6) ?? null
        }
        if (t === 'HTTP_TRANSACTION_READ_RESPONSE_HEADERS' && e.params?.headers) s.status_line = e.params.headers[0]
    }
    return [...bySource.values()]
        .filter((s) => s.url && new URL(s.url).port === String(port) && !s.url.endsWith('/favicon.ico'))
        .map((s) => ({ method: s.method, url: s.url, origin: s.origin, host: s.host, status_line: s.status_line ?? null }))
}
