# Model request retry

Package reference for the DSH bundle in `plugin/`. Installation, screenshots, and the user-facing overview live in the [project README](../README.md).

## Package

| Field | Value |
|---|---|
| Name | `dsh-model-request-retry` |
| Version | `2.2.0` |
| DSH | `^0.3.0-rc.4 \|\| ^0.4.0-alpha.1` |
| Distribution | npm [`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry) |
| License | [MITNC-1.0](LICENSE) (source-available, not OSI-approved) |

The bundle inserts one Host row through `cordis.patch.yml` and loads one Client module through `dsh.client`.

## How it fits together

The Host half (`index.js`) listens to `agent/request-finish` on DSH 0.4 and to `agent/request-error` on DSH 0.3, after the automatic retry policies have had their turn. A successful `request-finish` passes straight through; only an `error`/`aborted` finish is eligible to be held. A terminal failure is held open until the user decides. Retry returns `{ kind: 'retry' }`, which makes the agent loop run the same step again inside the open turn. Dismiss releases the turn.

The `/retry-model` command is the bridge from the Client row to the Host. If no step is open, it calls `Agent.followup()` with a short user message and starts a new turn from the existing history. A child session that is no longer live returns a clear error instead.

The Client half (`client.js`) registers a Conversation Definition keyed by turn and a renderer in `conversation.chat.node` under the key `model-request-retry`. It reads failures from the durable `assistant/attempt` stream and from `turn/end.reason.error`; it does not add a Session event type. The same file contains the runtime dictionaries for the eight supported languages.

## Configuration

```yaml
- id: model-request-retry
  name: 'dsh-model-request-retry'
  config:
    timeoutMs: 0
```

`timeoutMs: 0` waits for the user. A positive value from `5000` to `3600000` releases the turn after that long; the row remains available for a later retry. The Config schema is native Schemastery when it can be resolved from the DSH installation, with a Standard Schema fallback so activation validation still works without it.

## Compatibility

- DSH `0.3.0-rc.4`–`0.3.x`, or `0.4.0-alpha.1`–`0.4.x`.
- Installed as the npm package `dsh-model-request-retry`, or from a local checkout of this repository.
- Node.js as bundled with the running DSH.
- Client APIs: `dsh-api-remotes`, `dsh-api-session-controller`, `dsh-client-locale`, `dsh-client-ui-chat`, `dsh-client-ui-conversation`, and `dsh-client-ui-slots`.
- The built-in `model-retry` and `turn-error` renderers are left alone.

## Files

| Path | Role |
|---|---|
| `index.js` | Host half: failure waiter, `/retry-model`, Config export |
| `src/protocol.js` | Pure helpers: timeout, invocation parsing, hold decision, stable text |
| `src/config.js` | Config schema with a Standard Schema fallback |
| `client.js` | Conversation Definition, row renderer, locale dictionaries |
| `cordis.patch.yml` | Inserts the Host row and its default config |
| `locale/*.json` | Plugin Manager title, description, and detail paths |
| `icon.svg` | Retry ring adapted from Lucide `rotate-cw` |
| `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg` | Detail page and its single illustration |
| `docs/COMPARISON.md` | Survey of other retry plugins |
| `docs/THIRD-PARTY-NOTICES.md` | ISC attribution for the icon |
| `LICENSE` | MITNC-1.0 license text |

## Tests

From the repository root:

```sh
npm test
npm run check
```

The suite covers the protocol helpers, the Host wait lifecycle, the Client Definition and renderer, the locale and manifest contract, and the theme tokens used by the row. There are no test dependencies.

## Limits

See the [project README](../README.md#limitations) for the full list. The three that matter most:

- Model calls outside an Agent turn do not reach this plugin.
- Retrying after the turn ended adds one visible user message.
- A content-policy rejection can fail again with unchanged input.

## License

The plugin's original work is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license that is not OSI-approved open source. The icon is adapted from Lucide under the ISC License; the adapted portion remains under ISC and is not relicensed under MITNC-1.0. See [THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md).
