import assert from 'node:assert/strict'
import { loadClient, mountClient } from './support/client-harness.mjs'
import { NO_LIVE_AGENT_TEXT, NO_WAITING_TEXT } from '../plugin/src/protocol.js'

const plugin = loadClient()
assert.equal(plugin.inject.join(','), 'slots,sessions,uiConversation,locale,remote,remote.commands')
const captured = mountClient(plugin)
const definition = captured.definition
assert.equal(definition.kind, 'model-request-retry')
assert.equal(definition.target, 'chat')

// Locale + slot registration.
assert.equal(captured.namespace, 'model-request-retry')
const dictionaries = captured.dictionaries
assert.equal(Object.keys(dictionaries).sort().join(','), 'de,en,es,fr,ja,pt,ru,zh')
for (const [locale, dict] of Object.entries(dictionaries)) {
  assert.ok(dict['message.title'].length > 0, `${locale} has a title`)
}
const keysOf = (dict) => Object.keys(dict).sort().join(',')
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.zh))
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.ja))
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.es))
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.fr))
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.de))
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.ru))
assert.equal(keysOf(dictionaries.en), keysOf(dictionaries.pt))
assert.ok(dictionaries.en['message.auth'].length > 0)
assert.equal(captured.slot.options.key, 'model-request-retry')
assert.equal(captured.slot.options.locale, 'model-request-retry')
assert.equal(captured.configFormNamespace, 'model-request-retry')
assert.equal(captured.configFormNamespaces.join(','), 'model-request-retry')
assert.equal(captured.slots['plugins.bundle.config'].options.key, 'dsh-model-request-retry')
assert.equal(captured.slots['plugins.bundle.config'].options.locale, 'model-request-retry')
assert.equal(typeof captured.slots['plugins.bundle.config'].component, 'function')

// The command bridge addresses the Host command for the right Session.
const bridge = captured.slot.options.inject('session-9')
await bridge.retry('retry')
await bridge.retry('cancel')
assert.equal(JSON.stringify(captured.calls), JSON.stringify([
  ['session-9', '/retry-model', []],
  ['session-9', '/retry-model cancel', []],
]))

// Subagent conversations execute the command on their ordinary ancestor and
// pass the waiting child Session id as an argument.
const addresses = new Map([
  ['session-child', { parentSessionId: 'session-parent', childSessionId: 'session-child', mode: 'continuable' }],
  ['session-nested', { parentSessionId: 'session-child', childSessionId: 'session-nested', mode: 'continuable' }],
])
const subagentCaptured = mountClient(plugin, {
  subagentAddress: (id) => addresses.get(id),
})
const childBridge = subagentCaptured.slot.options.inject('session-child')
await childBridge.retry('retry')
await childBridge.retry('cancel')
assert.equal(JSON.stringify(subagentCaptured.calls), JSON.stringify([
  ['session-parent', '/retry-model session-child', []],
  ['session-parent', '/retry-model cancel session-child', []],
]))
const nestedBridge = subagentCaptured.slot.options.inject('session-nested')
await nestedBridge.retry('retry')
assert.equal(JSON.stringify(subagentCaptured.calls.at(-1)), JSON.stringify(['session-parent', '/retry-model session-nested', []]))

// An ancestor cycle falls back to the displayed Session without hanging.
const cycleCaptured = mountClient(plugin, {
  subagentAddress: (id) => (id === 'session-cycle' ? { parentSessionId: 'session-cycle' } : undefined),
})
const cycleBridge = cycleCaptured.slot.options.inject('session-cycle')
await cycleBridge.retry('retry')
assert.equal(JSON.stringify(cycleCaptured.calls.at(-1)), JSON.stringify(['session-cycle', '/retry-model', []]))

// A chain longer than the bound falls back to the displayed Session.
const deepIds = Array.from({ length: 80 }, (_, index) => `deep-${index}`)
const deepCaptured = mountClient(plugin, {
  subagentAddress: (id) => {
    const index = deepIds.indexOf(id)
    return index >= 0 && index + 1 < deepIds.length ? { parentSessionId: deepIds[index + 1] } : undefined
  },
})
const deepBridge = deepCaptured.slot.options.inject(deepIds[0])
await deepBridge.retry('retry')
assert.equal(JSON.stringify(deepCaptured.calls.at(-1)), JSON.stringify([deepIds[0], '/retry-model', []]))

// Throwing lookups behave like missing addresses.
const throwingCaptured = mountClient(plugin, {
  subagentAddress: () => { throw new Error('lookup refused') },
})
const throwingBridge = throwingCaptured.slot.options.inject('session-x')
await throwingBridge.retry('retry')
assert.equal(JSON.stringify(throwingCaptured.calls.at(-1)), JSON.stringify(['session-x', '/retry-model', []]))

function turnStart(turn = 1) {
  return { type: 'turn/start', seq: 1, time: 1, data: { turn } }
}

function attempt(seq, failure, turn = 1, step = 1) {
  const stream = failure === null ? [] : [{
    type: 'chunk',
    time: seq,
    chunk: {
      type: 'finish',
      reason: failure === 'aborted'
        ? { kind: 'aborted', failure: { message: 'stopped', code: 'ABORTED' } }
        : { kind: 'error', failure },
    },
  }]
  return { type: 'assistant/attempt', seq, time: seq, data: { turn, step, stream } }
}

function matchAndStart(definition, event) {
  const match = definition.match(event)
  assert.notEqual(match, null)
  const start = definition.start({}, { event, location: { kind: 'turn' } })
  return { match, state: start }
}

function viewNode(definition, state, event, turn = 1) {
  const match = definition.match(event)
  const next = definition.update({ state }, { event, location: { kind: 'step' } })
  return {
    match,
    state: next,
    node: definition.buildViewNode({
      key: `model-request-retry:${turn}`,
      id: String(turn),
      state: next,
      start: { location: { kind: 'turn' } },
    }),
  }
}

// Nothing renders before a failure.
const initial = matchAndStart(definition, turnStart())
same(initial.match, { id: '1', role: 'start' })
assert.equal(definition.buildViewNode({
  key: 'model-request-retry:1', id: '1', state: initial.state, start: { location: { kind: 'turn' } },
}), null)

// A terminal error attempt materializes a visible row carrying the failure.
const failed = viewNode(definition, initial.state, attempt(10, { message: 'upstream 500', code: 'SERVER' }))
same(failed.match, { id: '1', role: 'update' })
assert.equal(failed.node.visibility, 'visible')
assert.equal(failed.node.kind, 'model-request-retry')
same(failed.node.data.failure, { message: 'upstream 500', code: 'SERVER' })
assert.equal(failed.node.anchorSeq, 10)
assert.equal(failed.node.groupTree, 'turn')

// An automatic retry hides the row without withdrawing the node.
const autoRetry = viewNode(definition, failed.state, { type: 'llm/retry', seq: 11, time: 11, data: { turn: 1, step: 1 } })
assert.ok(autoRetry.match)
assert.equal(autoRetry.node.visibility, 'hidden')
assert.equal(autoRetry.node.key, 'model-request-retry:1')

// A started retry also keeps the row hidden.
const retryStarted = viewNode(definition, autoRetry.state, {
  type: 'llm/retry-started', seq: 12, time: 12, data: { turn: 1, step: 1, retryId: 'r1', retry: 2 },
})
assert.equal(retryStarted.node.visibility, 'hidden')

// A later failure in the same turn re-shows the same node.
const failedAgain = viewNode(definition, retryStarted.state, attempt(20, { message: 'timeout', code: 'TIMEOUT' }))
assert.equal(failedAgain.node.visibility, 'visible')
assert.equal(failedAgain.node.data.failure.code, 'TIMEOUT')

// Aborted attempts are not reported as manual-retry candidates.
const afterAbort = viewNode(definition, failedAgain.state, attempt(21, 'aborted'))
assert.equal(definition.match({ type: 'assistant/attempt', seq: 21, data: { turn: 1, step: 1, stream: [] } }).role, 'update')
assert.equal(afterAbort.node.visibility, 'hidden')

// A successful message settles and hides.
const succeeded = viewNode(definition, failed.state, { type: 'assistant/message', seq: 30, time: 30, data: { turn: 1, step: 1 } })
assert.equal(succeeded.node.visibility, 'hidden')

// A failed turn keeps the row after the turn ends, so the user can still
// choose a post-turn retry. The failure is promoted to `mode: 'turn'`.
const ended = viewNode(definition, failed.state, { type: 'turn/end', seq: 40, time: 40, data: { turn: 1, reason: { kind: 'error' } } })
assert.equal(ended.node.visibility, 'visible')
assert.equal(ended.node.data.mode, 'turn')
same(ended.node.data.failure, { message: 'upstream 500', code: 'SERVER' })

// A later successful/completed turn still hides the row.
const completed = viewNode(definition, failed.state, { type: 'turn/end', seq: 41, time: 41, data: { turn: 1, reason: { kind: 'completed' } } })
assert.equal(completed.node.visibility, 'hidden')

// Unrelated events do not match.
assert.equal(definition.match({ type: 'tool/call', seq: 50, data: { turn: 1, step: 1 } }), null)
assert.equal(definition.match({ type: 'user/message', seq: 51, data: {} }), null)

// Packed delta runs before the finish chunk do not hide the failure.
const packedStream = [
  { type: 'text-chunks', time0: 1, index: 0, dt: [5], texts: ['partial'] },
  { type: 'chunk', time: 6, chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'midstream', code: 'SERVER' } } } },
]
const packedEvent = { type: 'assistant/attempt', seq: 60, time: 60, data: { turn: 1, step: 1, stream: packedStream } }
const packed = viewNode(definition, initial.state, packedEvent)
assert.equal(packed.node.visibility, 'visible')
same(packed.node.data.failure, { message: 'midstream', code: 'SERVER' })

console.log('client half: all tests passed')

// --- No-start history fallback --------------------------------------------
// A window that begins inside the turn has no start Match; the assembler keeps
// the update Matches, and the definition recovers its state from them.
function fallbackContext(events) {
  return {
    key: 'model-request-retry:1',
    id: '1',
    matches: events.map((event) => ({ event, role: 'update', location: { kind: 'step' } })),
    start: undefined,
    state: undefined,
  }
}

const noStart = fallbackContext([
  attempt(10, { message: 'upstream 500', code: 'SERVER' }),
])
const recovered = definition.buildViewNode(noStart)
assert.equal(recovered.visibility, 'visible')
same(recovered.data.failure, { message: 'upstream 500', code: 'SERVER' })
assert.equal(recovered.data.seq, 10)
assert.equal(recovered.location.kind, 'step')

// The latest failure wins when several attempts sit in the window.
const laterFailure = fallbackContext([
  attempt(10, { message: 'upstream 500', code: 'SERVER' }),
  attempt(20, { message: 'timeout', code: 'TIMEOUT' }),
])
const recoveredLater = definition.buildViewNode(laterFailure)
assert.equal(recoveredLater.data.failure.code, 'TIMEOUT')
assert.equal(recoveredLater.data.seq, 20)

// A window whose attempts all aborted recovers nothing.
const abortedOnly = fallbackContext([attempt(10, 'aborted')])
assert.equal(definition.buildViewNode(abortedOnly), null)

// A turn that failed before an attempt (thrown/pre-attempt) still recovers its
// failure from the durable turn/end reason.
const turnEndOnly = fallbackContext([{
  type: 'turn/end',
  seq: 70,
  time: 70,
  data: {
    turn: 1,
    reason: {
      kind: 'error',
      error: { message: '400 inappropriate content', code: 'INVALID_REQUEST', status: 400 },
    },
  },
}])
const recoveredTurnEnd = definition.buildViewNode(turnEndOnly)
assert.equal(recoveredTurnEnd.visibility, 'visible')
assert.equal(recoveredTurnEnd.data.mode, 'turn')
same(recoveredTurnEnd.data.failure, { message: '400 inappropriate content', code: 'INVALID_REQUEST' })

// A started Context keeps its own state; fallback never overrides it.
const started = viewNode(definition, initial.state, attempt(10, { message: 'first', code: 'SERVER' }))
assert.equal(started.node.data.failure.message, 'first')

console.log('client half: no-start fallback tests passed')

// --- Row rendering and action wiring -------------------------------------
// A hook harness that keeps the reveal gate open and lets the test inspect
// the returned React tree without a real renderer.
const hookState = { index: 0, values: [] }
const renderReact = {
  Fragment: 'Fragment',
  createElement: (type, props, ...children) => {
    const { children: propChildren, ...rest } = props ?? {}
    return { type, props: rest, children: children.length > 0 ? children : (propChildren ?? []) }
  },
  useState(initial) {
    const index = hookState.index++
    if (!(index in hookState.values)) hookState.values[index] = initial
    return [hookState.values[index], (next) => {
      hookState.values[index] = typeof next === 'function' ? next(hookState.values[index]) : next
    }]
  },
  useEffect() {},
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  memo: (component) => component,
}
const renderPlugin = loadClient(renderReact)
const rendered = mountClient(renderPlugin)
const translate = (key) => rendered.dictionaries.en[key]
const Row = rendered.slot.component

function renderRow({
  visibility = 'visible',
  failure = { message: 'HTTP 502', code: 'SERVER' },
  seq = 7,
  mode = 'step',
  states = [true, null, null, false],
  retry,
} = {}) {
  hookState.index = 0
  hookState.values = [...states]
  return Row({
    node: { visibility, data: { seq, failure, mode } },
    t: translate,
    retry: retry ?? (async () => ({ ok: true, value: { result: { kind: 'success' } } })),
  })
}

function childrenOf(node) {
  if (node === null || node === undefined) return []
  const children = node.children
  if (children === undefined || children === null) return []
  return Array.isArray(children) ? children : [children]
}

function collect(node, predicate, found = []) {
  if (node === null || node === undefined) return found
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, found)
    return found
  }
  if (typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  for (const child of childrenOf(node)) collect(child, predicate, found)
  return found
}

function textOf(node) {
  const parts = []
  const visit = (value) => {
    if (value === null || value === undefined) return
    if (Array.isArray(value)) { value.forEach(visit); return }
    if (typeof value === 'string' || typeof value === 'number') { parts.push(String(value)); return }
    if (typeof value === 'object') childrenOf(value).forEach(visit)
  }
  visit(node)
  return parts.join('')
}

const { primitivesStub } = await import('./support/client-harness.mjs')

// Hidden and not-yet-revealed rows render nothing.
assert.equal(renderRow({ visibility: 'hidden' }), null)
assert.equal(renderRow({ states: [false, null, null] }), null)

// A visible failure is a DSH FailureNotice with the retry action, followed by
// a shared ghost Button for Dismiss. Both sit in one scoped flex row so the
// Dismiss control stays on the right of the notice rather than falling below
// the card as a stray block. The row renders the scoped stylesheet itself:
// 3.0.1/3.0.2 emitted it only from the settings card, which is not mounted
// while reading a conversation, so the row classes had no rules in the app.
const noticeOf = (tree) => collect(tree, node => node.type === primitivesStub.FailureNotice)
const buttonsOf = (tree) => collect(tree, node => node.type === primitivesStub.Button)
const statusOf = (tree) => collect(tree, node => node.props !== undefined && node.props.className === 'dsh-mrr-failure-status')
const row = renderRow()
assert.equal(row.type, 'div')
assert.equal(row.props.role, 'group')
assert.equal(row.props.className, 'dsh-mrr-failure')
assert.equal(row.props['aria-label'], 'Model request failed')
assert.equal(row.props['data-model-request-retry'], 7)
const rowKids = row.children.flat(Infinity)
assert.equal(rowKids.length, 4, 'the scoped style, the notice, the trailing action slot and the request panel are the row children')
assert.equal(rowKids[0].type, 'style', 'the conversation row carries its own scoped stylesheet')
assert.equal(typeof rowKids[0].children, 'string')
for (const rule of ['.dsh-mrr-failure{', '.dsh-mrr-failure-notice{', '.dsh-mrr-failure-dismiss{', '.dsh-mrr-settings{']) {
  assert.ok(rowKids[0].children.includes(rule), 'row stylesheet includes ' + rule)
}
const notices = noticeOf(row)
assert.equal(notices.length, 1)
assert.equal(notices[0].props.className, 'dsh-mrr-failure-notice')
assert.equal(rowKids[1], notices[0])
assert.match(notices[0].props.message, /Model request failed/)
assert.match(notices[0].props.message, /HTTP 502/)
assert.match(notices[0].props.message, /SERVER/)
assert.equal(notices[0].props.retryLabel, 'Retry')
assert.equal(notices[0].props.retryDisabled, false)
assert.equal(notices[0].props.retryBusy, false)
const dismissNodes = buttonsOf(row)
assert.equal(dismissNodes.length, 1)
assert.equal(rowKids[2], dismissNodes[0])
assert.equal(dismissNodes[0].props.className, 'dsh-mrr-failure-dismiss')
assert.equal(textOf(dismissNodes[0]), 'Dismiss')

// An AUTH failure never displays the raw provider message.
const authRow = renderRow({ failure: { message: 'sk-secret-credential', code: 'AUTH' } })
const authNotice = noticeOf(authRow)[0].props.message
assert.ok(!authNotice.includes('sk-secret-credential'), 'AUTH message never renders')
assert.match(authNotice, /rejected the credentials/)
assert.match(authNotice, /AUTH/)

// An empty non-AUTH message falls back to the generic explanation.
const emptyRow = renderRow({ failure: { message: '', code: 'SERVER' } })
assert.match(noticeOf(emptyRow)[0].props.message, /did not complete/)

// Retry dispatches the host command and hides the row after success.
const retryCalls = []
const retryRow = renderRow({ retry: async (action) => {
  retryCalls.push(action)
  return { ok: true, value: { result: { kind: 'success' } } }
} })
noticeOf(retryRow)[0].props.onRetry()
await Promise.resolve()
await Promise.resolve()
assert.deepEqual(retryCalls, ['retry'])
assert.equal(hookState.values[1], null)
assert.equal(hookState.values[3], true)

// Dismiss dispatches the cancel argument.
const dismissCalls = []
const dismissRow = renderRow({ retry: async (action) => {
  dismissCalls.push(action)
  return { ok: true, value: { result: { kind: 'success' } } }
} })
buttonsOf(dismissRow)[0].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.deepEqual(dismissCalls, ['cancel'])

// While a cancel crosses the wire the dismiss control gives way to a status
// line, and the notice's retry action is locked.
const stoppingRow = renderRow({ states: [true, 'cancel', null, false] })
assert.equal(buttonsOf(stoppingRow).length, 0)
assert.equal(noticeOf(stoppingRow)[0].props.retryDisabled, true)
assert.ok(textOf(stoppingRow).includes('Stopping'))
const stoppingKids = stoppingRow.children.flat(Infinity)
assert.equal(stoppingKids.length, 4, 'the stopping row keeps its stylesheet, notice, trailing status and request panel')
assert.equal(stoppingKids[0].type, 'style')
assert.equal(statusOf(stoppingRow).length, 1, 'the stopping status is the styled trailing slot, not bare copy')
assert.equal(textOf(statusOf(stoppingRow)[0]), 'Stopping…')
assert.equal(stoppingKids[2], statusOf(stoppingRow)[0])

// While Retry is pending the notice reports the busy state for its button.
const retryingRow = renderRow({ states: [true, 'retry', null, false] })
assert.equal(noticeOf(retryingRow)[0].props.retryBusy, true)
assert.equal(noticeOf(retryingRow)[0].props.retryLabel, 'Retrying…')
assert.equal(buttonsOf(retryingRow).length, 0)

// A post-turn row explains that Retry starts a new turn; Dismiss is local and
// does not call the Host.
const postTurnRow = renderRow({ mode: 'turn', failure: { message: '400 inappropriate content', code: 'INVALID_REQUEST' } })
assert.match(noticeOf(postTurnRow)[0].props.message, /turn has ended/)
const postTurnDismissCalls = []
const postTurnDismissRow = renderRow({
  mode: 'turn',
  retry: async (action) => {
    postTurnDismissCalls.push(action)
    return { ok: true, value: { result: { kind: 'success' } } }
  },
})
buttonsOf(postTurnDismissRow)[0].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.deepEqual(postTurnDismissCalls, [])
assert.equal(hookState.values[3], true)

// Retry on a post-turn row calls the command and hides the old row; the new
// turn renders its own row if it fails again.
const postTurnRetryCalls = []
const postTurnRetryRow = renderRow({
  mode: 'turn',
  retry: async (action) => {
    postTurnRetryCalls.push(action)
    return { ok: true, value: { result: { kind: 'success' } } }
  },
})
noticeOf(postTurnRetryRow)[0].props.onRetry()
await Promise.resolve()
await Promise.resolve()
assert.deepEqual(postTurnRetryCalls, ['retry'])
assert.equal(hookState.values[3], true)

// A host "no live agent" result maps to the localized explanation.
const noAgentRow = renderRow({
  mode: 'turn',
  retry: async () => ({ ok: true, value: { result: { kind: 'error', text: NO_LIVE_AGENT_TEXT } } }),
})
noticeOf(noAgentRow)[0].props.onRetry()
await Promise.resolve()
await Promise.resolve()
assert.match(hookState.values[2], /no longer live/)

// A pending waiter that is already gone maps to the localized explanation.
const refusedRow = renderRow({ retry: async () => ({ ok: true, value: { result: { kind: 'error', text: NO_WAITING_TEXT } } }) })
noticeOf(refusedRow)[0].props.onRetry()
await Promise.resolve()
await Promise.resolve()
assert.equal(hookState.values[1], null)
assert.match(hookState.values[2], /no longer waiting/)

// A refused Remote result surfaces the Host code and message instead of a
// generic "host did not answer".
const remoteFailureRow = renderRow({ retry: async () => ({
  ok: false,
  error: { code: 'session/agent-busy', message: 'session "x" is owned by subagent routing' },
}) })
noticeOf(remoteFailureRow)[0].props.onRetry()
await Promise.resolve()
await Promise.resolve()
assert.match(hookState.values[2], /session\/agent-busy/)
assert.match(hookState.values[2], /owned by subagent routing/)

// A command error keeps its own text.
const commandErrorRow = renderRow({ retry: async () => ({ ok: true, value: { result: { kind: 'error', text: 'something broke' } } }) })
noticeOf(commandErrorRow)[0].props.onRetry()
await Promise.resolve()
await Promise.resolve()
assert.match(hookState.values[2], /something broke/)

// The rendered error text travels through the notice once a failure lands.
const failedRow = renderRow({ states: [true, null, 'Retry failed: something broke', false] })
assert.match(noticeOf(failedRow)[0].props.message, /Retry failed: something broke/)

// --- Settings card: native Input controls, compact auto-saving layout -------
const ConfigPanel = rendered.slots['plugins.bundle.config'].component
assert.equal(typeof ConfigPanel, 'function')

// Each test mounts a fresh card against its own observable config form, so
// drafts, invalid flags, and notices never leak between cases.
const inputsOf = (tree) => collect(tree, (node) => node.type === primitivesStub.Input)
const labelsOf = (tree) => collect(tree, (node) => node.type === 'label')
const styleNodesOf = (tree) => collect(tree, (node) => node.type === 'style')
const footOf = (tree) => collect(tree, (node) => node.props.className === 'dsh-mrr-settings-foot')[0]
const inputOf = (tree, key) => inputsOf(tree).find((node) => node.props['data-model-request-retry-setting'] === key)
const errorOf = (tree, key) => collect(tree, (node) => node.props.id === 'dsh-mrr-setting-' + key + '-error')[0]
const keywordFieldOf = (tree) => collect(tree, (node) => node.props['data-model-request-retry-field'] === 'keywordRetryKeywords')[0]
const keywordInputsOf = (tree) => inputsOf(tree).filter((node) => node.props['data-model-request-retry-keyword'] !== undefined)
const keywordInputAt = (tree, index) => keywordInputsOf(tree).find((node) => node.props['data-model-request-retry-keyword'] === index)
const keywordListOf = (tree) => collect(tree, (node) => node.props['data-model-request-retry-keyword-list'] === '1')[0]
const keywordAddOf = (tree) => collect(tree, (node) => node.type === primitivesStub.Button && node.props['data-model-request-retry-keyword-add'] === '1')[0]
const keywordRemoveOf = (tree, index) => collect(tree, (node) => node.type === primitivesStub.Button && node.props['data-model-request-retry-keyword-remove'] === index)[0]
const keywordEmptyOf = (tree) => collect(tree, (node) => node.props['data-model-request-retry-keyword-empty'] === '1')[0]
const keywordErrorOf = (tree) => collect(tree, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryKeywords-error')[0]
const keywordSectionOf = (tree) => collect(tree, (node) => node.props.className === 'dsh-mrr-settings-section')[0]

function mountSettings(snapshotOverrides = {}, t = translate) {
  let snapshot = {
    status: 'ready',
    value: {
      timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000,
      keywordRetryMax: 1, keywordRetryKeywords: '',
    },
    base: undefined,
    user: undefined,
    revision: 1,
    writable: true,
    ...snapshotOverrides,
  }
  const state = { mutations: [], refuse: false, throwError: null }
  const form = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    async set(field, value) {
      state.mutations.push({ op: 'set', path: [field], value })
      if (state.throwError !== null) throw state.throwError
      if (state.refuse) return false
      snapshot = { ...snapshot, value: { ...snapshot.value, [field]: value } }
      return true
    },
  }
  hookState.index = 0
  hookState.values = []
  const render = () => {
    hookState.index = 0
    return ConfigPanel({ configForm: form, t })
  }
  return { form, state, render, getSnapshot: () => snapshot }
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

// The ready card keeps the compact numeric rows, then adds a separated
// keyword section following sibling plugins' rule-list settings: a titled
// group, a help line under the retry count, and a keyword list whose field
// head carries the shared Add button. With no keywords the list shows its
// empty state; every control is still a DSH primitive, with no plugin-owned
// form chrome.
const card = mountSettings()
const ready = card.render()
const inputs = inputsOf(ready)
assert.equal(inputs.length, 5)
assert.deepEqual(inputs.map((node) => node.props['data-model-request-retry-setting']), [
  'timeoutMs', 'autoRetryMax', 'autoRetryInitialDelayMs', 'autoRetryMaxDelayMs', 'keywordRetryMax',
])
assert.deepEqual(inputs.map((node) => node.props.id), [
  'dsh-mrr-setting-timeoutMs', 'dsh-mrr-setting-autoRetryMax',
  'dsh-mrr-setting-autoRetryInitialDelayMs', 'dsh-mrr-setting-autoRetryMaxDelayMs',
  'dsh-mrr-setting-keywordRetryMax',
])
assert.deepEqual(inputs.map((node) => node.props.value), ['0', '3', '1000', '8000', '1'])
assert.equal(keywordInputsOf(ready).length, 0)
const numericInputs = inputs
assert.deepEqual(numericInputs.map((node) => node.props.min), [0, 0, 0, 0, 0])
assert.deepEqual(numericInputs.map((node) => node.props.max), [3_600_000, 10, 600_000, 600_000, 10])
assert.deepEqual(numericInputs.map((node) => node.props.step), [1_000, 1, 100, 100, 1])
for (const input of numericInputs) {
  assert.equal(input.props.type, 'text')
  assert.equal(input.props.inputMode, 'numeric')
  assert.equal(input.props.autoComplete, 'off')
  assert.equal(input.props.spellCheck, false)
  assert.equal(input.props.disabled, false)
  assert.equal(input.props['aria-invalid'], undefined)
  assert.equal(input.props.style, undefined)
  const classes = input.props.className.split(' ')
  assert.ok(classes.includes('dsh-mrr-input'))
  assert.ok(!classes.includes('dsh-mrr-input-invalid'))
  assert.ok(!classes.includes('dsh-mrr-input-disabled'))
}
for (const key of ['timeoutMs', 'autoRetryMax', 'autoRetryInitialDelayMs', 'autoRetryMaxDelayMs']) {
  assert.equal(inputOf(ready, key).props['aria-describedby'], undefined)
}
// The retry count stays a native numeric Input, now with its own help copy
// under the label inside the keyword section.
const keywordMaxInput = inputOf(ready, 'keywordRetryMax')
assert.equal(keywordMaxInput.props['aria-describedby'], 'dsh-mrr-setting-keywordRetryMax-help')
const keywordMaxHelp = collect(ready, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryMax-help')[0]
assert.equal(keywordMaxHelp.type, 'p')
assert.match(textOf(keywordMaxHelp), /0 disables keyword retries/)
assert.match(textOf(keywordMaxHelp), /0–10/)
const section = keywordSectionOf(ready)
assert.ok(section)
assert.equal(section.props.role, 'group')
assert.equal(section.props['aria-labelledby'], 'dsh-mrr-setting-keyword-section-title')
const sectionTitle = collect(ready, (node) => node.props.id === 'dsh-mrr-setting-keyword-section-title')[0]
assert.equal(sectionTitle.type, 'h4')
assert.equal(textOf(sectionTitle), 'Keyword-triggered retries')
assert.match(textOf(ready), /Retry the same step immediately when a response or an error message contains a configured keyword\./)
// The keyword list has a head (label + shared ghost Add button), a help line,
// and an empty state until the first keyword is added. It no longer renders a
// single comma-separated text input.
const keywordField = keywordFieldOf(ready)
assert.ok(keywordField)
assert.equal(textOf(keywordField), 'Retry keywordsAdd keywordOne keyword per row. Matching ignores case. Up to 100 keywords, 4000 characters total.No keywords yet. Add a keyword to enable keyword retries.')
const keywordListLabel = collect(ready, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryKeywords-label')[0]
assert.equal(keywordListLabel.type, 'span')
assert.equal(textOf(keywordListLabel), 'Retry keywords')
const keywordHelp = collect(ready, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryKeywords-help')[0]
assert.equal(keywordHelp.type, 'p')
assert.match(textOf(keywordHelp), /One keyword per row/)
const addKeywordButton = keywordAddOf(ready)
assert.ok(addKeywordButton)
assert.equal(addKeywordButton.type, primitivesStub.Button)
assert.equal(addKeywordButton.props.variant, 'ghost')
assert.equal(addKeywordButton.props.size, 'sm')
assert.equal(addKeywordButton.props.disabled, false)
assert.equal(addKeywordButton.props['aria-describedby'], 'dsh-mrr-setting-keywordRetryKeywords-help')
assert.equal(addKeywordButton.props['data-model-request-retry-keyword-add'], '1')
assert.equal(addKeywordButton.props.icon.type, primitivesStub.IconPlusOutlineRegular)
assert.equal(textOf(addKeywordButton), 'Add keyword')
const keywordEmpty = keywordEmptyOf(ready)
assert.ok(keywordEmpty)
assert.equal(keywordEmpty.type, 'p')
assert.match(textOf(keywordEmpty), /No keywords yet/)
assert.equal(keywordListOf(ready), undefined, 'no list container while empty')
assert.equal(keywordRemoveOf(ready, 0), undefined)
const labels = labelsOf(ready)
assert.deepEqual(labels.map((node) => textOf(node)), [
  'Wait for the user (ms)', 'Automatic retries', 'First delay (ms)', 'Max delay (ms)', 'Keyword retries',
])
assert.deepEqual(labels.map((node) => node.props.htmlFor), inputs.map((node) => node.props.id))
for (let index = 0; index < labels.length; index += 1) {
  assert.equal(labels[index].props.className, 'dsh-mrr-label')
  assert.equal(labels[index].props.id, inputs[index].props.id + '-label')
}
const readyText = textOf(ready)
assert.match(readyText, /Retry settings/)
assert.match(readyText, /Automatic retries run after built-in policies/)
assert.match(readyText, /Changes save automatically and apply immediately/)
assert.doesNotMatch(readyText, /Overridden|Reset to default|Discard|\bSave\b/)
assert.equal(collect(ready, (node) => node.type === 'button').length, 0, 'no native buttons; only shared primitives')
assert.equal(collect(ready, (node) => node.type === primitivesStub.Button).length, 1, 'the empty list only shows Add')
assert.equal(collect(ready, (node) => node.type === 'form').length, 0)
const readyStyles = styleNodesOf(ready)
assert.equal(readyStyles.length, 1)
assert.ok(readyStyles[0].children.includes('.dsh-mrr-input{box-sizing:border-box;flex:none;width:118px}'))
assert.ok(readyStyles[0].children.includes('.dsh-mrr-input input{text-align:right;font-variant-numeric:tabular-nums}'))
assert.ok(readyStyles[0].children.includes('.dsh-mrr-settings-section{display:flex;flex-direction:column;gap:4px;margin-top:18px;padding-top:18px;border-top:1px solid var(--dsw-alias-border-l2)}'))
assert.ok(readyStyles[0].children.includes('.dsh-mrr-field-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 0 0}'))
assert.ok(readyStyles[0].children.includes('.dsh-mrr-keyword-input{flex:1 1 auto;min-width:0}'))
for (const node of collect(ready, () => true)) assert.equal(node.props.style, undefined, 'no inline style object')
const readyFoot = footOf(ready)
assert.equal(readyFoot.props.role, 'status')
assert.equal(readyFoot.props['aria-live'], 'polite')
assert.equal(readyFoot.props['data-kind'], undefined)
assert.match(textOf(readyFoot), /Changes save automatically/)

// Missing snapshot values fall back to the schema defaults; explicit zeros are
// preserved rather than treated as absent.
assert.deepEqual(inputsOf(mountSettings({ value: {} }).render()).map((node) => node.props.value), ['0', '3', '1000', '8000', '1'])
assert.deepEqual(
  inputsOf(mountSettings({ value: { timeoutMs: 0, autoRetryMax: 0, autoRetryInitialDelayMs: 0, autoRetryMaxDelayMs: 0, keywordRetryMax: 0, keywordRetryKeywords: '' } }).render())
    .map((node) => node.props.value),
  ['0', '0', '0', '0', '0'],
)

// Loading and unavailable namespaces keep the heading and show a status line
// instead of controls.
const loadingTree = mountSettings({ status: 'loading', value: undefined }).render()
assert.equal(inputsOf(loadingTree).length, 0)
assert.match(textOf(loadingTree), /Retry settings/)
assert.match(textOf(loadingTree), /Loading…/)
assert.equal(collect(loadingTree, (node) => node.type === 'p' && node.props.role === 'status').length, 1)
assert.match(textOf(mountSettings({ status: 'unavailable', value: undefined }).render()), /Configuration form unavailable/)
assert.match(textOf(mountSettings({ value: null }).render()), /Configuration form unavailable/)

// A read-only document disables every native input, marks the wrapper state,
// and never writes even if a change and blur are dispatched.
const readOnly = mountSettings({ writable: false })
const readOnlyTree = readOnly.render()
assert.ok(inputsOf(readOnlyTree).every((node) => node.props.disabled === true))
assert.ok(inputsOf(readOnlyTree).every((node) => node.props.className.split(' ').includes('dsh-mrr-input-disabled')))
assert.match(textOf(readOnlyTree), /Read-only in this profile/)
inputOf(readOnlyTree, 'timeoutMs').props.onChange({ target: { value: '120000' } })
const readOnlyEdited = readOnly.render()
inputOf(readOnlyEdited, 'timeoutMs').props.onBlur()
await flush()
assert.equal(readOnly.state.mutations.length, 0)
assert.match(textOf(readOnly.render()), /Read-only in this profile/)

// Blur saves the draft through configForms.set. While the write crosses the
// wire every input is disabled and the footer reports Saving…; acceptance
// shows Saved and re-seeds the control from the accepted value.
const autosave = mountSettings()
let autosaveTree = autosave.render()
inputOf(autosaveTree, 'autoRetryMax').props.onFocus()
inputOf(autosaveTree, 'autoRetryMax').props.onChange({ target: { value: '5' } })
autosaveTree = autosave.render()
assert.equal(inputOf(autosaveTree, 'autoRetryMax').props.value, '5')
assert.match(textOf(footOf(autosaveTree)), /Changes save automatically/)
inputOf(autosaveTree, 'autoRetryMax').props.onBlur()
const savingTree = autosave.render()
assert.equal(autosave.state.mutations.length, 1)
assert.deepEqual(autosave.state.mutations[0], { op: 'set', path: ['autoRetryMax'], value: 5 })
assert.match(textOf(footOf(savingTree)), /Saving…/)
assert.equal(footOf(savingTree).props['data-kind'], undefined)
assert.ok(inputsOf(savingTree).every((node) => node.props.disabled === true))
assert.ok(inputsOf(savingTree).every((node) => node.props.className.split(' ').includes('dsh-mrr-input-disabled')))
await flush()
const savedTree = autosave.render()
assert.equal(textOf(footOf(savedTree)), 'Saved')
assert.equal(footOf(savedTree).props['data-kind'], 'ok')
assert.equal(footOf(savedTree).props.role, 'status')
assert.equal(inputOf(savedTree, 'autoRetryMax').props.value, '5')
assert.equal(inputOf(savedTree, 'autoRetryMax').props.disabled, false)
assert.ok(!inputOf(savedTree, 'autoRetryMax').props.className.includes('disabled'))
assert.equal(autosave.state.mutations.length, 1)

// A later field saves independently and clears the previous Saved notice.
inputOf(savedTree, 'autoRetryInitialDelayMs').props.onChange({ target: { value: '2000' } })
const nextTree = autosave.render()
assert.match(textOf(footOf(nextTree)), /Changes save automatically/)
inputOf(nextTree, 'autoRetryInitialDelayMs').props.onBlur()
const nextSaving = autosave.render()
assert.match(textOf(footOf(nextSaving)), /Saving…/)
assert.equal(inputOf(nextSaving, 'autoRetryMax').props.value, '5')
await flush()
const nextSaved = autosave.render()
assert.equal(inputOf(nextSaved, 'autoRetryInitialDelayMs').props.value, '2000')
assert.equal(inputOf(nextSaved, 'autoRetryMax').props.value, '5')
assert.equal(autosave.state.mutations.length, 2)
assert.equal(textOf(footOf(nextSaved)), 'Saved')

// Blurring an unchanged draft performs no write and restores the stored text.
const unchanged = mountSettings()
let unchangedTree = unchanged.render()
inputOf(unchangedTree, 'autoRetryMax').props.onChange({ target: { value: ' 3 ' } })
unchangedTree = unchanged.render()
assert.equal(inputOf(unchangedTree, 'autoRetryMax').props.value, ' 3 ')
inputOf(unchangedTree, 'autoRetryMax').props.onBlur()
await flush()
unchangedTree = unchanged.render()
assert.equal(unchanged.state.mutations.length, 0)
assert.equal(inputOf(unchangedTree, 'autoRetryMax').props.value, '3')
assert.match(textOf(footOf(unchangedTree)), /Changes save automatically/)

// A legacy comma-separated stored value splits into one row per keyword, and
// every row is a full-width native Input with its own shared ghost remove
// button (the IconTrashOutlineRegular icon, localized label and title).
const legacyKeywords = mountSettings({ value: {
  timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000,
  keywordRetryMax: 1, keywordRetryKeywords: '  badword, 无法回答 ,badword ',
} })
let legacyTree = legacyKeywords.render()
assert.equal(keywordInputsOf(legacyTree).length, 2)
assert.deepEqual(keywordInputsOf(legacyTree).map((node) => node.props.value), ['badword', '无法回答'])
assert.deepEqual(keywordInputsOf(legacyTree).map((node) => node.props.id), [
  'dsh-mrr-setting-keywordRetryKeywords-0', 'dsh-mrr-setting-keywordRetryKeywords-1',
])
const legacyList = keywordListOf(legacyTree)
assert.ok(legacyList)
assert.equal(legacyList.props.role, 'list')
assert.equal(legacyList.props['aria-labelledby'], 'dsh-mrr-setting-keywordRetryKeywords-label')
const legacyRows = collect(legacyTree, (node) => node.props.role === 'listitem')
assert.equal(legacyRows.length, 2)
assert.deepEqual(legacyRows.map((node) => node.props['data-model-request-retry-keyword-row']), [0, 1])
assert.equal(keywordEmptyOf(legacyTree), undefined)
const firstKeyword = keywordInputAt(legacyTree, 0)
assert.equal(firstKeyword.type, primitivesStub.Input)
assert.equal(firstKeyword.props.type, undefined)
assert.equal(firstKeyword.props.autoComplete, 'off')
assert.equal(firstKeyword.props.spellCheck, false)
assert.equal(firstKeyword.props.disabled, false)
assert.equal(firstKeyword.props['aria-label'], 'Retry keywords 1')
assert.equal(firstKeyword.props['aria-describedby'], 'dsh-mrr-setting-keywordRetryKeywords-help')
assert.equal(firstKeyword.props['aria-invalid'], undefined)
assert.equal(firstKeyword.props.placeholder, 'Keyword, e.g. data_inspection_failed')
assert.equal(firstKeyword.props.style, undefined)
assert.deepEqual(firstKeyword.props.className.split(' ').sort(), ['dsh-mrr-keyword-input'])
assert.equal(keywordInputAt(legacyTree, 1).props['aria-label'], 'Retry keywords 2')
const firstRemove = keywordRemoveOf(legacyTree, 0)
assert.ok(firstRemove)
assert.equal(firstRemove.type, primitivesStub.Button)
assert.equal(firstRemove.props.variant, 'ghost')
assert.equal(firstRemove.props.size, 'sm')
assert.equal(firstRemove.props.icon.type, primitivesStub.IconTrashOutlineRegular)
assert.equal(firstRemove.props['aria-label'], 'Remove keyword 1')
assert.equal(firstRemove.props.title, 'Remove keyword')
assert.equal(firstRemove.props.disabled, false)
assert.equal(keywordRemoveOf(legacyTree, 1).props['aria-label'], 'Remove keyword 2')
// A legacy value needs no write just to normalize; blurring an unchanged list
// writes nothing and keeps the rows.
keywordFieldOf(legacyTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
await flush()
legacyTree = legacyKeywords.render()
assert.equal(legacyKeywords.state.mutations.length, 0)
assert.deepEqual(keywordInputsOf(legacyTree).map((node) => node.props.value), ['badword', '无法回答'])
assert.match(textOf(footOf(legacyTree)), /Changes save automatically/)

// Editing a row is a draft until the list loses focus: blur normalizes each
// row, drops blanks and case-only duplicates, and saves one newline-joined
// string (the Host's parser already accepts line breaks). While the write is
// in flight every control is disabled; acceptance shows Saved and re-seeds.
const keywordsCase = mountSettings()
let kwTree = keywordsCase.render()
keywordAddOf(kwTree).props.onClick()
kwTree = keywordsCase.render()
assert.equal(keywordInputsOf(kwTree).length, 1)
assert.equal(keywordInputAt(kwTree, 0).props.value, '')
keywordInputAt(kwTree, 0).props.onChange({ target: { value: '  BadWord  ' } })
kwTree = keywordsCase.render()
assert.equal(keywordInputAt(kwTree, 0).props.value, '  BadWord  ')
assert.match(textOf(footOf(kwTree)), /Changes save automatically/)
// Moving focus inside the list (to Add or another row) is not leaving the
// field: no write yet and the draft stays visible.
keywordFieldOf(kwTree).props.onBlur({ relatedTarget: { tagName: 'BUTTON' }, currentTarget: { contains: () => true } })
await flush()
kwTree = keywordsCase.render()
assert.equal(keywordsCase.state.mutations.length, 0)
assert.equal(keywordInputAt(kwTree, 0).props.value, '  BadWord  ')
keywordAddOf(kwTree).props.onClick()
kwTree = keywordsCase.render()
assert.equal(keywordInputsOf(kwTree).length, 2)
keywordInputAt(kwTree, 1).props.onChange({ target: { value: 'badword' } })
kwTree = keywordsCase.render()
keywordAddOf(kwTree).props.onClick()
kwTree = keywordsCase.render()
keywordInputAt(kwTree, 2).props.onChange({ target: { value: '   ' } })
kwTree = keywordsCase.render()
keywordFieldOf(kwTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
const kwSaving = keywordsCase.render()
assert.match(textOf(footOf(kwSaving)), /Saving…/)
assert.ok(keywordInputsOf(kwSaving).every((node) => node.props.disabled === true))
assert.ok(keywordInputsOf(kwSaving).every((node) => node.props.className.split(' ').includes('dsh-mrr-input-disabled')))
assert.equal(keywordAddOf(kwSaving).props.disabled, true)
assert.ok(collect(kwSaving, (node) => node.type === primitivesStub.Button).every((node) => node.props.disabled === true))
assert.equal(keywordsCase.state.mutations.length, 1)
assert.deepEqual(keywordsCase.state.mutations[0], { op: 'set', path: ['keywordRetryKeywords'], value: 'BadWord' })
await flush()
kwTree = keywordsCase.render()
assert.equal(keywordInputsOf(kwTree).length, 1)
assert.equal(keywordInputAt(kwTree, 0).props.value, 'BadWord')
assert.equal(keywordInputAt(kwTree, 0).props.disabled, false)
assert.equal(textOf(footOf(kwTree)), 'Saved')
assert.equal(keywordsCase.getSnapshot().value.keywordRetryKeywords, 'BadWord')
assert.equal(keywordErrorOf(kwTree), undefined)
// Changing the number of keyword retries saves independently.
inputOf(kwTree, 'keywordRetryMax').props.onChange({ target: { value: '4' } })
kwTree = keywordsCase.render()
inputOf(kwTree, 'keywordRetryMax').props.onBlur()
await flush()
kwTree = keywordsCase.render()
assert.equal(keywordsCase.state.mutations.length, 2)
assert.deepEqual(keywordsCase.state.mutations[1], { op: 'set', path: ['keywordRetryMax'], value: 4 })
assert.equal(inputOf(kwTree, 'keywordRetryMax').props.value, '4')
assert.equal(textOf(footOf(kwTree)), 'Saved')

// Adding a keyword row, typing a comma-separated paste, and pressing Enter
// splits it into rows exactly like the Host parser and saves the normalized
// list. Enter on the field is handled once even when the event bubbles from
// the inner Input; Escape discards the draft and restores the stored rows.
keywordAddOf(kwTree).props.onClick()
kwTree = keywordsCase.render()
keywordInputAt(kwTree, 1).props.onChange({ target: { value: ' first, second；third 、 Fourth ' } })
kwTree = keywordsCase.render()
assert.equal(keywordInputAt(kwTree, 1).props.value, ' first, second；third 、 Fourth ')
let kwEnterPrevented = false
keywordFieldOf(kwTree).props.onKeyDown({
  key: 'Enter',
  target: { tagName: 'INPUT' },
  preventDefault() { kwEnterPrevented = true },
})
assert.equal(kwEnterPrevented, true)
await flush()
kwTree = keywordsCase.render()
assert.equal(keywordsCase.state.mutations.length, 3)
assert.deepEqual(keywordsCase.state.mutations[2], {
  op: 'set', path: ['keywordRetryKeywords'], value: 'BadWord\nfirst\nsecond\nthird\nFourth',
})
assert.deepEqual(keywordInputsOf(kwTree).map((node) => node.props.value), ['BadWord', 'first', 'second', 'third', 'Fourth'])
assert.equal(textOf(footOf(kwTree)), 'Saved')
// Enter from the Add/remove button is ignored so the button keeps its click.
let buttonEnterPrevented = false
keywordFieldOf(kwTree).props.onKeyDown({
  key: 'Enter',
  target: { tagName: 'BUTTON' },
  preventDefault() { buttonEnterPrevented = true },
})
assert.equal(buttonEnterPrevented, false)
assert.equal(keywordsCase.state.mutations.length, 3)
// Escape discards edits made since the last accepted list.
keywordInputAt(kwTree, 0).props.onChange({ target: { value: 'temporary keyword' } })
kwTree = keywordsCase.render()
assert.equal(keywordInputAt(kwTree, 0).props.value, 'temporary keyword')
let kwEscPrevented = false
keywordFieldOf(kwTree).props.onKeyDown({
  key: 'Escape',
  target: { tagName: 'INPUT' },
  preventDefault() { kwEscPrevented = true },
})
assert.equal(kwEscPrevented, true)
kwTree = keywordsCase.render()
assert.deepEqual(keywordInputsOf(kwTree).map((node) => node.props.value), ['BadWord', 'first', 'second', 'third', 'Fourth'])
assert.equal(keywordsCase.state.mutations.length, 3)

// Removing a keyword saves the remaining rows immediately (no blur needed).
// Removing the last one writes an empty string and returns to the empty
// state, which disables keyword retries.
keywordRemoveOf(kwTree, 1).props.onClick()
await flush()
kwTree = keywordsCase.render()
assert.equal(keywordsCase.state.mutations.length, 4)
assert.deepEqual(keywordsCase.state.mutations[3], {
  op: 'set', path: ['keywordRetryKeywords'], value: 'BadWord\nsecond\nthird\nFourth',
})
assert.deepEqual(keywordInputsOf(kwTree).map((node) => node.props.value), ['BadWord', 'second', 'third', 'Fourth'])
assert.equal(textOf(footOf(kwTree)), 'Saved')
const clearCase = mountSettings({ value: {
  timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000,
  keywordRetryMax: 1, keywordRetryKeywords: 'only',
} })
let clearTree = clearCase.render()
keywordRemoveOf(clearTree, 0).props.onClick()
await flush()
clearTree = clearCase.render()
assert.equal(clearCase.state.mutations.length, 1)
assert.deepEqual(clearCase.state.mutations[0], { op: 'set', path: ['keywordRetryKeywords'], value: '' })
assert.equal(keywordInputsOf(clearTree).length, 0)
assert.ok(keywordEmptyOf(clearTree))
assert.equal(clearCase.getSnapshot().value.keywordRetryKeywords, '')
assert.equal(textOf(footOf(clearTree)), 'Saved')

// Removing every draft row through edits and blurring also clears the list.
const blankCase = mountSettings({ value: {
  timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000,
  keywordRetryMax: 1, keywordRetryKeywords: 'one\ntwo',
} })
let blankTree = blankCase.render()
keywordInputAt(blankTree, 0).props.onChange({ target: { value: '   ' } })
blankTree = blankCase.render()
keywordInputAt(blankTree, 1).props.onChange({ target: { value: '' } })
blankTree = blankCase.render()
keywordFieldOf(blankTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
await flush()
blankTree = blankCase.render()
assert.equal(blankCase.state.mutations.length, 1)
assert.deepEqual(blankCase.state.mutations[0], { op: 'set', path: ['keywordRetryKeywords'], value: '' })
assert.equal(keywordInputsOf(blankTree).length, 0)
assert.ok(keywordEmptyOf(blankTree))

// The Host keeps at most 100 keywords and 4000 characters. The editor checks
// the same bounds before writing so entries are never silently dropped: the
// over-limit list stays visible, every row is marked invalid with a described
// error, and no write happens.
const countCase = mountSettings()
let countTree = countCase.render()
keywordAddOf(countTree).props.onClick()
countTree = countCase.render()
keywordInputAt(countTree, 0).props.onChange({
  target: { value: Array.from({ length: 101 }, (_, index) => 'k' + index).join(', ') },
})
countTree = countCase.render()
keywordFieldOf(countTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
countTree = countCase.render()
assert.equal(countCase.state.mutations.length, 0)
assert.equal(keywordInputsOf(countTree).length, 1)
assert.ok(keywordInputAt(countTree, 0).props.value.includes('k100'))
assert.equal(keywordInputAt(countTree, 0).props['aria-invalid'], true)
assert.ok(keywordInputAt(countTree, 0).props.className.split(' ').includes('dsh-mrr-input-invalid'))
assert.equal(keywordInputAt(countTree, 0).props['aria-describedby'], 'dsh-mrr-setting-keywordRetryKeywords-help dsh-mrr-setting-keywordRetryKeywords-error')
const countError = keywordErrorOf(countTree)
assert.ok(countError)
assert.equal(countError.type, 'p')
assert.equal(countError.props.role, 'alert')
assert.equal(countError.props.className, 'dsh-mrr-field-error')
assert.equal(textOf(countError), 'Up to 100 keywords are supported.')
assert.match(textOf(footOf(countTree)), /Changes save automatically/)
// Editing clears the error; the same 101 entries still fail on the next blur.
keywordInputAt(countTree, 0).props.onChange({ target: { value: 'fine' } })
countTree = countCase.render()
assert.equal(keywordErrorOf(countTree), undefined)
assert.equal(keywordInputAt(countTree, 0).props['aria-invalid'], undefined)
keywordInputAt(countTree, 0).props.onChange({
  target: { value: Array.from({ length: 101 }, (_, index) => 'k' + index).join('\n') },
})
countTree = countCase.render()
keywordFieldOf(countTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
countTree = countCase.render()
assert.equal(countCase.state.mutations.length, 0)
assert.ok(keywordErrorOf(countTree))
// Escape clears the over-limit draft and its error.
keywordFieldOf(countTree).props.onKeyDown({ key: 'Escape', target: { tagName: 'INPUT' }, preventDefault() {} })
countTree = countCase.render()
assert.equal(keywordErrorOf(countTree), undefined)
assert.equal(keywordInputsOf(countTree).length, 0)

const lengthCase = mountSettings()
let lengthTree = lengthCase.render()
keywordAddOf(lengthTree).props.onClick()
lengthTree = lengthCase.render()
keywordInputAt(lengthTree, 0).props.onChange({ target: { value: 'x'.repeat(4001) } })
lengthTree = lengthCase.render()
keywordFieldOf(lengthTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
lengthTree = lengthCase.render()
assert.equal(lengthCase.state.mutations.length, 0)
assert.equal(keywordInputAt(lengthTree, 0).props.value.length, 4001)
assert.equal(textOf(keywordErrorOf(lengthTree)), 'The keyword list is limited to 4000 characters.')
// Exactly 4000 characters is accepted and saved.
keywordInputAt(lengthTree, 0).props.onChange({ target: { value: 'y'.repeat(4000) } })
lengthTree = lengthCase.render()
keywordFieldOf(lengthTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
await flush()
lengthTree = lengthCase.render()
assert.equal(lengthCase.state.mutations.length, 1)
assert.equal(lengthCase.state.mutations[0].value.length, 4000)
assert.equal(keywordErrorOf(lengthTree), undefined)
assert.equal(textOf(footOf(lengthTree)), 'Saved')

// A read-only card disables every keyword Input, the Add button, and each
// remove button, and never writes.
const readOnlyKeywords = mountSettings({ writable: false, value: {
  timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000,
  keywordRetryMax: 1, keywordRetryKeywords: 'one\ntwo',
} })
const readOnlyKeywordTree = readOnlyKeywords.render()
assert.equal(keywordInputsOf(readOnlyKeywordTree).length, 2)
assert.ok(keywordInputsOf(readOnlyKeywordTree).every((node) => node.props.disabled === true))
assert.ok(keywordInputsOf(readOnlyKeywordTree).every((node) => node.props.className.split(' ').includes('dsh-mrr-input-disabled')))
assert.equal(keywordAddOf(readOnlyKeywordTree).props.disabled, true)
assert.ok([0, 1].every((index) => keywordRemoveOf(readOnlyKeywordTree, index).props.disabled === true))
keywordInputAt(readOnlyKeywordTree, 0).props.onChange({ target: { value: 'changed' } })
assert.equal(keywordInputAt(readOnlyKeywords.render(), 0).props.value, 'one')
keywordFieldOf(readOnlyKeywords.render()).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
keywordAddOf(readOnlyKeywords.render()).props.onClick()
keywordRemoveOf(readOnlyKeywords.render(), 0).props.onClick()
await flush()
assert.equal(readOnlyKeywords.state.mutations.length, 0)

// A refused or failed keyword write leaves the draft rows visible, shows Save
// failed as an alert, and keeps the accepted rows in effect until the next
// save succeeds.
const refusedKeywords = mountSettings({ value: {
  timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000,
  keywordRetryMax: 1, keywordRetryKeywords: 'accepted',
} })
refusedKeywords.state.refuse = true
let refusedKeywordTree = refusedKeywords.render()
keywordInputAt(refusedKeywordTree, 0).props.onChange({ target: { value: 'draft' } })
refusedKeywordTree = refusedKeywords.render()
keywordFieldOf(refusedKeywordTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
await flush()
refusedKeywordTree = refusedKeywords.render()
assert.equal(refusedKeywords.state.mutations.length, 1)
assert.equal(refusedKeywords.getSnapshot().value.keywordRetryKeywords, 'accepted')
assert.equal(keywordInputAt(refusedKeywordTree, 0).props.value, 'draft')
assert.equal(footOf(refusedKeywordTree).props['data-kind'], 'error')
assert.equal(footOf(refusedKeywordTree).props.role, 'alert')
assert.match(textOf(footOf(refusedKeywordTree)), /Save failed/)
assert.ok(keywordInputsOf(refusedKeywordTree).every((node) => node.props.disabled === false))
refusedKeywords.state.refuse = false
keywordFieldOf(refusedKeywordTree).props.onBlur({ relatedTarget: null, currentTarget: { contains: () => false } })
await flush()
refusedKeywordTree = refusedKeywords.render()
assert.equal(refusedKeywords.state.mutations.length, 2)
assert.equal(refusedKeywords.getSnapshot().value.keywordRetryKeywords, 'draft')
assert.equal(keywordInputAt(refusedKeywordTree, 0).props.value, 'draft')
assert.equal(textOf(footOf(refusedKeywordTree)), 'Saved')

// An out-of-range draft stays visible with inline feedback, marks the native
// wrapper invalid, and performs no write. Focus clears the error; Escape
// discards the draft and restores the accepted value.
const invalidCase = mountSettings()
let invalidTree = invalidCase.render()
inputOf(invalidTree, 'autoRetryMax').props.onChange({ target: { value: '999' } })
invalidTree = invalidCase.render()
inputOf(invalidTree, 'autoRetryMax').props.onBlur()
invalidTree = invalidCase.render()
assert.equal(invalidCase.state.mutations.length, 0)
let invalidInput = inputOf(invalidTree, 'autoRetryMax')
assert.equal(invalidInput.props.value, '999')
assert.equal(invalidInput.props['aria-invalid'], true)
assert.ok(invalidInput.props.className.split(' ').includes('dsh-mrr-input-invalid'))
const errorNode = errorOf(invalidTree, 'autoRetryMax')
assert.ok(errorNode)
assert.equal(errorNode.type, 'p')
assert.equal(errorNode.props.className, 'dsh-mrr-field-error')
assert.equal(errorNode.props.role, 'alert')
assert.equal(errorNode.props.id, 'dsh-mrr-setting-autoRetryMax-error')
assert.equal(invalidInput.props['aria-describedby'], 'dsh-mrr-setting-autoRetryMax-error')
assert.equal(textOf(errorNode), 'Enter a valid value')
assert.match(textOf(footOf(invalidTree)), /Changes save automatically/)
invalidInput.props.onFocus()
invalidTree = invalidCase.render()
invalidInput = inputOf(invalidTree, 'autoRetryMax')
assert.equal(invalidInput.props['aria-invalid'], undefined)
assert.ok(!invalidInput.props.className.split(' ').includes('dsh-mrr-input-invalid'))
assert.equal(errorOf(invalidTree, 'autoRetryMax'), undefined)
assert.equal(invalidInput.props.value, '999')
invalidInput.props.onBlur()
invalidTree = invalidCase.render()
const escapeInput = inputOf(invalidTree, 'autoRetryMax')
assert.equal(escapeInput.props['aria-invalid'], true)
let escapePrevented = false
escapeInput.props.onKeyDown({ key: 'Escape', preventDefault() { escapePrevented = true } })
assert.equal(escapePrevented, true)
invalidTree = invalidCase.render()
assert.equal(inputOf(invalidTree, 'autoRetryMax').props.value, '3')
assert.equal(inputOf(invalidTree, 'autoRetryMax').props['aria-invalid'], undefined)
assert.equal(errorOf(invalidTree, 'autoRetryMax'), undefined)
assert.equal(invalidCase.state.mutations.length, 0)

// Enter asks the native input to blur (the browser then fires onBlur and the
// save runs); read-only cards ignore Enter.
const enterCase = mountSettings()
let enterTree = enterCase.render()
inputOf(enterTree, 'autoRetryMax').props.onChange({ target: { value: '7' } })
enterTree = enterCase.render()
let enterPrevented = false
const enterBlurCalls = []
inputOf(enterTree, 'autoRetryMax').props.onKeyDown({
  key: 'Enter',
  preventDefault() { enterPrevented = true },
  currentTarget: { blur() { enterBlurCalls.push('blur') } },
})
assert.equal(enterPrevented, true)
assert.deepEqual(enterBlurCalls, ['blur'])
inputOf(enterCase.render(), 'autoRetryMax').props.onBlur()
await flush()
enterTree = enterCase.render()
assert.equal(enterCase.state.mutations.length, 1)
assert.equal(inputOf(enterTree, 'autoRetryMax').props.value, '7')
const readOnlyEnter = mountSettings({ writable: false })
const readOnlyEnterTree = readOnlyEnter.render()
let readOnlyPrevented = false
const readOnlyBlurCalls = []
inputOf(readOnlyEnterTree, 'autoRetryMax').props.onKeyDown({
  key: 'Enter',
  preventDefault() { readOnlyPrevented = true },
  currentTarget: { blur() { readOnlyBlurCalls.push('blur') } },
})
assert.equal(readOnlyPrevented, false)
assert.deepEqual(readOnlyBlurCalls, [])

// Schema bounds: each field accepts only integers in [0, max]. An empty or
// whitespace draft is invalid and writes nothing; accepted boundaries persist.
const validationCases = [
  ['timeoutMs', '3600000', true, 3_600_000],
  ['timeoutMs', '3600001', false],
  ['timeoutMs', '-1', false],
  ['timeoutMs', '1.5', false],
  ['timeoutMs', 'abc', false],
  ['timeoutMs', '', false],
  ['timeoutMs', '   ', false],
  ['autoRetryMax', '0', true, 0],
  ['autoRetryMax', '10', true, 10],
  ['autoRetryMax', '11', false],
  ['autoRetryInitialDelayMs', '600000', true, 600_000],
  ['autoRetryInitialDelayMs', '600001', false],
  ['autoRetryMaxDelayMs', '0', true, 0],
  ['autoRetryMaxDelayMs', '600001', false],
  ['keywordRetryMax', '0', true, 0],
  ['keywordRetryMax', '10', true, 10],
  ['keywordRetryMax', '11', false],
  ['keywordRetryMax', '-1', false],
  ['keywordRetryMax', '1.5', false],
]
for (const [field, text, accepted, applied] of validationCases) {
  const validation = mountSettings()
  let validationTree = validation.render()
  inputOf(validationTree, field).props.onChange({ target: { value: text } })
  validationTree = validation.render()
  inputOf(validationTree, field).props.onBlur()
  validationTree = validation.render()
  await flush()
  validationTree = validation.render()
  if (accepted) {
    assert.equal(validation.state.mutations.length, 1, field + ' accepts ' + JSON.stringify(text))
    assert.deepEqual(validation.state.mutations[0], { op: 'set', path: [field], value: applied })
    assert.equal(inputOf(validationTree, field).props.value, String(applied))
    assert.equal(inputOf(validationTree, field).props['aria-invalid'], undefined)
    if (field === 'keywordRetryMax') {
      assert.equal(inputOf(validationTree, field).props['aria-describedby'], 'dsh-mrr-setting-keywordRetryMax-help')
    }
    assert.equal(errorOf(validationTree, field), undefined)
    assert.equal(textOf(footOf(validationTree)), 'Saved')
  } else {
    assert.equal(validation.state.mutations.length, 0, field + ' rejects ' + JSON.stringify(text))
    assert.equal(inputOf(validationTree, field).props.value, text)
    assert.equal(inputOf(validationTree, field).props['aria-invalid'], true)
    assert.ok(inputOf(validationTree, field).props.className.split(' ').includes('dsh-mrr-input-invalid'))
    assert.equal(errorOf(validationTree, field).props.role, 'alert')
    if (field === 'keywordRetryMax') {
      assert.equal(inputOf(validationTree, field).props['aria-describedby'], 'dsh-mrr-setting-keywordRetryMax-help dsh-mrr-setting-keywordRetryMax-error')
    }
    assert.match(textOf(footOf(validationTree)), /Changes save automatically/)
  }
}

// A refused write keeps the last accepted value in effect, leaves the draft
// visible, and reports Save failed as an alert. Editing clears the notice and
// the next blur retries the write.
const refused = mountSettings()
refused.state.refuse = true
let refusedTree = refused.render()
inputOf(refusedTree, 'timeoutMs').props.onChange({ target: { value: '120000' } })
refusedTree = refused.render()
inputOf(refusedTree, 'timeoutMs').props.onBlur()
await flush()
refusedTree = refused.render()
assert.equal(refused.state.mutations.length, 1)
assert.equal(refused.getSnapshot().value.timeoutMs, 0)
assert.equal(inputOf(refusedTree, 'timeoutMs').props.value, '120000')
assert.equal(footOf(refusedTree).props['data-kind'], 'error')
assert.equal(footOf(refusedTree).props.role, 'alert')
assert.match(textOf(footOf(refusedTree)), /Save failed/)
assert.ok(inputsOf(refusedTree).every((node) => node.props.disabled === false))
refused.state.refuse = false
inputOf(refusedTree, 'timeoutMs').props.onChange({ target: { value: '150000' } })
refusedTree = refused.render()
assert.equal(footOf(refusedTree).props['data-kind'], undefined)
assert.equal(footOf(refusedTree).props.role, 'status')
assert.match(textOf(footOf(refusedTree)), /Changes save automatically/)
inputOf(refusedTree, 'timeoutMs').props.onBlur()
await flush()
refusedTree = refused.render()
assert.equal(refused.state.mutations.length, 2)
assert.equal(refused.getSnapshot().value.timeoutMs, 150_000)
assert.equal(inputOf(refusedTree, 'timeoutMs').props.value, '150000')
assert.equal(footOf(refusedTree).props['data-kind'], 'ok')
assert.equal(textOf(footOf(refusedTree)), 'Saved')

// A write that rejects (transport error) is reported the same way.
const offline = mountSettings()
offline.state.throwError = new Error('offline')
let offlineTree = offline.render()
inputOf(offlineTree, 'autoRetryMax').props.onChange({ target: { value: '4' } })
offlineTree = offline.render()
inputOf(offlineTree, 'autoRetryMax').props.onBlur()
await flush()
offlineTree = offline.render()
assert.equal(footOf(offlineTree).props['data-kind'], 'error')
assert.match(textOf(footOf(offlineTree)), /Save failed/)
assert.equal(inputOf(offlineTree, 'autoRetryMax').props.value, '4')
assert.equal(offline.getSnapshot().value.autoRetryMax, 3)

// The settings card uses the localized strings supplied by the slot's t().
const zh = (key) => rendered.dictionaries.zh[key]
const zhTree = mountSettings({}, zh).render()
assert.match(textOf(zhTree), /重试设置/)
assert.match(textOf(zhTree), /更改会自动保存并立即生效/)
assert.equal(textOf(footOf(zhTree)), '更改会自动保存并立即生效，无需重启。')
assert.equal(labelsOf(zhTree)[0].props.htmlFor, 'dsh-mrr-setting-timeoutMs')
assert.deepEqual(labelsOf(zhTree).slice(4).map((node) => textOf(node)), ['关键词重试次数'])
assert.equal(textOf(collect(zhTree, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryKeywords-label')[0]), '关键词列表')
assert.equal(textOf(keywordAddOf(zhTree)), '添加关键词')
assert.match(textOf(collect(zhTree, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryKeywords-help')[0]), /每行一个关键词/)
assert.match(textOf(collect(zhTree, (node) => node.props.id === 'dsh-mrr-setting-keywordRetryMax-help')[0]), /0 关闭关键词重试/)
assert.match(textOf(keywordEmptyOf(zhTree)), /还没有关键词/)
assert.match(textOf(collect(zhTree, (node) => node.props.id === 'dsh-mrr-setting-keyword-section-title')[0]), /关键词触发的重试/)
for (const [locale, dict] of Object.entries(dictionaries)) {
  for (const key of [
    'settings.keywordSectionTitle', 'settings.keywordSectionNote',
    'settings.keywordRetryMaxHelp', 'settings.keywordRetryKeywordsHelp',
    'settings.keywordRetryKeywordsEmpty', 'settings.keywordPlaceholder', 'settings.keywordAdd', 'settings.keywordRemove',
    'settings.keywordLimitCount', 'settings.keywordLimitLength',
  ]) {
    assert.ok(typeof dict[key] === 'string' && dict[key].length > 0, locale + ' translates ' + key)
  }
}

// --- Keyword-retry request row ---------------------------------------------
// Each keyword-triggered retry also carries the canonical request the Host
// captured when the triggering attempt started. A second Conversation
// Definition turns that durable llm/retry data into a row that shows the
// request verbatim through DSH's own DisclosureRow and CodeBlock primitives.
const requestDefinition = rendered.definitionByKind['model-request-retry-request']
assert.ok(requestDefinition, 'the keyword request row registers its own Definition')
assert.equal(requestDefinition.kind, 'model-request-retry-request')
assert.equal(requestDefinition.target, 'chat')
assert.equal(rendered.definitions.length, 3)
assert.equal(rendered.definitions[0].kind, 'model-request-retry')
const outputDefinition = rendered.definitionByKind['model-request-retry-output']
assert.ok(outputDefinition, 'the failed-attempt output row registers its own Definition')
assert.equal(outputDefinition.kind, 'model-request-retry-output')
assert.equal(outputDefinition.target, 'chat')
const requestSlot = rendered.chatNodes['model-request-retry-request']
assert.ok(requestSlot, 'the keyword request row registers under its own kind')
assert.equal(requestSlot.options.name, 'conversation.chat.node')
assert.equal(requestSlot.options.key, 'model-request-retry-request')
assert.equal(requestSlot.options.locale, 'model-request-retry')
assert.equal(typeof requestSlot.component, 'function')
assert.equal(requestSlot.options.inject, undefined, 'the request row needs no Host command bridge')
assert.equal(captured.slot.component === requestSlot.component, false, 'the failure row stays the first renderer')
const outputSlot = rendered.chatNodes['model-request-retry-output']
assert.ok(outputSlot, 'the failed-attempt output row registers under its own kind')
assert.equal(outputSlot.options.name, 'conversation.chat.node')
assert.equal(outputSlot.options.key, 'model-request-retry-output')
assert.equal(outputSlot.options.locale, 'model-request-retry')
assert.equal(typeof outputSlot.component, 'function')
assert.equal(outputSlot.options.inject, undefined, 'the output row needs no Host command bridge')

const sampleRequest = {
  provider: 'scnet',
  model: 'deepseek-chat',
  messages: [
    { role: 'system', content: [{ type: 'text', text: 'You are DSH.\nKeep answers short.' }] },
    { role: 'user', content: [{ type: 'text', text: 'hello' }] },
  ],
  tools: [{ name: 'read_file', description: 'Read a file' }],
  toolHistory: { active: [] },
  sessionId: 'session-1',
}
const retryEvent = {
  type: 'llm/retry',
  seq: 41,
  time: 1,
  data: {
    policyKey: 'model-request-retry:keyword',
    turn: 2,
    step: 3,
    retry: 1,
    maxRetries: 2,
    keyword: 'ERROR',
    request: sampleRequest,
  },
}
assert.equal(requestDefinition.match({ type: 'llm/retry', data: { ...retryEvent.data, policyKey: 'model-request-retry:auto' } }), null, 'auto retries have no request row')
assert.equal(requestDefinition.match({ type: 'llm/retry', data: { policyKey: 'model-request-retry:keyword' } }), null, 'a retry without a captured request is ignored')
assert.equal(requestDefinition.match({ type: 'assistant/message', data: retryEvent.data }), null)
assert.equal(requestDefinition.match({ type: 'llm/retry', data: null }), null)
assert.equal(requestDefinition.match(null), null)
const requestMatch = requestDefinition.match(retryEvent)
same(requestMatch, { id: 'request:41', role: 'start' })
const requestState = requestDefinition.start({}, { event: retryEvent, location: { kind: 'turn' } })
same(requestState, { seq: 41, turn: 2, retry: 1, maxRetries: 2, keyword: 'ERROR', request: sampleRequest })
const requestViewNode = requestDefinition.buildViewNode({
  key: 'retry-request-key',
  id: requestMatch.id,
  state: requestState,
  start: { event: retryEvent, location: { kind: 'turn' } },
  matches: [{ event: retryEvent, location: { kind: 'turn' } }],
})
assert.equal(requestViewNode.key, 'retry-request-key')
assert.equal(requestViewNode.kind, 'model-request-retry-request')
assert.equal(requestViewNode.id, 'request:41')
assert.equal(requestViewNode.target, 'chat')
assert.equal(requestViewNode.anchorSeq, 41)
assert.equal(requestViewNode.visibility, 'visible')
assert.equal(requestViewNode.groupTree, 'turn')
same(requestViewNode.data, { turn: 2, retry: 1, maxRetries: 2, keyword: 'ERROR', request: sampleRequest })
assert.equal(requestDefinition.buildViewNode({ key: 'x', id: 'y', state: undefined, matches: [] }), null)

const RequestRow = requestSlot.component
function renderRequestRow({ visibility = 'visible', data = requestViewNode.data, open = false, t = translate } = {}) {
  hookState.index = 0
  hookState.values = [open]
  return RequestRow({ node: { visibility, data }, t })
}

const requestTree = renderRequestRow()
assert.equal(requestTree.type, 'div')
assert.equal(requestTree.props.className, 'dsh-mrr-request')
const requestStyle = requestTree.children.flat(Infinity)[0]
assert.equal(requestStyle.type, 'style', 'the request row carries the scoped sheet')
for (const rule of ['.dsh-mrr-request{', '.dsh-mrr-request-disclosure{', '.dsh-mrr-request-icon{', '.dsh-mrr-request-code{']) {
  assert.ok(requestStyle.children.includes(rule), 'request stylesheet includes ' + rule)
}
const disclosures = collect(requestTree, (node) => node.type === primitivesStub.DisclosureRow)
assert.equal(disclosures.length, 1)
const disclosure = disclosures[0]
assert.equal(disclosure.props.open, false, 'the captured request starts collapsed')
assert.equal(disclosure.props.expandable, true)
assert.equal(disclosure.props.expandOnRowClick, true)
assert.equal(disclosure.props.className, 'dsh-mrr-request-disclosure')
assert.equal(typeof disclosure.props.onToggle, 'function')
assert.match(disclosure.props.title, /Content sent to the model/)
assert.match(disclosure.props.title, /Matched keyword: ERROR/)
assert.match(disclosure.props.title, /Retry 1\/2/)
assert.match(disclosure.props.title, /Messages: 2/)
assert.match(disclosure.props.title, /Tools: 1/)
assert.match(disclosure.props.title, /Show request content/)
assert.equal(collect(requestTree, (node) => node.type === primitivesStub.CodeBlock).length, 0, 'a collapsed row renders no code block')

// Expanding reveals the complete captured request verbatim through CodeBlock.
const expandedTree = renderRequestRow({ open: true })
const expandedDisclosure = collect(expandedTree, (node) => node.type === primitivesStub.DisclosureRow)[0]
assert.equal(expandedDisclosure.props.open, true)
assert.match(expandedDisclosure.props.title, /Hide request content/)
const codes = collect(expandedTree, (node) => node.type === primitivesStub.CodeBlock)
assert.equal(codes.length, 1)
assert.equal(codes[0].props.code, JSON.stringify(sampleRequest, null, 2), 'every captured field is rendered verbatim')
assert.equal(codes[0].props.lang, 'json')
assert.equal(codes[0].props.copyLabel, 'Copy')
assert.equal(codes[0].props.copiedLabel, 'Copied')
assert.equal(codes[0].props.className, 'dsh-mrr-request-code')
assert.ok(expandedDisclosure.children.flat(Infinity).includes(codes[0]), 'the code block lives inside the disclosure')

// A fresh row starts collapsed; toggling expands it, and toggling again collapses it.
hookState.index = 0
hookState.values = []
const interactive = RequestRow({ node: { visibility: 'visible', data: requestViewNode.data }, t: translate })
assert.equal(collect(interactive, (node) => node.type === primitivesStub.CodeBlock).length, 0, 'fresh rows start collapsed')
assert.equal(collect(interactive, (node) => node.type === primitivesStub.DisclosureRow)[0].props.open, false)
collect(interactive, (node) => node.type === primitivesStub.DisclosureRow)[0].props.onToggle()
assert.equal(hookState.values[0], true)
hookState.index = 0
const opened = RequestRow({ node: { visibility: 'visible', data: requestViewNode.data }, t: translate })
assert.equal(collect(opened, (node) => node.type === primitivesStub.DisclosureRow)[0].props.open, true)
assert.equal(collect(opened, (node) => node.type === primitivesStub.CodeBlock).length, 1, 'expanding shows the code block')
collect(opened, (node) => node.type === primitivesStub.DisclosureRow)[0].props.onToggle()
assert.equal(hookState.values[0], false)
hookState.index = 0
const collapsed = RequestRow({ node: { visibility: 'visible', data: requestViewNode.data }, t: translate })
assert.equal(collect(collapsed, (node) => node.type === primitivesStub.CodeBlock).length, 0)
assert.match(collect(collapsed, (node) => node.type === primitivesStub.DisclosureRow)[0].props.title, /Show request content/)
// A very large request is serialized and shown in full; nothing is sampled,
// shortened, or hidden behind a height cap.
const hugeText = 'BEGIN-' + 'x'.repeat(300_000) + '-END'
const hugeRequest = {
  ...sampleRequest,
  messages: [{ role: 'user', content: [{ type: 'text', text: hugeText }] }, ...sampleRequest.messages],
}
const hugeTree = renderRequestRow({ open: true, data: { ...requestViewNode.data, request: hugeRequest } })
const hugeCode = collect(hugeTree, (node) => node.type === primitivesStub.CodeBlock)[0].props.code
assert.equal(hugeCode, JSON.stringify(hugeRequest, null, 2))
assert.ok(hugeCode.includes(hugeText), 'the complete huge request text is rendered')
assert.ok(hugeCode.startsWith('{\n') && hugeCode.endsWith('\n}'))

// Hidden nodes and nodes without a request render nothing.
assert.equal(renderRequestRow({ visibility: 'hidden' }), null)
assert.equal(renderRequestRow({ data: { ...requestViewNode.data, request: undefined } }), null)
assert.equal(renderRequestRow({ data: null }), null)

// The row speaks the active locale.
const zhRequestTree = renderRequestRow({ t: zh })
assert.ok(zhRequestTree.children.flat(Infinity).some((node) => node !== null && typeof node === 'object' && node.props !== undefined), 'collapsed zh row renders its header')
assert.equal(collect(zhRequestTree, (node) => node.type === primitivesStub.CodeBlock).length, 0, 'zh row is collapsed by default')
const zhRequestTitle = collect(zhRequestTree, (node) => node.type === primitivesStub.DisclosureRow)[0].props.title
assert.match(zhRequestTitle, /实际发送给模型的内容/)
assert.match(zhRequestTitle, /命中关键词: ERROR/)
assert.match(zhRequestTitle, /重试 1\/2/)
assert.match(zhRequestTitle, /消息数: 2/)
assert.match(zhRequestTitle, /展开请求内容/)
assert.match(zhRequestTitle, /展开请求内容/)
const zhExpandedTree = renderRequestRow({ open: true, t: zh })
assert.equal(collect(zhExpandedTree, (node) => node.type === primitivesStub.CodeBlock)[0].props.copyLabel, '复制')

// --- Manual failure row: its own outbound request panel --------------------
// Every manual failure row probes the Host's authenticated local route for the
// request that failed and, when the snapshot is still held, shows a disclosure
// that starts collapsed. Opening it renders the complete JSON, never truncated.
const failureRequest = {
  provider: 'qwen-token-plan-cn',
  model: 'deepseek-v4.1-flash-1214',
  reasoningEffort: 'max',
  messages: [
    { role: 'system', content: [{ type: 'text', text: 'You are DSH.' }] },
    { role: 'user', content: [{ type: 'text', text: 'continue the migration' }] },
  ],
  tools: [{ name: 'read_file' }],
  toolHistory: { active: [] },
  sessionId: 'session-1',
}
const failureRequestText = JSON.stringify(failureRequest, null, 2)
const piAiFailure = { message: 'Output data may contain inappropriate content.', code: 'PI_AI_ERROR' }
function paintFailureRow({ t = translate, turn = 2, seq = 9, failure = piAiFailure, visibility = 'visible' } = {}) {
  hookState.index = 0
  return Row({
    node: { visibility, data: { seq, failure, mode: 'step', turn } },
    t,
    retry: async () => ({ ok: true, value: { result: { kind: 'success' } } }),
  })
}
const failureDisclosureOf = (tree) => collect(tree, (node) => node.type === primitivesStub.DisclosureRow)
const failureCodeOf = (tree) => collect(tree, (node) => node.type === primitivesStub.CodeBlock)
const failureRequestPanelOf = (tree) => collect(tree, (node) => node.type === 'div' && node.props?.className === 'dsh-mrr-request')

// Loaded snapshot: the panel is present, collapsed, and shows counts in its title.
hookState.index = 0
hookState.values = [true, null, null, false, false, failureRequest]
const collapsedFailureTree = paintFailureRow({ turn: 7 })
assert.equal(collapsedFailureTree.props.className, 'dsh-mrr-failure')
assert.equal(failureRequestPanelOf(collapsedFailureTree).length, 1, 'the failure card carries its request panel as a fourth child')
assert.equal(collapsedFailureTree.children.flat(Infinity).includes(failureRequestPanelOf(collapsedFailureTree)[0]), true)
assert.equal(failureDisclosureOf(collapsedFailureTree).length, 1)
assert.equal(failureDisclosureOf(collapsedFailureTree)[0].props.open, false, 'the failed request starts collapsed')
assert.match(failureDisclosureOf(collapsedFailureTree)[0].props.title, /Content sent to the model \(this failed request\)/)
assert.match(failureDisclosureOf(collapsedFailureTree)[0].props.title, /Messages: 2 · Tools: 1/)
assert.match(failureDisclosureOf(collapsedFailureTree)[0].props.title, /Show request content/)
assert.equal(failureCodeOf(collapsedFailureTree).length, 0, 'a collapsed failure row renders no code block')

// Opening it reveals the complete request verbatim through CodeBlock.
failureDisclosureOf(collapsedFailureTree)[0].props.onToggle()
assert.equal(hookState.values[4], true)
hookState.index = 0
const openedFailureTree = paintFailureRow({ turn: 7 })
assert.equal(failureDisclosureOf(openedFailureTree)[0].props.open, true)
assert.match(failureDisclosureOf(openedFailureTree)[0].props.title, /Hide request content/)
const openedFailureCodes = failureCodeOf(openedFailureTree)
assert.equal(openedFailureCodes.length, 1)
assert.equal(openedFailureCodes[0].props.code, failureRequestText, 'the failed attempt request is rendered verbatim')
assert.equal(openedFailureCodes[0].props.lang, 'json')
assert.equal(openedFailureCodes[0].props.copyLabel, 'Copy')
assert.ok(failureDisclosureOf(openedFailureTree)[0].children.flat(Infinity).includes(openedFailureCodes[0]))

// Collapsing hides the code again; the loaded snapshot stays available.
failureDisclosureOf(openedFailureTree)[0].props.onToggle()
assert.equal(hookState.values[4], false)
hookState.index = 0
const reCollapsedFailureTree = paintFailureRow({ turn: 7 })
assert.equal(failureDisclosureOf(reCollapsedFailureTree)[0].props.open, false)
assert.equal(failureCodeOf(reCollapsedFailureTree).length, 0)

// No snapshot held by the Host: the row looks exactly like before, with no
// dead disclosure to click (requestState null before the probe, 'unavailable' after).
for (const state of [null, 'unavailable']) {
  hookState.index = 0
  hookState.values = [true, null, null, false, false, state]
  const bareFailureTree = paintFailureRow()
  assert.equal(bareFailureTree.props.className, 'dsh-mrr-failure')
  assert.equal(failureRequestPanelOf(bareFailureTree).length, 0, 'no request panel for state ' + state)
  assert.equal(failureDisclosureOf(bareFailureTree).length, 0)
  assert.equal(bareFailureTree.children.flat(Infinity).filter((child) => child !== null).length, 3, 'only the style, notice and action remain')
}

// Mount wiring: the effect probes the Host route once with the row's Session
// and turn, stores the returned snapshot in component state, and the panel
// then starts collapsed; opening it renders even a 300,000-character request
// in full.
const hugeFailureText = 'BEGIN-' + 'y'.repeat(300_000) + '-END'
const hugeFailureRequest = { ...failureRequest, messages: [{ role: 'user', content: [{ type: 'text', text: hugeFailureText }] }] }
const probeReact = { ...renderReact, pendingEffects: [], useEffect(fn) { this.pendingEffects.push(fn) } }
const wiredFetch = []
const wiredPlugin = loadClient(probeReact, undefined, async (url, init) => {
  wiredFetch.push({ url, init })
  return { ok: true, status: 200, json: async () => ({ ok: true, request: hugeFailureRequest }) }
})
const wiredRendered = mountClient(wiredPlugin)
const WiredRow = wiredRendered.slot.component
const wiredBridge = wiredRendered.slot.options.inject('session-1')
const wiredProps = {
  node: { visibility: 'visible', data: { seq: 11, failure: piAiFailure, mode: 'step', turn: 4 } },
  t: (key) => wiredRendered.dictionaries.en[key],
  retry: async () => ({ ok: true, value: { result: { kind: 'success' } } }),
  loadRequest: wiredBridge.loadRequest,
}
hookState.index = 0
hookState.values = [false, null, null, false, false, null]
probeReact.pendingEffects.length = 0
assert.equal(WiredRow(wiredProps), null, 'not yet revealed')
assert.equal(probeReact.pendingEffects.length, 1, 'the row registers one mount effect')
const cleanupProbe = probeReact.pendingEffects[0]()
assert.equal(typeof cleanupProbe, 'function', 'the effect returns its timer cleanup')
assert.equal(wiredFetch.length, 1, 'the effect probes the Host once')
const wiredUrl = new URL(wiredFetch[0].url, 'http://localhost')
assert.equal(wiredUrl.pathname, '/api/local/dsh-model-request-retry/request')
assert.equal(wiredUrl.searchParams.get('sessionId'), 'session-1')
assert.equal(wiredUrl.searchParams.get('turn'), '4')
assert.equal(wiredFetch[0].init.method, 'GET')
assert.equal(wiredFetch[0].init.credentials, 'same-origin')
await new Promise((resolve) => setTimeout(resolve, 0))
cleanupProbe()
assert.equal(JSON.stringify(hookState.values[5]), JSON.stringify(hugeFailureRequest), 'the probed snapshot reaches component state')
hookState.values[0] = true
hookState.index = 0
const wiredCollapsed = WiredRow(wiredProps)
assert.equal(failureDisclosureOf(wiredCollapsed).length, 1)
assert.equal(failureDisclosureOf(wiredCollapsed)[0].props.open, false, 'the probed panel starts collapsed')
assert.equal(failureCodeOf(wiredCollapsed).length, 0)
failureDisclosureOf(wiredCollapsed)[0].props.onToggle()
hookState.index = 0
const wiredOpened = WiredRow(wiredProps)
const hugeFailureCode = failureCodeOf(wiredOpened)[0].props.code
assert.equal(hugeFailureCode, JSON.stringify(hugeFailureRequest, null, 2))
assert.ok(hugeFailureCode.includes(hugeFailureText), 'the complete huge failed request is rendered')

// A probe that yields nothing (historical row, Host restarted, route absent)
// leaves the failure row without any request panel.
const unavailableFetch = []
const unavailablePlugin = loadClient(probeReact, undefined, async (url) => {
  unavailableFetch.push(url)
  return { ok: false, status: 404, json: async () => ({ ok: false, error: 'unavailable' }) }
})
const unavailableRendered = mountClient(unavailablePlugin)
const UnavailableRow = unavailableRendered.slot.component
const unavailableBridge = unavailableRendered.slot.options.inject('session-1')
hookState.index = 0
hookState.values = [false, null, null, false, false, null]
probeReact.pendingEffects.length = 0
UnavailableRow({ ...wiredProps, loadRequest: unavailableBridge.loadRequest })
const cleanupUnavailable = probeReact.pendingEffects[0]()
await new Promise((resolve) => setTimeout(resolve, 0))
cleanupUnavailable()
assert.equal(unavailableFetch.length, 1)
assert.equal(hookState.values[5], 'unavailable')
hookState.values[0] = true
hookState.index = 0
const unavailableTree = UnavailableRow({ ...wiredProps, loadRequest: unavailableBridge.loadRequest })
assert.equal(failureRequestPanelOf(unavailableTree).length, 0, 'no dead request panel when the snapshot is unavailable')
// Hidden failure rows render nothing.
hookState.index = 0
hookState.values = [true, null, null, false, false, failureRequest]
assert.equal(paintFailureRow({ visibility: 'hidden' }), null)

// The failure-row panel speaks the active locale too.
hookState.index = 0
hookState.values = [true, null, null, false, false, failureRequest]
const zhFailureCollapsed = paintFailureRow({ t: zh })
assert.match(failureDisclosureOf(zhFailureCollapsed)[0].props.title, /实际发送给模型的内容（本次失败请求）/)
assert.match(failureDisclosureOf(zhFailureCollapsed)[0].props.title, /消息数: 2 · 工具数: 1/)
assert.match(failureDisclosureOf(zhFailureCollapsed)[0].props.title, /展开请求内容/)
failureDisclosureOf(zhFailureCollapsed)[0].props.onToggle()
hookState.index = 0
const zhFailureOpened = paintFailureRow({ t: zh })
assert.match(failureDisclosureOf(zhFailureOpened)[0].props.title, /收起请求内容/)
assert.equal(failureCodeOf(zhFailureOpened)[0].props.copyLabel, '复制')

// The injected loader calls the Host's local route with the Session id and
// turn, and fails closed to null on any non-success response.
const bridgeFetchCalls = []
const bridgePlugin = loadClient(renderReact, primitivesStub, async (url, init) => {
  bridgeFetchCalls.push({ url, init })
  return { ok: true, status: 200, json: async () => ({ ok: true, request: failureRequest }) }
})
const bridgeRendered = mountClient(bridgePlugin)
const requestBridge = bridgeRendered.slot.options.inject('session-42')
assert.equal(typeof requestBridge.loadRequest, 'function')
const bridgedRequest = await requestBridge.loadRequest(3)
assert.equal(JSON.stringify(bridgedRequest), JSON.stringify(failureRequest))
assert.equal(bridgeFetchCalls.length, 1)
const bridgeUrl = new URL(bridgeFetchCalls[0].url, 'http://localhost')
assert.equal(bridgeUrl.pathname, '/api/local/dsh-model-request-retry/request')
assert.equal(bridgeUrl.searchParams.get('sessionId'), 'session-42')
assert.equal(bridgeUrl.searchParams.get('turn'), '3')
assert.equal(bridgeFetchCalls[0].init.method, 'GET')
assert.equal(bridgeFetchCalls[0].init.credentials, 'same-origin')
for (const [label, response] of [
  ['http error', { ok: false, status: 404, json: async () => ({ ok: false, error: 'unavailable' }) }],
  ['route reports unavailable', { ok: true, status: 200, json: async () => ({ ok: false, error: 'unavailable' }) }],
  ['missing request', { ok: true, status: 200, json: async () => ({ ok: true }) }],
]) {
  const failingPlugin = loadClient(renderReact, primitivesStub, async () => response)
  const failingRendered = mountClient(failingPlugin)
  assert.equal(await failingRendered.slot.options.inject('s').loadRequest(1), null, label)
}
const throwingPlugin = loadClient(renderReact, primitivesStub, async () => { throw new Error('network down') })
const throwingRendered = mountClient(throwingPlugin)
assert.equal(await throwingRendered.slot.options.inject('s').loadRequest(1), null, 'a rejected fetch yields null')

// --- Durable output of uncommitted attempts ---------------------------------
// DSH settles every attempt that is not committed as a normal assistant
// message as `assistant/attempt` with its full compact stream. That includes
// failures held for retry, failed attempts later retried automatically, and
// successful responses discarded by a keyword retry. A dedicated Definition
// turns each such attempt's already-emitted content into a durable row, so it
// survives reload/fork and stays visible after a later retry succeeds.
const emittedStream = [
  { type: 'chunk', time: 1, chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
  { type: 'reasoning-chunks', time0: 2, index: 0, dt: [1], texts: ['思考', '过程'] },
  { type: 'chunk', time: 4, chunk: { type: 'block-end', index: 0, block: { type: 'reasoning', text: '思考过程' } } },
  { type: 'chunk', time: 5, chunk: { type: 'block-start', index: 1, blockType: 'text' } },
  { type: 'text-chunks', time0: 6, index: 1, dt: [1], texts: ['可见', '回复'] },
  { type: 'chunk', time: 8, chunk: { type: 'block-end', index: 1, block: { type: 'text', text: '可见回复' } } },
  { type: 'chunk', time: 9, chunk: { type: 'block-start', index: 2, blockType: 'tool-call' } },
  { type: 'tool-call-chunks', time0: 10, index: 2, id: 'call_9', name: 'search', dt: [1], args: ['{"q":', '"abc"}'] },
  { type: 'chunk', time: 12, chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'Output data may contain inappropriate content.', code: 'PI_AI_ERROR' } } } },
]
const emittedParts = [
  { type: 'reasoning', text: '思考过程' },
  { type: 'text', text: '可见回复' },
  { type: 'tool-call', id: 'call_9', name: 'search', arguments: '{"q":"abc"}' },
]
const emittedAttemptEvent = { type: 'assistant/attempt', seq: 70, time: 70, data: { turn: 1, step: 1, stream: emittedStream } }
function outputViewFor(event) {
  const match = outputDefinition.match(event)
  assert.notEqual(match, null)
  assert.equal(match.role, 'start')
  const state = outputDefinition.start({}, { event, location: { kind: 'step' } })
  return outputDefinition.buildViewNode({
    key: 'output:' + String(event.seq),
    id: match.id,
    state,
    start: { event, location: { kind: 'step' } },
    matches: [{ event, location: { kind: 'step' } }],
  })
}
const emittedOutputView = outputViewFor(emittedAttemptEvent)
assert.equal(emittedOutputView.kind, 'model-request-retry-output')
assert.equal(emittedOutputView.target, 'chat')
assert.equal(emittedOutputView.anchorSeq, 70)
assert.equal(emittedOutputView.visibility, 'visible')
assert.equal(emittedOutputView.groupTree, 'turn')
assert.equal(emittedOutputView.data.failed, true)
assert.equal(emittedOutputView.data.turn, 1)
assert.equal(emittedOutputView.data.step, 1)
same(emittedOutputView.data.output, { parts: emittedParts }, 'all emitted blocks are extracted once, in order')

// Attempts without emitted content add no row, and other event types never
// create one. Output rows do not depend on retry events at all.
assert.equal(outputViewFor(attempt(10, { message: 'upstream 500', code: 'SERVER' })), null, 'no output means no node')
assert.equal(outputViewFor(attempt(11, 'aborted')), null, 'an aborted attempt with no output adds no node')
assert.equal(outputDefinition.match(retryEvent), null, 'llm/retry events do not create output rows')
assert.equal(outputDefinition.match({ type: 'assistant/message', seq: 12, time: 12, data: { turn: 1, step: 1 } }), null)
assert.equal(outputDefinition.match({ type: 'assistant/attempt', seq: 13, time: 13, data: null }), null)
assert.equal(outputDefinition.match(null), null)

// A successful response discarded by a keyword retry has finish reason stop
// (not error); it still gets a row because its stream was not committed.
const discardedStream = [
  { type: 'chunk', chunk: { type: 'text-delta', index: 0, text: 'response body' } },
  { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
]
const discardedAttemptEvent = { type: 'assistant/attempt', seq: 71, time: 71, data: { turn: 2, step: 3, stream: discardedStream } }
const discardedOutputView = outputViewFor(discardedAttemptEvent)
assert.equal(discardedOutputView.data.failed, false, 'a stop finish is not a failure but is still uncommitted')
same(discardedOutputView.data.output, { parts: [{ type: 'text', text: 'response body' }] })

// Malformed records are ignored; block-end supplies completed blocks when no
// deltas arrived; empty output never creates a panel.
const malformedStream = [
  null,
  7,
  { type: 'text-chunks', index: 0, texts: ['保留', 9] },
  { type: 'reasoning-chunks', index: 0, texts: ['冲突'] },
  { type: 'chunk', chunk: { type: 'block-end', index: 1, block: { type: 'text', text: '兜底' } } },
  { type: 'chunk', chunk: { type: 'tool-call-delta', index: 2, id: 'call_x', name: 'noop', argumentsDelta: '' } },
  { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'SERVER' } } } },
]
const malformedOutputView = outputViewFor({ type: 'assistant/attempt', seq: 72, time: 72, data: { turn: 1, step: 1, stream: malformedStream } })
same(malformedOutputView.data.output, {
  parts: [
    { type: 'text', text: '保留' },
    { type: 'text', text: '兜底' },
    { type: 'tool-call', id: 'call_x', name: 'noop', arguments: '' },
  ],
}, 'malformed records never crash or hide the remaining output')
const blockEndToolOutputView = outputViewFor({
  type: 'assistant/attempt', seq: 73, time: 73,
  data: {
    turn: 1,
    step: 1,
    stream: [
      { type: 'chunk', chunk: { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call_end', name: 'done', arguments: '{"ok":true}' } } },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'SERVER' } } } },
    ],
  },
})
same(blockEndToolOutputView.data.output, { parts: [{ type: 'tool-call', id: 'call_end', name: 'done', arguments: '{"ok":true}' }] })

// Huge emitted output is retained verbatim; nothing is sampled or shortened.
const hugeEmitted = 'BEGIN-' + 'r'.repeat(300_000) + '-END'
const hugeOutputView = outputViewFor({
  type: 'assistant/attempt', seq: 74, time: 74,
  data: {
    turn: 1,
    step: 1,
    stream: [
      { type: 'reasoning-chunks', time0: 1, index: 0, dt: [1], texts: [hugeEmitted] },
      { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'SERVER' } } } },
    ],
  },
})
assert.equal(hugeOutputView.data.output.parts[0].text, hugeEmitted)

// --- Output row rendering ---------------------------------------------------
const OutputRow = outputSlot.component
function renderOutputRow({ open = false, data = emittedOutputView.data, t = translate, visibility = 'visible' } = {}) {
  hookState.index = 0
  hookState.values = [open]
  return OutputRow({ node: { visibility, data }, t })
}
const outputCollapsed = renderOutputRow()
assert.equal(outputCollapsed.type, 'div')
assert.equal(outputCollapsed.props.className, 'dsh-mrr-output')
const outputStyle = outputCollapsed.children.flat(Infinity)[0]
assert.equal(outputStyle.type, 'style', 'the output row carries the scoped sheet')
for (const rule of ['.dsh-mrr-output{', '.dsh-mrr-output-disclosure{', '.dsh-mrr-output-icon{', '.dsh-mrr-output-code{']) {
  assert.ok(outputStyle.children.includes(rule), 'output stylesheet includes ' + rule)
}
const outputCollapsedDisclosure = collect(outputCollapsed, (node) => node.type === primitivesStub.DisclosureRow)[0]
assert.match(outputCollapsedDisclosure.props.title, /Content already emitted \(before this request failed\)/)
assert.match(outputCollapsedDisclosure.props.title, /Reasoning: 4 chars/)
assert.match(outputCollapsedDisclosure.props.title, /Output text: 4 chars/)
assert.match(outputCollapsedDisclosure.props.title, /Tool calls: 1/)
assert.match(outputCollapsedDisclosure.props.title, /Show emitted content/)
assert.equal(outputCollapsedDisclosure.props.open, false, 'emitted output starts collapsed')
assert.equal(outputCollapsedDisclosure.props.expandable, true)
assert.equal(outputCollapsedDisclosure.props.expandOnRowClick, true)
assert.equal(outputCollapsedDisclosure.props.className, 'dsh-mrr-output-disclosure')
assert.equal(collect(outputCollapsed, (node) => node.type === primitivesStub.CodeBlock).length, 0)
outputCollapsedDisclosure.props.onToggle()
assert.equal(hookState.values[0], true, 'opening toggles the output disclosure state')
hookState.index = 0
const outputOpened = renderOutputRow({ open: true })
const outputOpenedDisclosure = collect(outputOpened, (node) => node.type === primitivesStub.DisclosureRow)[0]
assert.match(outputOpenedDisclosure.props.title, /Hide emitted content/)
const outputCodes = collect(outputOpened, (node) => node.type === primitivesStub.CodeBlock)
assert.equal(outputCodes.length, 1)
assert.equal(outputCodes[0].props.code, '[Reasoning · 4 chars]\n思考过程\n\n[Output text · 4 chars]\n可见回复\n\n[Tool calls 1: search (call_9)]\n{"q":"abc"}', 'emitted content renders verbatim with section labels')
assert.equal(outputCodes[0].props.lang, 'text')
assert.equal(outputCodes[0].props.copyLabel, 'Copy')
assert.equal(outputCodes[0].props.copiedLabel, 'Copied')
assert.equal(outputCodes[0].props.className, 'dsh-mrr-output-code')
assert.ok(outputOpenedDisclosure.children.flat(Infinity).includes(outputCodes[0]))

// A discarded response (stop, not failed) uses the neutral title.
const discardedOutputCollapsed = renderOutputRow({ data: discardedOutputView.data })
const discardedDisclosure = collect(discardedOutputCollapsed, (node) => node.type === primitivesStub.DisclosureRow)[0]
assert.match(discardedDisclosure.props.title, /Content already emitted \(this request was not kept\)/)
assert.match(discardedDisclosure.props.title, /Reasoning: 0 chars/)
assert.match(discardedDisclosure.props.title, /Output text: 13 chars/)
assert.match(discardedDisclosure.props.title, /Tool calls: 0/)

// Huge output opens complete; hidden and output-less nodes render nothing.
hookState.index = 0
hookState.values = [true]
const hugeOutputOpened = renderOutputRow({ open: true, data: hugeOutputView.data })
const hugeOutputCode = collect(hugeOutputOpened, (node) => node.type === primitivesStub.CodeBlock)[0]
assert.equal(hugeOutputCode.props.code, '[Reasoning · ' + hugeEmitted.length + ' chars]\n' + hugeEmitted)
assert.equal(renderOutputRow({ visibility: 'hidden' }), null)
assert.equal(renderOutputRow({ data: { output: null } }), null)
assert.equal(renderOutputRow({ data: {} }), null)

// Output rows speak the active locale.
const zhOutputCollapsed = renderOutputRow({ t: zh })
const zhOutputDisclosure = collect(zhOutputCollapsed, (node) => node.type === primitivesStub.DisclosureRow)[0]
assert.match(zhOutputDisclosure.props.title, /已输出内容（请求失败前）/)
assert.match(zhOutputDisclosure.props.title, /推理过程: 4 字符/)
assert.match(zhOutputDisclosure.props.title, /输出文本: 4 字符/)
assert.match(zhOutputDisclosure.props.title, /工具调用: 1/)
assert.match(zhOutputDisclosure.props.title, /展开已输出内容/)
const zhOutputOpened = renderOutputRow({ open: true, t: zh })
assert.match(collect(zhOutputOpened, (node) => node.type === primitivesStub.CodeBlock)[0].props.code, /\[推理过程 · 4 字符\]\n思考过程/)
assert.equal(collect(zhOutputOpened, (node) => node.type === primitivesStub.CodeBlock)[0].props.copyLabel, '复制')
const zhDiscarded = renderOutputRow({ data: discardedOutputView.data, t: zh })
assert.match(collect(zhDiscarded, (node) => node.type === primitivesStub.DisclosureRow)[0].props.title, /已输出内容（本次请求未保留）/)

// The bundle resolves DSH primitives through the loader and renders no native
// hand-drawn controls or inline style objects; its only style element is the
// scoped layout sheet declared in CSS.
const clientSource = (await import('node:fs')).readFileSync(new URL('../plugin/client.js', import.meta.url), 'utf8')
assert.ok(clientSource.includes("require('@deepseek-ai/dsh-client-ui-primitives/client')"))
assert.ok(clientSource.includes('Input'))
assert.ok(!clientSource.includes('SettingsForm'))
assert.ok(!clientSource.includes('SettingsValueField'))
assert.ok(!/style\s*:\s*[{a-zA-Z]/.test(clientSource))
assert.ok(!/h\(\s*['"](?:input|button|select|textarea|option|svg)['"]/.test(clientSource))

console.log('client half: row rendering tests passed')

/** Cross-realm structural comparison. */
function same(actual, expected, message) {
  assert.equal(JSON.stringify(actual), JSON.stringify(expected), message)
}
