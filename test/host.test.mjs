import assert from 'node:assert/strict'
import { apply } from '../plugin/index.js'
import { NO_LIVE_AGENT_TEXT, NO_WAITING_TEXT, REQUEST_SNAPSHOT_PATH } from '../plugin/src/protocol.js'

/**
 * Build the smallest Host context surface `apply` uses.
 * @param {{ timeoutMs?: number }} config - raw plugin row config.
 */
function mount(config = {}, agents = new Map()) {
  config = { autoRetryMax: 0, ...config }
  let listener
  let finishListener
  let disposedListener
  let streamListener
  let command
  let snapshotRoute
  const disposers = []
  const logs = []
  const record = (level) => (...args) => logs.push({ level, args })
  const ctx = {
    on(name, fn) {
      if (name === 'agent/request-error') listener = fn
      if (name === 'agent/request-finish') finishListener = fn
      if (name === 'agent/disposed') disposedListener = fn
      if (name === 'agent/assistant-stream') streamListener = fn
    },
    inject(deps, callback) {
      if (deps.join(',') === 'connection') {
        callback({
          effect(fn) {
            const dispose = fn()
            disposers.push(dispose)
            return () => {}
          },
          connection: {
            fetch: {
              register(route) {
                snapshotRoute = route
                return () => { snapshotRoute = undefined }
              },
            },
          },
        })
        return
      }
      assert.deepEqual(deps, ['commands', 'agents'])
      callback({
        commands: {
          register(definition) {
            command = definition
            return () => { command = undefined }
          },
        },
        agents: {
          get: (id) => agents.get(id),
        },
      })
    },
    effect(callback) {
      const dispose = callback()
      disposers.push(dispose)
      return () => {}
    },
    logger: { debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error') },
  }
  apply(ctx, config)
  return {
    listener,
    finishListener,
    command,
    disposedListener,
    streamListener,
    get route() { return snapshotRoute },
    logs,
    dispose() {
      for (const dispose of disposers.reverse()) dispose?.()
    },
  }
}

/** Let one async Host turn reach its pending manual wait. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function payload(overrides = {}) {
  const controller = new AbortController()
  return {
    controller,
    value: {
      agent: { id: 'session-1' },
      turn: 1,
      step: 1,
      provider: 'scnet',
      failure: { message: 'boom', code: 'SERVER' },
      retryPolicy: undefined,
      signal: controller.signal,
      ...overrides,
    },
  }
}

function finishPayload(overrides = {}) {
  const controller = new AbortController()
  return {
    controller,
    value: {
      agent: { id: 'session-1' },
      turn: 1,
      step: 1,
      attemptId: 'attempt-1',
      config: { provider: 'scnet' },
      reason: { kind: 'error', failure: { message: 'boom', code: 'SERVER' } },
      retryPolicy: undefined,
      signal: controller.signal,
      startTime: 1,
      endTime: 2,
      ...overrides,
    },
  }
}

async function retryDecision() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  const result = host.command.handler({ agent: { id: 'session-1' }, rawInput: '' })
  assert.equal(result.kind, 'success')
  assert.deepEqual(await decision, { kind: 'retry' })
  host.dispose()
}

async function cancelDecision() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  const result = host.command.handler({ agent: { id: 'session-1' }, rawInput: 'cancel' })
  assert.equal(result.kind, 'success')
  assert.equal(await decision, undefined)
  host.dispose()
}

async function abortedWait() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  request.controller.abort()
  assert.equal(await decision, undefined)
  host.dispose()
}

async function downstreamRetry() {
  const host = mount()
  const request = payload()
  const decision = await host.listener(request.value, async () => ({ kind: 'retry' }))
  assert.deepEqual(decision, { kind: 'retry' })
  host.dispose()
}

async function abortedFailureSkipsWait() {
  const host = mount()
  const request = payload({ failure: { message: 'stopped', code: 'ABORTED' } })
  const decision = await host.listener(request.value, async () => undefined)
  assert.equal(decision, undefined)
  host.dispose()
}

async function alwaysModeSkipsWait() {
  const host = mount()
  const request = payload({ retryPolicy: { mode: 'always' } })
  const decision = await host.listener(request.value, async () => undefined)
  assert.equal(decision, undefined)
  host.dispose()
}

async function finishSuccessPassesThrough() {
  const host = mount()
  const request = finishPayload({ reason: { kind: 'text' } })
  let nextCalls = 0
  try {
    const decision = await Promise.race([
      host.finishListener(request.value, async () => {
        nextCalls += 1
        return undefined
      }).then((value) => ({ status: 'resolved', value })),
      new Promise((resolve) => setTimeout(() => resolve({ status: 'pending' }), 120)),
    ])
    assert.equal(decision.status, 'resolved')
    assert.equal(decision.value, undefined)
    assert.equal(nextCalls, 1)
    assert.ok(!host.logs.some((entry) => entry.args.join(' ').includes('holding a terminal failure')))
  } finally {
    host.dispose()
  }
}

async function finishFailureHoldsAndRetries() {
  const host = mount()
  const request = finishPayload({ config: { provider: 'finish-channel' } })
  const decision = host.finishListener(request.value, async () => undefined)
  await settle()
  const result = host.command.handler({ agent: { id: 'session-1' }, rawInput: '' })
  assert.equal(result.kind, 'success')
  assert.deepEqual(await decision, { kind: 'retry' })
  const text = loggedText(host.logs)
  assert.match(text, /finish-channel/)
  assert.match(text, /SERVER/)
  assert.ok(!text.includes('boom'), 'failure message never reaches the finish log')
  host.dispose()
}

async function finishDownstreamRetryPassesThrough() {
  const host = mount()
  const request = finishPayload()
  const decision = await host.finishListener(request.value, async () => ({ kind: 'retry' }))
  assert.deepEqual(decision, { kind: 'retry' })
  host.dispose()
}

async function finishAbortedFailureSkipsWait() {
  const host = mount()
  const request = finishPayload({
    reason: { kind: 'aborted', failure: { message: 'stopped', code: 'ABORTED' } },
  })
  const decision = await host.finishListener(request.value, async () => undefined)
  assert.equal(decision, undefined)
  host.dispose()
}

async function finishAlwaysModeSkipsWait() {
  const host = mount()
  const request = finishPayload({ retryPolicy: { mode: 'always' } })
  const decision = await host.finishListener(request.value, async () => undefined)
  assert.equal(decision, undefined)
  host.dispose()
}

function autoAgent(request) {
  const events = []
  const state = {
    header: request?.header,
    messages: request?.messages ?? [],
    toolHistory: request?.toolHistory,
    fail: request?.fail === true,
  }
  return {
    events,
    state,
    agent: {
      id: 'session-1',
      session: {
        id: 'session-1',
        append: (type, data) => events.push({ type, data }),
        requestHeader: () => {
          if (state.fail) throw new Error('session state unavailable')
          return state.header
        },
        deriveMessages: () => {
          if (state.fail) throw new Error('session state unavailable')
          return state.messages
        },
        toolHistory: () => {
          if (state.fail) throw new Error('session state unavailable')
          return state.toolHistory
        },
      },
    },
  }
}

async function autoRetrySchedulesWithOfficialEvents() {
  const host = mount({ autoRetryMax: 3, autoRetryInitialDelayMs: 0, autoRetryMaxDelayMs: 0 })
  const { agent, events } = autoAgent()
  try {
    const decision = await host.finishListener(finishPayload({ agent }).value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    assert.deepEqual(events.map((event) => event.type), ['llm/retry', 'llm/retry-started'])
    const retry = events[0].data
    assert.equal(retry.retry, 1)
    assert.equal(retry.maxRetries, 3)
    assert.equal(retry.mode, 'normal')
    assert.equal(retry.policyKey, 'model-request-retry:auto')
    assert.equal(retry.provider, 'scnet')
    assert.equal(retry.failure.code, 'SERVER')
    assert.ok(!('request' in retry), 'only keyword retries carry the outbound request')
    assert.equal(typeof retry.retryId, 'string')
    assert.deepEqual(events[1].data, { retryId: retry.retryId, turn: 1, step: 1, retry: 1 })
    const text = loggedText(host.logs)
    assert.match(text, /auto-retrying/)
    assert.ok(!text.includes('boom'), 'the auto-retry log never contains the failure message')
  } finally {
    host.dispose()
  }
}

async function autoRetryAccepts510InvalidRequest() {
  const host = mount({ autoRetryMax: 3, autoRetryInitialDelayMs: 0, autoRetryMaxDelayMs: 0 })
  const { agent, events } = autoAgent()
  try {
    const request = finishPayload({
      agent,
      reason: {
        kind: 'error',
        failure: { message: '510 {"error":{"type":"invalid_request_error","code":"510"}}', code: 'INVALID_REQUEST', status: 510 },
      },
    })
    const decision = await host.finishListener(request.value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    assert.equal(events[0].type, 'llm/retry')
    assert.equal(events[0].data.failure.status, 510)
  } finally {
    host.dispose()
  }
}

async function autoRetryExhaustsThenHoldsForUser() {
  const host = mount({ autoRetryMax: 2, autoRetryInitialDelayMs: 0, autoRetryMaxDelayMs: 0 })
  const { agent, events } = autoAgent()
  try {
    assert.deepEqual(await host.finishListener(finishPayload({ agent }).value, async () => undefined), { kind: 'retry' })
    assert.deepEqual(await host.finishListener(finishPayload({ agent }).value, async () => undefined), { kind: 'retry' })
    assert.equal(events.filter((event) => event.type === 'llm/retry').length, 2)
    const pending = host.finishListener(finishPayload({ agent }).value, async () => undefined)
    await settle()
    const result = host.command.handler({ agent: { id: 'session-1' }, rawInput: '' })
    assert.equal(result.kind, 'success')
    assert.deepEqual(await pending, { kind: 'retry' })
    assert.match(loggedText(host.logs), /automatic retries exhausted/)
  } finally {
    host.dispose()
  }
}

async function autoRetrySkipsBillingAndContent() {
  const host = mount({ autoRetryMax: 3, autoRetryInitialDelayMs: 0, autoRetryMaxDelayMs: 0 })
  const { agent, events } = autoAgent()
  try {
    const billing = finishPayload({
      agent,
      reason: { kind: 'error', failure: { message: 'insufficient balance', code: 'QUOTA' } },
    })
    const billingDecision = host.finishListener(billing.value, async () => undefined)
    await settle()
    assert.equal(events.length, 0)
    host.command.handler({ agent: { id: 'session-1' }, rawInput: 'cancel' })
    assert.equal(await billingDecision, undefined)

    const content = finishPayload({
      agent,
      reason: {
        kind: 'error',
        failure: { message: 'Input text data may contain inappropriate content', code: 'INVALID_REQUEST', status: 400 },
      },
    })
    const contentDecision = host.finishListener(content.value, async () => undefined)
    await settle()
    assert.equal(events.length, 0)
    host.command.handler({ agent: { id: 'session-1' }, rawInput: 'cancel' })
    assert.equal(await contentDecision, undefined)
  } finally {
    host.dispose()
  }
}

async function autoRetryStopsWhenTurnAborts() {
  const host = mount({ autoRetryMax: 3, autoRetryInitialDelayMs: 40, autoRetryMaxDelayMs: 40 })
  const { agent, events } = autoAgent()
  try {
    const request = finishPayload({ agent })
    const decision = host.finishListener(request.value, async () => undefined)
    await settle()
    request.controller.abort()
    assert.equal(await decision, undefined)
    assert.deepEqual(events.map((event) => event.type), ['llm/retry'])
  } finally {
    host.dispose()
  }
}

async function autoRetryDisabledLeavesManualWait() {
  const host = mount({ autoRetryMax: 0 })
  const { agent, events } = autoAgent()
  try {
    const pending = host.finishListener(finishPayload({ agent }).value, async () => undefined)
    await settle()
    assert.equal(events.length, 0)
    const result = host.command.handler({ agent: { id: 'session-1' }, rawInput: '' })
    assert.equal(result.kind, 'success')
    assert.deepEqual(await pending, { kind: 'retry' })
  } finally {
    host.dispose()
  }
}

async function missingWaiterReportsError() {
  const host = mount()
  const result = host.command.handler({ agent: { id: 'unknown' }, rawInput: '' })
  assert.equal(result.kind, 'error')
  assert.equal(result.text, NO_LIVE_AGENT_TEXT)
  host.dispose()
}

async function postTurnRetryStartsNewTurn() {
  const host = mount()
  const calls = []
  const agent = { id: 'session-1', followup: (message) => calls.push(message) }
  const result = host.command.handler({ agent, rawInput: '' })
  assert.equal(result.kind, 'success')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].role, 'user')
  assert.equal(calls[0].content[0].type, 'text')
  assert.match(calls[0].content[0].text, /Retry the failed model request/)
  assert.equal(calls[0].source.kind, 'model-request-retry')
  assert.equal(typeof calls[0].id, 'string')
  host.dispose()
}

async function postTurnCancelDoesNothing() {
  const host = mount()
  const calls = []
  const agent = { id: 'session-1', followup: (message) => calls.push(message) }
  const result = host.command.handler({ agent, rawInput: 'cancel' })
  assert.equal(result.kind, 'success')
  assert.equal(calls.length, 0)
  host.dispose()
}

async function postTurnExplicitTargetUsesAgents() {
  const agents = new Map()
  const host = mount({}, agents)
  const childCalls = []
  const parentCalls = []
  agents.set('session-child', { id: 'session-child', followup: (message) => childCalls.push(message) })
  const parent = { id: 'session-parent', followup: (message) => parentCalls.push(message) }
  const result = host.command.handler({ agent: parent, rawInput: 'session-child' })
  assert.equal(result.kind, 'success')
  assert.equal(childCalls.length, 1)
  assert.equal(parentCalls.length, 0)
  host.dispose()
}

async function postTurnMissingTargetReportsNoLiveAgent() {
  const host = mount()
  const result = host.command.handler({ agent: { id: 'session-parent' }, rawInput: 'missing-child' })
  assert.equal(result.kind, 'error')
  assert.equal(result.text, NO_LIVE_AGENT_TEXT)
  host.dispose()
}

async function postTurnFollowupFailureReturnsError() {
  const host = mount()
  const agent = { id: 'session-1', followup: () => { throw new Error('queue is closed') } }
  const result = host.command.handler({ agent, rawInput: '' })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /queue is closed/)
  host.dispose()
}

async function explicitTargetSettlesChildWaiter() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  // A subagent conversation runs the command through its ordinary parent
  // Session and names the waiting child Session as the argument.
  const result = host.command.handler({ agent: { id: 'session-parent' }, rawInput: 'session-1' })
  assert.equal(result.kind, 'success')
  assert.deepEqual(await decision, { kind: 'retry' })
  host.dispose()
}

async function explicitTargetCancelsChildWaiter() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  const result = host.command.handler({ agent: { id: 'session-parent' }, rawInput: 'cancel session-1' })
  assert.equal(result.kind, 'success')
  assert.equal(await decision, undefined)
  host.dispose()
}

async function unknownExplicitTargetReportsError() {
  const host = mount()
  const result = host.command.handler({ agent: { id: 'session-parent' }, rawInput: 'another-session' })
  assert.equal(result.kind, 'error')
  assert.equal(result.text, NO_LIVE_AGENT_TEXT)
  host.dispose()
}

async function unloadReleasesWaiter() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  host.dispose()
  assert.equal(await decision, undefined)
}

async function timeoutReleasesWaiter() {
  const host = mount({ timeoutMs: 5000 })
  const request = payload()
  const started = Date.now()
  // The plugin unrefs its wait timer so the Host process can exit; keep this
  // test process alive independently long enough for the timer to fire.
  const keeper = setTimeout(() => {}, 6000)
  try {
    const decision = await host.listener(request.value, async () => undefined)
    assert.equal(decision, undefined)
    assert.ok(Date.now() - started >= 4900, 'waited for the configured timeout')
  } finally {
    clearTimeout(keeper)
    host.dispose()
  }
}

async function invalidConfigLiftsToMinimumWait() {
  const host = mount({ timeoutMs: 1 })
  const request = payload()
  try {
    const decision = host.listener(request.value, async () => undefined)
    // A positive value below the floor is lifted to five seconds, so a short
    // probe still sees it pending; unload then releases it.
    const settled = await Promise.race([
      decision.then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 120)),
    ])
    assert.equal(settled, 'pending')
    host.dispose()
    assert.equal(await decision, undefined)
  } finally {
    host.dispose()
  }
}

async function defaultConfigWaitsIndefinitely() {
  const host = mount()
  const request = payload()
  try {
    const decision = host.listener(request.value, async () => undefined)
    const settled = await Promise.race([
      decision.then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('pending'), 120)),
    ])
    assert.equal(settled, 'pending')
    host.dispose()
    assert.equal(await decision, undefined)
  } finally {
    host.dispose()
  }
}

async function agentDisposalReleasesWaiter() {
  const host = mount()
  const request = payload()
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  host.disposedListener({ agent: { id: 'session-1' } })
  assert.equal(await decision, undefined)
  host.dispose()
}

async function repeatedFailureSupersedesWaiter() {
  const host = mount()
  const first = payload()
  const firstDecision = host.listener(first.value, async () => undefined)
  await settle()
  const second = payload({ turn: 1, step: 2 })
  const secondDecision = host.listener(second.value, async () => undefined)
  await settle()
  // The first wait is released when the same agent fails again.
  assert.equal(await firstDecision, undefined)
  const result = host.command.handler({ agent: { id: 'session-1' }, rawInput: '' })
  assert.equal(result.kind, 'success')
  assert.deepEqual(await secondDecision, { kind: 'retry' })
  host.dispose()
}

function loggedText(logs) {
  return logs.map((entry) => entry.args.join(' ')).join('\n')
}

async function logsNeverContainFailureMessage() {
  const host = mount()
  const request = payload({ failure: { message: 'super-secret-credential-echo', code: 'SERVER' } })
  const decision = host.listener(request.value, async () => undefined)
  await settle()
  host.command.handler({ agent: { id: 'session-1' }, rawInput: '' })
  await decision
  host.dispose()
  const text = loggedText(host.logs)
  assert.ok(!text.includes('super-secret-credential-echo'), 'failure message never reaches the log')
  assert.match(text, /SERVER/)
}

async function missingWaiterWarns() {
  const host = mount()
  host.command.handler({ agent: { id: 'unknown' }, rawInput: '' })
  host.dispose()
  assert.ok(host.logs.some((entry) => entry.level === 'warn'), 'a command without a waiter warns')
}

// --- Keyword-triggered retries ---------------------------------------------

/** Feed one streamed attempt's frames into the Host's assistant-stream listener. */
function emitAttempt(host, agent, attemptId, chunks, { end = false, start = true, endEventType = 'assistant/message' } = {}) {
  let revision = 1
  if (start) host.streamListener({ agent, frame: { type: 'start', attemptId, revision: revision++, turn: 1, step: 1 } })
  for (const chunk of chunks) {
    host.streamListener({ agent, frame: { type: 'chunk', attemptId, revision: revision++, index: revision, time: 1, chunk } })
  }
  if (end) host.streamListener({ agent, frame: { type: 'end', attemptId, revision: revision++, index: revision, outcome: { kind: 'committed', eventType: endEventType, seq: 1 } } })
}

function textDeltas(...texts) {
  return texts.map((text) => ({ type: 'text-delta', index: 0, text }))
}

/** A finish event for a successful attempt carrying the given attempt id. */
function successfulFinish(agent, attemptId, overrides = {}) {
  return finishPayload({ agent, attemptId, reason: { kind: 'stop' }, ...overrides })
}

async function keywordRetryMatchesStreamedBody() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword, 无法回答' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('All good so far. ', 'This contains BADWORD', ' here.'))
    const decision = await host.finishListener(successfulFinish(agent, 'attempt-1', { config: { provider: 'scnet' } }).value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    assert.deepEqual(events.map((event) => event.type), ['llm/retry', 'llm/retry-started'])
    const retry = events[0].data
    assert.equal(retry.policyKey, 'model-request-retry:keyword')
    assert.equal(retry.mode, 'normal')
    assert.equal(retry.retry, 1)
    assert.equal(retry.maxRetries, 2)
    assert.equal(retry.delayMs, 0)
    assert.equal(retry.turn, 1)
    assert.equal(retry.step, 1)
    assert.equal(retry.provider, 'scnet')
    assert.equal(retry.failure.code, 'KEYWORD_MATCH')
    assert.equal(typeof retry.failure.message, 'string')
    assert.ok(!retry.failure.message.includes('BADWORD'), 'the durable reason does not echo response text')
    assert.equal(typeof retry.retryId, 'string')
    assert.ok(retry.retryId.length > 0)
    assert.deepEqual(events[1].data, { retryId: retry.retryId, turn: 1, step: 1, retry: 1 })
    const logged = loggedText(host.logs)
    assert.match(logged, /keyword match, retry %d\/%d/)
    assert.ok(!logged.includes('BADWORD'), 'the matched response text never reaches the log')
    assert.ok(!logged.includes('无法回答'), 'configured keywords never reach the log')
  } finally {
    host.dispose()
  }
}

async function keywordRetryContinuesChainToLimit() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('first badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    emitAttempt(host, agent, 'attempt-2', textDeltas('second attempt still has ', 'BADWORD'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-2').value, async () => undefined), { kind: 'retry' })
    emitAttempt(host, agent, 'attempt-3', textDeltas('third attempt mentions badword again'))
    const final = await host.finishListener(successfulFinish(agent, 'attempt-3').value, async () => 'downstream-accepted')
    assert.equal(final, 'downstream-accepted')
    const retries = events.filter((event) => event.type === 'llm/retry').map((event) => event.data)
    const starts = events.filter((event) => event.type === 'llm/retry-started').map((event) => event.data)
    assert.equal(retries.length, 2)
    assert.equal(starts.length, 2)
    assert.deepEqual(retries.map((entry) => entry.retry), [1, 2])
    assert.equal(retries[0].retryId, retries[1].retryId, 'one policy chain keeps one retryId')
    assert.deepEqual(retries.map((entry) => entry.maxRetries), [2, 2])
    assert.deepEqual(starts.map((entry) => entry.retry), [1, 2])
    assert.equal(starts[0].retryId, retries[0].retryId)
    assert.match(loggedText(host.logs), /keyword retries exhausted/)
  } finally {
    host.dispose()
  }
}

async function keywordRetryDefaultLimitIsOne() {
  const host = mount({ keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    assert.equal(events[0].data.maxRetries, 1)
    emitAttempt(host, agent, 'attempt-2', textDeltas('badword again'))
    assert.equal(await host.finishListener(successfulFinish(agent, 'attempt-2').value, async () => undefined), undefined)
    assert.equal(events.filter((event) => event.type === 'llm/retry').length, 1)
  } finally {
    host.dispose()
  }
}

async function keywordRetryDisabledOrNoMatchPassesThrough() {
  const { agent, events } = autoAgent()
  // Empty keyword list: the feature is off even with the default limit.
  const empty = mount()
  try {
    emitAttempt(empty, agent, 'attempt-1', textDeltas('badword'))
    let nextCalls = 0
    assert.equal(await empty.finishListener(successfulFinish(agent, 'attempt-1').value, async () => { nextCalls += 1; return 'next' }), 'next')
    assert.equal(nextCalls, 1)
    // A match without keywords in the response just passes through.
    emitAttempt(empty, agent, 'attempt-2', textDeltas('clean answer'))
    assert.equal(await empty.finishListener(successfulFinish(agent, 'attempt-2').value, async () => undefined), undefined)
    assert.equal(events.length, 0)
  } finally {
    empty.dispose()
  }
  // keywordRetryMax: 0 disables a configured list.
  const zero = mount({ keywordRetryMax: 0, keywordRetryKeywords: 'badword' })
  try {
    emitAttempt(zero, agent, 'attempt-3', textDeltas('badword'))
    assert.equal(await zero.finishListener(successfulFinish(agent, 'attempt-3').value, async () => undefined), undefined)
    assert.equal(events.length, 0)
  } finally {
    zero.dispose()
  }
}

async function keywordRetryDownstreamWins() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    const decision = await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => ({ kind: 'retry' }))
    assert.deepEqual(decision, { kind: 'retry' })
    assert.equal(events.length, 0, 'a downstream retry owns the attempt; no keyword retry event is added')
  } finally {
    host.dispose()
  }
}

async function keywordRetryUsesCaseInsensitiveMatch() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: '错误, Error' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('an unexpected ERROR occurred'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    assert.equal(events[0].data.retry, 1)
  } finally {
    host.dispose()
  }
}

async function keywordRetryIgnoresReasoningText() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', [
      { type: 'reasoning-delta', index: 0, text: 'thinking about badword' },
      ...textDeltas('clean visible answer'),
    ])
    assert.equal(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), undefined)
    assert.equal(events.length, 0, 'reasoning content is not the response body')
  } finally {
    host.dispose()
  }
}

async function keywordRetryFallsBackToBlockEndText() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', [{ type: 'block-end', index: 0, block: { type: 'text', text: 'only a final block has badword' } }])
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    assert.equal(events[0].type, 'llm/retry')
  } finally {
    host.dispose()
  }
}

async function keywordRetrySkipsAbortedSignal() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    const request = successfulFinish(agent, 'attempt-1')
    request.controller.abort()
    assert.equal(await host.finishListener(request.value, async () => undefined), undefined)
    assert.equal(events.length, 0)
  } finally {
    host.dispose()
  }
}

async function keywordRetryIgnoresOtherAttemptsAndEndedStreams() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent()
  try {
    // Text streamed by another agent must not affect this agent's attempt.
    emitAttempt(host, { id: 'other-agent' }, 'attempt-1', textDeltas('badword'))
    assert.equal(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), undefined)
    assert.equal(events.length, 0)
    // A finished stream is forgotten; its text cannot trigger a later finish.
    emitAttempt(host, agent, 'attempt-2', textDeltas('badword'), { end: true })
    assert.equal(await host.finishListener(successfulFinish(agent, 'attempt-2').value, async () => undefined), undefined)
    assert.equal(events.length, 0)
    // Disposal forgets buffered text for that agent.
    emitAttempt(host, agent, 'attempt-3', textDeltas('badword'))
    host.disposedListener({ agent })
    assert.equal(await host.finishListener(successfulFinish(agent, 'attempt-3').value, async () => undefined), undefined)
    assert.equal(events.length, 0)
  } finally {
    host.dispose()
  }
}

async function keywordRetryRecordsRefusedAppend() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword' })
  const agent = { id: 'session-1', session: { append: () => { throw new Error('log closed') } } }
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    assert.equal(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => 'accepted'), 'accepted')
    const logged = loggedText(host.logs)
    assert.match(logged, /could not record a keyword retry/)
    assert.match(logged, /log closed/)
  } finally {
    host.dispose()
  }
}

/** Canonical request state of one session, as the agent loop exposes it. */
function outboundRequest() {
  const header = {
    config: { provider: 'scnet', model: 'deepseek-chat', temperature: 0.2, maxTokens: 4096 },
    adapterDefaults: { reasoningEffort: true },
    tools: [{
      name: 'read_file',
      description: 'Read a file',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    }],
  }
  const messages = [
    { id: 'm1', role: 'system', content: [{ type: 'text', text: 'You are DSH.' }] },
    { id: 'm2', role: 'user', content: [{ type: 'text', text: 'Please inspect the log.' }] },
    {
      id: 'm3',
      role: 'assistant',
      content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'read_file', input: { path: 'a.log' } }],
    },
    { id: 'm4', role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', content: [{ type: 'text', text: 'trace' }] }] },
  ]
  const toolHistory = { active: [{ name: 'read_file', description: 'Read a file' }], additions: [], removals: [] }
  return { header, messages, toolHistory }
}

async function keywordRetryPersistsTheExactOutboundRequest() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'BadWord, 其他' })
  const { header, messages, toolHistory } = outboundRequest()
  const { agent, events, state } = autoAgent({ header, messages, toolHistory })
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('The answer contains badword.'))
    // The capture belongs to the attempt that was sent: anything appended to
    // the session while the response streamed must not rewrite it.
    state.messages = [...messages, { id: 'late', role: 'user', content: [{ type: 'text', text: 'steered later' }] }]
    state.header = { config: { provider: 'changed', model: 'changed' } }
    state.toolHistory = { active: [], additions: [], removals: [] }
    const decision = await host.finishListener(successfulFinish(agent, 'attempt-1', { config: { provider: 'scnet' } }).value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    const retry = events[0].data
    assert.equal(retry.keyword, 'BadWord', 'the configured spelling of the matched keyword is kept')
    assert.deepEqual(retry.request, {
      ...header.config,
      messages,
      toolHistory,
      tools: header.tools,
      sessionId: 'session-1',
      adapterDefaults: header.adapterDefaults,
    })
    assert.ok(!JSON.stringify(retry.request).includes('steered later'), 'later session changes never enter the snapshot')
    assert.ok(!('signal' in retry.request), 'the abort signal is not persisted')
    assert.equal(JSON.parse(JSON.stringify(retry.request)).messages.length, 4, 'the snapshot is plain JSON')
  } finally {
    host.dispose()
  }
}

async function keywordRetryKeepsHugeRequestsComplete() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'badword' })
  const { header } = outboundRequest()
  const huge = 'sentinel ' + 'x'.repeat(300_000) + ' -END'
  const messages = [
    { id: 'big-system', role: 'system', content: [{ type: 'text', text: huge }] },
    { id: 'u1', role: 'user', content: [{ type: 'text', text: 'badword' }] },
  ]
  const { agent, events } = autoAgent({ header, messages })
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    const persisted = events[0].data.request.messages[0].content[0].text
    assert.equal(persisted.length, huge.length, 'no character of a huge request is dropped')
    assert.equal(persisted, huge)
    assert.ok(persisted.startsWith('sentinel ') && persisted.endsWith(' -END'))
    assert.equal(events[0].data.request.messages.length, 2)
  } finally {
    host.dispose()
  }
}

async function keywordRetryCapturesOnFirstChunkWithoutStartFrame() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'badword' })
  const { header, messages, toolHistory } = outboundRequest()
  const { agent, events } = autoAgent({ header, messages, toolHistory })
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'), { start: false })
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    assert.deepEqual(events[0].data.request.messages, messages)
    assert.equal(events[0].data.request.provider, 'scnet')
  } finally {
    host.dispose()
  }
}

async function keywordRetryRequestCaptureFailureStillRetries() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'badword' })
  const { agent, events } = autoAgent({ fail: true })
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    const retry = events[0].data
    assert.equal(retry.retry, 1)
    assert.equal(retry.keyword, 'badword')
    assert.ok(!('request' in retry), 'an unreadable request does not block the retry')
    assert.match(loggedText(host.logs), /could not read %s for the request snapshot of %s/)
  } finally {
    host.dispose()
  }
}

/** A finish payload for one failed attempt, mirroring the agent loop's terminal stream. */
function failedFinish(agent, attemptId, failure, overrides = {}) {
  return finishPayload({ agent, attemptId, reason: { kind: 'error', failure }, ...overrides })
}

/** Keep a pending manual wait from hanging the test while probes run. */
async function settleThenRelease(host, agent, pending) {
  await settle()
  host.disposedListener({ agent })
  await pending
}

// A throwing toolHistory accessor must not drop the messages and config that
// are still inspectable; the snapshot records the missing field instead.
async function keywordRetryKeepsPartialSnapshotWhenOneAccessorFails() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'badword' })
  const { header, messages } = outboundRequest()
  const { agent, events } = autoAgent({ header, messages })
  agent.session.toolHistory = () => { throw new Error('tool history unavailable') }
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    const request = events[0].data.request
    assert.deepEqual(request.messages, messages)
    assert.equal(request.provider, 'scnet')
    assert.deepEqual(request.tools, header.tools)
    assert.deepEqual(request.unavailable, ['toolHistory'])
    assert.ok(!('toolHistory' in request))
    assert.match(loggedText(host.logs), /could not read %s for the request snapshot of %s: %s toolHistory/)
  } finally {
    host.dispose()
  }
}
// The error body a provider returns for content inspection names its own code:
// `400 data: {"error":{"code":"data_inspection_failed",...}}`. The keyword
// list must catch that error response, retry immediately, persist the request
// that triggered it, and still show the outbound content row.
async function keywordRetryMatchesErrorBodyAndPersistsRequest() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 3, autoRetryInitialDelayMs: 0 })
  const { header, messages, toolHistory } = outboundRequest()
  const { agent, events } = autoAgent({ header, messages, toolHistory })
  const failure = {
    code: 'INVALID_REQUEST',
    status: 400,
    message: '400 data: {"error":{"code":"data_inspection_failed","param":null,"message":"Input text data may contain inappropriate content","type":"data_inspection_failed"},"id":"chatcmpl-4de28231-97e6-9a23-b488-b5ef53381f79"}',
  }
  try {
    emitAttempt(host, agent, 'attempt-1', [])
    const decision = await host.finishListener(failedFinish(agent, 'attempt-1', failure, { config: { provider: 'scnet' } }).value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    assert.deepEqual(events.map((event) => event.type), ['llm/retry', 'llm/retry-started'])
    const retry = events[0].data
    assert.equal(retry.policyKey, 'model-request-retry:keyword')
    assert.equal(retry.mode, 'normal')
    assert.equal(retry.retry, 1)
    assert.equal(retry.maxRetries, 2)
    assert.equal(retry.delayMs, 0)
    assert.equal(retry.failure.code, 'KEYWORD_MATCH')
    assert.equal(retry.keyword, 'data_inspection_failed', 'the failing response keyword is recorded')
    assert.deepEqual(retry.request.messages, messages, 'the request that got the rejection is persisted')
    assert.equal(retry.request.provider, 'scnet')
    assert.equal(retry.request.model, 'deepseek-chat')
    assert.equal(retry.request.sessionId, 'session-1')
    assert.equal(events[1].data.retry, 1)
    assert.ok(!loggedText(host.logs).includes('inappropriate content'), 'the error body never reaches the log')
  } finally {
    host.dispose()
  }
}

// The stream's `end` frame is published before `agent/request-finish`; the
// snapshot captured at `start` must survive that gap for a failing attempt.
async function keywordRetryFailureSurvivesEndFrameBeforeFinish() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'data_inspection_failed' })
  const { header, messages, toolHistory } = outboundRequest()
  const { agent, events, state } = autoAgent({ header, messages, toolHistory })
  try {
    // A failed attempt settles as `assistant/attempt`, which publishes the end
    // frame before the finish waterfall runs.
    emitAttempt(host, agent, 'attempt-1', [], { end: true, endEventType: 'assistant/attempt' })
    // Anything the session appends while the rejection is being handled is
    // not part of the request that was sent; the start snapshot must win over
    // a failure-time recapture.
    state.messages = [...messages, { id: 'late', role: 'user', content: [{ type: 'text', text: 'steered after start' }] }]
    state.header = { config: { provider: 'mutated', model: 'mutated' } }
    const decision = await host.finishListener(failedFinish(agent, 'attempt-1', { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' }).value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    assert.deepEqual(events[0].data.request.messages, messages, 'the snapshot captured at the start frame survives the end frame')
    assert.deepEqual(events[0].data.request.tools, header.tools)
    assert.equal(events[0].data.request.provider, 'scnet')
    assert.ok(!JSON.stringify(events[0].data.request).includes('steered after start'))
    assert.equal(events[0].data.keyword, 'data_inspection_failed')
  } finally {
    host.dispose()
  }
}

// Only the error code can contain the keyword, not the message.
async function keywordRetryMatchesFailureCodeText() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'INVALID_REQUEST' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', [])
    const decision = await host.finishListener(failedFinish(agent, 'attempt-1', { code: 'INVALID_REQUEST', message: '400 from provider' }).value, async () => undefined)
    assert.deepEqual(decision, { kind: 'retry' })
    assert.equal(events[0].data.keyword, 'INVALID_REQUEST')
  } finally {
    host.dispose()
  }
}

// Failure keyword retries are bounded and hand the failure to the normal path
// once the budget is spent; an unmatched error still falls through untouched.
async function keywordRetryOnFailureStopsAtLimitThenWaits() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 0 })
  const { agent, events } = autoAgent()
  const failure = { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' }
  try {
    emitAttempt(host, agent, 'attempt-1', [])
    assert.deepEqual(await host.finishListener(failedFinish(agent, 'attempt-1', failure).value, async () => undefined), { kind: 'retry' })
    emitAttempt(host, agent, 'attempt-2', [])
    assert.deepEqual(await host.finishListener(failedFinish(agent, 'attempt-2', failure).value, async () => undefined), { kind: 'retry' })
    const retries = events.filter((event) => event.type === 'llm/retry').map((event) => event.data)
    assert.equal(retries.length, 2)
    assert.equal(retries[0].retryId, retries[1].retryId)
    assert.deepEqual(retries.map((entry) => entry.retry), [1, 2])
    // Budget spent: the third matching failure goes to the manual wait.
    emitAttempt(host, agent, 'attempt-3', [])
    const pending = host.finishListener(failedFinish(agent, 'attempt-3', failure).value, async () => undefined)
    await settleThenRelease(host, agent, pending)
    assert.equal(events.filter((event) => event.type === 'llm/retry').length, 2, 'no retry beyond the keyword budget')
    assert.match(loggedText(host.logs), /keyword retries exhausted/)
  } finally {
    host.dispose()
  }
}

async function unmatchedFailureStillHoldsForUser() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 0 })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', [])
    const pending = host.finishListener(failedFinish(agent, 'attempt-1', { code: 'SERVER', message: 'HTTP 502' }).value, async () => undefined)
    await settleThenRelease(host, agent, pending)
    assert.equal(events.length, 0)
  } finally {
    host.dispose()
  }
}

// A downstream retry decision wins over a keyword in the error body.
async function downstreamRetryWinsOverFailureKeyword() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'data_inspection_failed' })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', [])
    const decision = await host.finishListener(
      failedFinish(agent, 'attempt-1', { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' }).value,
      async () => ({ kind: 'retry' }),
    )
    assert.deepEqual(decision, { kind: 'retry' })
    assert.equal(events.length, 0)
  } finally {
    host.dispose()
  }
}

// The keyword chain is shared by error and success matches in one step.
async function keywordChainSpansFailureAndSuccessMatches() {
  const host = mount({ keywordRetryMax: 3, keywordRetryKeywords: 'badword, data_inspection_failed', autoRetryMax: 0 })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'attempt-1', textDeltas('badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-1').value, async () => undefined), { kind: 'retry' })
    emitAttempt(host, agent, 'attempt-2', [])
    assert.deepEqual(await host.finishListener(failedFinish(agent, 'attempt-2', { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' }).value, async () => undefined), { kind: 'retry' })
    emitAttempt(host, agent, 'attempt-3', textDeltas('still badword'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'attempt-3').value, async () => undefined), { kind: 'retry' })
    const retries = events.filter((event) => event.type === 'llm/retry').map((event) => event.data)
    assert.deepEqual(retries.map((entry) => entry.retry), [1, 2, 3])
    assert.deepEqual(retries.map((entry) => entry.policyKey), ['model-request-retry:keyword', 'model-request-retry:keyword', 'model-request-retry:keyword'])
    assert.equal(new Set(retries.map((entry) => entry.retryId)).size, 1, 'one chain keeps one retryId across success and failure matches')
    assert.deepEqual(retries.map((entry) => entry.keyword), ['badword', 'data_inspection_failed', 'badword'])
    assert.ok(retries.every((entry) => entry.request !== null && typeof entry.request === 'object' && Array.isArray(entry.request.messages)))
  } finally {
    host.dispose()
  }
}

// One agent's chain shape: a failed attempt followed by the same error matches
// a keyword consistently, and a different keyword on the next attempt keeps
// the sequence valid across two matching failures.
async function keywordChainContinuesFromFailureToSuccessWithoutDisposal() {
  const host = mount({ keywordRetryMax: 2, keywordRetryKeywords: 'badword, data_inspection_failed', autoRetryMax: 0 })
  const { agent, events } = autoAgent()
  try {
    emitAttempt(host, agent, 'a1', [])
    assert.deepEqual(await host.finishListener(failedFinish(agent, 'a1', { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' }).value, async () => undefined), { kind: 'retry' })
    emitAttempt(host, agent, 'a2', textDeltas('badword again'))
    assert.deepEqual(await host.finishListener(successfulFinish(agent, 'a2').value, async () => undefined), { kind: 'retry' })
    const retries = events.filter((event) => event.type === 'llm/retry').map((event) => event.data)
    assert.deepEqual(retries.map((entry) => [entry.retry, entry.keyword]), [[1, 'data_inspection_failed'], [2, 'badword']])
    assert.equal(retries[0].retryId, retries[1].retryId)
  } finally {
    host.dispose()
  }
}

// DSH 0.3 compatibility path: request-error has no attempt id; the request is
// captured at the failure boundary and the error body still matches keywords.
async function requestErrorKeywordRetryCapturesRequestAtFailure() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 0 })
  const { header, messages, toolHistory } = outboundRequest()
  const { agent, events } = autoAgent({ header, messages, toolHistory })
  const payload = { agent, turn: 1, step: 1, provider: 'scnet', failure: { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' } }
  try {
    assert.deepEqual(await host.listener(payload, async () => undefined), { kind: 'retry' })
    assert.deepEqual(events.map((event) => event.type), ['llm/retry', 'llm/retry-started'])
    assert.equal(events[0].data.keyword, 'data_inspection_failed')
    assert.deepEqual(events[0].data.request.messages, messages)
    assert.equal(events[0].data.provider, 'scnet')
  } finally {
    host.dispose()
  }
}

// --- Request snapshot route for manual failure rows -------------------------

/** Call the local snapshot route the way the Client does. */
async function fetchHeldRequest(host, query = '') {
  assert.ok(host.route, 'the request snapshot route is registered')
  assert.equal(host.route.path, REQUEST_SNAPSHOT_PATH)
  assert.deepEqual([...host.route.methods], ['GET'])
  return host.route.fetch(new Request('http://127.0.0.1:3080' + REQUEST_SNAPSHOT_PATH + query, { method: 'GET' }))
}

// A failure that no keyword catches (the provider's output-moderation
// PI_AI_ERROR) still serves the exact request that failed, captured when the
// attempt started, while the manual row waits for the user.
async function heldFailureServesItsOutboundRequest() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 0 })
  const { header, messages, toolHistory, adapterDefaults } = outboundRequest()
  // outboundRequest() has no adapterDefaults; build one explicitly below.
  const requestState = { header: { ...header, adapterDefaults: { reasoningEffort: true } }, messages, toolHistory }
  const { agent, state } = autoAgent(requestState)
  const failure = { code: 'PI_AI_ERROR', message: 'Output data may contain inappropriate content.' }
  try {
    emitAttempt(host, agent, 'attempt-1', [], { end: true, endEventType: 'assistant/attempt' })
    state.messages = [...messages, { id: 'late', role: 'user', content: [{ type: 'text', text: 'steered later' }] }]
    state.header = { config: { provider: 'mutated' } }
    const pending = host.finishListener(failedFinish(agent, 'attempt-1', failure, { config: { provider: 'scnet' } }).value, async () => undefined)
    await settle()
    const response = await fetchHeldRequest(host, '?sessionId=session-1&turn=1')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    assert.equal(body.ok, true)
    assert.deepEqual(body.request.messages, messages, 'the start-captured request is served, not a later recapture')
    assert.deepEqual(body.request.tools, header.tools)
    assert.equal(body.request.provider, 'scnet')
    assert.equal(body.request.model, 'deepseek-chat')
    assert.equal(body.request.sessionId, 'session-1')
    assert.deepEqual(body.request.adapterDefaults, { reasoningEffort: true })
    assert.ok(!JSON.stringify(body.request).includes('steered later'))
    assert.deepEqual(body.request.toolHistory, toolHistory)
    // Disposing the agent releases the waiter and drops the served snapshot.
    host.disposedListener({ agent })
    await pending
    const gone = await fetchHeldRequest(host, '?sessionId=session-1&turn=1')
    assert.equal(gone.status, 404)
    assert.equal((await gone.json()).error, 'unavailable')
  } finally {
    host.dispose()
  }
}

async function requestSnapshotRouteValidatesQueries() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 0 })
  try {
    for (const query of ['', '?sessionId=session-1', '?turn=1', '?sessionId=&turn=1', '?sessionId=session-1&turn=abc', '?sessionId=session-1&turn=-1', '?sessionId=session-1&turn=1.5']) {
      const response = await fetchHeldRequest(host, query)
      assert.equal(response.status, 400, 'invalid query: ' + query)
      assert.equal((await response.json()).error, 'invalid_request')
    }
    const unknown = await fetchHeldRequest(host, '?sessionId=other-session&turn=1')
    assert.equal(unknown.status, 404)
    assert.equal((await unknown.json()).error, 'unavailable')
    const unknownTurn = await fetchHeldRequest(host, '?sessionId=session-1&turn=9')
    assert.equal(unknownTurn.status, 404)
    // The handler itself rejects a non-GET call defensively.
    const post = await host.route.fetch(new Request('http://127.0.0.1:3080' + REQUEST_SNAPSHOT_PATH + '?sessionId=session-1&turn=1', { method: 'POST' }))
    assert.equal(post.status, 405)
    assert.equal((await post.json()).error, 'method_not_allowed')
  } finally {
    host.dispose()
  }
}

// A failure that IS caught by a keyword stores the snapshot too, so after the
// budget is spent the manual row still shows the last failed attempt's own
// request rather than the earlier retry's snapshot.
async function manualRowAfterExhaustedKeywordRetryServesLatestFailureRequest() {
  const host = mount({ keywordRetryMax: 1, keywordRetryKeywords: 'data_inspection_failed', autoRetryMax: 0 })
  const { header, messages, toolHistory } = outboundRequest()
  const { agent, state, events } = autoAgent({ header, messages, toolHistory })
  const failure = { code: 'INVALID_REQUEST', message: '400 data_inspection_failed' }
  try {
    emitAttempt(host, agent, 'attempt-1', [], { end: true, endEventType: 'assistant/attempt' })
    assert.deepEqual(await host.finishListener(failedFinish(agent, 'attempt-1', failure).value, async () => undefined), { kind: 'retry' })
    assert.equal(events[0].type, 'llm/retry')
    // The retried attempt runs with one extra message and then fails again;
    // its own snapshot must be what the manual row serves.
    const retryMessages = [...messages, { id: 'm-retry', role: 'user', content: [{ type: 'text', text: 'system update for the retry' }] }]
    state.messages = retryMessages
    emitAttempt(host, agent, 'attempt-2', [], { end: true, endEventType: 'assistant/attempt' })
    const pending = host.finishListener(failedFinish(agent, 'attempt-2', failure).value, async () => undefined)
    await settle()
    assert.equal(events.filter((event) => event.type === 'llm/retry').length, 1, 'the keyword budget is spent after one retry')
    const response = await fetchHeldRequest(host, '?sessionId=session-1&turn=1')
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.deepEqual(body.request.messages, retryMessages, 'the manual row serves the failed retry attempt request')
    host.disposedListener({ agent })
    await pending
  } finally {
    host.dispose()
  }
}

const tests = [
  ['explicit retry resumes the failed step', retryDecision],
  ['cancel ends the wait without retrying', cancelDecision],
  ['abort ends the wait', abortedWait],
  ['a downstream retry decision is passed through', downstreamRetry],
  ['aborted failures do not prompt', abortedFailureSkipsWait],
  ['always-mode policies do not prompt', alwaysModeSkipsWait],
  ['a successful finish passes through untouched', finishSuccessPassesThrough],
  ['a failed finish holds and retries the step', finishFailureHoldsAndRetries],
  ['a downstream finish retry decision is passed through', finishDownstreamRetryPassesThrough],
  ['an aborted finish does not prompt', finishAbortedFailureSkipsWait],
  ['an always-mode finish policy does not prompt', finishAlwaysModeSkipsWait],
  ['an eligible failure auto-retries with official retry events', autoRetrySchedulesWithOfficialEvents],
  ['a 510 invalid-request failure auto-retries', autoRetryAccepts510InvalidRequest],
  ['automatic retries exhaust into the manual wait', autoRetryExhaustsThenHoldsForUser],
  ['billing and content failures never auto-retry', autoRetrySkipsBillingAndContent],
  ['an aborted turn stops an automatic retry', autoRetryStopsWhenTurnAborts],
  ['autoRetryMax zero keeps the manual wait', autoRetryDisabledLeavesManualWait],
  ['a command without a live agent reports an error', missingWaiterReportsError],
  ['a post-turn retry starts a new turn', postTurnRetryStartsNewTurn],
  ['a post-turn cancel does nothing', postTurnCancelDoesNothing],
  ['an explicit post-turn target uses the agents registry', postTurnExplicitTargetUsesAgents],
  ['a missing post-turn target reports no live agent', postTurnMissingTargetReportsNoLiveAgent],
  ['a followup failure returns its error', postTurnFollowupFailureReturnsError],
  ['an explicit target settles a subagent child waiter', explicitTargetSettlesChildWaiter],
  ['an explicit cancel target releases a subagent child waiter', explicitTargetCancelsChildWaiter],
  ['an unknown explicit target reports no live agent', unknownExplicitTargetReportsError],
  ['plugin unload releases a suspended request', unloadReleasesWaiter],
  ['the configured timeout releases a suspended request', timeoutReleasesWaiter],
  ['an invalid config lifts to the minimum wait', invalidConfigLiftsToMinimumWait],
  ['the default config waits indefinitely', defaultConfigWaitsIndefinitely],
  ['agent disposal releases a suspended request', agentDisposalReleasesWaiter],
  ['a repeated failure supersedes the earlier wait', repeatedFailureSupersedesWaiter],
  ['logs never contain the failure message', logsNeverContainFailureMessage],
  ['a command without a waiter warns', missingWaiterWarns],
  ['a response keyword retries the step with official events', keywordRetryMatchesStreamedBody],
  ['keyword retries continue one chain up to the limit', keywordRetryContinuesChainToLimit],
  ['the default keyword retry limit is one', keywordRetryDefaultLimitIsOne],
  ['disabled or unmatched keyword settings pass through', keywordRetryDisabledOrNoMatchPassesThrough],
  ['a downstream retry wins over a keyword match', keywordRetryDownstreamWins],
  ['keyword matching ignores case', keywordRetryUsesCaseInsensitiveMatch],
  ['reasoning text is not the response body', keywordRetryIgnoresReasoningText],
  ['a final text block without deltas still matches', keywordRetryFallsBackToBlockEndText],
  ['an aborted signal skips the keyword retry', keywordRetrySkipsAbortedSignal],
  ['other attempts and ended streams never match', keywordRetryIgnoresOtherAttemptsAndEndedStreams],
  ['a refused retry-event append passes through', keywordRetryRecordsRefusedAppend],
  ['a keyword retry persists the exact request that was sent', keywordRetryPersistsTheExactOutboundRequest],
  ['a keyword retry keeps huge requests complete', keywordRetryKeepsHugeRequestsComplete],
  ['a stream without a start frame captures on its first chunk', keywordRetryCapturesOnFirstChunkWithoutStartFrame],
  ['an unreadable request still schedules the keyword retry', keywordRetryRequestCaptureFailureStillRetries],
  ['a partially readable request keeps the fields it can read', keywordRetryKeepsPartialSnapshotWhenOneAccessorFails],
  ['a keyword in an error body retries and persists the request', keywordRetryMatchesErrorBodyAndPersistsRequest],
  ['a failure snapshot survives the end frame before request-finish', keywordRetryFailureSurvivesEndFrameBeforeFinish],
  ['a keyword matches the failure code text', keywordRetryMatchesFailureCodeText],
  ['failure keyword retries stop at the limit and fall through to the manual wait', keywordRetryOnFailureStopsAtLimitThenWaits],
  ['an unmatched failure still holds for the user', unmatchedFailureStillHoldsForUser],
  ['a downstream retry wins over a failure keyword', downstreamRetryWinsOverFailureKeyword],
  ['the keyword chain spans failure and success matches', keywordChainSpansFailureAndSuccessMatches],
  ['a keyword chain continues from failure to success in one step', keywordChainContinuesFromFailureToSuccessWithoutDisposal],
  ['request-error keyword retry captures the request at failure time', requestErrorKeywordRetryCapturesRequestAtFailure],
  ['a held failure serves its outbound request over the local route', heldFailureServesItsOutboundRequest],
  ['the request snapshot route validates its queries', requestSnapshotRouteValidatesQueries],
  ['after the keyword budget the manual row serves the latest failed request', manualRowAfterExhaustedKeywordRetryServesLatestFailureRequest],
]

for (const [name, run] of tests) {
  await run()
  console.log('ok -', name)
}
console.log('host half: all tests passed')
