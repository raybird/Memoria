import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { bindFacts, checkRequest, requestHasBody, serveUrl } from '../src/server.js'

// issue-51: which requests the plain-mode HTTP API refuses before routing. Expected statuses are the
// literals of the approved Scenarios (SCN-001, SCN-002, SCN-004, SCN-006, SCN-007, SCN-008) and the
// header values the step-1 probe recorded from real callers, not recomputed with the guard's rules.
// The Host rule was revised after review-3a34aa6 (TBD-9, TBD-10): only the name is compared, never the
// port, and the address the server is actually bound to is accepted besides localhost / 127.0.0.1 / [::1].
// review-365e8d3: the bound address is accepted in Node's spelling and in the URL standard's, because a
// client that builds its request from a URL (fetch, the SDK, the adapters) sends the latter.

const PORT = 3917
// The default bind (127.0.0.1), as bindFacts reports it.
const BOUND = { checkHost: true, boundHost: '127.0.0.1' }
const jsonPost = { method: 'POST', host: `localhost:${PORT}`, contentType: 'application/json', hasBody: true, ...BOUND }

describe('checkRequest: Origin (TBD-1 (a); SCN-001, SCN-002)', () => {
    it('lets a request without Origin through', () => {
        assert.equal(checkRequest(jsonPost), null)
    })

    it('refuses any Origin with 403, naming the cross-origin check', () => {
        for (const origin of ['https://evil.example', 'null', 'http://localhost:8080', 'http://127.0.0.1:45231']) {
            const rejection = checkRequest({ ...jsonPost, origin })
            assert.equal(rejection?.status, 403, origin)
            assert.match(rejection?.error ?? '', /cross-origin/i)
            assert.match(rejection?.error ?? '', /Origin/)
        }
    })

    it('refuses the server’s own origin and an empty Origin too', () => {
        assert.equal(checkRequest({ ...jsonPost, origin: `http://localhost:${PORT}` })?.status, 403)
        assert.equal(checkRequest({ ...jsonPost, origin: '' })?.status, 403)
    })

    it('applies to GET and to a POST without body', () => {
        assert.equal(checkRequest({ method: 'GET', host: `localhost:${PORT}`, hasBody: false, ...BOUND, origin: 'https://evil.example' })?.status, 403)
        assert.equal(checkRequest({ method: 'POST', host: `localhost:${PORT}`, hasBody: false, ...BOUND, origin: 'null' })?.status, 403)
    })

    it('checks Origin before Content-Type: the probed text/plain attack gets 403, not 415', () => {
        assert.equal(checkRequest({ ...jsonPost, origin: 'https://evil.example', contentType: 'text/plain' })?.status, 403)
    })

    it('still refuses Origin when the Host check is off (SCN-008)', () => {
        assert.equal(checkRequest({ ...jsonPost, host: `memoria:${PORT}`, checkHost: false, origin: 'https://evil.example' })?.status, 403)
    })
})

describe('checkRequest: Host on a loopback bind (TBD-2 (a), TBD-9, TBD-10; SCN-004)', () => {
    const get = (host: string | undefined, boundHost = '127.0.0.1') => checkRequest({ method: 'GET', host, hasBody: false, checkHost: true, boundHost })

    it('refuses the DNS-rebinding hosts with 403, naming the Host check', () => {
        for (const host of [`evil.example:${PORT}`, `127.0.0.1.nip.io:${PORT}`]) {
            const rejection = get(host)
            assert.equal(rejection?.status, 403, host)
            assert.match(rejection?.error ?? '', /Host/)
        }
    })

    it('refuses attacker names on any port or without one (TBD-9)', () => {
        for (const host of ['evil.example:9000', 'evil.example', '127.0.0.1.evil.example:80', 'localhost.evil.example:9000', 'evil.example:3917']) {
            assert.equal(get(host)?.status, 403, host)
        }
    })

    it('accepts localhost, 127.0.0.1 and [::1] with the server port', () => {
        for (const host of [`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]) assert.equal(get(host), null, host)
    })

    it('compares the host name case-insensitively', () => {
        assert.equal(get(`LocalHost:${PORT}`), null)
    })

    // Changed by TBD-9: was 'refuses a local name with another port' (localhost:8080 → 403).
    it('accepts a local name with another port: port forwarding (TBD-9)', () => {
        for (const host of ['localhost:8080', 'localhost:9000', '127.0.0.1:9000', '[::1]:1']) assert.equal(get(host), null, host)
    })

    // Changed by TBD-9: was 'treats a Host without port as port 80' (localhost → 403 unless port 80).
    it('accepts a local name without port (TBD-9)', () => {
        for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(get(host), null, host)
    })

    it('still requires a well-formed port: digits only, one port', () => {
        for (const host of ['localhost:9000@evil.example', 'localhost:1:2', 'localhost:', 'localhost:abc', 'localhost:+80', '[::1]:', '[::1]x:80', 'evil@localhost:3917']) {
            assert.equal(get(host)?.status, 403, host)
        }
    })

    it('lets a request without Host through (HTTP/1.0 clients; browsers always send Host)', () => {
        assert.equal(get(undefined), null)
    })

    it('refuses names that only look local, and other loopback addresses than the bound one', () => {
        for (const host of [`localhost.:${PORT}`, `localhost.evil.example:${PORT}`, `127.0.0.2:${PORT}`, `[::ffff:127.0.0.1]:${PORT}`]) {
            assert.equal(get(host)?.status, 403, host)
        }
    })

    it('accepts the bound address itself, on any port (TBD-10)', () => {
        assert.equal(get(`127.0.0.2:${PORT}`, '127.0.0.2'), null)
        assert.equal(get('127.0.0.2:9000', '127.0.0.2'), null)
        assert.equal(get(`[::ffff:127.0.0.1]:${PORT}`, '[::ffff:127.0.0.1]'), null)
        assert.equal(get(`[::FFFF:127.0.0.1]:${PORT}`, '[::ffff:127.0.0.1]'), null)
        assert.equal(get(`[::ffff:7f00:1]:${PORT}`, '[::ffff:127.0.0.1]'), null)
        assert.equal(get(`evil.example:${PORT}`, '127.0.0.2')?.status, 403)
        assert.equal(get(`127.0.0.3:${PORT}`, '127.0.0.2')?.status, 403)
    })

    // Changed by review-365e8d3: [::ffff:7f00:1] with [::ffff:127.0.0.1] bound was 403, now passes.
    it('accepts the bound address only as Node spells it or as a URL spells it; other spellings are refused (TBD-10)', () => {
        // The Host name itself is never normalized: only the two spellings of the bound address pass.
        const refused: Array<[string, string]> = [
            [`[0:0:0:0:0:0:0:1]:${PORT}`, '[::1]'],
            [`[::0001]:${PORT}`, '[::1]'],
            [`127.1:${PORT}`, '127.0.0.1'],
            [`0x7f000001:${PORT}`, '127.0.0.1'],
            [`2130706433:${PORT}`, '127.0.0.1'],
            [`127.0.0.1.:${PORT}`, '127.0.0.1'],
            [`127.000.000.002:${PORT}`, '127.0.0.2'],
            [`127.2:${PORT}`, '127.0.0.2'],
            [`127.0.0.2.:${PORT}`, '127.0.0.2'],
            [`127.0.0.3:${PORT}`, '127.0.0.2'],
            [`[::ffff:127.0.0.2]:${PORT}`, '127.0.0.2'],
            [`[::ffff:127.0.0.2]:${PORT}`, '[::ffff:127.0.0.1]'],
            [`[::ffff:7f00:2]:${PORT}`, '[::ffff:127.0.0.1]'],
            [`[0:0:0:0:0:ffff:7f00:1]:${PORT}`, '[::ffff:127.0.0.1]'],
            [`127.0.0.1:${PORT}x`, '[::ffff:127.0.0.1]']
        ]
        for (const [host, boundHost] of refused) assert.equal(get(host, boundHost)?.status, 403, `${host} bound ${boundHost}`)
    })

    it('does not check Host when the server is bound to a non-loopback address (SCN-008)', () => {
        assert.equal(checkRequest({ method: 'GET', host: `memoria:${PORT}`, hasBody: false, checkHost: false }), null)
        assert.equal(checkRequest({ ...jsonPost, host: `evil.example:${PORT}`, checkHost: false }), null)
    })
})

describe('bindFacts: what the Host check knows about the listening socket (TBD-12)', () => {
    const at = (address: string, family: string) => bindFacts({ address, family, port: PORT })

    it('checks Host on a loopback bind and names the bound address, IPv6 in brackets', () => {
        assert.deepEqual(at('127.0.0.1', 'IPv4'), { checkHost: true, boundHost: '127.0.0.1' })
        assert.deepEqual(at('127.0.0.2', 'IPv4'), { checkHost: true, boundHost: '127.0.0.2' })
        assert.deepEqual(at('::1', 'IPv6'), { checkHost: true, boundHost: '[::1]' })
        assert.deepEqual(at('::ffff:127.0.0.1', 'IPv6'), { checkHost: true, boundHost: '[::ffff:127.0.0.1]' })
    })

    it('does not check Host on a non-loopback bind (SCN-008)', () => {
        for (const address of ['0.0.0.0', '::', '192.0.2.1', '::ffff:192.0.2.1']) {
            assert.deepEqual(at(address, address.includes(':') ? 'IPv6' : 'IPv4'), { checkHost: false }, address)
        }
    })

    it('checks Host when the address is unknown (not listening, or a pipe)', () => {
        assert.deepEqual(bindFacts(null), { checkHost: true })
        assert.deepEqual(bindFacts('/tmp/memoria.sock'), { checkHost: true })
    })

    // The Host a client sends for the printed URL: curl keeps it as typed, while fetch (the SDK, the
    // adapters) and browsers send new URL(...).host. review-365e8d3 found the second one refused.
    it('accepts the Host every client sends for the URL serve prints, on every loopback bind (TBD-10)', () => {
        for (const [address, family] of [['127.0.0.1', 'IPv4'], ['127.0.0.2', 'IPv4'], ['127.255.255.254', 'IPv4'], ['::1', 'IPv6'], ['::ffff:127.0.0.1', 'IPv6']]) {
            const printed = serveUrl(address, PORT)
            for (const host of [printed.replace(/^http:\/\//, ''), new URL(printed).host]) {
                assert.equal(checkRequest({ method: 'GET', host, hasBody: false, ...at(address, family) }), null, `${host} for ${printed}`)
            }
        }
        assert.equal(new URL(serveUrl('::ffff:127.0.0.1', PORT)).host, `[::ffff:7f00:1]:${PORT}`)
    })
})

describe('checkRequest: Content-Type of a POST with body (TBD-3 (b); SCN-006, SCN-007)', () => {
    const post = (contentType: string | undefined, hasBody = true) => checkRequest({ ...jsonPost, contentType, hasBody })

    it('accepts application/json with or without parameters', () => {
        assert.equal(post('application/json'), null)
        assert.equal(post('application/json; charset=utf-8'), null)
        assert.equal(post('Application/JSON'), null)
    })

    it('refuses other media types and a missing Content-Type with 415, naming the check', () => {
        for (const contentType of ['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx', undefined]) {
            const rejection = post(contentType)
            assert.equal(rejection?.status, 415, String(contentType))
            assert.match(rejection?.error ?? '', /Content-Type/)
            assert.match(rejection?.error ?? '', /application\/json/)
        }
    })

    it('does not require Content-Type on a POST without body (SCN-007)', () => {
        assert.equal(post(undefined, false), null)
        assert.equal(post('text/plain', false), null)
    })

    it('leaves non-POST methods alone', () => {
        assert.equal(checkRequest({ method: 'GET', host: `localhost:${PORT}`, contentType: 'text/plain', hasBody: true, ...BOUND }), null)
    })
})

describe('requestHasBody', () => {
    it('reads Content-Length and Transfer-Encoding without reading the body', () => {
        assert.equal(requestHasBody({}), false)
        assert.equal(requestHasBody({ 'content-length': '0' }), false)
        assert.equal(requestHasBody({ 'content-length': '95' }), true)
        assert.equal(requestHasBody({ 'transfer-encoding': 'chunked' }), true)
    })
})
