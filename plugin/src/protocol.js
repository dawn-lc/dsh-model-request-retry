/**
 * Pure decision and parsing helpers for `dsh-model-request-retry`.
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

/** Auto retry defaults. Built-in retry policies run first; these are a bounded fallback. */
export const DEFAULT_AUTO_RETRY_MAX = 3
export const DEFAULT_AUTO_RETRY_INITIAL_DELAY_MS = 1_000
export const DEFAULT_AUTO_RETRY_MAX_DELAY_MS = 8_000
export const MAX_AUTO_RETRY = 10
export const MAX_AUTO_RETRY_DELAY_MS = 600_000

/** Stable policy key written on plugin-owned retry events. */
export const AUTO_RETRY_POLICY_KEY = 'model-request-retry:auto'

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
 * Read the bounded automatic-retry settings from the entry config.
 *
 * Missing or mistyped values keep the defaults. `autoRetryMax: 0` disables
 * automatic retries. Delays are clamped to a bounded range; the initial delay
 * can be zero, which is useful for tests and for an immediate first retry.
 * @param config - raw plugin row config, if any.
 * @returns validated auto-retry settings.
 */
export function readAutoRetry(config) {
  const number = (key, fallback, min, max) => {
    const raw = config !== null && typeof config === 'object' ? config[key] : undefined
    const plain = raw !== null && typeof raw === 'object' && typeof raw.get === 'function'
      ? raw.get()
      : raw
    if (typeof plain !== 'number' || !Number.isFinite(plain)) return fallback
    return Math.min(max, Math.max(min, Math.floor(plain)))
  }
  return {
    maxRetries: number('autoRetryMax', DEFAULT_AUTO_RETRY_MAX, 0, MAX_AUTO_RETRY),
    initialDelayMs: number('autoRetryInitialDelayMs', DEFAULT_AUTO_RETRY_INITIAL_DELAY_MS, 0, MAX_AUTO_RETRY_DELAY_MS),
    maxDelayMs: number('autoRetryMaxDelayMs', DEFAULT_AUTO_RETRY_MAX_DELAY_MS, 0, MAX_AUTO_RETRY_DELAY_MS),
  }
}

/** Failure codes that describe a connection or transient provider condition. */
const NETWORK_RETRY_CODES = new Set([
  'TRANSPORT',
  'TIMEOUT',
  'STREAM_CLOSED',
  'RATE_LIMIT',
  'SERVER',
  'EMPTY_RESPONSE',
  'INVALID_RESPONSE',
  'MALFORMED_RESPONSE',
  'PI_AI_ERROR',
])

/** Failure codes that describe the shape or parameters of the request. */
const PARAMETER_RETRY_CODES = new Set([
  'INVALID_REQUEST',
  'BAD_REQUEST',
  'INVALID_TOOL_ARGUMENTS',
  'UNSUPPORTED_OPTION',
  'UNSUPPORTED_REASONING_EFFORT',
  'INVALID_MODEL_MAX_TOKENS',
  'INVALID_MODEL_REASONING',
])

/** Never auto-retried: billing, auth, content, context, and configuration errors. */
const NON_AUTO_RETRY_CODES = new Set([
  'ABORTED',
  'QUOTA',
  'ACCOUNT_QUOTA',
  'BILLING',
  'INSUFFICIENT_BALANCE',
  'PAYMENT_REQUIRED',
  'CREDITS_EXHAUSTED',
  'AUTH',
  'MISSING_CREDENTIAL',
  'INVALID_CREDENTIAL',
  'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID',
  'NO_CREDENTIAL_STORE',
  'CONTENT_REFUSED',
  'UNSUPPORTED_CONTENT',
  'CONTEXT_WINDOW_EXCEEDED',
  'INVALID_MODEL_CONTEXT',
  'INVALID_CONFIG',
  'UNKNOWN_MODEL',
  'MODEL_UNSUPPORTED',
  'INVALID_MODEL_INFO',
  'NO_ADAPTER',
  'DISCOVERY_FAILED',
  'DISCOVERY_UNSUPPORTED',
  'INVALID_CATALOG',
  'IMAGE_OFFLOAD_REQUIRED',
])

const BILLING_MESSAGE = /insufficient\s+(?:balance|quota|credit)|quota\s+(?:exceeded|exhausted)|billing|payment\s+required|credit\s+balance|out\s+of\s+credits|余额|欠费|计费|额度不足|额度已用/i
const AUTH_MESSAGE = /invalid\s+api\s+key|missing\s+credential|unauthorized|forbidden|authentication\s+(?:failed|required)|account\s+sign[ -]?in|token\s+(?:invalid|expired)|凭据|密钥无效|未登录/i
const CONTENT_MESSAGE = /inappropriate\s+content|content\s+(?:policy|filter)|moderation|safety\s+(?:filter|policy)|sensitive\s+content|unsupported\s+content|违规|审核|敏感内容|不当内容|10013/i
const CONTEXT_MESSAGE = /context\s+(?:window|length|limit)|maximum\s+context|too\s+many\s+tokens|上下文(?:长度|窗口)|超出.*上下文/i

/**
 * Decide whether a terminal failure is eligible for a plugin-owned automatic
 * retry after the built-in policies have given up.
 *
 * The plugin deliberately excludes billing, credentials, content refusal,
 * context overflow, and configuration errors. The result is only a category;
 * the Host still applies its bounded retry count and backoff.
 * @param failure - normalized failure from a finish reason.
 * @returns `network`, `parameters`, or `non-billing`, or null when not eligible.
 */
export function autoRetryCategory(failure) {
  if (failure === null || typeof failure !== 'object') return null
  const code = typeof failure.code === 'string' ? failure.code.toUpperCase() : ''
  const status = typeof failure.status === 'number' && Number.isFinite(failure.status) ? failure.status : undefined
  const message = typeof failure.message === 'string' ? failure.message : ''
  if (code === '' && status === undefined) return null
  if (NON_AUTO_RETRY_CODES.has(code)) return null
  if (status === 401 || status === 402 || status === 403 || status === 413 || status === 451) return null
  if (BILLING_MESSAGE.test(message) || AUTH_MESSAGE.test(message) || CONTENT_MESSAGE.test(message) || CONTEXT_MESSAGE.test(message)) return null
  if (NETWORK_RETRY_CODES.has(code) || (status !== undefined && (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)))) {
    return 'network'
  }
  if (PARAMETER_RETRY_CODES.has(code) || (status !== undefined && (status === 400 || status === 422))) return 'parameters'
  if (code === 'UNKNOWN' || code.startsWith('HTTP_')) return 'non-billing'
  return null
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
