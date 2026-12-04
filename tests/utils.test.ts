import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { inDateRange, parseDaysOption, parseTopKOption, stableStringify } from '../src/core/utils.js'

describe('stableStringify', () => {
    it('orders object keys so the same value always gives the same text', () => {
        assert.equal(stableStringify({ b: 1, a: { d: [2, { y: 1, x: 0 }], c: null } }), '{"a":{"c":null,"d":[2,{"x":0,"y":1}]},"b":1}')
        assert.equal(stableStringify({ a: 1, b: 2 }), stableStringify({ b: 2, a: 1 }))
    })

    it('keeps array order and leaves scalars as JSON', () => {
        assert.equal(stableStringify([3, 1, 2]), '[3,1,2]')
        assert.equal(stableStringify('x'), '"x"')
        assert.equal(stableStringify(null), 'null')
    })
})

describe('parseTopKOption', () => {
    it('accepts integers from 1 to 100', () => {
        assert.equal(parseTopKOption('1'), 1)
        assert.equal(parseTopKOption('100'), 100)
    })

    for (const raw of ['0', '101', '2.5', 'abc', '-3']) {
        it(`rejects '${raw}' and names the allowed range`, () => {
            assert.throws(() => parseTopKOption(raw), { message: `Invalid --top-k '${raw}'. Use an integer from 1 to 100` })
        })
    }
})

describe('parseDaysOption', () => {
    it('leaves an absent option undefined and parses non-negative numbers', () => {
        assert.equal(parseDaysOption(undefined, '--days'), undefined)
        assert.equal(parseDaysOption('0', '--days'), 0)
        assert.equal(parseDaysOption('7.5', '--days'), 7.5)
    })

    it('rejects negative and non-numeric values, naming the option', () => {
        assert.throws(() => parseDaysOption('-1', '--days'), { message: "Invalid --days: expected non-negative number, got '-1'" })
        assert.throws(() => parseDaysOption('week', '--stale-days'), { message: "Invalid --stale-days: expected non-negative number, got 'week'" })
    })
})

describe('inDateRange', () => {
    const from = new Date('2026-12-01T00:00:00Z')
    const to = new Date('2026-12-31T00:00:00Z')

    it('includes both boundaries and excludes times outside them', () => {
        assert.equal(inDateRange('2026-12-01T00:00:00Z', from, to), true)
        assert.equal(inDateRange('2026-12-31T00:00:00Z', from, to), true)
        assert.equal(inDateRange('2026-11-30T23:59:59Z', from, to), false)
        assert.equal(inDateRange('2026-12-31T00:00:01Z', from, to), false)
    })

    it('treats a missing bound as open and an unparseable time as outside', () => {
        assert.equal(inDateRange('1999-01-01T00:00:00Z'), true)
        assert.equal(inDateRange('not a date', from, to), false)
    })
})
