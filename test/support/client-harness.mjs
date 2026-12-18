/**
 * Shared harness for the Client half: load the browser bundle with a minimal
 * module-loader surface and mount it against fake plugin services.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

/**
 * Load the Client bundle with a minimal module-loader surface.
 * @param {object} [reactOverride] - fake React surface for render tests.
 * @returns the plugin object the bundle publishes.
 */
export function loadClient(reactOverride) {
  const source = fs.readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8')
  const captured = {}
  const react = reactOverride ?? {
    Fragment: 'Fragment',
    createElement: (type, props, ...children) => {
      const { children: propChildren, ...rest } = props ?? {}
      return { type, props: rest, children: children.length > 0 ? children : (propChildren ?? []) }
    },
    useState: () => [null, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    memo: (component) => component,
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load({ id, factory }) {
          captured.id = id
          captured.plugin = factory((name) => {
            if (name === 'react') return react
            throw new Error(`unexpected module ${name}`)
          })
        },
      },
    },
    setTimeout,
    clearTimeout,
    console,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(captured.id, '@local/model-request-retry')
  return captured.plugin
}

/**
 * Mount a loaded plugin against fake services and capture every registration.
 * @param {object} plugin - plugin object from loadClient.
 * @param {object} [sessions] - sessions service override.
 */
export function mountClient(plugin, sessions) {
  const captured = { calls: [] }
  const ctx = {
    effect(callback) {
      const dispose = callback()
      return () => dispose?.()
    },
    sessions: sessions ?? { subagentAddress: () => undefined },
    locale: {
      register(ns, dicts) {
        captured.namespace = ns
        captured.dictionaries = dicts
        return () => {}
      },
    },
    uiConversation: {
      events: {
        register(definition) {
          captured.definition = definition
          return () => {}
        },
      },
    },
    slots: {
      inject(key, callback) {
        assert.equal(key, 'conversation.chat.node')
        callback()
      },
      register(options, component) {
        captured.slot = { options, component }
        return () => {}
      },
    },
    remote: {
      commands: {
        async execute(...args) {
          captured.calls.push(args)
          return { ok: true, value: { result: { kind: 'success' } } }
        },
      },
    },
  }
  plugin.apply(ctx)
  return captured
}
