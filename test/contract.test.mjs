import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { loadClient, mountClient } from './support/client-harness.mjs'
import { Config } from '../plugin/src/config.js'
import { MAX_KEYWORD_COUNT, MAX_KEYWORD_TEXT_LENGTH } from '../plugin/src/protocol.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pluginDir = path.join(repoRoot, 'plugin')

// --- Manifest contract -----------------------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'))
assert.equal(manifest.name, 'dsh-model-request-retry')
assert.equal(manifest.version, '3.3.0')
assert.equal(manifest.engines?.dsh, '^0.4.0-rc.1')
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
for (const file of ['README.md', 'README.zh.md', 'CHANGELOG.md', '.gitignore', '.github/workflows/ci.yml']) {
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
assert.equal(rootManifest.version, '3.3.0')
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
assert.match(patch, /keywordRetryMax: 1/)
assert.match(patch, /keywordRetryKeywords: ''/)

// The Config default is the indefinite wait; a positive value is opt-in.
const configured = Config['~standard'].validate({})
assert.equal(configured.value.timeoutMs, 0)
assert.equal(configured.value.autoRetryMax, 3)
assert.equal(configured.value.autoRetryInitialDelayMs, 1000)
assert.equal(configured.value.autoRetryMaxDelayMs, 8000)
assert.equal(configured.value.keywordRetryMax, 1)
assert.equal(configured.value.keywordRetryKeywords, '')
const minimum = Config['~standard'].validate({ timeoutMs: 1 })
assert.equal(minimum.value.timeoutMs, 5000)
const disabledAuto = Config['~standard'].validate({ autoRetryMax: 0 })
assert.equal(disabledAuto.value.autoRetryMax, 0)
const keywordConfigured = Config['~standard'].validate({ keywordRetryMax: 99, keywordRetryKeywords: ' badword , 无法回答 ,  ' })
assert.equal(keywordConfigured.value.keywordRetryMax, 10)
assert.equal(keywordConfigured.value.keywordRetryKeywords, 'badword , 无法回答 ,')
const keywordDisabled = Config['~standard'].validate({ keywordRetryMax: 0, keywordRetryKeywords: '' })
assert.equal(keywordDisabled.value.keywordRetryMax, 0)
assert.equal(keywordDisabled.value.keywordRetryKeywords, '')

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
assert.equal(MAX_KEYWORD_COUNT, 100)
assert.equal(MAX_KEYWORD_TEXT_LENGTH, 4000)
assert.ok(clientSource.includes('const MAX_KEYWORD_COUNT = ' + MAX_KEYWORD_COUNT), 'the editor uses the Host keyword-count bound')
assert.ok(clientSource.includes('const MAX_KEYWORD_TEXT_LENGTH = ' + MAX_KEYWORD_TEXT_LENGTH), 'the editor uses the Host keyword-length bound')
const noWaiting = protocolSource.match(/export const NO_WAITING_TEXT = '([^']+)'/)?.[1]
assert.equal(noWaiting, 'No failed model request is waiting for retry.')
assert.ok(clientSource.includes(noWaiting), 'Client maps the Host text')
assert.ok(hostSource.includes('retry-model'), 'Host registers the command')
assert.ok(clientSource.includes(`'retry-model'`) || clientSource.includes('retry-model'), 'Client bridges the command')

// --- Shared styling contract ------------------------------------------------
// Controls come from DSH's shared UI primitives resolved through the page's
// baseline module table. The only plugin CSS is a scoped layout sheet for the
// failure row and the compact settings card: dsh-mrr-* classes only, layout
// and state helpers only, DSW tokens for every color, no self-drawn control
// skin or pseudo selectors, and no inline style objects.
assert.ok(clientSource.includes("require('@deepseek-ai/dsh-client-ui-primitives/client')"), 'client resolves DSH primitives through the loader')
const primitiveImport = clientSource.match(/const \{([^}]+)\} = require\('@deepseek-ai\/dsh-client-ui-primitives\/client'\)/)
assert.ok(primitiveImport, 'client destructures the shared primitives')
const importedPrimitives = primitiveImport[1].split(',').map(name => name.trim()).filter(Boolean)
for (const name of ['Button', 'FailureNotice', 'Input']) {
  assert.ok(importedPrimitives.includes(name), 'client imports the ' + name + ' primitive')
}
for (const name of ['IconPlusOutlineRegular', 'IconTrashOutlineRegular']) {
  assert.ok(importedPrimitives.includes(name), 'the keyword list uses DSH\'s ' + name + ' icon primitive')
}
for (const name of ['CodeBlock', 'DisclosureRow']) {
  assert.ok(importedPrimitives.includes(name), 'the keyword request row uses DSH\'s ' + name + ' primitive')
}
for (const legacy of ['SettingsForm', 'SettingsFormModel', 'SettingsValueField']) {
  assert.ok(!importedPrimitives.includes(legacy), 'the compact card no longer uses ' + legacy)
  assert.ok(!clientSource.includes(legacy), 'client source has no ' + legacy + ' reference')
}
assert.ok(!/h\(\s*['"](?:input|button|select|textarea|option|svg)['"]/.test(clientSource), 'no hand-drawn native controls or SVG')
assert.ok(!/<(?:svg|select|textarea|button|input)\b/i.test(clientSource), 'no control markup strings')
assert.ok(!/style\s*:\s*[{a-zA-Z]/.test(clientSource), 'no inline style props')
assert.ok(!clientSource.includes('style='), 'no inline style attributes')
assert.equal((clientSource.match(/h\('style'/g) ?? []).length, 1, 'exactly one scoped style element')

// Extract and parse the CSS array so the guard checks the real rules rather
// than a hand-maintained copy.
const cssStart = clientSource.indexOf('const CSS = [')
const cssEnd = clientSource.indexOf("].join('')", cssStart)
assert.ok(cssStart >= 0 && cssEnd > cssStart, 'client declares its scoped CSS array')
const cssArraySource = clientSource.slice(cssStart + 'const CSS = '.length, cssEnd + 1)
const cssParts = vm.runInNewContext(cssArraySource, {}, { timeout: 1_000 })
assert.ok(Array.isArray(cssParts) && cssParts.length > 0, 'CSS is a non-empty string array')
assert.ok(cssParts.every(part => typeof part === 'string'))
const cssText = cssParts.join('')

function parseCssRules(text) {
  const rules = []
  let index = 0
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index])) index += 1
    if (index >= text.length) break
    const open = text.indexOf('{', index)
    assert.ok(open !== -1, 'unterminated CSS block near ' + text.slice(index, index + 40))
    const prelude = text.slice(index, open).trim()
    let depth = 1
    let cursor = open + 1
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === '{') depth += 1
      else if (text[cursor] === '}') depth -= 1
      cursor += 1
    }
    assert.equal(depth, 0, 'unbalanced CSS block ' + prelude)
    const body = text.slice(open + 1, cursor - 1).trim()
    if (prelude.startsWith('@')) {
      assert.match(prelude, /^@media \(max-width:\d+px\)$/, 'only narrow-width media queries are allowed')
      for (const rule of parseCssRules(body)) rules.push({ ...rule, media: prelude })
    } else {
      rules.push({ media: null, selector: prelude, declarations: body })
    }
    index = cursor
  }
  return rules
}
const cssRules = parseCssRules(cssText)
assert.ok(cssRules.length >= 15, 'the scoped layout sheet keeps the failure row and compact card rules')
assert.ok(cssRules.every(rule => rule.media === null || /^@media \(max-width:\d+px\)$/.test(rule.media)))

const ALLOWED_CLASSES = new Set([
  'dsh-mrr-failure', 'dsh-mrr-failure-notice', 'dsh-mrr-failure-dismiss', 'dsh-mrr-failure-status',
  'dsh-mrr-settings', 'dsh-mrr-settings-group', 'dsh-mrr-settings-title', 'dsh-mrr-settings-intro',
  'dsh-mrr-settings-fields', 'dsh-mrr-field', 'dsh-mrr-row', 'dsh-mrr-label-stack', 'dsh-mrr-label', 'dsh-mrr-help',
  'dsh-mrr-input', 'dsh-mrr-input-invalid', 'dsh-mrr-input-disabled',
  'dsh-mrr-field-error', 'dsh-mrr-settings-note', 'dsh-mrr-settings-foot',
  'dsh-mrr-settings-section', 'dsh-mrr-settings-section-title', 'dsh-mrr-settings-section-note',
  'dsh-mrr-field-head', 'dsh-mrr-keyword-list', 'dsh-mrr-keyword-row', 'dsh-mrr-keyword-input',
  'dsh-mrr-keyword-empty',
  'dsh-mrr-request', 'dsh-mrr-request-disclosure', 'dsh-mrr-request-icon', 'dsh-mrr-request-code',
  'dsh-mrr-output', 'dsh-mrr-output-disclosure', 'dsh-mrr-output-icon', 'dsh-mrr-output-code',
])
const ALLOWED_PROPERTIES = new Set([
  'display', 'box-sizing', 'flex', 'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'align-items', 'align-self', 'justify-content', 'gap', 'row-gap', 'column-gap',
  'width', 'min-width', 'max-width',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'color', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
  'text-align', 'font-variant-numeric', 'opacity', 'border-color',
  'border-top',
  'background', 'border-radius',
])
const HARDCODED_COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color|color-mix)\(|\b(?:white|black|red|green|blue|gray|grey|yellow|orange|purple|pink|transparent|currentColor)\b/i
const usedClasses = new Set()
const declarationsBySelector = new Map()
for (const rule of cssRules) {
  assert.ok(rule.declarations.length > 0, 'rule ' + rule.selector + ' has declarations')
  for (const rawSelector of rule.selector.split(',')) {
    const selector = rawSelector.trim()
    assert.ok(selector.length > 0, 'empty selector')
    assert.ok(selector.startsWith('.dsh-mrr-'), 'selector is scoped to dsh-mrr-*: ' + selector)
    assert.ok(!selector.includes('#'), 'no id selectors: ' + selector)
    assert.ok(!selector.includes('::'), 'no pseudo-elements: ' + selector)
    const withoutAttributes = selector.replace(/\[[^\]]*\]/g, '')
    assert.ok(!withoutAttributes.includes(':'), 'no pseudo-class selectors: ' + selector)
    for (const attribute of selector.match(/\[[^\]]*\]/g) ?? []) {
      assert.match(attribute, /^\[data-kind="(?:ok|error)"\]$/, 'only the footer data-kind state is selected: ' + selector)
    }
    const classes = withoutAttributes.match(/\.[A-Za-z0-9_-]+/g) ?? []
    assert.ok(classes.length > 0, 'selector names a dsh-mrr-* class: ' + selector)
    for (const cls of classes) {
      const name = cls.slice(1)
      assert.ok(ALLOWED_CLASSES.has(name), 'class ' + name + ' is on the scoped layout whitelist')
      usedClasses.add(name)
    }
    const elementPart = withoutAttributes.replace(/\.[A-Za-z0-9_-]+/g, '').trim()
    assert.ok(!/(^|[\s>+~])(?:button|select|textarea|svg|option|a|span|div|p|h[1-6])\b/i.test(elementPart), 'no element selectors other than the native input: ' + selector)
    if (elementPart !== '') {
      assert.equal(elementPart, 'input', 'the only element selector is the native input: ' + selector)
      assert.ok(
        selector === '.dsh-mrr-input input',
        'the native input may only receive text alignment: ' + selector,
      )
    }
    const declarations = new Map()
    for (const rawDeclaration of rule.declarations.split(';')) {
      const declaration = rawDeclaration.trim()
      if (declaration === '') continue
      const colon = declaration.indexOf(':')
      assert.ok(colon > 0, 'malformed declaration ' + declaration)
      const property = declaration.slice(0, colon).trim()
      const value = declaration.slice(colon + 1).trim()
      assert.ok(ALLOWED_PROPERTIES.has(property), 'property ' + property + ' is a layout or state helper only (in ' + selector + ')')
      assert.ok(value.length > 0, 'empty value for ' + property)
      assert.ok(!HARDCODED_COLOR.test(value), 'no hard-coded colors in ' + property + ': ' + value)
      for (const token of value.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)) {
        assert.match(token[1], /^--(?:dsw|dsh)-/, 'CSS variables must be DSH tokens: ' + token[1])
      }
      if (property === 'color' || property === 'border-color') {
        assert.match(value, /^var\(--dsw-[a-z0-9-]+\)$|^inherit$/, property + ' must use a DSW token or inherit: ' + value)
      }
      if (property === 'opacity') assert.match(value, /^(?:0(?:\.\d+)?|\.\d+|1)$/, 'opacity is a disabled-state helper')
      assert.ok(!declarations.has(property), 'duplicate declaration ' + property + ' in ' + selector)
      declarations.set(property, value)
    }
    assert.ok(declarations.size > 0, 'selector ' + selector + ' has declarations')
    const key = (rule.media === null ? '' : rule.media + ' ') + selector
    assert.ok(!declarationsBySelector.has(key), 'duplicate selector ' + key)
    declarationsBySelector.set(key, declarations)
  }
}
assert.deepEqual([...usedClasses].sort(), [...ALLOWED_CLASSES].sort(), 'the stylesheet uses exactly the whitelisted layout classes')
const declarationsOf = (selector) => {
  const declarations = declarationsBySelector.get(selector)
  assert.ok(declarations, 'expected rule ' + selector)
  return declarations
}
// The native Input wrapper only supplies its size; height, radius, border,
// background, and focus styling stay in the primitive's own stylesheet.
const inputWrapper = declarationsOf('.dsh-mrr-input')
assert.deepEqual([...inputWrapper.keys()].sort(), ['box-sizing', 'flex', 'width'])
assert.equal(inputWrapper.get('flex'), 'none')
assert.equal(inputWrapper.get('width'), '118px')
assert.deepEqual([...declarationsOf('.dsh-mrr-input input').keys()].sort(), ['font-variant-numeric', 'text-align'])
assert.equal(declarationsOf('.dsh-mrr-input input').get('text-align'), 'right')
// The keyword section follows the sibling rule-list settings: a separated
// group with a title, help copy, a head row with the Add button, and one
// full-width Input plus a shared ghost remove button per keyword.
const sectionRule = declarationsOf('.dsh-mrr-settings-section')
assert.deepEqual([...sectionRule.keys()].sort(), ['border-top', 'display', 'flex-direction', 'gap', 'margin-top', 'padding-top'])
assert.equal(sectionRule.get('border-top'), '1px solid var(--dsw-alias-border-l2)')
const sectionTitle = declarationsOf('.dsh-mrr-settings-section-title')
assert.equal(sectionTitle.get('font-size'), '16px')
assert.equal(sectionTitle.get('font-weight'), '600')
assert.equal(sectionTitle.get('line-height'), '24px')
const sectionNote = declarationsOf('.dsh-mrr-settings-section-note')
assert.equal(sectionNote.get('font-size'), '13px')
assert.equal(sectionNote.get('line-height'), '20px')
assert.equal(sectionNote.get('color'), 'var(--dsw-alias-label-secondary)')
for (const selector of ['.dsh-mrr-help', '.dsh-mrr-keyword-empty']) {
  const copyRule = declarationsOf(selector)
  assert.equal(copyRule.get('font-size'), '12px', selector + ' font-size')
  assert.equal(copyRule.get('line-height'), '18px', selector + ' line-height')
  assert.equal(copyRule.get('color'), 'var(--dsw-alias-label-tertiary)', selector + ' color')
}
const keywordInputRule = declarationsOf('.dsh-mrr-keyword-input')
assert.deepEqual([...keywordInputRule.keys()].sort(), ['flex', 'min-width'])
assert.equal(keywordInputRule.get('flex'), '1 1 auto')
assert.equal(declarationsOf('.dsh-mrr-keyword-input.dsh-mrr-input-invalid').get('border-color'), 'var(--dsw-alias-state-error-primary)')
assert.equal(declarationsOf('.dsh-mrr-keyword-input.dsh-mrr-input-disabled').get('opacity'), '.5')
assert.equal(declarationsOf('.dsh-mrr-field-head .dsh-mrr-label').get('flex'), '1 1 auto')
const invalidRule = declarationsOf('.dsh-mrr-row .dsh-mrr-input.dsh-mrr-input-invalid')
assert.deepEqual([...invalidRule.keys()], ['border-color'])
assert.equal(invalidRule.get('border-color'), 'var(--dsw-alias-state-error-primary)')
const disabledRule = declarationsOf('.dsh-mrr-row .dsh-mrr-input.dsh-mrr-input-disabled')
assert.deepEqual([...disabledRule.keys()], ['opacity'])
assert.equal(disabledRule.get('opacity'), '.5')

// The failure row is one card: the root row continues FailureNotice's own
// surface tokens behind the trailing slot, so the native Retry button and the
// shared ghost Dismiss button read as one action pair inside a single notice.
const failureRowRule = declarationsOf('.dsh-mrr-failure')
assert.deepEqual([...failureRowRule.keys()].sort(), ['align-items', 'background', 'border-radius', 'display', 'flex-wrap'])
assert.equal(failureRowRule.get('display'), 'flex')
assert.equal(failureRowRule.get('align-items'), 'center')
assert.equal(failureRowRule.get('flex-wrap'), 'wrap', 'the request panel can wrap below the notice and actions')
// No row gap: the notice's own 12px right padding is the spacing to the trailing action.
// Same surface tokens as the primitive's FailureNotice.module.css.
assert.equal(failureRowRule.get('background'), 'var(--dsw-alias-bg-module-platform)')
assert.equal(failureRowRule.get('border-radius'), 'var(--dsw-radius-md)')
const failureNoticeRule = declarationsOf('.dsh-mrr-failure-notice')
assert.deepEqual([...failureNoticeRule.keys()].sort(), ['flex', 'min-width'])
assert.equal(failureNoticeRule.get('flex'), '1 1 0', 'a zero flex basis keeps the notice and Dismiss on the first wrapped line; only the full-width request panel wraps')
assert.equal(declarationsOf('.dsh-mrr-failure').get('flex-wrap'), 'wrap', 'the request panel wraps beneath the notice row while Dismiss stays beside Retry')
assert.equal(failureNoticeRule.get('min-width'), '0')
// The trailing controls keep the primitive's 12px right inset and never shrink.
for (const selector of ['.dsh-mrr-failure-dismiss', '.dsh-mrr-failure-status']) {
  const trailingRule = declarationsOf(selector)
  assert.equal(trailingRule.get('flex'), 'none', selector + ' does not shrink')
  assert.equal(trailingRule.get('margin-right'), '12px', selector + ' keeps the card inset')
}
assert.deepEqual([...declarationsOf('.dsh-mrr-failure-dismiss').keys()].sort(), ['flex', 'margin-right'])
const failureStatusRule = declarationsOf('.dsh-mrr-failure-status')
assert.deepEqual([...failureStatusRule.keys()].sort(), ['color', 'flex', 'font-size', 'line-height', 'margin-right'])
assert.equal(failureStatusRule.get('color'), 'var(--dsw-alias-label-secondary)')
assert.equal(failureStatusRule.get('font-size'), '12px')
assert.equal(failureStatusRule.get('line-height'), '18px')

// Keyword-retry request panel: a native DisclosureRow + CodeBlock pair with
// only spacing/min-width layout hooks. Nothing constrains the height, so the
// complete captured request stays visible even when it is very large.
assert.deepEqual([...declarationsOf('.dsh-mrr-request').keys()].sort(), ['display', 'flex-direction', 'margin-top', 'min-width'])
assert.equal(declarationsOf('.dsh-mrr-request').get('display'), 'flex')
assert.deepEqual([...declarationsOf('.dsh-mrr-request-disclosure').keys()], ['min-width'])
assert.deepEqual([...declarationsOf('.dsh-mrr-request-icon').keys()].sort(), ['align-items', 'display', 'font-size', 'line-height'])
assert.deepEqual([...declarationsOf('.dsh-mrr-request-code').keys()].sort(), ['margin-top', 'min-width'])
for (const selector of ['.dsh-mrr-request', '.dsh-mrr-request-disclosure', '.dsh-mrr-request-code']) {
  assert.equal(declarationsOf(selector).get('min-width'), '0', selector + ' can shrink inside the conversation column')
}
// Inside the manual failure card the same disclosure wraps to its own row
// beneath the notice and action pair, keeping the card's 12px side insets.
const failureRequestRule = declarationsOf('.dsh-mrr-failure .dsh-mrr-request')
assert.deepEqual([...failureRequestRule.keys()].sort(), ['flex', 'margin', 'min-width'])
assert.equal(failureRequestRule.get('flex'), '1 1 100%')
assert.equal(failureRequestRule.get('min-width'), '0')
assert.equal(failureRequestRule.get('margin'), '8px 12px 12px')
assert.ok(!/max-height|overflow\s*:/.test(cssText), 'the request panel never clips or scrolls away captured content')

// Uncommitted-attempt output rows mirror the request disclosure's
// spacing/min-width hooks as standalone conversation rows. Nothing constrains
// the height, so complete output stays visible even when very large.
assert.deepEqual([...declarationsOf('.dsh-mrr-output').keys()].sort(), ['display', 'flex-direction', 'margin-top', 'min-width'])
assert.equal(declarationsOf('.dsh-mrr-output').get('display'), 'flex')
assert.deepEqual([...declarationsOf('.dsh-mrr-output-disclosure').keys()], ['min-width'])
assert.deepEqual([...declarationsOf('.dsh-mrr-output-icon').keys()].sort(), ['align-items', 'display', 'font-size', 'line-height'])
assert.deepEqual([...declarationsOf('.dsh-mrr-output-code').keys()].sort(), ['margin-top', 'min-width'])
for (const selector of ['.dsh-mrr-output', '.dsh-mrr-output-disclosure', '.dsh-mrr-output-code']) {
  assert.equal(declarationsOf(selector).get('min-width'), '0', selector + ' can shrink inside the conversation column')
}

// The unified user-plugin settings style (v3): container, heading, intro,
// two-column rows, label typography, and footer/status copy share one spec.
// Footer and status text use the tertiary label color; error states keep the
// DSW error token.
const containerRule = declarationsOf('.dsh-mrr-settings')
assert.equal(containerRule.get('width'), '100%')
assert.equal(containerRule.get('max-width'), '960px')
assert.equal(containerRule.get('padding'), '4px 0')
assert.equal(containerRule.get('color'), 'var(--dsw-alias-label-primary)')
const titleRule = declarationsOf('.dsh-mrr-settings-title')
assert.equal(titleRule.get('margin'), '0')
assert.equal(titleRule.get('font-size'), '16px')
assert.equal(titleRule.get('font-weight'), '600')
assert.equal(titleRule.get('line-height'), '24px')
assert.equal(titleRule.get('letter-spacing'), '.01em')
const introRule = declarationsOf('.dsh-mrr-settings-intro')
assert.equal(introRule.get('margin'), '4px 0 0')
assert.equal(introRule.get('font-size'), '13px')
assert.equal(introRule.get('line-height'), '20px')
assert.equal(introRule.get('color'), 'var(--dsw-alias-label-secondary)')
const rowRule = declarationsOf('.dsh-mrr-row')
assert.equal(rowRule.get('display'), 'flex')
assert.equal(rowRule.get('align-items'), 'center')
assert.equal(rowRule.get('justify-content'), 'space-between')
assert.equal(rowRule.get('gap'), '24px')
assert.equal(rowRule.get('padding'), '10px 0')
assert.equal(declarationsOf('@media (max-width:520px) .dsh-mrr-row').get('gap'), '14px')
const labelRule = declarationsOf('.dsh-mrr-label')
assert.equal(labelRule.get('font-size'), '14px')
assert.equal(labelRule.get('font-weight'), '400')
assert.equal(labelRule.get('line-height'), '22px')
assert.equal(labelRule.get('color'), 'var(--dsw-alias-label-primary)')
for (const selector of ['.dsh-mrr-settings-note', '.dsh-mrr-settings-foot']) {
  const copyRule = declarationsOf(selector)
  assert.equal(copyRule.get('font-size'), '12px', selector + ' font-size')
  assert.equal(copyRule.get('line-height'), '18px', selector + ' line-height')
  assert.equal(copyRule.get('color'), 'var(--dsw-alias-label-tertiary)', selector + ' color')
}
assert.equal(declarationsOf('.dsh-mrr-settings-foot').get('margin-top'), '14px')
assert.equal(declarationsOf('.dsh-mrr-settings-foot[data-kind="error"]').get('color'), 'var(--dsw-alias-state-error-primary)')
const fieldErrorRule = declarationsOf('.dsh-mrr-field-error')
assert.equal(fieldErrorRule.get('font-size'), '12px')
assert.equal(fieldErrorRule.get('line-height'), '18px')
assert.equal(fieldErrorRule.get('color'), 'var(--dsw-alias-state-error-primary)')

assert.ok(!clientSource.includes('is-error'), 'the footer error state is data-kind, not a non-prefixed class')
for (const legacy of ['dsh-mrr-button', 'dsh-mrr-dot', 'dsh-mrr-copy', 'dsh-mrr-title', 'dsh-mrr-message', 'dsh-mrr-code', 'dsh-mrr-actions', 'dsh-mrr-status', 'dsh-mrr-note', 'dsh-mrr-error']) {
  assert.ok(!clientSource.includes(legacy), 'old self-drawn class ' + legacy + ' stays removed')
}

// --- Keyword-retry request row contract ------------------------------------
// The request row is a second Definition + slot renderer keyed by its own
// kind. It reads the Host-persisted `request` on the official llm/retry event
// (keyword policy only) and renders it with native DisclosureRow + CodeBlock.
assert.deepEqual(captured.definitions.map((entry) => entry.kind).sort(), ['model-request-retry', 'model-request-retry-output', 'model-request-retry-request'])
const requestDefinition = captured.definitionByKind['model-request-retry-request']
assert.equal(requestDefinition.target, 'chat')
for (const hook of ['match', 'start', 'buildViewNode']) {
  assert.equal(typeof requestDefinition[hook], 'function', 'request Definition declares ' + hook)
}
const requestSlot = captured.chatNodes['model-request-retry-request']
assert.ok(requestSlot, 'the request row is registered for conversation.chat.node')
assert.equal(requestSlot.options.name, 'conversation.chat.node')
assert.equal(requestSlot.options.key, 'model-request-retry-request')
assert.equal(requestSlot.options.locale, 'model-request-retry')
assert.equal(typeof requestSlot.component, 'function')
assert.ok(clientSource.includes("policyKey !== KEYWORD_RETRY_POLICY_KEY"), 'the row only claims keyword-policy retries')
assert.ok(hostSource.includes('captureRequest(agent)'), 'the Host captures the request as the attempt starts')
assert.ok(hostSource.includes('keyword: matched'), 'the Host records the matched keyword with the retry')
assert.ok(!/MAX_KEYWORD_REQUEST|slice\(0, *MAX_.*REQUEST/.test(hostSource), 'captured requests are never truncated')
assert.ok(!/JSON\.stringify\(request\.\.\./.test(clientSource), 'the Client renders the persisted request as-is')

// --- Uncommitted-attempt output row contract -------------------------------
// The third Definition is keyed by its own kind and reads the durable
// assistant/attempt stream directly. It renders emitted reasoning, text and
// tool-call arguments with native DisclosureRow + CodeBlock, without the Host
// copying content into another event.
const outputDefinition = captured.definitionByKind['model-request-retry-output']
assert.ok(outputDefinition, 'the output row Definition is registered')
assert.equal(outputDefinition.target, 'chat')
for (const hook of ['match', 'start', 'buildViewNode']) {
  assert.equal(typeof outputDefinition[hook], 'function', 'output Definition declares ' + hook)
}
const outputSlot = captured.chatNodes['model-request-retry-output']
assert.ok(outputSlot, 'the output row is registered for conversation.chat.node')
assert.equal(outputSlot.options.name, 'conversation.chat.node')
assert.equal(outputSlot.options.key, 'model-request-retry-output')
assert.equal(outputSlot.options.locale, 'model-request-retry')
assert.equal(typeof outputSlot.component, 'function')
assert.ok(clientSource.includes("event.type !== 'assistant/attempt'"), 'the output row claims durable attempts')
assert.ok(clientSource.includes('function readAttemptOutput(stream)'), 'the Client extracts emitted content from the attempt stream')
assert.ok(!/MAX_.*ATTEMPT_OUTPUT|slice\(0, *MAX_.*OUTPUT/.test(clientSource + hostSource), 'emitted output is never truncated')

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
