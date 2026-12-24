import assert from 'node:assert/strict'
import { apply } from '../plugin/index.js'
import { NO_LIVE_AGENT_TEXT, NO_WAITING_TEXT } from '../plugin/src/protocol.js'

/**
 * Build the smallest Host context surface `apply` uses.
 * @param {{ timeoutMs?: number }} config - raw plugin row config.
 */
function mount(config = {}, agents = new Map()) {
  config = { autoRetryMax: 0, ...config }
  let listener
  let finishListener
  let disposedListener
  let command
  const disposers = []
  const logs = []
  const record = (level) => (...args) => logs.push({ level, args })
  const ctx = {
    on(name, fn) {
      if (name === 'agent/request-error') listener = fn
      if (name === 'agent/request-finish') finishListener = fn
      if (name === 'agent/disposed') disposedListener = fn
    },
    inject(deps, callback) {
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

function autoAgent() {
  const events = []
  return {
    events,
    agent: {
      id: 'session-1',
      session: { append: (type, data) => events.push({ type, data }) },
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
]

for (const [name, run] of tests) {
  await run()
  console.log('ok -', name)
}
console.log('host half: all tests passed')
