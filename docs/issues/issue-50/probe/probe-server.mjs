// issue-50 步驟 1：只在指定位址監聽的最小伺服器。
// 用法：
//   node probe-server.mjs http <host> <port>
//     回 {local, remote}，讓呼叫端看出實際走的是 IPv4 還是 IPv6。
//   node probe-server.mjs forward <host> <port> <backendPort>
//     以 node:net 把連線原封轉發到 127.0.0.1:<backendPort>（現行程式的 memoria serve）。
//     轉發器只在 <host> 監聽，用來模擬「只聽 127.0.0.1」的 Memoria API。
// 監聽成功後在 stdout 印一行 ready。
import http from 'node:http'
import net from 'node:net'

const [mode, host, portText, backendText] = process.argv.slice(2)
const port = Number(portText)

let server
if (mode === 'http') {
    server = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ local: req.socket.localAddress, remote: req.socket.remoteAddress }))
    })
} else if (mode === 'forward') {
    const backendPort = Number(backendText)
    server = net.createServer((client) => {
        console.error(`forward: accepted from ${client.remoteAddress}`)
        const upstream = net.connect(backendPort, '127.0.0.1')
        client.pipe(upstream).pipe(client)
        const close = () => { client.destroy(); upstream.destroy() }
        client.on('error', close)
        upstream.on('error', close)
    })
} else {
    console.error(`unknown mode: ${mode}`)
    process.exit(2)
}

// `::` 時 Node 預設 ipv6Only=false，與改動前 `listen(port)` 的雙堆疊相同。
server.listen(port, host, () => {
    const address = server.address()
    console.log(`ready ${address.address}:${address.port}`)
})
const stop = () => server.close(() => process.exit(0))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
