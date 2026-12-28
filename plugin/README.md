# Model request retry

Package reference for the DSH bundle in `plugin/`. Installation, screenshots, and the user-facing overview live in the [project README](../README.md).

## Package

| Field | Value |
|---|---|
| Name | `dsh-model-request-retry` |
| Version | `3.0.0` |
| DSH | `^0.4.0-rc.1` |
| Distribution | npm [`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry) |
| License | [MITNC-1.0](LICENSE) for original work (source-available, not OSI-approved); icon includes ISC and MIT portions |

The bundle inserts one Host row through `cordis.patch.yml` and loads one Client module through `dsh.client`.

## How it fits together

The Host half (`index.js`) listens to `agent/request-finish` on DSH 0.4 and to `agent/request-error` on DSH 0.3, after the built-in retry policies have had their turn. A successful `request-finish` passes straight through; only an `error`/`aborted` finish is eligible. When a built-in policy gives up, the plugin retries eligible network/transient and request-parameter failures up to `autoRetryMax` times with backoff. It records those retries as official `llm/retry` / `llm/retry-started` events, so the built-in retry row shows progress. Once that budget is exhausted, the terminal failure is held open until the user decides. Retry returns `{ kind: 'retry' }`, which makes the agent loop run the same step again inside the open turn. Dismiss releases the turn.

Automatic retry excludes billing/quota, credentials/auth, content-policy/moderation, context-overflow, and configuration/model-selection failures. Those go straight to the manual row. A `510` or non-content `INVALID_REQUEST` is treated as a request-parameter failure and is retried; a content-policy `400` is not.

The `/retry-model` command is the bridge from the Client row to the Host. If no step is open, it calls `Agent.followup()` with a short user message and starts a new turn from the existing history. A child session that is no longer live returns a clear error instead.

The Client half (`client.js`) registers a Conversation Definition keyed by turn and a renderer in `conversation.chat.node` under the key `model-request-retry`. It reads failures from the durable `assistant/attempt` stream and from `turn/end.reason.error`; it does not add a Session event type. The same file contains the runtime dictionaries for the eight supported languages.

## Settings card

All four fields are declared `.volatile()` in the Host Config schema and edited live through DSH `configForms`. The Client obtains the form with `configForms.get('model-request-retry')`, waits for its namespace with `configForms.whileServed()`, and registers a `plugins.bundle.config` card keyed by `dsh-model-request-retry`. The card appears on the bundle's page under **Plugins** > **dsh-model-request-retry** > **Settings**. Its controls are DSH's shared UI primitives resolved through the baseline module table — `require('@deepseek-ai/dsh-client-ui-primitives/client')` supplies `Input` for the four numeric fields (and `FailureNotice` plus `Button` for the failure row) — so the native 32px height, radius, border, background, and focus ring all come from DSH's own `Input` styling. The card restores the compact pre-migration layout: the **Retry settings** heading and intro, four label-left / right-aligned 118px input rows, and the auto-save footer. A small scoped stylesheet (`dsh-mrr-*` classes only, DSW tokens only) carries just the layout and state helpers: the `Input` wrapper is sized to 118px, its inner native input is right-aligned with tabular numerals, invalid maps the wrapper border to `--dsw-alias-state-error-primary`, and disabled maps to 0.5 opacity. Typography matches the unified user-plugin settings style: container max-width 960px with 4px vertical padding, 16/600/24 heading, 13/20 secondary intro, 14/22 primary labels, 24px row gap with 10px vertical row padding (14px gap at ≤520px), and 12/18 tertiary footer/status copy with error states on `--dsw-alias-state-error-primary`. Each field saves itself on blur or `Enter` through `configForm.set`; `Esc` discards the draft. Invalid or out-of-range text (including an empty draft) shows an inline alert and writes nothing; an accepted write shows **Saved**; a refused or rejected write keeps the last accepted value in effect, leaves the draft visible, and reports **Save failed**. A missing `configForms` service simply leaves the card absent.

## Configuration

```yaml
- id: model-request-retry
  name: 'dsh-model-request-retry'
  config:
    timeoutMs: 0
    autoRetryMax: 3
    autoRetryInitialDelayMs: 1000
    autoRetryMaxDelayMs: 8000
```

`timeoutMs: 0` waits for the user. A positive value from `5000` to `3600000` releases the turn after that long; the row remains available for a later retry. `autoRetryMax` is `0`–`10` (default `3`). `autoRetryInitialDelayMs` (default `1000`) doubles after each retry, capped by `autoRetryMaxDelayMs` (default `8000`). The Config schema is native Schemastery when it can be resolved from the DSH installation, with a Standard Schema fallback so activation validation still works without it.

## Compatibility

- DSH `0.4.0-rc.1` or a later `0.4.x` release.
- Installed as the npm package `dsh-model-request-retry`, or from a local checkout of this repository.
- Node.js as bundled with the running DSH.
- Client APIs: `dsh-api-remotes`, `dsh-api-session-controller`, `dsh-client-locale`, `dsh-client-ui-chat`, `dsh-client-ui-conversation`, `dsh-client-ui-plugin-manager`, `dsh-client-ui-settings`, and `dsh-client-ui-slots`.
- Shared UI: `@deepseek-ai/dsh-client-ui-primitives` is an implicit baseline external resolved with the loader's `require` (not a runtime dependency and never bundled). The primitives used here (`Input`, `FailureNotice`, and `Button`) need DSH `0.4.0-rc.1` or a later 0.4 release.
- The built-in `model-retry` and `turn-error` renderers are left alone.

## Files

| Path | Role |
|---|---|
| `index.js` | Host half: bounded auto retry, failure waiter, `/retry-model`, Config export |
| `src/protocol.js` | Pure helpers: timeout, auto-retry classification, invocation parsing, hold decision, stable text |
| `src/config.js` | Config schema with a Standard Schema fallback |
| `client.js` | Conversation Definition, row renderer, settings card, locale dictionaries |
| `cordis.patch.yml` | Inserts the Host row and its default config |
| `locale/*.json` | Plugin Manager title, description, and detail paths |
| `icon.svg` | Rounded blue gradient backplate with a white Lucide retry arrow and cyan Tabler bolt |
| `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg` | Detail page and its single illustration |
| `docs/COMPARISON.md` | Survey of other retry plugins |
| `docs/THIRD-PARTY-NOTICES.md` | ISC and MIT attributions for the icon |
| `LICENSE` | MITNC-1.0 license text |

## Tests

From the repository root:

```sh
npm test
npm run check
```

The suite covers the protocol helpers, auto-retry classification and lifecycle, the Host wait lifecycle, the Client Definition and renderer, the settings card's native `Input` tree and auto-save behavior (blur and Enter, Esc, range validation, refusals, read-only, loading and unavailable states), the locale and manifest contract, and a styling contract proving the client requires the shared primitives, renders no hand-drawn native controls or inline styles, and ships only a scoped `dsh-mrr-*` layout sheet: whitelisted classes and layout/state properties, DSW tokens only, no hard-coded colors, no control skins, and no pseudo selectors. There are no test dependencies.

## Limits

See the [project README](../README.md#limitations) for the full list. The three that matter most:

- Model calls outside an Agent turn do not reach this plugin.
- Retrying after the turn ended adds one visible user message.
- A content-policy rejection can fail again with unchanged input.

## License

The plugin's original work, including the rounded gradient backplate and icon composition, is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license that is not OSI-approved open source. The main glyphs are adapted from Lucide `rotate-cw` (ISC) and Tabler Icons Filled `bolt` (MIT); those portions are not relicensed under MITNC-1.0. See [THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md) for the notices and license texts.
