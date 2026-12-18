import assert from 'node:assert/strict'
import {
  COMMAND_NAME,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  NO_LIVE_AGENT_TEXT,
  NO_WAITING_TEXT,
  TURN_RETRY_TEXT,
  WAIT_REASONS,
  parseInvocation,
  readTimeout,
  shouldHold,
} from '../plugin/src/protocol.js'

// Constants the Client halves rely on.
assert.equal(COMMAND_NAME, 'retry-model')
assert.equal(typeof NO_WAITING_TEXT, 'string')
assert.ok(NO_WAITING_TEXT.length > 0)
assert.equal(DEFAULT_TIMEOUT_MS, 0)
assert.equal(MIN_TIMEOUT_MS, 5_000)
assert.equal(MAX_TIMEOUT_MS, 3_600_000)
assert.deepEqual(Object.keys(WAIT_REASONS).sort(), ['aborted', 'disposed', 'superseded', 'timeout', 'unload', 'user'])

// parseInvocation splits the optional cancel flag and target Session id.
assert.deepEqual(parseInvocation(''), { cancel: false, target: undefined })
assert.deepEqual(parseInvocation(undefined), { cancel: false, target: undefined })
assert.deepEqual(parseInvocation(null), { cancel: false, target: undefined })
assert.deepEqual(parseInvocation('   '), { cancel: false, target: undefined })
assert.deepEqual(parseInvocation('cancel'), { cancel: true, target: undefined })
assert.deepEqual(parseInvocation('  cancel  '), { cancel: true, target: undefined })
assert.deepEqual(parseInvocation('cancel session-1'), { cancel: true, target: 'session-1' })
assert.deepEqual(parseInvocation('session-1'), { cancel: false, target: 'session-1' })
assert.deepEqual(parseInvocation(' session-1 '), { cancel: false, target: 'session-1' })
assert.deepEqual(parseInvocation('cancelx'), { cancel: false, target: 'cancelx' })
assert.deepEqual(parseInvocation('cancel  x  '), { cancel: true, target: 'x' })

// readTimeout clamps every raw config shape.
assert.equal(readTimeout(undefined), 0)
assert.equal(readTimeout(null), 0)
assert.equal(readTimeout({}), 0)
assert.equal(readTimeout({ timeoutMs: undefined }), 0)
assert.equal(readTimeout({ timeoutMs: 'x' }), 0)
assert.equal(readTimeout({ timeoutMs: true }), 0)
assert.equal(readTimeout({ timeoutMs: 0 }), 0)
assert.equal(readTimeout({ timeoutMs: -1 }), 0)
assert.equal(readTimeout({ timeoutMs: 4_999 }), 5_000)
assert.equal(readTimeout({ timeoutMs: 5_000 }), 5_000)
assert.equal(readTimeout({ timeoutMs: 300_000 }), 300_000)
assert.equal(readTimeout({ timeoutMs: 300_000.9 }), 300_000)
assert.equal(readTimeout({ timeoutMs: 4_000_000 }), MAX_TIMEOUT_MS)
assert.equal(readTimeout({ timeoutMs: Number.POSITIVE_INFINITY }), 0)
assert.equal(readTimeout({ timeoutMs: Number.NaN }), 0)
// A volatile reference cell unwraps through get().
assert.equal(readTimeout({ timeoutMs: { get: () => 60_000 } }), 60_000)

assert.equal(typeof NO_LIVE_AGENT_TEXT, 'string')
assert.ok(NO_LIVE_AGENT_TEXT.length > 0)
assert.equal(typeof TURN_RETRY_TEXT, 'string')
assert.ok(TURN_RETRY_TEXT.length > 0)

// shouldHold covers the decision matrix at the terminal failure boundary.
const base = { signal: { aborted: false }, failure: { code: 'SERVER' }, retryPolicy: { mode: 'normal' } }
assert.equal(shouldHold(base), true)
assert.equal(shouldHold({ ...base, downstream: { kind: 'retry' } }), false)
assert.equal(shouldHold({ ...base, downstream: undefined }), true)
assert.equal(shouldHold({ ...base, downstream: null }), true)
assert.equal(shouldHold({ ...base, signal: { aborted: true } }), false)
assert.equal(shouldHold({ ...base, failure: { code: 'ABORTED' } }), false)
assert.equal(shouldHold({ ...base, retryPolicy: { mode: 'always' } }), false)
assert.equal(shouldHold({ ...base, retryPolicy: undefined }), true)
assert.equal(shouldHold({ ...base, failure: undefined }), true)
assert.equal(shouldHold({ ...base, signal: undefined }), true)
assert.equal(shouldHold(), true)

console.log('protocol: all tests passed')
