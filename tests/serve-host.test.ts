import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { isLoopbackHost, resolveServeHost, serveUrl } from '../src/server.js'

// issue-50: which address `memoria serve` binds. Expected values are literals from the approved
// Scenarios (SCN-005, SCN-008, SCN-009), not recomputed with the resolver's own rules.

describe('resolveServeHost precedence (SCN-005)', () => {
    it('defaults to 127.0.0.1 when neither --host nor MEMORIA_HOST is given', () => {
        assert.deepEqual(resolveServeHost({}), { host: '127.0.0.1', source: 'default' })
    })

    it('treats an empty MEMORIA_HOST as unset', () => {
        assert.deepEqual(resolveServeHost({ env: '' }), { host: '127.0.0.1', source: 'default' })
    })

    it('uses MEMORIA_HOST when --host is absent', () => {
        assert.deepEqual(resolveServeHost({ env: '0.0.0.0' }), { host: '0.0.0.0', source: 'env' })
    })

    it('lets --host override MEMORIA_HOST in both directions', () => {
        assert.deepEqual(resolveServeHost({ env: '0.0.0.0', flag: '127.0.0.1' }), { host: '127.0.0.1', source: 'flag' })
        assert.deepEqual(resolveServeHost({ env: '127.0.0.1', flag: '0.0.0.0' }), { host: '0.0.0.0', source: 'flag' })
    })

    it('accepts an IPv6 literal', () => {
        assert.deepEqual(resolveServeHost({ flag: '::1' }), { host: '::1', source: 'flag' })
    })
})

describe('resolveServeHost validation (SCN-008)', () => {
    it('rejects a --host value that is not an IP, naming the value, the source and the reason', () => {
        assert.throws(() => resolveServeHost({ flag: 'not-an-ip' }), (error: Error) => {
            assert.match(error.message, /not-an-ip/)
            assert.match(error.message, /--host/)
            assert.match(error.message, /不是 IP 位址/)
            return true
        })
    })

    it('rejects an out-of-range MEMORIA_HOST, naming the value, the source and the reason', () => {
        assert.throws(() => resolveServeHost({ env: '999.1.1.1' }), (error: Error) => {
            assert.match(error.message, /999\.1\.1\.1/)
            assert.match(error.message, /MEMORIA_HOST/)
            assert.match(error.message, /不是 IP 位址/)
            return true
        })
    })

    it('rejects host names, localhost included, from either source', () => {
        assert.throws(() => resolveServeHost({ flag: 'localhost' }), /localhost.*不是 IP 位址|不是 IP 位址.*localhost/)
        assert.throws(() => resolveServeHost({ env: 'localhost' }), /MEMORIA_HOST/)
    })
})

describe('resolveServeHost in --ui mode (SCN-009)', () => {
    it('rejects an explicit --host', () => {
        assert.throws(() => resolveServeHost({ ui: true, flag: '0.0.0.0' }), (error: Error) => {
            assert.match(error.message, /--ui/)
            assert.match(error.message, /127\.0\.0\.1/)
            assert.match(error.message, /--host/)
            return true
        })
        assert.throws(() => resolveServeHost({ ui: true, flag: '127.0.0.1' }), /--ui/)
    })

    it('ignores MEMORIA_HOST and stays on 127.0.0.1', () => {
        assert.deepEqual(resolveServeHost({ ui: true, env: '0.0.0.0' }), { host: '127.0.0.1', source: 'default' })
    })
})

describe('isLoopbackHost (SCN-007 warning condition)', () => {
    it('treats 127.0.0.0/8 and ::1 as loopback', () => {
        assert.equal(isLoopbackHost('127.0.0.1'), true)
        assert.equal(isLoopbackHost('127.5.5.5'), true)
        assert.equal(isLoopbackHost('::1'), true)
    })

    it('treats wildcard and other addresses as not loopback', () => {
        assert.equal(isLoopbackHost('0.0.0.0'), false)
        assert.equal(isLoopbackHost('::'), false)
        assert.equal(isLoopbackHost('192.0.2.1'), false)
    })
})

describe('serveUrl (SCN-001, SCN-007 startup message)', () => {
    it('prints the bound address, bracketing IPv6', () => {
        assert.equal(serveUrl('127.0.0.1', 3917), 'http://127.0.0.1:3917')
        assert.equal(serveUrl('0.0.0.0', 28917), 'http://0.0.0.0:28917')
        assert.equal(serveUrl('::1', 3917), 'http://[::1]:3917')
    })
})
