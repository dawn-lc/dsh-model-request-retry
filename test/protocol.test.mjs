import assert from 'node:assert/strict'
import {
  COMMAND_NAME,
  DEFAULT_KEYWORD_RETRY_MAX,
  DEFAULT_TIMEOUT_MS,
  KEYWORD_RETRY_FAILURE_CODE,
  KEYWORD_RETRY_POLICY_KEY,
  MAX_KEYWORD_COUNT,
  MAX_KEYWORD_RETRY,
  MAX_KEYWORD_TEXT_LENGTH,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  NO_LIVE_AGENT_TEXT,
  NO_WAITING_TEXT,
  REQUEST_SNAPSHOT_PATH,
  TURN_RETRY_TEXT,
  WAIT_REASONS,
  autoRetryCategory,
  failureKeywordText,
  findKeyword,
  parseInvocation,
  parseKeywordList,
  readAutoRetry,
  readKeywordRetry,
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

// Auto-retry defaults and clamping.
assert.deepEqual(readAutoRetry(undefined), { maxRetries: 3, initialDelayMs: 1_000, maxDelayMs: 8_000 })
assert.deepEqual(readAutoRetry({ autoRetryMax: 0, autoRetryInitialDelayMs: 0, autoRetryMaxDelayMs: 0 }), { maxRetries: 0, initialDelayMs: 0, maxDelayMs: 0 })
assert.deepEqual(readAutoRetry({ autoRetryMax: 99, autoRetryInitialDelayMs: 999_999, autoRetryMaxDelayMs: 999_999 }), { maxRetries: 10, initialDelayMs: 600_000, maxDelayMs: 600_000 })
assert.deepEqual(readAutoRetry({ autoRetryMax: 'bad', autoRetryInitialDelayMs: null, autoRetryMaxDelayMs: {} }), { maxRetries: 3, initialDelayMs: 1_000, maxDelayMs: 8_000 })

// Auto-retry categories: network/transient and request parameters are eligible;
// billing, auth, content, context, config, and abort are never auto-retried.
assert.equal(autoRetryCategory({ message: '510 upstream', code: 'INVALID_REQUEST', status: 510 }), 'network')
assert.equal(autoRetryCategory({ message: '400 invalid request', code: 'INVALID_REQUEST', status: 400 }), 'parameters')
assert.equal(autoRetryCategory({ message: 'connection reset', code: 'TRANSPORT' }), 'network')
assert.equal(autoRetryCategory({ message: 'timed out', code: 'TIMEOUT' }), 'network')
assert.equal(autoRetryCategory({ message: 'rate limited', code: 'RATE_LIMIT' }), 'network')
assert.equal(autoRetryCategory({ message: 'unknown upstream error', code: 'UNKNOWN' }), 'non-billing')
assert.equal(autoRetryCategory({ message: 'HTTP 502', code: 'HTTP_502' }), 'non-billing')
assert.equal(autoRetryCategory({ message: 'invalid tool args', code: 'INVALID_TOOL_ARGUMENTS' }), 'parameters')
assert.equal(autoRetryCategory({ message: 'insufficient balance', code: 'QUOTA' }), null)
assert.equal(autoRetryCategory({ message: 'account quota', code: 'ACCOUNT_QUOTA' }), null)
assert.equal(autoRetryCategory({ message: 'billing required', code: 'SERVER' }), null)
assert.equal(autoRetryCategory({ message: 'invalid api key', code: 'AUTH' }), null)
assert.equal(autoRetryCategory({ message: 'content policy', code: 'CONTENT_REFUSED' }), null)
assert.equal(autoRetryCategory({ message: 'Input text data may contain inappropriate content', code: 'INVALID_REQUEST', status: 400 }), null)
assert.equal(autoRetryCategory({ message: 'context window exceeded', code: 'CONTEXT_WINDOW_EXCEEDED' }), null)
assert.equal(autoRetryCategory({ message: 'invalid config', code: 'INVALID_CONFIG' }), null)
assert.equal(autoRetryCategory({ message: 'aborted', code: 'ABORTED' }), null)
assert.equal(autoRetryCategory({ message: 'payment required', code: 'HTTP_402', status: 402 }), null)
assert.equal(autoRetryCategory({ message: 'bad gateway', code: 'HTTP_502', status: 502 }), 'network')
assert.equal(autoRetryCategory(null), null)
assert.equal(autoRetryCategory({}), null)

// Keyword retries: constants, list parsing, config clamping, and matching.
assert.equal(DEFAULT_KEYWORD_RETRY_MAX, 1)
assert.equal(MAX_KEYWORD_RETRY, 10)
assert.equal(MAX_KEYWORD_COUNT, 100)
assert.equal(KEYWORD_RETRY_POLICY_KEY, 'model-request-retry:keyword')
assert.equal(KEYWORD_RETRY_FAILURE_CODE, 'KEYWORD_MATCH')
assert.equal(typeof MAX_KEYWORD_TEXT_LENGTH, 'number')

assert.deepEqual(parseKeywordList(undefined), [])
assert.deepEqual(parseKeywordList(null), [])
assert.deepEqual(parseKeywordList(''), [])
assert.deepEqual(parseKeywordList('   , ,;  '), [])
assert.deepEqual(parseKeywordList('alpha, beta，gamma；delta; epsilon\nzeta、eta'), ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta'])
assert.deepEqual(parseKeywordList('  bad word ,  other  '), ['bad word', 'other'])
assert.deepEqual(parseKeywordList('Error, error, ERROR, 失败, 失败'), ['Error', '失败'])
assert.deepEqual(parseKeywordList(['a', 1, null, 'b']), ['a', 'b'])
assert.equal(parseKeywordList(Array.from({ length: 150 }, (_, index) => 'k' + index)).length, 100)

assert.deepEqual(readKeywordRetry(undefined), { maxRetries: 1, keywords: [], raw: '' })
assert.deepEqual(readKeywordRetry({ keywordRetryMax: 0, keywordRetryKeywords: 'a, b' }), { maxRetries: 0, keywords: ['a', 'b'], raw: 'a, b' })
assert.deepEqual(readKeywordRetry({ keywordRetryMax: 99, keywordRetryKeywords: ' x , X , y ' }), { maxRetries: 10, keywords: ['x', 'y'], raw: 'x , X , y' })
assert.equal(readKeywordRetry({ keywordRetryMax: -5 }).maxRetries, 0)
assert.equal(readKeywordRetry({ keywordRetryMax: 2.9 }).maxRetries, 2)
assert.equal(readKeywordRetry({ keywordRetryMax: 'bad' }).maxRetries, 1)
assert.equal(readKeywordRetry({ keywordRetryMax: Number.NaN }).maxRetries, 1)
assert.equal(readKeywordRetry({ keywordRetryMax: { get: () => 4 } }).maxRetries, 4)
assert.deepEqual(readKeywordRetry({ keywordRetryKeywords: ['foo', 'bar'] }).keywords, ['foo', 'bar'])
assert.equal(readKeywordRetry({ keywordRetryKeywords: ['foo', 'bar'] }).raw, 'foo, bar')
assert.equal(readKeywordRetry({ keywordRetryKeywords: 'x'.repeat(5000) }).raw.length, MAX_KEYWORD_TEXT_LENGTH)
assert.deepEqual(readKeywordRetry({ keywordRetryKeywords: { get: () => 'wrapped' } }).keywords, ['wrapped'])

assert.equal(findKeyword('Hello World', ['world']), 'world')
assert.equal(findKeyword('The ERROR happened', 'error'), 'error')
assert.equal(findKeyword('line one\nbadword\nline three', ['badword']), 'badword')
assert.equal(findKeyword('这个问题包含敏感词在内', ['无关', '敏感词']), '敏感词')
assert.equal(findKeyword('nothing here', ['missing']), null)
assert.equal(findKeyword('', ['x']), null)
assert.equal(findKeyword('abc', []), null)
assert.equal(findKeyword('abc', ''), null)
assert.equal(findKeyword('abc', ['', '  ']), null)
assert.equal(findKeyword(null, ['x']), null)
assert.equal(REQUEST_SNAPSHOT_PATH, '/api/local/dsh-model-request-retry/request', 'the local snapshot route stays in sync with the Client')
assert.ok(REQUEST_SNAPSHOT_PATH.startsWith('/api/local/'), 'the route lives on the authenticated local connection channel')
// Failed attempts: the searchable error body is the code and message that
// provider adapters fold the provider's error payload into.
const inspectionFailure = { code: 'INVALID_REQUEST', message: '400 data: {"error":{"code":"data_inspection_failed","message":"Input text data may contain inappropriate content"}}' }
assert.equal(findKeyword(failureKeywordText(inspectionFailure), ['data_inspection_failed']), 'data_inspection_failed', 'provider error payload keywords match')
assert.equal(findKeyword(failureKeywordText(inspectionFailure), ['INVALID_REQUEST']), 'INVALID_REQUEST', 'the neutral failure code is searchable too')
assert.equal(findKeyword(failureKeywordText(inspectionFailure), ['inappropriate CONTENT']), 'inappropriate CONTENT', 'failure matching is case-insensitive')
assert.ok(failureKeywordText(inspectionFailure).includes(inspectionFailure.message))
assert.ok(failureKeywordText(inspectionFailure).includes(inspectionFailure.code))
assert.equal(failureKeywordText(null), '')
assert.equal(failureKeywordText(undefined), '')
assert.equal(failureKeywordText('plain'), '')
assert.equal(failureKeywordText({}), '')
assert.equal(failureKeywordText({ code: '', message: '' }), '')
assert.equal(failureKeywordText({ message: 'only message' }), 'only message')

console.log('protocol: all tests passed')
