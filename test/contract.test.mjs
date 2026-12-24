import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadClient, mountClient } from './support/client-harness.mjs'
import { Config } from '../plugin/src/config.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginDir = path.join(repoRoot, 'plugin')

// --- Manifest contract -----------------------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
assert.equal(manifest.name, 'dsh-model-request-retry')
assert.equal(manifest.version, '2.4.0')
assert.equal(manifest.engines?.dsh, '^0.3.0-rc.4 || ^0.4.0-alpha.1')
assert.equal(manifest.private, undefined)
assert.equal(manifest.license, 'SEE LICENSE IN LICENSE')
assert.equal(manifest.author, 'dawn-lc')
assert.equal(manifest.repository?.url, 'git+https://github.com/dawn-lc/dsh-model-request-retry.git')
assert.equal(manifest.repository?.directory, 'plugin')
assert.equal(manifest.dependencies, undefined)
assert.equal(manifest.dsh?.client?.platform, 'web')
assert.equal(manifest.dsh?.client?.immediately, true)
assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
const requiredInjects = [
  '@deepseek-ai/dsh-api-remotes',
  '@deepseek-ai/dsh-api-session-controller',
  '@deepseek-ai/dsh-client-locale',
  '@deepseek-ai/dsh-client-ui-chat',
  '@deepseek-ai/dsh-client-ui-conversation',
  '@deepseek-ai/dsh-client-ui-plugin-manager',
  '@deepseek-ai/dsh-client-ui-settings',
  '@deepseek-ai/dsh-client-ui-slots',
]
for (const pkg of requiredInjects) {
  assert.ok(manifest.dsh.client.inject.includes(pkg), `client inject includes ${pkg}`)
}
for (const file of [
  'index.js', 'src/protocol.js', 'src/config.js', 'client.js', 'cordis.patch.yml', 'icon.svg',
  'LICENSE', 'package.json',
  'README.md', 'README.zh.md', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg',
  'docs/COMPARISON.md', 'docs/THIRD-PARTY-NOTICES.md',
]) {
  assert.ok(fs.existsSync(path.join(pluginDir, file)), `${file} exists`)
}
for (const file of ['README.md', 'README.zh.md', '.gitignore', '.github/workflows/ci.yml']) {
  assert.ok(fs.existsSync(path.join(repoRoot, file)), `${file} exists at the repository root`)
}
for (const locale of ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) {
  assert.ok(fs.existsSync(path.join(pluginDir, 'locale', `${locale}.json`)), `locale/${locale}.json exists`)
}
// Every files entry that names a concrete path exists (glob entries are locale/*.json and src/docs dirs, covered above).
assert.ok(manifest.files.includes('src'))
assert.ok(manifest.files.includes('docs'))
assert.ok(manifest.files.includes('README.md'))
assert.ok(manifest.files.includes('README.zh.md'))
assert.ok(manifest.files.includes('LICENSE'))

const rootManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'))
assert.equal(rootManifest.name, 'dsh-model-request-retry')
assert.equal(rootManifest.private, true)
assert.equal(rootManifest.version, '2.4.0')
assert.equal(rootManifest.license, 'SEE LICENSE IN LICENSE')
assert.equal(rootManifest.repository?.url, 'git+https://github.com/dawn-lc/dsh-model-request-retry.git')
assert.ok(fs.existsSync(path.join(repoRoot, 'LICENSE')), 'root LICENSE exists')

// The current icon is a composite of two attributed library glyphs on an
// original gradient backplate. The earlier Lucide-only ring is historical.
const notices = fs.readFileSync(path.join(pluginDir, 'docs', 'THIRD-PARTY-NOTICES.md'), 'utf8')
assert.match(notices, /Current icon \(2\.4\.0 and later\)/)
assert.match(notices, /Lucide — `rotate-cw` \(ISC\)/)
assert.match(notices, /Tabler Icons — Filled `bolt` \(MIT\)/)
assert.match(notices, /ISC License[\s\S]*Copyright \(c\) 2026 Lucide Icons and Contributors/)
assert.match(notices, /MIT License[\s\S]*Copyright \(c\) 2020-2026 Paweł Kuna/)
assert.match(notices, /Historical notice \(versions before 2\.4\.0\)/)
const icon = fs.readFileSync(path.join(pluginDir, 'icon.svg'), 'utf8')
assert.match(icon, /^<svg[^>]*width="36"[^>]*height="36"[^>]*viewBox="0 0 36 36"/)
assert.match(icon, /<\/svg>/)
assert.match(icon, /Lucide "rotate-cw".*ISC/)
assert.match(icon, /Tabler Icons Filled "bolt".*MIT/)
assert.match(icon, /linearGradient id="retry-backplate"/)
assert.match(icon, /fill="url\(#retry-backplate\)"/)
assert.match(icon, /stroke="#FFFFFF"/, 'the Lucide retry ring is the white foreground mark')
assert.match(icon, /fill="#78EDFA"/, 'the Tabler bolt is the cyan foreground accent')
assert.ok(!/href=|stroke="url/.test(icon), 'the icon has no external or gradient-stroked geometry')
assert.ok(!/<script/i.test(icon), 'the icon carries no script')
assert.ok(Buffer.byteLength(icon) <= 256 * 1024, 'the icon stays under the plugin limit')

// The patch row config names the schema field with its default.
const patch = fs.readFileSync(path.join(pluginDir, 'cordis.patch.yml'), 'utf8')
assert.match(patch, /id: model-request-retry/)
assert.match(patch, /name: 'dsh-model-request-retry'/)
assert.match(patch, /timeoutMs: 0/)
assert.match(patch, /autoRetryMax: 3/)
assert.match(patch, /autoRetryInitialDelayMs: 1000/)
assert.match(patch, /autoRetryMaxDelayMs: 8000/)

// The Config default is the indefinite wait; a positive value is opt-in.
const configured = Config['~standard'].validate({})
assert.equal(configured.value.timeoutMs, 0)
assert.equal(configured.value.autoRetryMax, 3)
assert.equal(configured.value.autoRetryInitialDelayMs, 1000)
assert.equal(configured.value.autoRetryMaxDelayMs, 8000)
const minimum = Config['~standard'].validate({ timeoutMs: 1 })
assert.equal(minimum.value.timeoutMs, 5000)
const disabledAuto = Config['~standard'].validate({ autoRetryMax: 0 })
assert.equal(disabledAuto.value.autoRetryMax, 0)

// --- Locale contract --------------------------------------------------------
for (const locale of ['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) {
  const dict = JSON.parse(fs.readFileSync(path.join(pluginDir, 'locale', `${locale}.json`), 'utf8'))
  assert.ok(dict.meta && typeof dict.meta.title === 'string' && dict.meta.title.length > 0, `${locale} meta.title`)
  assert.ok(typeof dict.meta.description === 'string' && dict.meta.description.length > 0, `${locale} meta.description`)
}
const enLocale = JSON.parse(fs.readFileSync(path.join(pluginDir, 'locale', 'en.json'), 'utf8'))
const zhLocale = JSON.parse(fs.readFileSync(path.join(pluginDir, 'locale', 'zh.json'), 'utf8'))
assert.equal(enLocale.meta.detail, 'docs/DETAIL.md')
assert.equal(zhLocale.meta.detail, 'docs/DETAIL.zh.md')

// --- Registration shapes ----------------------------------------------------
const plugin = loadClient()
const captured = mountClient(plugin)
assert.equal(captured.slot.options.name, 'conversation.chat.node')
assert.equal(captured.slot.options.key, 'model-request-retry')
assert.equal(captured.slot.options.locale, 'model-request-retry')
assert.equal(typeof captured.slot.options.inject, 'function')
assert.equal(typeof captured.slot.component, 'function')
const definition = captured.definition
assert.equal(definition.kind, 'model-request-retry')
assert.equal(definition.target, 'chat')
assert.equal(typeof definition.match, 'function')
assert.equal(typeof definition.start, 'function')
assert.equal(typeof definition.update, 'function')
assert.equal(typeof definition.buildViewNode, 'function')
// The Definition does not claim the built-in keys of DSH 0.3.
assert.notEqual(definition.kind, 'model-retry')
assert.notEqual(definition.kind, 'turn-error')

// The command text the Client matches against the Host stays in sync.
const clientSource = fs.readFileSync(path.join(pluginDir, 'client.js'), 'utf8')
const hostSource = fs.readFileSync(path.join(pluginDir, 'index.js'), 'utf8')
const protocolSource = fs.readFileSync(path.join(pluginDir, 'src', 'protocol.js'), 'utf8')
const noWaiting = protocolSource.match(/export const NO_WAITING_TEXT = '([^']+)'/)?.[1]
assert.equal(noWaiting, 'No failed model request is waiting for retry.')
assert.ok(clientSource.includes(noWaiting), 'Client maps the Host text')
assert.ok(hostSource.includes('retry-model'), 'Host registers the command')
assert.ok(clientSource.includes(`'retry-model'`) || clientSource.includes('retry-model'), 'Client bridges the command')

// --- Theme token audit ------------------------------------------------------
// The aliases the running DSH 0.4.0-alpha.1 exposes through Theme.listTokens.
const themeTokens = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-idle-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-specific-sidebar-fill',
]
const found = [...new Set(clientSource.match(/--dsw-alias-[a-z0-9-]+/g) ?? [])]
for (const token of found) {
  assert.ok(themeTokens.includes(token), `${token} exists in the running theme`)
}
assert.ok(!found.includes('--dsw-alias-label-tertiary'), 'retired alias is not referenced')
assert.ok(found.length > 0, 'the row styles theme tokens')

// --- Optional live profile check -------------------------------------------
const profileDir = process.env.DSH_PROFILE_DIR
if (profileDir !== undefined && profileDir !== '' && fs.existsSync(path.join(profileDir, 'package.json'))) {
  const profile = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
  const dependency = profile.dependencies?.['dsh-model-request-retry']
  if (dependency !== undefined) {
    assert.ok(typeof dependency === 'string' && dependency.length > 0, 'the profile declares the bundle')
    assert.ok(
      profile.dsh?.profile?.bundles?.includes('dsh-model-request-retry'),
      'the profile composes the bundle',
    )
    console.log('profile bundle check passed for', profileDir)
  } else {
    console.log('profile check skipped: bundle not installed in', profileDir)
  }
} else {
  console.log('profile check skipped: DSH_PROFILE_DIR not set')
}

console.log('contract: all tests passed')
