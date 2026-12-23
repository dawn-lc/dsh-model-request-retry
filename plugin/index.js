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
 * Client entry point: the globally registered `retry-model` command, executed
 * through `ctx.remote.commands.execute()` from the plugin's Client half.
 */

import { randomUUID } from 'node:crypto'
import { Config } from './src/config.js'
import {
  COMMAND_NAME,
  NO_LIVE_AGENT_TEXT,
  NO_WAITING_TEXT,
  TURN_RETRY_TEXT,
  WAIT_REASONS,
  parseInvocation,
  readTimeout,
  shouldHold,
} from './src/protocol.js'

export { Config }

/** Prefix shared by every log line this plugin writes. */
const LOG_PREFIX = 'model-request-retry:'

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
 * Mount the manual-retry host behavior.
 * @param ctx - plugin context.
 * @param config - raw plugin row config (`{ timeoutMs }`).
 */
export function apply(ctx, config) {
  const timeoutMs = readTimeout(config)
  const logger = ctx.logger

  /** One pending manual decision per live agent, keyed by Session id. */
  const pending = new Map()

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

  // DSH 0.4+: the event fires after every attempt. Successful finishes must
  // pass straight through; only a failed or aborted attempt can be held.
  ctx.on('agent/request-finish', async (payload, next) => {
    const reason = payload?.reason
    if (reason?.kind !== 'error' && reason?.kind !== 'aborted') return next()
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
          const message = error !== null && typeof error === 'object' && typeof error.message === 'string' && error.message !== ''
            ? error.message
            : 'Could not start the retry turn.'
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
    for (const waiter of [...pending.values()]) waiter.settle(undefined, WAIT_REASONS.unload)
  }, 'model-request-retry: release suspended requests')
}
