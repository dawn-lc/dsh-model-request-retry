/**
 * The plugin's Config schema.
 *
 * The loader validates an entry's config through `runtime.Config['~standard']`
 * before activation. The native Schemastery graph additionally powers the live
 * Config inspector and the volatile-update diff, so this module builds one
 * whenever `@deepseek-ai/schemastery` resolves — normally from the DSH
 * installation through `DSH_INSTALL_DIR`, because a profile-linked plugin
 * cannot see the installation's dependencies. A minimal Standard Schema keeps
 * activation validation working when even that resolution fails; the live
 * inspector then reports the entry as unsupported instead of projecting the
 * schema, and `readTimeout` still clamps every value at activation.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import {
  DEFAULT_AUTO_RETRY_INITIAL_DELAY_MS,
  DEFAULT_AUTO_RETRY_MAX,
  DEFAULT_AUTO_RETRY_MAX_DELAY_MS,
  DEFAULT_KEYWORD_RETRY_MAX,
  DEFAULT_TIMEOUT_MS,
  MAX_AUTO_RETRY,
  MAX_AUTO_RETRY_DELAY_MS,
  MAX_KEYWORD_RETRY,
  MAX_TIMEOUT_MS,
  readAutoRetry,
  readKeywordRetry,
  readTimeout,
} from './protocol.js'

/** Description shown next to the field in the Config inspector. */
const TIMEOUT_DESCRIPTION =
  'How long a failed model request waits for the user; 0 waits until the user decides.'

const AUTO_RETRY_MAX_DESCRIPTION =
  'Bounded automatic retries after built-in policies give up, only for network, transient, and request-parameter failures.'
const AUTO_RETRY_INITIAL_DELAY_DESCRIPTION =
  'Initial delay in milliseconds before the first plugin-owned automatic retry.'
const AUTO_RETRY_MAX_DELAY_DESCRIPTION =
  'Maximum delay in milliseconds between plugin-owned automatic retries.'
const KEYWORD_RETRY_MAX_DESCRIPTION =
  'Bounded same-step retries when a successful response body contains a retry keyword; 0 disables keyword retries.'
const KEYWORD_RETRY_KEYWORDS_DESCRIPTION =
  'Keywords that trigger a retry when they appear anywhere in the visible response body. Separate with commas, semicolons, or line breaks; matching ignores case.'

/** The validated shape every resolution path produces. */
function validate(value) {
  const auto = readAutoRetry(value)
  const keyword = readKeywordRetry(value)
  return {
    value: {
      timeoutMs: readTimeout(value),
      autoRetryMax: auto.maxRetries,
      autoRetryInitialDelayMs: auto.initialDelayMs,
      autoRetryMaxDelayMs: auto.maxDelayMs,
      keywordRetryMax: keyword.maxRetries,
      keywordRetryKeywords: keyword.raw,
    },
  }
}

/** Minimal Standard Schema used when Schemastery cannot be resolved. */
const fallbackConfig = {
  '~standard': {
    version: 1,
    vendor: 'model-request-retry',
    validate,
  },
}

/**
 * Collect the plausible DSH installation directories, most specific first.
 *
 * The environment variable names the installation in every shell the Harness
 * launches; the running Host process instead knows where it lives through its
 * own executable and resources paths, which is how the Desktop profile finds
 * the archive-resident packages without any environment support.
 * @returns candidate installation directory paths.
 */
function installationCandidates() {
  const candidates = []
  const push = (value) => {
    if (typeof value === 'string' && value !== '' && !candidates.includes(value)) candidates.push(value)
  }
  push(process.env?.DSH_INSTALL_DIR)
  const nodeExecutable = process.env?.DSH_NODE_EXECUTABLE
  if (typeof nodeExecutable === 'string' && nodeExecutable !== '') {
    push(path.join(path.dirname(nodeExecutable), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'))
  }
  const execPath = typeof process.execPath === 'string' ? process.execPath : undefined
  if (execPath !== undefined) {
    push(path.join(path.dirname(execPath), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'))
  }
  const resourcesPath = process.resourcesPath
  if (typeof resourcesPath === 'string' && resourcesPath !== '') {
    push(path.join(resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh'))
  }
  return candidates
}

/**
 * Resolve Schemastery from the plugin, then from the running DSH installation.
 *
 * A profile-linked plugin cannot see the installation's dependencies, and the
 * installation lives inside the Desktop `app.asar`, which only the Electron
 * runtime reads through Node's module resolution. Resolving the package entry
 * from its own directory (step 2) is the form that crosses that boundary; the
 * candidates always arrive as plain path strings, so no asar-aware import is
 * needed in the plugin itself.
 * @returns the Schemastery factory, or undefined when no candidate resolves.
 */
function loadSchemastery() {
  const require = createRequire(import.meta.url)
  try {
    return require('@deepseek-ai/schemastery')
  } catch (_direct) {
    for (const installDir of installationCandidates()) {
      let packageJsonPath
      try {
        packageJsonPath = require.resolve('@deepseek-ai/schemastery/package.json', { paths: [installDir] })
      } catch (_package) {
        continue
      }
      try {
        const packageDir = packageJsonPath.slice(0, packageJsonPath.lastIndexOf('package.json'))
        const entry = require.resolve('@deepseek-ai/schemastery', { paths: [packageDir] })
        return require(entry)
      } catch (_entry) {
        continue
      }
    }
    return undefined
  }
}

const loaded = loadSchemastery()
const z = typeof loaded === 'function' ? loaded : loaded?.default

/** The plugin config schema; native Schemastery when available, Standard Schema otherwise. */
export const Config = typeof z === 'function'
  ? z
    .object({
      timeoutMs: z
        .number()
        .step(1)
        .min(0)
        .max(MAX_TIMEOUT_MS)
        .default(DEFAULT_TIMEOUT_MS)
        .volatile()
        .description(TIMEOUT_DESCRIPTION),
      autoRetryMax: z
        .number()
        .step(1)
        .min(0)
        .max(MAX_AUTO_RETRY)
        .default(DEFAULT_AUTO_RETRY_MAX)
        .volatile()
        .description(AUTO_RETRY_MAX_DESCRIPTION),
      autoRetryInitialDelayMs: z
        .number()
        .step(1)
        .min(0)
        .max(MAX_AUTO_RETRY_DELAY_MS)
        .default(DEFAULT_AUTO_RETRY_INITIAL_DELAY_MS)
        .volatile()
        .description(AUTO_RETRY_INITIAL_DELAY_DESCRIPTION),
      autoRetryMaxDelayMs: z
        .number()
        .step(1)
        .min(0)
        .max(MAX_AUTO_RETRY_DELAY_MS)
        .default(DEFAULT_AUTO_RETRY_MAX_DELAY_MS)
        .volatile()
        .description(AUTO_RETRY_MAX_DELAY_DESCRIPTION),
      keywordRetryMax: z
        .number()
        .step(1)
        .min(0)
        .max(MAX_KEYWORD_RETRY)
        .default(DEFAULT_KEYWORD_RETRY_MAX)
        .volatile()
        .description(KEYWORD_RETRY_MAX_DESCRIPTION),
      keywordRetryKeywords: z
        .string()
        .default('')
        .volatile()
        .description(KEYWORD_RETRY_KEYWORDS_DESCRIPTION),
    })
    .default({})
  : fallbackConfig
