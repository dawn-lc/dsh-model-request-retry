/**
 * Host half of `dsh-model-request-retry`.
 *
 * DSH 0.4 reports every finished model attempt through the
 * `agent/request-finish` waterfall. The legacy `agent/request-error` waterfall
 * remains registered for DSH 0.3, where `request-finish` does not exist, so a
 * single build can be installed on either line. Automatic retry policies (for
 * example the provider's `retryPolicy` executed by `dsh-llm-retry`) run
 * downstream first; when they leave a failure terminal, this plugin keeps the
 * step open until the user presses Retry in the conversation or gives up. The
 * committed `assistant/attempt` event is the Client's durable signal that a
 * failure is waiting here, so no extra session event vocabulary is introduced.
 *
 * Keyword retries: the streamed visible text (text blocks, not reasoning) of
 * each attempt is collected from `agent/assistant-stream`. When a successful
 * `agent/request-finish` carries a body containing a configured keyword, the
 * plugin discards that attempt and retries the same request up to
 * `keywordRetryMax` times, recording the official `llm/retry` and
 * `llm/retry-started` events so Chat renders the built-in retry progress row.
 * Each keyword retry also carries the request that produced the triggering
 * response — the canonical request DSH built for that attempt (`config`,
 * `messages`, `tools`, `toolHistory`, `sessionId`) and the matched keyword —
 * in the `request` and `keyword` fields of its `llm/retry` event, so the
 * Client can show the exact outbound content without consulting Host memory.
 *
 * Client entry point: the globally registered `retry-model` command, executed
 * through `ctx.remote.commands.execute()` from the plugin's Client half.
 */

import { randomUUID } from 'node:crypto'
import { Config } from './src/config.js'
import {
  AUTO_RETRY_POLICY_KEY,
  COMMAND_NAME,
  KEYWORD_RETRY_FAILURE_CODE,
  KEYWORD_RETRY_POLICY_KEY,
  NO_LIVE_AGENT_TEXT,
  NO_WAITING_TEXT,
  TURN_RETRY_TEXT,
  WAIT_REASONS,
  autoRetryCategory,
  findKeyword,
  parseInvocation,
  readAutoRetry,
  readKeywordRetry,
  readTimeout,
  shouldHold,
} from './src/protocol.js'

export { Config }

/** Prefix shared by every log line this plugin writes. */
const LOG_PREFIX = 'model-request-retry:'

/** Bounds for in-memory tracking so abandoned streams cannot grow without limit. */
const MAX_TRACKED_ATTEMPTS = 64
const MAX_TRACKED_ATTEMPT_TEXT = 4_000_000
const MAX_KEYWORD_STATES = 256

/** Neutral durable reason recorded on a keyword-triggered retry. */
const KEYWORD_RETRY_MESSAGE = 'Response contained a configured keyword.'

/**
 * Read a failure's stable code for logging; the raw message never reaches the
 * log because provider AUTH messages may echo a partially preserved credential.
 * @param failure - terminal failure from the waterfall payload.
 * @returns the failure code, or a neutral placeholder.
 */
function failureCode(failure) {
  return failure !== null && typeof failure === 'object' && typeof failure.code === 'string' && failure.code !== ''
    ? failure.code
    : 'UNKNOWN'
}

/**
 * Build the visible user message that starts a new turn for a failure whose
 * turn already ended. `followup` is the public continuation API; it needs an
 * identified user message, and the model reads this instruction alongside the
 * existing history.
 * @returns a user message for `Agent.followup`.
 */
function createRetryMessage() {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: TURN_RETRY_TEXT }],
    source: { kind: 'model-request-retry' },
  }
}

/**
 * Read a short error message without ever logging an arbitrary provider payload.
 * @param error - caught value.
 * @returns a safe, bounded message.
 */
function errorMessage(error) {
  return error !== null && typeof error === 'object' && typeof error.message === 'string' && error.message !== ''
    ? error.message
    : 'Unknown error'
}

/**
 * Mount the manual-retry host behavior.
 * @param ctx - plugin context.
 * @param config - raw plugin row config (`{ timeoutMs }`).
 */
export function apply(ctx, config) {
  const logger = ctx.logger

  /** One pending manual decision per live agent, keyed by Session id. */
  const pending = new Map()

  /** Plugin-owned automatic retry counters and retry ids per agent/turn/step. */
  const autoStates = new Map()

  /** Plugin-owned keyword retry counters and retry ids per agent/turn/step. */
  const keywordStates = new Map()

  /** Visible response text collected per live attempt for keyword checks. */
  const attemptTexts = new Map()

  /** Plugin-lifetime cancellation; released on unload so no wait outlives the fiber. */
  const lifetime = new AbortController()

  /**
   * Suspend one terminal request failure until the user decides.
   * @param payload - the request payload's agent and turn signal.
   * @returns `'retry'` when the user asked to retry the same step, otherwise undefined.
   */
  function holdForUser(payload) {
    const { agent, signal } = payload
    const key = String(agent.id)
    const timeoutMs = readTimeout(config)
    const previous = pending.get(key)
    if (previous !== undefined) previous.settle(undefined, WAIT_REASONS.superseded)

    // The runtime merges the turn signal with the plugin lifetime when it can;
    // otherwise the dispose loop still releases every waiter deterministically,
    // so no wait can outlive the fiber either way.
    const fused = typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, lifetime.signal])
      : signal

    return new Promise((resolve) => {
      let done = false
      let timer

      /**
       * Release the wait exactly once.
       * @param action - `'retry'` for an explicit retry, otherwise give up.
       * @param reason - settle reason recorded for the log.
       */
      function settle(action, reason) {
        if (done) return
        done = true
        if (timer !== undefined) clearTimeout(timer)
        fused.removeEventListener('abort', onAbort)
        if (pending.get(key) === waiter) pending.delete(key)
        if (reason === WAIT_REASONS.timeout) {
          logger?.warn?.(`${LOG_PREFIX} the wait for %s timed out after %d ms; the turn fails normally`, key, timeoutMs)
        } else if (reason !== undefined && reason !== WAIT_REASONS.user) {
          logger?.debug?.(`${LOG_PREFIX} the wait for %s was released (%s)`, key, reason)
        }
        resolve(action)
      }

      const onAbort = () => settle(undefined, WAIT_REASONS.aborted)
      const waiter = { settle }
      pending.set(key, waiter)

      fused.addEventListener('abort', onAbort, { once: true })
      if (fused.aborted) {
        settle(undefined, WAIT_REASONS.aborted)
        return
      }
      if (timeoutMs > 0) {
        timer = setTimeout(() => settle(undefined, WAIT_REASONS.timeout), timeoutMs)
        if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref()
      }
    })
  }

  /**
   * Wait for one backoff delay, returning false when the turn or plugin stops.
   * @param delayMs - delay in milliseconds.
   * @param signal - turn abort signal.
   * @returns whether the full delay elapsed.
   */
  function waitForAutoRetry(delayMs, signal) {
    const fused = typeof AbortSignal.any === 'function'
      ? AbortSignal.any([signal, lifetime.signal])
      : signal
    if (fused.aborted) return Promise.resolve(false)
    if (delayMs <= 0) return Promise.resolve(true)
    return new Promise((resolve) => {
      let done = false
      let timer
      const finish = (ok) => {
        if (done) return
        done = true
        clearTimeout(timer)
        fused.removeEventListener('abort', onAbort)
        resolve(ok)
      }
      const onAbort = () => finish(false)
      timer = setTimeout(() => finish(true), delayMs)
      fused.addEventListener('abort', onAbort, { once: true })
      if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref()
    })
  }

  /**
   * Drop the oldest entries of a bounded map.
   * @param map - map to prune.
   * @param max - maximum retained entries.
   */
  function pruneOldest(map, max) {
    while (map.size > max) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }

  /**
   * Capture the canonical request DSH built for the attempt that is about to
   * stream. `agent/assistant-stream` starts after `buildRequest()` has logged
   * the request header, appended developer messages and derived the boundary
   * messages, and before the stream can append anything to the surface, so
   * these values are exactly the fields of the request passed to the provider
   * adapter. The snapshot holds the session's own frozen values; nothing is
   * serialized unless a keyword actually triggers a retry.
   * @param agent - the agent owning the live attempt.
   * @returns the request snapshot, or null when the session cannot be read.
   */
  function captureRequest(agent) {
    const session = agent?.session
    if (session === null || session === undefined) return null
    try {
      const header = typeof session.requestHeader === 'function' ? session.requestHeader() : undefined
      const messages = typeof session.deriveMessages === 'function' ? session.deriveMessages() : undefined
      const toolHistory = typeof session.toolHistory === 'function' ? session.toolHistory() : undefined
      return {
        ...(header?.config ?? {}),
        ...(Array.isArray(messages) ? { messages } : {}),
        ...(toolHistory !== undefined ? { toolHistory } : {}),
        ...(header?.tools !== undefined ? { tools: header.tools } : {}),
        sessionId: session.id ?? agent.id,
        ...(header?.adapterDefaults !== undefined ? { adapterDefaults: header.adapterDefaults } : {}),
      }
    } catch (error) {
      logger?.debug?.(`${LOG_PREFIX} could not capture the request for %s: %s`, agent.id, errorMessage(error))
      return null
    }
  }

  /**
   * Read and forget the visible text and request snapshot of one attempt.
   * @param agentId - owning agent id.
   * @param attemptId - live attempt id from the finish payload.
   * @returns the concatenated text blocks and the captured request, if any.
   */
  function takeAttempt(agentId, attemptId) {
    const empty = { text: '', snapshot: null }
    if (typeof attemptId !== 'string' || attemptId === '') return empty
    const key = `${agentId}:${attemptId}`
    const entry = attemptTexts.get(key)
    if (entry === undefined) return empty
    attemptTexts.delete(key)
    return { text: entry.text + entry.blockText, snapshot: entry.snapshot ?? null }
  }

  /**
   * Retry a completed request whose visible response body contains a
   * configured keyword. The retry budget belongs to one agent/turn/step and is
   * recorded with the official retry event pair, so Chat renders the built-in
   * retry progress row and the session format keeps a valid policy chain.
   * @param payload - successful request-finish payload.
   * @param downstream - what the downstream waterfall decided.
   * @param text - visible response body streamed by this attempt.
   * @param snapshot - canonical request captured when the attempt started.
   * @returns a retry action, or the downstream decision when no retry applies.
   */
  function maybeKeywordRetry(payload, downstream, text, snapshot) {
    const keywordConfig = readKeywordRetry(config)
    const key = `${payload.agent.id}:${payload.turn}:${payload.step}`
    if (keywordConfig.maxRetries <= 0 || keywordConfig.keywords.length === 0) {
      keywordStates.delete(key)
      return downstream
    }
    if (payload.signal?.aborted || lifetime.signal.aborted) {
      keywordStates.delete(key)
      return downstream
    }
    const matched = findKeyword(text, keywordConfig.keywords)
    if (matched === null) {
      keywordStates.delete(key)
      return downstream
    }
    let state = keywordStates.get(key)
    if (state === undefined) {
      state = { retryId: randomUUID(), retry: 0 }
      keywordStates.set(key, state)
    }
    if (state.retry >= keywordConfig.maxRetries) {
      keywordStates.delete(key)
      logger?.debug?.(
        `${LOG_PREFIX} keyword retries exhausted for %s turn %d step %d; accepting the response`,
        payload.agent.id, payload.turn, payload.step,
      )
      return downstream
    }
    const retry = state.retry + 1
    const retryId = state.retryId
    const provider = payload.config?.provider
    const failure = { code: KEYWORD_RETRY_FAILURE_CODE, message: KEYWORD_RETRY_MESSAGE }
    const request = snapshot ?? captureRequest(payload.agent)
    try {
      payload.agent.session.append('llm/retry', {
        retryId,
        turn: payload.turn,
        step: payload.step,
        provider: provider ?? 'unknown',
        mode: 'normal',
        policyKey: KEYWORD_RETRY_POLICY_KEY,
        retry,
        maxRetries: keywordConfig.maxRetries,
        delayMs: 0,
        failure,
        keyword: matched,
        ...(request === null ? {} : { request }),
      })
      payload.agent.session.append('llm/retry-started', {
        retryId,
        turn: payload.turn,
        step: payload.step,
        retry,
      })
    } catch (error) {
      keywordStates.delete(key)
      logger?.warn?.(`${LOG_PREFIX} could not record a keyword retry for %s: %s`, payload.agent.id, errorMessage(error))
      return downstream
    }
    state.retry = retry
    pruneOldest(keywordStates, MAX_KEYWORD_STATES)
    logger?.info?.(
      `${LOG_PREFIX} auto-retrying %s turn %d step %d (keyword match, retry %d/%d)`,
      payload.agent.id, payload.turn, payload.step, retry, keywordConfig.maxRetries,
    )
    return { kind: 'retry' }
  }

  /**
   * Schedule one bounded plugin-owned retry when the built-in policies left a
   * terminal failure. The durable `llm/retry` / `llm/retry-started` events use
   * the official shape, so Chat renders the built-in retry progress row.
   * @param payload - request-finish or request-error payload.
   * @param failure - terminal failure.
   * @param provider - provider name for the durable retry event.
   * @returns the retry action, or null when the failure should wait for the user.
   */
  async function maybeAutoRetry(payload, failure, provider) {
    const autoConfig = readAutoRetry(config)
    const key = `${payload.agent.id}:${payload.turn}:${payload.step}`
    if (autoConfig.maxRetries <= 0 || payload.signal?.aborted || lifetime.signal.aborted) {
      autoStates.delete(key)
      return null
    }
    const category = autoRetryCategory(failure)
    if (category === null) {
      autoStates.delete(key)
      return null
    }
    let state = autoStates.get(key)
    if (state === undefined) {
      state = { retryId: randomUUID(), retry: 0 }
      autoStates.set(key, state)
    }
    if (state.retry >= autoConfig.maxRetries) {
      autoStates.delete(key)
      logger?.debug?.(
        `${LOG_PREFIX} automatic retries exhausted for %s turn %d step %d; waiting for the user`,
        payload.agent.id, payload.turn, payload.step,
      )
      return null
    }
    const retry = state.retry + 1
    const delayMs = Math.min(autoConfig.maxDelayMs, autoConfig.initialDelayMs * 2 ** (retry - 1))
    const retryId = state.retryId
    try {
      payload.agent.session.append('llm/retry', {
        retryId,
        turn: payload.turn,
        step: payload.step,
        provider: provider ?? 'unknown',
        mode: 'normal',
        policyKey: AUTO_RETRY_POLICY_KEY,
        retry,
        maxRetries: autoConfig.maxRetries,
        delayMs,
        failure,
      })
    } catch (error) {
      autoStates.delete(key)
      logger?.warn?.(`${LOG_PREFIX} could not record an automatic retry for %s: %s`, payload.agent.id, errorMessage(error))
      return null
    }
    state.retry = retry
    while (autoStates.size > 256) {
      const oldest = autoStates.keys().next().value
      if (oldest === undefined) break
      autoStates.delete(oldest)
    }
    const waited = await waitForAutoRetry(delayMs, payload.signal)
    if (!waited || payload.signal?.aborted || lifetime.signal.aborted) {
      autoStates.delete(key)
      return null
    }
    try {
      payload.agent.session.append('llm/retry-started', { retryId, turn: payload.turn, step: payload.step, retry })
    } catch (error) {
      autoStates.delete(key)
      logger?.warn?.(`${LOG_PREFIX} could not start an automatic retry for %s: %s`, payload.agent.id, errorMessage(error))
      return null
    }
    logger?.info?.(
      `${LOG_PREFIX} auto-retrying %s turn %d step %d (%s, code %s, retry %d/%d after %d ms)`,
      payload.agent.id, payload.turn, payload.step, category, failureCode(failure), retry, autoConfig.maxRetries, delayMs,
    )
    return { kind: 'retry' }
  }

  /**
   * Let every downstream/automatic recovery policy decide first, then hold a
   * terminal failure for the user.
   * @param payload - request-error or request-finish payload.
   * @param next - downstream waterfall continuation.
   * @param failure - terminal failure from the payload or finish reason.
   * @param provider - provider name for the diagnostic log.
   * @returns the downstream action or a manual retry decision.
   */
  async function handleFailure(payload, next, failure, provider) {
    const downstream = await next()
    const { agent, turn, step, signal, retryPolicy } = payload
    if (!shouldHold({ downstream, signal, failure, retryPolicy })) return downstream
    const automatic = await maybeAutoRetry(payload, failure, provider)
    if (automatic !== null) return automatic

    logger?.debug?.(
      `${LOG_PREFIX} holding a terminal failure for %s turn %d step %d provider %s code %s`,
      agent.id, turn, step, provider ?? 'unknown', failureCode(failure),
    )
    const action = await holdForUser({ agent, signal })
    if (action === 'retry' && !signal.aborted && !lifetime.signal.aborted) {
      logger?.info?.(`${LOG_PREFIX} the user retried the failed request for %s turn %d step %d`, agent.id, turn, step)
      return { kind: 'retry' }
    }
    return downstream
  }

  // Collect the visible text blocks of every streamed attempt. Text deltas are
  // accumulated per block index; adapters that only send a final text block
  // are supported through the block-end fallback. The entry is forgotten when
  // the attempt ends or when a successful finish has been evaluated.
  ctx.on('agent/assistant-stream', ({ agent, frame } = {}) => {
    if (agent === null || agent === undefined || frame === null || typeof frame !== 'object') return
    if (typeof frame.attemptId !== 'string' || frame.attemptId === '') return
    const key = `${agent.id}:${frame.attemptId}`
    if (frame.type === 'start') {
      attemptTexts.set(key, { text: '', deltaIndexes: new Set(), blockText: '', snapshot: captureRequest(agent) })
      pruneOldest(attemptTexts, MAX_TRACKED_ATTEMPTS)
      return
    }
    if (frame.type === 'end') {
      attemptTexts.delete(key)
      return
    }
    if (frame.type !== 'chunk') return
    const chunk = frame.chunk
    if (chunk === null || typeof chunk !== 'object') return
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text !== '') {
      let entry = attemptTexts.get(key)
      if (entry === undefined) {
        entry = { text: '', deltaIndexes: new Set(), blockText: '', snapshot: captureRequest(agent) }
        attemptTexts.set(key, entry)
        pruneOldest(attemptTexts, MAX_TRACKED_ATTEMPTS)
      }
      if (typeof chunk.index === 'number') entry.deltaIndexes.add(chunk.index)
      const room = MAX_TRACKED_ATTEMPT_TEXT - entry.text.length
      if (room > 0) entry.text += chunk.text.slice(0, room)
      return
    }
    if (chunk.type === 'block-end' && chunk.block !== null && typeof chunk.block === 'object'
      && chunk.block.type === 'text' && typeof chunk.block.text === 'string') {
      let entry = attemptTexts.get(key)
      if (entry === undefined) {
        entry = { text: '', deltaIndexes: new Set(), blockText: '', snapshot: captureRequest(agent) }
        attemptTexts.set(key, entry)
        pruneOldest(attemptTexts, MAX_TRACKED_ATTEMPTS)
      }
      if (!(typeof chunk.index === 'number' && entry.deltaIndexes.has(chunk.index))) {
        const room = MAX_TRACKED_ATTEMPT_TEXT - entry.text.length - entry.blockText.length
        if (room > 0) entry.blockText += chunk.block.text.slice(0, room)
      }
    }
  })

  // DSH 0.4+: the event fires after every attempt. Failed or aborted attempts
  // are held as before. A successful finish runs the downstream waterfall
  // first; when nothing downstream retried, a response keyword may trigger a
  // bounded same-step retry.
  ctx.on('agent/request-finish', async (payload, next) => {
    const reason = payload?.reason
    const key = `${payload.agent.id}:${payload.turn}:${payload.step}`
    if (reason?.kind !== 'error' && reason?.kind !== 'aborted') {
      autoStates.delete(key)
      const attempt = takeAttempt(String(payload.agent.id), payload.attemptId)
      const downstream = await next()
      if (downstream !== null && downstream !== undefined && downstream.kind === 'retry') return downstream
      return maybeKeywordRetry(payload, downstream, attempt.text, attempt.snapshot)
    }
    // The keyword chain state stays: a later success in the same turn/step
    // must continue the same retryId sequence recorded under its policyKey.
    takeAttempt(String(payload.agent.id), payload.attemptId)
    return handleFailure(payload, next, reason.failure, payload.config?.provider)
  })

  // DSH 0.3 compatibility: request-error fires only for failed attempts.
  ctx.on('agent/request-error', async (payload, next) => {
    return handleFailure(payload, next, payload.failure, payload.provider)
  })

  // One agent leaving the registry must not keep its step suspended.
  ctx.on('agent/disposed', ({ agent }) => {
    const waiter = pending.get(String(agent.id))
    if (waiter !== undefined) waiter.settle(undefined, WAIT_REASONS.disposed)
    const prefix = `${agent.id}:`
    for (const key of [...autoStates.keys()]) {
      if (key.startsWith(prefix)) autoStates.delete(key)
    }
    for (const key of [...keywordStates.keys()]) {
      if (key.startsWith(prefix)) keywordStates.delete(key)
    }
    for (const key of [...attemptTexts.keys()]) {
      if (key.startsWith(prefix)) attemptTexts.delete(key)
    }
  })

  ctx.inject(['commands', 'agents'], (commandCtx) => {
    commandCtx.commands.register({
      name: COMMAND_NAME,
      description: 'Retry a failed model request; the same step when held, otherwise a new turn',
      recordInput: false,
      input: { hint: '[cancel] [session-id]' },
      handler: ({ agent, rawInput }) => {
        const { cancel, target } = parseInvocation(rawInput)
        const key = target === undefined ? String(agent.id) : target
        const waiter = pending.get(key)
        if (waiter !== undefined) {
          waiter.settle(cancel ? 'cancel' : 'retry', WAIT_REASONS.user)
          return { kind: 'success' }
        }
        // The turn already ended (timeout, Stop, restart, or a failure that
        // bypassed the request-error/request-finish boundary). Retry starts a
        // new turn from the existing history; a dismissed row has nothing left
        // to settle.
        if (cancel) return { kind: 'success' }
        const targetAgent = target === undefined ? agent : commandCtx.agents.get(target)
        if (targetAgent === undefined || targetAgent === null || typeof targetAgent.followup !== 'function') {
          logger?.warn?.(`${LOG_PREFIX} the failed session %s is no longer live; cannot retry`, key)
          return { kind: 'error', text: NO_LIVE_AGENT_TEXT }
        }
        try {
          targetAgent.followup(createRetryMessage())
          logger?.info?.(`${LOG_PREFIX} the user retried the failed turn for %s as a new turn`, key)
          return { kind: 'success' }
        } catch (error) {
          const message = errorMessage(error) === 'Unknown error'
            ? 'Could not start the retry turn.'
            : errorMessage(error)
          logger?.warn?.(`${LOG_PREFIX} could not start a retry turn for %s: %s`, key, message)
          return { kind: 'error', text: message }
        }
      },
    })
  })

  // Resolve outstanding waits on unload so the loop is never left suspended by
  // a plugin that no longer exists.
  ctx.effect(() => () => {
    lifetime.abort()
    autoStates.clear()
    keywordStates.clear()
    attemptTexts.clear()
    for (const waiter of [...pending.values()]) waiter.settle(undefined, WAIT_REASONS.unload)
  }, 'model-request-retry: release suspended requests')
}
