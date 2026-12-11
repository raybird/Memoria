// issue-50 步驟 1：記下 Node 看到的 localhost 解析順序（判準本身的對照）。
import dns from 'node:dns'
import net from 'node:net'

const all = await dns.promises.lookup('localhost', { all: true })
const first = await dns.promises.lookup('localhost')
console.log(JSON.stringify({
    node: process.version,
    lookupAll: all.map((a) => a.address),
    lookupDefault: first.address,
    defaultResultOrder: dns.getDefaultResultOrder(),
    autoSelectFamily: net.getDefaultAutoSelectFamily()
}))
