# Model request retry

Package reference for the DSH bundle in `plugin/`. Installation, screenshots, and the user-facing overview live in the [project README](../README.md).

## Package

| Field | Value |
|---|---|
| Name | `dsh-model-request-retry` |
| Version | `3.3.0` |
| DSH | `^0.4.0-rc.1` |
| Distribution | npm [`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry) |
| License | [MITNC-1.0](LICENSE) for original work (source-available, not OSI-approved); icon includes ISC and MIT portions |

The bundle inserts one Host row through `cordis.patch.yml` and loads one Client module through `dsh.client`.

## How it fits together

The Host half (`index.js`) listens to `agent/request-finish` on DSH 0.4 and to `agent/request-error` on DSH 0.3, after the built-in retry policies have had their turn. An `error`/`aborted` finish goes through the failure path below. A successful `request-finish` runs the downstream waterfall first; when nothing downstream retried, the plugin checks the response body for configured keywords and may retry the same step (see **Keyword retries**). When a built-in policy gives up, the plugin retries eligible network/transient and request-parameter failures up to `autoRetryMax` times with backoff. It records those retries as official `llm/retry` / `llm/retry-started` events, so the built-in retry row shows progress. Once that budget is exhausted, the terminal failure is held open until the user decides. Retry returns `{ kind: 'retry' }`, which makes the agent loop run the same step again inside the open turn. Dismiss releases the turn.

Automatic retry excludes billing/quota, credentials/auth, content-policy/moderation, context-overflow, and configuration/model-selection failures. Those go straight to the manual row. A `510` or non-content `INVALID_REQUEST` is treated as a request-parameter failure and is retried; a content-policy `400` is not.

### Keyword retries

When `keywordRetryKeywords` is non-empty and `keywordRetryMax` is at least 1, a response body containing any configured keyword triggers an immediate retry of the same request, up to `keywordRetryMax` times. The counter belongs to one turn/step and is independent of `autoRetryMax`.

- **Successful responses:** when the visible text contains a keyword, the attempt is discarded and the same request is sent again.
- **Failed requests:** when the error body contains a keyword, the same request is retried immediately even if that failure would never be auto-retried under `autoRetryMax` (a content-inspection `data_inspection_failed`, for example). The error body is the failure's `code` and `message`; the provider's raw error JSON is folded into `message` (for example `400 data: {"error":{"code":"data_inspection_failed",...}}`). Matching is case-insensitive. Requests aborted by the user (`signal.aborted` / `ABORTED`), failures a downstream policy already returned `retry` for, and `always`-mode policies are not keyword-retried. Keywords match text only: an output-moderation `PI_AI_ERROR` (`Output data may contain inappropriate content.`) does not contain `data_inspection_failed`; add `PI_AI_ERROR` or that message to the keyword list to have it retried automatically. Failures that match no keyword still show their manual row and request panel.
- Ordering: the downstream waterfall runs first. When it does not retry, a failed attempt is checked against the keywords (a match retries immediately); otherwise the plugin's automatic retry runs, and after that fails or is exhausted the manual failure row appears. A matching successful response is retried instead of being accepted.

- The response body is the assistant's visible text blocks, streamed through `agent/assistant-stream`; reasoning/thinking blocks, tool-call arguments and tool output are not scanned. Matching is a case-insensitive substring test over the whole text, so keywords survive line breaks and Chinese text needs no word boundaries.
- In Settings, keywords are edited one per row and saved newline-separated; the Host config string still accepts commas, semicolons, Chinese commas/semicolons (`，；、`), or line breaks. Surrounding spaces are trimmed, case-only duplicates collapse, and up to 100 keywords / 4000 characters are kept. The settings editor enforces the same bounds and splits pasted separator lists before saving.
- A keyword-triggered retry — from a successful response or a failed request alike — is written with the official `llm/retry` / `llm/retry-started` events under its own policy key `model-request-retry:keyword`, with `delayMs: 0` (immediate retry) and a neutral failure code `KEYWORD_MATCH`. Chat therefore shows its built-in retry row with progress `retry/max`. The durable reason never echoes the response or error text, and the log never prints response text, error bodies, or keywords.
- **The outbound request is shown for troubleshooting.** When a keyword retry is scheduled — from a successful response or a failed request — that `llm/retry` event also carries `keyword` (the configured spelling of the matched keyword) and `request`: the canonical request DSH built for the attempt whose response or error contained the keyword. The Host captures it from the session when `agent/assistant-stream` starts — right after `buildRequest()` has logged the request header, appended developer messages, and derived the boundary messages — using `session.requestHeader()` (`config`, `adapterDefaults`, `tools`), `session.deriveMessages()`, `session.toolHistory()`, and `session.id`. This is exactly the object passed to the provider adapter as `{ ...config, messages, toolHistory, tools?, sessionId }` (without the abort signal). The snapshot holds the session's frozen values and is serialized only when a keyword actually retries; nothing is truncated or sampled, however large the request. A failed attempt's snapshot is carried across the `agent/assistant-stream` `end` frame (`outcome.eventType === 'assistant/attempt'`, which is published before `agent/request-finish`) in `failedSnapshots` and consumed by the failure handler. Each session accessor is guarded independently: if one field cannot be read it is omitted and listed in `request.unavailable`; only when every field is unreadable is `request` omitted, and the retry still runs. Other retry policies (`auto`) never record a request.
- The Client registers a second Conversation Definition, kind `model-request-retry-request`, which matches only `llm/retry` events with the keyword policy key and a `request` field. Each such retry gets a row titled **Content sent to the model** showing the matched keyword, retry number, message/tool counts, and the pretty-printed complete request JSON rendered by DSH's native `DisclosureRow` and `CodeBlock` (with its copy button). The row is collapsed by default (its header still shows the matched keyword, retry number, and message/tool counts); clicking expands the complete JSON and clicking again collapses it, and the row is rebuilt from the durable session log after reload, reopen, or fork. Because the snapshot lives in the session log, a keyword retry records the request's full size in that session; this cost is paid only when a keyword actually triggers a retry.
- **Manual failure rows show the failed attempt's request too.** After `shouldHold` passes, `handleFailure` stores the failed attempt's request snapshot in the in-memory `requestSnapshots` map (key `agentId:turn`, at most 64 entries, replaced by a later failure in the same turn, cleared on agent disposal or plugin unload; never written to the session log). The Host registers a read-only local route through the optional `connection` service: `GET /api/local/dsh-model-request-retry/request?sessionId=…&turn=…` on DSH's authenticated owner-only fetch channel, reading only by exact `sessionId` and decimal `turn`; the route is not registered when `connection` is absent. The Client's failure row probes that route once on mount: only when a snapshot comes back does it render a collapsed `DisclosureRow` titled **Content sent to the model (this failed request)** (with message/tool counts) beneath the failure card; expanding shows the complete untruncated JSON through `CodeBlock` with copy. Without a snapshot (historical row, Host restart, released turn, missing route) no request panel is rendered and the failure row stays exactly as before. The failure card uses `flex-wrap:wrap` and the request panel takes `flex:1 1 100%` on its own row; the notice itself uses a zero flex basis (`flex:1 1 0`, not `flex:1 1 auto`), so Retry and Dismiss stay side by side in the first row's right-hand slot even when the request panel is present — Dismiss is never pushed to a second line. So a failure that matches no keyword — such as the output-moderation `PI_AI_ERROR` — can still show its outbound request while the Host holds it; this manual-row snapshot lives only in Host memory and is unavailable after a restart, whereas keyword-retry snapshots are durable.
- **Output already emitted by an uncommitted attempt is preserved for troubleshooting.** Every attempt that DSH does not commit as a normal `assistant/message` — a failed request, a failed attempt later retried automatically, an aborted attempt, or a successful response discarded by a keyword retry — is settled as a durable `assistant/attempt` event whose compact `stream` keeps the complete output. The Client registers a third Conversation Definition (kind `model-request-retry-output`) that reads that stream directly and renders one collapsed `DisclosureRow` per attempt that emitted reasoning, visible text or tool-call arguments. Its title says **Content already emitted (before this request failed)** for an error finish or **Content already emitted (this request was not kept)** otherwise, and shows reasoning/text character counts plus the tool-call count; expanding shows the complete output through DSH's native `CodeBlock` with copy, with nothing truncated or sampled. A completed block uses its authoritative `block-end` content without duplicating deltas, an incomplete block keeps its collected deltas, and malformed records are skipped without hiding the remaining output. The row is rebuilt from the session log on reload, reopen and fork and **stays visible after a later manual or automatic retry succeeds**; the Host neither copies the content into another event nor holds extra memory for it. This covers attempts handled only by built-in retry policies too, whenever they emitted any content.
- The keyword chain keeps one `retryId` across retries in the same step, and successful and failed matches share both that chain and its budget. A failure that does not match a keyword keeps the chain (it does not reset the counter), so a later match in the same step continues with the next `retry` number instead of repeating an already recorded one.
- After `keywordRetryMax` keyword retries are used up, a successful response is accepted (and clears the chain), while a failed request continues down the normal failure path (`autoRetryMax` / manual row) with the chain state retained so a later match does not repeat a retry number. A successful response that matched nothing clears the chain for that step. Setting `keywordRetryKeywords` to empty or `keywordRetryMax` to `0` disables keyword retries entirely. A downstream `retry` decision (for example a built-in policy) takes precedence and is not counted as a keyword retry.

The `/retry-model` command is the bridge from the Client row to the Host. If no step is open, it calls `Agent.followup()` with a short user message and starts a new turn from the existing history. A child session that is no longer live returns a clear error instead.

The Client half (`client.js`) registers three Conversation Definitions and their renderers in `conversation.chat.node`: the failure row keyed by turn under the key `model-request-retry`, which reads failures from the durable `assistant/attempt` stream and from `turn/end.reason.error`; the keyword-request panel under the key `model-request-retry-request`, which reads the `request` and `keyword` fields on keyword-policy `llm/retry` events; and the uncommitted-attempt output row under the key `model-request-retry-output`, which reads the durable `assistant/attempt` stream directly. It does not add a Session event type. The same file contains the runtime dictionaries for the eight supported languages.

## Settings card

All six fields are declared `.volatile()` in the Host Config schema and edited live through DSH `configForms`. The Client obtains the form with `configForms.get('model-request-retry')`, waits for its namespace with `configForms.whileServed()`, and registers a `plugins.bundle.config` card keyed by `dsh-model-request-retry`. The card appears on the bundle's page under **Plugins** > **dsh-model-request-retry** > **Settings**. Its controls are DSH's shared UI primitives resolved through the baseline module table: `require('@deepseek-ai/dsh-client-ui-primitives/client')` supplies `Input` for the five numeric fields and every keyword row, `Button` plus `IconPlusOutlineRegular` / `IconTrashOutlineRegular` for the keyword list, and `Button` plus `FailureNotice` for the failure row; the keyword-request panel and emitted-content rows use `DisclosureRow` and `CodeBlock`. The native 32px height, radius, border, background, and focus ring come from DSH's own `Input` styling. The card keeps the compact layout: the **Retry settings** heading and intro, four label-left / right-aligned 118px numeric rows, then a separated **Keyword-triggered retries** group with a title and rule note, the **Keyword retries** count row with a 0–10 help line, and the **Retry keywords** list editor. The list has an **Add keyword** button in its field head, one full-width `Input` (with an example placeholder) plus a shared ghost remove button per keyword, an empty state, and 12/18 help copy. A small scoped stylesheet (`dsh-mrr-*` classes only, DSW tokens only) carries just the layout and state helpers: the numeric `Input` wrapper at 118px with right-aligned tabular numerals, the section divider, field head, list rows and keyword input wrapper, the invalid border and disabled opacity, and the list's empty and error states.

Typography matches the unified user-plugin settings style: container max-width 960px with 4px vertical padding, 16/600/24 heading and group title, 13/20 secondary intro and group note, 14/22 primary labels, 10px vertical row padding with a 24px gap (14px at ≤520px), and 12/18 tertiary help, footer, and status copy with error states on `--dsw-alias-state-error-primary`.

Each numeric field saves itself on blur or `Enter` through `configForm.set`; `Esc` discards the draft. Numeric fields accept only integers in range; an invalid or out-of-range draft (including an empty one) shows an inline alert and writes nothing. The keyword list reads both the newline-separated stored value and legacy comma/semicolon/Chinese-separator strings into one row per keyword. Typing is a draft until the list loses focus (focus moving to Add, another row, or remove is still inside the list) or receives `Enter`; `Esc` restores the stored rows, and removing a row persists the remaining list immediately. Saving trims each row, ignores blank rows, collapses case-only duplicates, splits pasted separator lists, and writes one newline-separated string so the editor always agrees with the Host parser; it checks the same 100-keyword / 4000-character bounds, showing an inline alert and marking every row invalid instead of silently truncating. Removing the last keyword or clearing the list saves an empty string (disabling keyword retries). An accepted write shows **Saved**; a refused or rejected write keeps the last accepted value in effect, leaves the draft visible, and reports **Save failed**. When the profile or operation is read-only, inputs and buttons are disabled and a read-only note is shown. A missing `configForms` service simply leaves the card absent.

## Configuration

```yaml
- id: model-request-retry
  name: 'dsh-model-request-retry'
  config:
    timeoutMs: 0
    autoRetryMax: 3
    autoRetryInitialDelayMs: 1000
    autoRetryMaxDelayMs: 8000
    keywordRetryMax: 1
    keywordRetryKeywords: ''
```

`timeoutMs: 0` waits for the user. A positive value from `5000` to `3600000` releases the turn after that long; the row remains available for a later retry. `autoRetryMax` is `0`–`10` (default `3`). `autoRetryInitialDelayMs` (default `1000`) doubles after each retry, capped by `autoRetryMaxDelayMs` (default `8000`).

`keywordRetryMax` is `0`–`10` (default `1`) and limits how many times one successful response may be retried for containing a keyword. `keywordRetryKeywords` is a string (default empty, which disables the feature). The Settings card edits one keyword per row and saves a newline-separated string; the Host config string still accepts commas, semicolons, Chinese `，；、`, or line breaks. Matching is case-insensitive; surrounding whitespace is trimmed, case-only duplicates collapse, and up to 100 keywords / 4000 characters are kept. The Config schema is native Schemastery when it can be resolved from the DSH installation, with a Standard Schema fallback so activation validation still works without it.

## Compatibility

- DSH `0.4.0-rc.1` or a later `0.4.x` release.
- Installed as the npm package `dsh-model-request-retry`, or from a local checkout of this repository.
- Node.js as bundled with the running DSH.
- Client APIs: `dsh-api-remotes`, `dsh-api-session-controller`, `dsh-client-locale`, `dsh-client-ui-chat`, `dsh-client-ui-conversation`, `dsh-client-ui-plugin-manager`, `dsh-client-ui-settings`, and `dsh-client-ui-slots`.
- Shared UI: `@deepseek-ai/dsh-client-ui-primitives` is an implicit baseline external resolved with the loader's `require` (not a runtime dependency and never bundled). The primitives used here (`Input`, `Button`, `FailureNotice`, `DisclosureRow`, `CodeBlock`, `IconPlusOutlineRegular`, and `IconTrashOutlineRegular`) need DSH `0.4.0-rc.1` or a later 0.4 release.
- The built-in `model-retry` and `turn-error` renderers are left alone.

## Files

| Path | Role |
|---|---|
| `index.js` | Host half: bounded auto retry, keyword-triggered retry with captured outbound request, failure waiter, `/retry-model`, Config export |
| `src/protocol.js` | Pure helpers: timeout, auto-retry classification, keyword parsing and matching, invocation parsing, hold decision, stable text |
| `src/config.js` | Config schema with a Standard Schema fallback |
| `client.js` | Conversation Definitions (failure row, keyword-request panel and uncommitted-attempt output row), renderers (the failure row probes the local request-snapshot route), settings card, locale dictionaries |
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

The suite covers the protocol helpers (including keyword list parsing and matching), auto-retry classification and lifecycle, keyword-triggered retries (streamed text accumulation, case-insensitive matching, retry-limit chains, official retry events, skipped reasoning text, cleanup, the captured request including huge and unreadable-request cases), the Host wait lifecycle, the Client Definitions and renderers (including the request panel's collapsed-by-default state, verbatim non-truncated JSON when expanded, collapse toggle, the uncommitted-attempt output row's extraction from durable streams, block-end/delta handling, malformed records, a 300,000-character output, and locales), the keyword settings editor (legacy separator parsing and deduplication, empty state, Add and immediate remove persistence, blur/Enter/Esc, internal focus moves, pasted list splitting, count and length limit alerts, refusals, read-only, loading and unavailable states), the locale and manifest contract, and a styling contract proving the client requires the shared primitives, renders no hand-drawn native controls or inline styles, and ships only a scoped `dsh-mrr-*` layout sheet (43 rules): whitelisted classes and layout/state properties, DSW tokens only, no hard-coded colors, no control skins, and no pseudo selectors. There are no test dependencies.

## Limits

See the [project README](../README.md#limitations) for the full list. The three that matter most:

- Model calls outside an Agent turn do not reach this plugin.
- Retrying after the turn ended adds one visible user message.
- A content-policy rejection can fail again with unchanged input.

## License

The plugin's original work, including the rounded gradient backplate and icon composition, is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license that is not OSI-approved open source. The main glyphs are adapted from Lucide `rotate-cw` (ISC) and Tabler Icons Filled `bolt` (MIT); those portions are not relicensed under MITNC-1.0. See [THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md) for the notices and license texts.
