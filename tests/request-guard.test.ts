import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { checkRequest, requestHasBody } from '../src/server.js'

// issue-51: which requests the plain-mode HTTP API refuses before routing. Expected statuses are the
// literals of the approved Scenarios (SCN-001, SCN-002, SCN-004, SCN-006, SCN-007, SCN-008) and the
// header values the step-1 probe recorded from real callers, not recomputed with the guard's rules.

const PORT = 3917
const jsonPost = { method: 'POST', host: `localhost:${PORT}`, contentType: 'application/json', hasBody: true, port: PORT, checkHost: true }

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
        assert.equal(checkRequest({ method: 'GET', host: `localhost:${PORT}`, hasBody: false, port: PORT, checkHost: true, origin: 'https://evil.example' })?.status, 403)
        assert.equal(checkRequest({ method: 'POST', host: `localhost:${PORT}`, hasBody: false, port: PORT, checkHost: true, origin: 'null' })?.status, 403)
    })

    it('checks Origin before Content-Type: the probed text/plain attack gets 403, not 415', () => {
        assert.equal(checkRequest({ ...jsonPost, origin: 'https://evil.example', contentType: 'text/plain' })?.status, 403)
    })

    it('still refuses Origin when the Host check is off (SCN-008)', () => {
        assert.equal(checkRequest({ ...jsonPost, host: `memoria:${PORT}`, checkHost: false, origin: 'https://evil.example' })?.status, 403)
    })
})

describe('checkRequest: Host on a loopback bind (TBD-2 (a); SCN-004)', () => {
    const get = (host: string | undefined, port = PORT) => checkRequest({ method: 'GET', host, hasBody: false, port, checkHost: true })

    it('refuses the DNS-rebinding hosts with 403, naming the Host check', () => {
        for (const host of [`evil.example:${PORT}`, `127.0.0.1.nip.io:${PORT}`]) {
            const rejection = get(host)
            assert.equal(rejection?.status, 403, host)
            assert.match(rejection?.error ?? '', /Host/)
        }
    })

    it('accepts localhost, 127.0.0.1 and [::1] with the server port', () => {
        for (const host of [`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]) assert.equal(get(host), null, host)
    })

    it('compares the host name case-insensitively', () => {
        assert.equal(get(`LocalHost:${PORT}`), null)
    })

    it('refuses a local name with another port', () => {
        assert.equal(get('localhost:8080')?.status, 403)
    })

    it('treats a Host without port as port 80', () => {
        assert.equal(get('localhost', 80), null)
        assert.equal(get('localhost')?.status, 403)
    })

    it('lets a request without Host through (HTTP/1.0 clients; browsers always send Host)', () => {
        assert.equal(get(undefined), null)
    })

    it('refuses names that only look local', () => {
        for (const host of [`localhost.:${PORT}`, `localhost.evil.example:${PORT}`, `127.0.0.2:${PORT}`, `[::ffff:127.0.0.1]:${PORT}`]) {
            assert.equal(get(host)?.status, 403, host)
        }
    })

    it('does not check Host when the server is bound to a non-loopback address (SCN-008)', () => {
        assert.equal(checkRequest({ method: 'GET', host: `memoria:${PORT}`, hasBody: false, port: PORT, checkHost: false }), null)
        assert.equal(checkRequest({ ...jsonPost, host: `evil.example:${PORT}`, checkHost: false }), null)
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
        assert.equal(checkRequest({ method: 'GET', host: `localhost:${PORT}`, contentType: 'text/plain', hasBody: true, port: PORT, checkHost: true }), null)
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
