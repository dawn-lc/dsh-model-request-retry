/**
 * Shared harness for the Client half: load the browser bundle with a minimal
 * module-loader surface and mount it against fake plugin services.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

/**
 * Stand-ins for DSH's shared UI primitives, resolved by the bundle through the
 * page's module table. Components stay opaque React element types; tests
 * inspect the element trees the plugin builds and the props it forwards.
 */
export function makePrimitivesStub() {
  return {
    Button: function Button() {},
    CodeBlock: function CodeBlock() {},
    DisclosureRow: function DisclosureRow() {},
    FailureNotice: function FailureNotice() {},
    IconPlusOutlineRegular: function IconPlusOutlineRegular() {},
    IconTrashOutlineRegular: function IconTrashOutlineRegular() {},
    Input: function Input() {},
  }
}

export const primitivesStub = makePrimitivesStub()

/**
 * Load the Client bundle with a minimal module-loader surface.
 * @param {object} [reactOverride] - fake React surface for render tests.
 * @param {object} [primitivesOverride] - primitives surface resolved from the module table.
 * @returns the plugin object the bundle publishes.
 */
export function loadClient(reactOverride, primitivesOverride, fetchImpl) {
  const source = fs.readFileSync(new URL('../../plugin/client.js', import.meta.url), 'utf8')
  const captured = {}
  const primitives = primitivesOverride ?? primitivesStub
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
          captured.primitives = primitives
          captured.plugin = factory((name) => {
            if (name === 'react') return react
            if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
            throw new Error(`unexpected module ${name}`)
          })
        },
      },
    },
    setTimeout,
    clearTimeout,
    console,
    fetch: fetchImpl ?? (async () => ({ ok: false, status: 404, json: async () => ({ ok: false, error: 'unavailable' }) })),
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(captured.id, 'dsh-model-request-retry')
  return captured.plugin
}

/**
 * Mount a loaded plugin against fake services and capture every registration.
 * @param {object} plugin - plugin object from loadClient.
 * @param {object} [sessions] - sessions service override.
 */
export function mountClient(plugin, sessions) {
  const captured = { calls: [], slots: {}, chatNodes: {}, definitions: [], definitionByKind: {}, formMutations: [] }
  const formSubscribers = new Set()
  const formSnapshot = {
    status: 'ready',
    value: { timeoutMs: 0, autoRetryMax: 3, autoRetryInitialDelayMs: 1_000, autoRetryMaxDelayMs: 8_000 },
    base: undefined,
    user: undefined,
    revision: 1,
    writable: true,
  }
  const configForm = {
    getSnapshot: () => formSnapshot,
    subscribe(listener) {
      formSubscribers.add(listener)
      return () => formSubscribers.delete(listener)
    },
    async mutate(ops, revision) {
      captured.formMutations.push({ ops, revision })
      if (captured.formError !== undefined) throw captured.formError
      if (captured.formRefuse === true) return false
      for (const op of ops) {
        if (op.op === 'set' && Array.isArray(op.path) && op.path.length === 1) {
          formSnapshot.value = { ...formSnapshot.value, [op.path[0]]: op.value }
        }
      }
      return true
    },
    async set(field, value) {
      return this.mutate([{ op: 'set', path: [field], value }], formSnapshot.revision)
    },
  }
  captured.configForm = configForm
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
              captured.definitions.push(definition)
              if (captured.definition === undefined) captured.definition = definition
              captured.definitionByKind[definition.kind] = definition
              return () => {}
            },
      },
    },
    inject(deps, callback) {
      assert.equal(deps.join(','), 'configForms')
      callback({
        configForms: {
          get(namespace) {
            captured.configFormNamespace = namespace
            return configForm
          },
          whileServed(namespaces, register) {
            captured.configFormNamespaces = namespaces
            return register(new Set(namespaces))
          },
        },
        slots: ctx.slots,
        effect: ctx.effect,
      })
    },
    slots: {
      inject(key, callback) {
        assert.ok(key === 'conversation.chat.node' || key === 'plugins.bundle.config')
        callback()
      },
      register(options, component) {
        captured.slots[options.name] = { options, component }
        if (options.name === 'conversation.chat.node') {
          captured.chatNodes[options.key] = { options, component }
          if (captured.slot === undefined) captured.slot = { options, component }
        }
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
