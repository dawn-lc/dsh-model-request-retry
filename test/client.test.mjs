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
const ConfigPanel = rendered.slots['plugins.bundle.config'].component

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

// Hidden and not-yet-revealed rows render nothing.
assert.equal(renderRow({ visibility: 'hidden' }), null)
assert.equal(renderRow({ states: [false, null, null] }), null)

// A visible failure renders the title, message, code, and both actions.
const row = renderRow()
const buttons = collect(row, (node) => node.type === 'button')
assert.equal(buttons.length, 2)
assert.equal(textOf(buttons[0]), 'Retry')
assert.equal(textOf(buttons[1]), 'Dismiss')
assert.match(textOf(row), /Model request failed/)
assert.match(textOf(row), /HTTP 502/)
assert.match(textOf(row), /SERVER/)
const rowDiv = collect(row, (node) => node.type === 'div' && node.props.className === 'dsh-mrr-row')
assert.equal(rowDiv.length, 1)
assert.equal(rowDiv[0].props.role, 'group')
assert.equal(rowDiv[0].props['aria-label'], 'Model request failed')

// An AUTH failure never displays the raw provider message.
const authRow = renderRow({ failure: { message: 'sk-secret-credential', code: 'AUTH' } })
const authText = textOf(authRow)
assert.ok(!authText.includes('sk-secret-credential'), 'AUTH message never renders')
assert.match(authText, /rejected the credentials/)
assert.match(authText, /AUTH/)

// An empty non-AUTH message falls back to the generic explanation.
const emptyRow = renderRow({ failure: { message: '', code: 'SERVER' } })
assert.match(textOf(emptyRow), /did not complete/)

// Retry dispatches the host command and hides the row after success.
const retryCalls = []
const retryRow = renderRow({ retry: async (action) => {
  retryCalls.push(action)
  return { ok: true, value: { result: { kind: 'success' } } }
} })
const retryButtons = collect(retryRow, (node) => node.type === 'button')
retryButtons[0].props.onClick()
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
const dismissButtons = collect(dismissRow, (node) => node.type === 'button')
dismissButtons[1].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.deepEqual(dismissCalls, ['cancel'])

// A post-turn row explains that Retry starts a new turn; Dismiss is local and
// does not call the Host.
const postTurnRow = renderRow({ mode: 'turn', failure: { message: '400 inappropriate content', code: 'INVALID_REQUEST' } })
assert.match(textOf(postTurnRow), /turn has ended/)
const postTurnDismissCalls = []
const postTurnDismissRow = renderRow({
  mode: 'turn',
  retry: async (action) => {
    postTurnDismissCalls.push(action)
    return { ok: true, value: { result: { kind: 'success' } } }
  },
})
const postTurnDismissButtons = collect(postTurnDismissRow, (node) => node.type === 'button')
postTurnDismissButtons[1].props.onClick()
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
const postTurnRetryButtons = collect(postTurnRetryRow, (node) => node.type === 'button')
postTurnRetryButtons[0].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.deepEqual(postTurnRetryCalls, ['retry'])
assert.equal(hookState.values[3], true)

// A host "no live agent" result maps to the localized explanation.
const noAgentRow = renderRow({
  mode: 'turn',
  retry: async () => ({ ok: true, value: { result: { kind: 'error', text: NO_LIVE_AGENT_TEXT } } }),
})
const noAgentButtons = collect(noAgentRow, (node) => node.type === 'button')
noAgentButtons[0].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.match(hookState.values[2], /no longer live/)

// A pending waiter that is already gone maps to the localized explanation.
const refusedRow = renderRow({ retry: async () => ({ ok: true, value: { result: { kind: 'error', text: NO_WAITING_TEXT } } }) })
const refusedButtons = collect(refusedRow, (node) => node.type === 'button')
refusedButtons[0].props.onClick()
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
const remoteFailureButtons = collect(remoteFailureRow, (node) => node.type === 'button')
remoteFailureButtons[0].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.match(hookState.values[2], /session\/agent-busy/)
assert.match(hookState.values[2], /owned by subagent routing/)

// A command error keeps its own text.
const commandErrorRow = renderRow({ retry: async () => ({ ok: true, value: { result: { kind: 'error', text: 'something broke' } } }) })
const commandErrorButtons = collect(commandErrorRow, (node) => node.type === 'button')
commandErrorButtons[0].props.onClick()
await Promise.resolve()
await Promise.resolve()
assert.match(hookState.values[2], /something broke/)

// The configuration card is registered in the bundle configuration slot. Each
// numeric field saves itself on blur through ConfigForms.set, with no separate
// Save button or batch draft.
hookState.index = 0
hookState.values = []
const settingsPanel = ConfigPanel({ configForm: rendered.configForm, t: translate })
let settingsInputs = collect(settingsPanel, (node) => node.type === 'input')
assert.equal(settingsInputs.length, 4)
assert.match(textOf(settingsPanel), /Retry settings/)
assert.match(textOf(settingsPanel), /Automatic retries/)
assert.match(textOf(settingsPanel), /Changes save automatically/)
assert.equal(collect(settingsPanel, (node) => node.type === 'button').length, 0)
assert.ok(settingsInputs.every((input) => input.props.type === 'text' && input.props.inputMode === 'numeric'))
assert.equal(settingsInputs[1].props.value, '3')

settingsInputs[1].props.onFocus()
settingsInputs[1].props.onChange({ target: { value: '5' } })
hookState.index = 0
const settingsPanelEdited = ConfigPanel({ configForm: rendered.configForm, t: translate })
settingsInputs = collect(settingsPanelEdited, (node) => node.type === 'input')
assert.equal(settingsInputs[1].props.value, '5')
const savingSettings = settingsInputs[1].props.onBlur()
hookState.index = 0
const settingsPanelSaving = ConfigPanel({ configForm: rendered.configForm, t: translate })
assert.match(textOf(settingsPanelSaving), /Saving/)
assert.ok(collect(settingsPanelSaving, (node) => node.type === 'input').every((input) => input.props.disabled === true))
await savingSettings
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(rendered.formMutations.length, 1)
assert.equal(rendered.formMutations[0].ops.length, 1)
assert.equal(rendered.formMutations[0].ops[0].path[0], 'autoRetryMax')
assert.equal(rendered.formMutations[0].ops[0].value, 5)
hookState.index = 0
const settingsPanelSaved = ConfigPanel({ configForm: rendered.configForm, t: translate })
assert.match(textOf(settingsPanelSaved), /Saved/)
settingsInputs = collect(settingsPanelSaved, (node) => node.type === 'input')
assert.equal(settingsInputs[1].props.value, '5')
assert.equal(settingsInputs[1].props.disabled, false)

// An out-of-range draft stays visible with inline feedback and performs no
// write. Escape discards it and restores the accepted value.
settingsInputs[1].props.onFocus()
settingsInputs[1].props.onChange({ target: { value: '999' } })
hookState.index = 0
const invalidPanel = ConfigPanel({ configForm: rendered.configForm, t: translate })
const invalidInput = collect(invalidPanel, (node) => node.type === 'input')[1]
assert.equal(invalidInput.props.value, '999')
await invalidInput.props.onBlur()
assert.equal(rendered.formMutations.length, 1)
hookState.index = 0
const invalidNotice = ConfigPanel({ configForm: rendered.configForm, t: translate })
assert.match(textOf(invalidNotice), /Enter a valid value/)
assert.ok(JSON.stringify(invalidNotice).includes('"role":"alert"'))
const invalidAgain = collect(invalidNotice, (node) => node.type === 'input')[1]
assert.equal(invalidAgain.props.value, '999')
assert.equal(invalidAgain.props['aria-invalid'], true)
invalidAgain.props.onKeyDown({ key: 'Escape', preventDefault() {} })
hookState.index = 0
const escaped = ConfigPanel({ configForm: rendered.configForm, t: translate })
assert.equal(collect(escaped, (node) => node.type === 'input')[1].props.value, '5')
assert.doesNotMatch(textOf(escaped), /Enter a valid value/)

// A refused write keeps the last accepted value in effect and reports failure.
rendered.formRefuse = true
hookState.index = 0
let failurePanel = ConfigPanel({ configForm: rendered.configForm, t: translate })
let failureInputs = collect(failurePanel, (node) => node.type === 'input')
failureInputs[0].props.onChange({ target: { value: '120000' } })
hookState.index = 0
failurePanel = ConfigPanel({ configForm: rendered.configForm, t: translate })
failureInputs = collect(failurePanel, (node) => node.type === 'input')
await failureInputs[0].props.onBlur()
await new Promise((resolve) => setTimeout(resolve, 0))
hookState.index = 0
const failureTree = ConfigPanel({ configForm: rendered.configForm, t: translate })
assert.match(textOf(failureTree), /Save failed/)
assert.ok(JSON.stringify(failureTree).includes('"data-kind":"error"'))
assert.equal(rendered.configForm.getSnapshot().value.timeoutMs, 0)
assert.equal(collect(failureTree, (node) => node.type === 'input')[0].props.value, '120000')
delete rendered.formRefuse

console.log('client half: row rendering tests passed')

/** Cross-realm structural comparison. */
function same(actual, expected) {
  assert.equal(JSON.stringify(actual), JSON.stringify(expected))
}
