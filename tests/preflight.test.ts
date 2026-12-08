import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { nodeVersionCheck } from '../src/cli/preflight.js'

// issue-46: node:sqlite needs FTS5 and the busy timeout option, both from Node 22.16.0
// (technical-analysis §7), so that is the floor preflight enforces.
describe('nodeVersionCheck', () => {
    const status = (v: string) => nodeVersionCheck(v).status

    it('rejects Node 20, which has no node:sqlite', () => {
        assert.equal(status('20.19.0'), 'fail')
    })

    it('rejects Node 22 before 22.16, whose node:sqlite lacks FTS5 and the busy timeout', () => {
        assert.equal(status('22.15.1'), 'fail')
        assert.equal(status('22.5.0'), 'fail')
    })

    it('accepts 22.16 and every later release line', () => {
        for (const v of ['22.16.0', '22.20.0', '23.0.0', '24.23.0']) assert.equal(status(v), 'pass', v)
    })

    it('names the floor in the fix it offers', () => {
        assert.match(nodeVersionCheck('20.19.0').fix ?? '', /22\.16/)
        assert.equal(nodeVersionCheck('22.16.0').fix, undefined)
    })
})
