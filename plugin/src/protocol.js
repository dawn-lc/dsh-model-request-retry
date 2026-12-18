/**
 * Pure decision and parsing helpers for `@local/model-request-retry`.
 *
 * This module has no Cordis or Node dependency, so the Host half and the test
 * suite can exercise it without booting a harness.
 */

/** Default wait: 0 means the failed turn waits until the user decides. */
export const DEFAULT_TIMEOUT_MS = 0

/** Shortest accepted wait, so a bad configuration cannot make the button vanish. */
export const MIN_TIMEOUT_MS = 5_000

/** Longest accepted finite wait, for users who prefer an automatic release. */
export const MAX_TIMEOUT_MS = 3_600_000

/** Global slash command that settles the waiter from the conversation button. */
export const COMMAND_NAME = 'retry-model'

/** Stable text the Client maps to its localized "no longer waiting" explanation. */
export const NO_WAITING_TEXT = 'No failed model request is waiting for retry.'

/** Stable text returned when a post-turn retry has no live Agent to continue. */
export const NO_LIVE_AGENT_TEXT = 'The failed session is no longer live, so it cannot be retried.'

/** Model-visible instruction used when a retry must start a new turn. */
export const TURN_RETRY_TEXT = 'Retry the failed model request using the existing conversation history.'

/** Settle reasons recorded by the Host for one suspended request. */
export const WAIT_REASONS = Object.freeze({
  user: 'user',
  timeout: 'timeout',
  aborted: 'aborted',
  superseded: 'superseded',
  disposed: 'disposed',
  unload: 'unload',
})

/**
 * Split the optional command arguments.
 *
 * The Client executes this command on an ordinary ancestor Session when the
 * failed request belongs to a subagent child (subagent-owned Sessions are
 * refused by the generic Agent lookup). The child Session id then travels as
 * an argument, so the handler can settle the child's waiter from the parent
 * Agent context.
 *
 * @param rawInput - text after the command name.
 * @returns the cancel flag and the explicit target Session id, if any.
 */
export function parseInvocation(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : ''
  const cancel = text === 'cancel' || text.startsWith('cancel ')
  const rest = cancel ? text.slice('cancel'.length).trim() : text
  return { cancel, target: rest === '' ? undefined : rest }
}

/**
 * Accept only a usable wait duration from the entry config.
 *
 * `0`, a missing value, and a mistyped value mean "wait until the user
 * decides". A finite value below the floor is lifted to the floor so a typo
 * cannot make the button vanish after a few milliseconds, and a value above
 * the ceiling is capped. A volatile reference cell, if one reaches this point,
 * is unwrapped first.
 *
 * @param config - raw plugin row config, if any.
 * @returns the wait duration in milliseconds.
 */
export function readTimeout(config) {
  const raw = config !== null && typeof config === 'object' ? config.timeoutMs : undefined
  const plain = raw !== null && typeof raw === 'object' && typeof raw.get === 'function'
    ? raw.get()
    : raw
  if (typeof plain !== 'number' || !Number.isFinite(plain)) return DEFAULT_TIMEOUT_MS
  const floored = Math.floor(plain)
  if (floored <= 0) return 0
  if (floored < MIN_TIMEOUT_MS) return MIN_TIMEOUT_MS
  if (floored > MAX_TIMEOUT_MS) return MAX_TIMEOUT_MS
  return floored
}

/**
 * Decide whether this plugin should hold one terminal failure open.
 *
 * The caller has already awaited `next()`, so `downstream` is whatever the
 * remaining listeners decided: a retry they scheduled owns the failure, and
 * this plugin must not duplicate it. Aborted turns and abort-classified
 * failures end the wait immediately, and an always-mode policy retries forever
 * on its own, so a manual prompt would only interrupt recovery that cannot
 * terminate by design.
 *
 * @param input - the failure boundary the caller observed.
 * @returns whether the request should wait for the user.
 */
export function shouldHold({ downstream, signal, failure, retryPolicy } = {}) {
  if (downstream !== null && downstream !== undefined && downstream.kind === 'retry') return false
  if (signal !== null && signal !== undefined && signal.aborted) return false
  if (failure !== null && typeof failure === 'object' && failure.code === 'ABORTED') return false
  if (retryPolicy !== null && typeof retryPolicy === 'object' && retryPolicy.mode === 'always') return false
  return true
}
