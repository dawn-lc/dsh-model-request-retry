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
 * each attempt is collected from `agent/assistant-stream`. A successful
 * `agent/request-finish` whose visible body contains a configured keyword is
 * discarded and the same request retried up to `keywordRetryMax` times. A
 * failed attempt is matched the same way against its error body: the failure
 * code and message (which carries the provider's raw error JSON, for example
 * `400 data: {"error":{"code":"data_inspection_failed",...}}`), so keywords
 * can also catch errors that normal auto-retry refuses. Both kinds record the
 * official `llm/retry` and `llm/retry-started` events so Chat renders the
 * built-in retry progress row. Each keyword retry also carries the request
 * that produced the triggering response or error — the canonical request DSH
 * built for that attempt (`config`, `messages`, `tools`, `toolHistory`,
 * `sessionId`) and the matched keyword — in the `request` and `keyword` fields
 * of its `llm/retry` event, so the Client can show the exact outbound content
 * without consulting Host memory.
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
  REQUEST_SNAPSHOT_PATH,
  NO_WAITING_TEXT,
  TURN_RETRY_TEXT,
  WAIT_REASONS,
  autoRetryCategory,
  failureKeywordText,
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
const MAX_REQUEST_SNAPSHOTS = 64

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
 * Build one JSON response for the local request-snapshot route.
 * @param body - JSON-serializable payload.
 * @param status - HTTP status code.
 * @returns a buffered Response with no-store caching.
 */
function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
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

  /**
   * Request snapshots of attempts the agent loop settled as `assistant/attempt`
   * (failed/aborted) just before the finish waterfall. The stream's `end`
   * frame arrives before `agent/request-finish`, so the snapshot is moved here
   * and consumed by the failure handler; entries are bounded and cleared with
   * the owning agent or on unload.
   */
  const failedSnapshots = new Map()

  /**
   * Request snapshots of terminal failures held for the user, keyed
   * `agentId:turn`. They are served read-only over the authenticated local
   * route so a manual failure row can show the request that actually failed
   * (for example a provider output-moderation rejection whose error body does
   * not match any keyword). Entries are bounded, replaced by a later failure
   * in the same turn, and dropped on agent disposal or plugin unload.
   */
  const requestSnapshots = new Map()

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
    // Each accessor is read independently: a missing or throwing toolHistory
    // must not drop the messages and config that are still inspectable.
    const read = (name, reader) => {
      if (typeof reader !== 'function') return { ok: false }
      try {
        const value = reader.call(session)
        return value === undefined ? { ok: false } : { ok: true, value }
      } catch (error) {
        logger?.debug?.(`${LOG_PREFIX} could not read %s for the request snapshot of %s: %s`, name, agent.id, errorMessage(error))
        return { ok: false }
      }
    }
    const header = read('requestHeader', session.requestHeader)
    const messages = read('deriveMessages', session.deriveMessages)
    const toolHistory = read('toolHistory', session.toolHistory)
    const messagesOk = messages.ok && Array.isArray(messages.value)
    if (!header.ok && !messagesOk && !toolHistory.ok) return null
    const snapshot = {
      ...(header.ok && header.value?.config !== null && typeof header.value?.config === 'object' ? header.value.config : {}),
      ...(messagesOk ? { messages: messages.value } : {}),
      ...(toolHistory.ok ? { toolHistory: toolHistory.value } : {}),
      ...(header.ok && header.value?.tools !== undefined ? { tools: header.value.tools } : {}),
      sessionId: session.id ?? agent.id,
      ...(header.ok && header.value?.adapterDefaults !== undefined ? { adapterDefaults: header.value.adapterDefaults } : {}),
    }
    const unavailable = []
    if (!header.ok) unavailable.push('config')
    if (!messagesOk) unavailable.push('messages')
    if (!toolHistory.ok) unavailable.push('toolHistory')
    if (unavailable.length > 0) snapshot.unavailable = unavailable
    return snapshot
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
   * Schedule one keyword-driven retry for the current step when the chain's
   * budget allows. The retry budget belongs to one agent/turn/step and is
   * recorded with the official retry event pair, so Chat renders the built-in
   * retry progress row and the session format keeps a valid policy chain.
   * `keyword` and the captured `request` ride on the `llm/retry` event so the
   * Client can show the outbound content that triggered it.
   * @param payload - request-finish or request-error payload.
   * @param keywordConfig - parsed keyword retry settings.
   * @param matched - configured keyword that matched.
   * @param snapshot - canonical request captured for this attempt, if any.
   * @param options - resetOnExhausted drops the chain when a successful response used up the budget.
   * @returns 'retry' when scheduled, 'exhausted' when the budget is spent, or 'failed' when the retry could not be recorded.
   */
  function scheduleKeywordRetry(payload, keywordConfig, matched, snapshot, { resetOnExhausted = false } = {}) {
    const key = `${payload.agent.id}:${payload.turn}:${payload.step}`
    let state = keywordStates.get(key)
    if (state === undefined) {
      state = { retryId: randomUUID(), retry: 0 }
      keywordStates.set(key, state)
    }
    if (state.retry >= keywordConfig.maxRetries) {
      logger?.debug?.(
        `${LOG_PREFIX} keyword retries exhausted for %s turn %d step %d`,
        payload.agent.id, payload.turn, payload.step,
      )
      if (resetOnExhausted) keywordStates.delete(key)
      return 'exhausted'
    }
    const retry = state.retry + 1
    const retryId = state.retryId
    const provider = payload.config?.provider ?? payload.provider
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
      return 'failed'
    }
    state.retry = retry
    pruneOldest(keywordStates, MAX_KEYWORD_STATES)
    logger?.info?.(
      `${LOG_PREFIX} auto-retrying %s turn %d step %d (keyword match, retry %d/%d)`,
      payload.agent.id, payload.turn, payload.step, retry, keywordConfig.maxRetries,
    )
    return 'retry'
  }

  /**
   * Retry a completed request whose visible response body contains a
   * configured keyword.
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
    return scheduleKeywordRetry(payload, keywordConfig, matched, snapshot, { resetOnExhausted: true }) === 'retry'
      ? { kind: 'retry' }
      : downstream
  }

  /**
   * Retry a failed request whose error body contains a configured keyword. The
   * provider adapter folds the provider's error payload into `failure.message`
   * (for example a `400 data: {"error":{"code":"data_inspection_failed",...}}`
   * rejection), so keywords such as `data_inspection_failed` match error
   * responses as well as successful visible text. The keyword chain is shared
   * with successful matches in the same turn/step, and a non-matching failure
   * keeps the chain so a later match continues the retry sequence instead of
   * reusing an already recorded retry number.
   * @param payload - failed request-finish or request-error payload.
   * @param failure - terminal failure.
   * @param snapshot - canonical request captured when the attempt started.
   * @returns a retry action, or null when no keyword retry applies.
   */
  function maybeKeywordRetryOnFailure(payload, failure, snapshot) {
    const keywordConfig = readKeywordRetry(config)
    if (keywordConfig.maxRetries <= 0 || keywordConfig.keywords.length === 0) return null
    if (payload.signal?.aborted || lifetime.signal.aborted) return null
    const matched = findKeyword(failureKeywordText(failure), keywordConfig.keywords)
    if (matched === null) return null
    return scheduleKeywordRetry(payload, keywordConfig, matched, snapshot) === 'retry'
      ? { kind: 'retry' }
      : null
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
   * @param snapshot - canonical request captured for this failed attempt, if any.
   * @returns the downstream action or a manual retry decision.
   */
  async function handleFailure(payload, next, failure, provider, snapshot) {
    const downstream = await next()
    const { agent, turn, step, signal, retryPolicy } = payload
    if (!shouldHold({ downstream, signal, failure, retryPolicy })) return downstream
    // Remember the request of the attempt that failed so the manual row can
    // serve it on demand; a later failure in the same turn replaces it.
    const snapshotKey = `${agent.id}:${turn}`
    if (snapshot !== null && snapshot !== undefined) {
      requestSnapshots.set(snapshotKey, snapshot)
      pruneOldest(requestSnapshots, MAX_REQUEST_SNAPSHOTS)
    } else {
      requestSnapshots.delete(snapshotKey)
    }
    // A keyword found in the error body retries first and immediately; the
    // caller owns the retry decision and the chain keeps its budget independently.
    const keyword = maybeKeywordRetryOnFailure(payload, failure, snapshot)
    if (keyword !== null) return keyword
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
  // are supported through the block-end fallback. The stream's `end` frame is
  // emitted before `agent/request-finish`; when the outcome committed an
  // `assistant/attempt` (a failed or aborted attempt) the request snapshot is
  // carried over to `failedSnapshots` so the finish handler can still attach
  // the outbound content to a keyword-triggered failure retry.
  ctx.on('agent/assistant-stream', ({ agent, frame } = {}) => {
    if (agent === null || agent === undefined || frame === null || typeof frame !== 'object') return
    if (typeof frame.attemptId !== 'string' || frame.attemptId === '') return
    const key = `${agent.id}:${frame.attemptId}`
    if (frame.type === 'start') {
      failedSnapshots.delete(key)
      attemptTexts.set(key, { text: '', deltaIndexes: new Set(), blockText: '', snapshot: captureRequest(agent) })
      pruneOldest(attemptTexts, MAX_TRACKED_ATTEMPTS)
      return
    }
    if (frame.type === 'end') {
      const entry = attemptTexts.get(key)
      attemptTexts.delete(key)
      const committed = frame.outcome?.kind === 'committed' ? frame.outcome.eventType : undefined
      if (entry !== undefined && (committed === 'assistant/attempt' || frame.outcome?.kind === 'abandoned')) {
        failedSnapshots.set(key, entry.snapshot ?? null)
        pruneOldest(failedSnapshots, MAX_TRACKED_ATTEMPTS)
      }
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

  // DSH 0.4+: the event fires after every attempt. A successful finish runs
  // the downstream waterfall first; when nothing downstream retried, a
  // response keyword may trigger a bounded same-step retry. A failed finish
  // matches its configured keywords against the error body (for example a
  // provider rejection naming `data_inspection_failed`): a match retries
  // immediately before auto-retry or the manual row. The failure handler then
  // runs downstream and, when no keyword retry applied, auto-retry and the
  // manual wait exactly as before.
  ctx.on('agent/request-finish', async (payload, next) => {
    const reason = payload?.reason
    const key = `${payload.agent.id}:${payload.turn}:${payload.step}`
    const attemptKey = `${payload.agent.id}:${payload.attemptId}`
    if (reason?.kind !== 'error' && reason?.kind !== 'aborted') {
      autoStates.delete(key)
      failedSnapshots.delete(attemptKey)
      const attempt = takeAttempt(String(payload.agent.id), payload.attemptId)
      const downstream = await next()
      if (downstream !== null && downstream !== undefined && downstream.kind === 'retry') return downstream
      return maybeKeywordRetry(payload, downstream, attempt.text, attempt.snapshot)
    }
    // The keyword chain state stays: a later success or failure in the same
    // turn/step must continue the same retryId sequence recorded under its
    // policyKey.
    const attempt = takeAttempt(String(payload.agent.id), payload.attemptId)
    const failedSnapshot = failedSnapshots.get(attemptKey)
    failedSnapshots.delete(attemptKey)
    return handleFailure(payload, next, reason.failure, payload.config?.provider, attempt.snapshot ?? failedSnapshot ?? null)
  })

  // DSH 0.3 compatibility: request-error fires only for failed attempts.
  ctx.on('agent/request-error', async (payload, next) => {
    // DSH 0.3 has no attempt id or stream snapshot; capture the current
    // request boundary when a keyword retry needs the outbound content.
    return handleFailure(payload, next, payload.failure, payload.provider, null)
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
    for (const key of [...failedSnapshots.keys()]) {
      if (key.startsWith(prefix)) failedSnapshots.delete(key)
    }
    for (const key of [...requestSnapshots.keys()]) {
      if (key.startsWith(prefix)) requestSnapshots.delete(key)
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

  // Read-only local route for the manual failure row: serves the outbound
  // request of the failed attempt held for this turn. The connection channel
  // already enforces authenticated owner-only admission; the handler only
  // reads the snapshot map by exact session id and turn.
  ctx.inject(['connection'], (routeCtx) => {
    routeCtx.effect(() => {
      const dispose = routeCtx.connection.fetch.register({
        path: REQUEST_SNAPSHOT_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: (request) => {
          if (request.method !== 'GET') return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405)
          let url
          try {
            url = new URL(request.url)
          } catch {
            return jsonResponse({ ok: false, error: 'invalid_request' }, 400)
          }
          const sessionId = url.searchParams.get('sessionId') ?? ''
          const turnText = url.searchParams.get('turn') ?? ''
          if (sessionId === '' || sessionId.length > 256 || !/^\d{1,9}$/.test(turnText)) {
            return jsonResponse({ ok: false, error: 'invalid_request' }, 400)
          }
          const snapshot = requestSnapshots.get(`${sessionId}:${Number(turnText)}`)
          if (snapshot === undefined) return jsonResponse({ ok: false, error: 'unavailable' }, 404)
          return jsonResponse({ ok: true, request: snapshot }, 200)
        },
      })
      return () => {
        try {
          return dispose?.()
        } catch {
          return undefined
        }
      }
    }, 'model-request-retry: request snapshot route')
  })

  // Resolve outstanding waits on unload so the loop is never left suspended by
  // a plugin that no longer exists.
  ctx.effect(() => () => {
    lifetime.abort()
    autoStates.clear()
    keywordStates.clear()
    attemptTexts.clear()
    failedSnapshots.clear()
    requestSnapshots.clear()
    for (const waiter of [...pending.values()]) waiter.settle(undefined, WAIT_REASONS.unload)
  }, 'model-request-retry: release suspended requests')
}
