# Model request retry for DeepSeek Harness

[![npm](https://img.shields.io/npm/v/dsh-model-request-retry.svg)](https://www.npmjs.com/package/dsh-model-request-retry)
[![CI](https://github.com/dawn-lc/dsh-model-request-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/dawn-lc/dsh-model-request-retry/actions/workflows/ci.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

DeepSeek Harness already retries model requests automatically when the route or retry policy allows it. When those retries run out, this plugin puts the decision back in the conversation.

![A failed model request with Retry and Dismiss buttons](plugin/docs/preview.svg)

The row sits at the failed step and offers **Retry** and **Dismiss**. Retry runs the request again. Dismiss lets the turn end. The plugin does not add a second retry system on top of the built-in one; it only takes over after the automatic policies have stopped.

Verified against DeepSeek Harness `0.4.0-rc.1`. The settings card uses DSH's shared `Input`, `Button`, `IconPlusOutlineRegular`, and `IconTrashOutlineRegular` primitives, the failure row uses the shared `FailureNotice` and `Button` primitives, and the keyword-retry request panel and emitted-content rows use the shared `DisclosureRow` and `CodeBlock` primitives, so the Client requires the `@deepseek-ai/dsh-client-ui-primitives` baseline module shipped with DSH `0.4.0-rc.1`.

## Requirements

- DeepSeek Harness `0.4.0-rc.1` or a later `0.4.x` release.
- The Node.js runtime bundled with DSH. The plugin has no runtime npm dependencies.

## Install

In DSH, open **Plugins** > **Add plugin** and install the npm package
[`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry).
Make sure **Model request retry** is enabled, then start a new session.

For a local checkout:

```sh
git clone https://github.com/dawn-lc/dsh-model-request-retry.git
```

Then choose **Local directory** in the same plugin dialog and select the `plugin/` folder.

Install the `plugin/` directory, not the repository root. The root is a small test workspace; the bundle manifest is inside `plugin/`.

## What you see

```text
● Model request failed   HTTP 502   SERVER   [Retry] [Dismiss]
```

- **Retry** runs the failed request again from the existing session history.
- **Dismiss** releases the turn and leaves the normal error row in place.
- Built-in retry policies still run first. If they give up, the plugin retries eligible network/transient and request-parameter failures up to three more times with backoff. While a retry is scheduled, the manual row stays out of the way.
- If the turn has already ended, the row is still available. Retry starts a new turn from the current history and adds a short visible user message, because there is no open step left to resume.
- When an attempt fails or is discarded after already emitting reasoning, text or tool-call arguments, a collapsed **Content already emitted** row stays in the conversation so you can inspect what was written. It is rebuilt from the durable session log and remains visible even after a later retry succeeds.

## Behaviour

| Situation | What Retry does |
|---|---|
| The failed step is still open | Re-runs the same step. No new user message. |
| The turn already ended | Starts a new turn from the existing history. Adds one visible message. |
| An automatic retry is scheduled | The manual row hides and the built-in retry row shows progress. |
| A network, server, or request-parameter failure remains after built-in policies | Auto-retried up to `autoRetryMax` times with backoff; the manual row appears after that budget is exhausted. |
| A billing, auth, content-policy, context, or configuration failure | Not auto-retried; the manual row appears immediately. |
| A successful response's visible text contains a configured keyword | Discarded and the same request retried immediately, up to `keywordRetryMax` times; the response is accepted after that budget. |
| A request fails and its error body (the failure code or error message, whose message carries the provider's raw error JSON) contains a configured keyword | The same request is retried immediately, up to `keywordRetryMax` times; after that budget the failure follows the normal path (auto retry / manual row). |
| The failure is `AUTH` | The provider message is hidden; the code remains visible. |

When a failed request's error body contains a configured keyword, the keyword policy retries it immediately first; only after that budget is spent does the failure enter automatic retry or the manual decision row. Every other terminal failure still gets its manual decision row. Automatic retry is narrower: it covers transport/timeout/stream and HTTP 5xx/429/408 failures, plus request-parameter failures such as a non-content `INVALID_REQUEST` (including a provider `510`). Billing/quota, credentials/auth, content-policy/moderation, context overflow, and configuration/model-selection errors are never auto-retried. The exclusions take priority over a status code; for example, a content-policy `400` is not retried automatically.

Subagent conversations work too. The button is shown in the child conversation, but the command runs through the nearest ordinary parent session. A child agent that is no longer live cannot be retried after its turn has ended.

### Keyword-triggered retries

If you configure `keywordRetryKeywords` (one keyword per row in Settings; the stored string may also separate entries with commas, semicolons, or line breaks) and a non-zero `keywordRetryMax`, either of these triggers an immediate retry (never adding a user message):

- **A successful response** whose visible text contains any keyword: the response is discarded and the same request is sent again — none of that response's tool calls run. Matching is case-insensitive and scans only the assistant's visible text (not reasoning, tool-call arguments, or tool output).
- **A failed request** whose error body contains any keyword: the error body is the failure code and error message, and the error message carries the provider's raw error JSON (for example `400 data: {"error":{"code":"data_inspection_failed",...}}`). Put a code such as `data_inspection_failed` in the keyword list and even failures that normal auto-retry refuses — content-inspection rejections, for instance — are retried immediately. Matching is case-insensitive here too; requests aborted by the user, failures a downstream policy already decided to retry, and `always`-mode policies are not retried by keywords. Keywords match text only: an output-moderation `PI_AI_ERROR` (`Output data may contain inappropriate content.`) does not contain `data_inspection_failed`, so add `PI_AI_ERROR` or that message to the keyword list if you want it retried automatically. A failure that matches no keyword still gets its manual failure row and the collapsed request panel.

Retries are immediate and bounded by `keywordRetryMax` per step; successful and failed matches share one budget chain. After that budget, a matching successful response is accepted and a matching failure follows the normal path (auto retry or the manual decision row). Each retry appears as the built-in retry row in Chat (policy key `model-request-retry:keyword`, code `KEYWORD_MATCH`). Leave the list empty or set `keywordRetryMax` to `0` to turn it off. This is independent of the failure auto-retry budget.

Every keyword retry — whether it matched a successful response or a failed request — also adds a row titled **Content sent to the model** to the conversation: the matched keyword, retry number, message and tool counts, and the complete JSON of that request — the request configuration (provider/model and other fields), `messages`, `tools`, `toolHistory`, and `sessionId`. The Host captures the request from the session boundary (`requestHeader()`, `deriveMessages()`, `toolHistory()`) when the attempt starts streaming, and carries a failed attempt's snapshot across the stream-end frame to the finish waterfall; it is persisted with the official `llm/retry` event, so it remains available after reload, reopen, or fork. Nothing is truncated or sampled: even a very large request is shown in full. The row is collapsed by default — its header still shows the matched keyword, retry number, and message/tool counts; clicking it expands the complete JSON, clicking again collapses it, and the native `CodeBlock` copy button copies the whole text.

In addition, every failure the plugin holds — including manual failure rows that matched no keyword and offer only Retry/Dismiss (an output-moderation `PI_AI_ERROR`, for example) — carries a collapsed row titled **Content sent to the model (this failed request)**. The Host keeps the failed attempt's request in memory; opening the row makes the Client read it through the authenticated local route `GET /api/local/dsh-model-request-retry/request?sessionId=…&turn=…`. The row appears only while the Host still holds that snapshot; historical rows from before a Host restart or a released turn stay exactly as before. When opened, the complete untruncated JSON is shown and can be copied.

Every attempt that is not committed as a normal assistant message and already emitted something also keeps a collapsed **Content already emitted** row in the conversation — titled **Content already emitted (before this request failed)** for an error finish or **Content already emitted (this request was not kept)** otherwise. Its title shows reasoning/text character counts and the tool-call count; expanding shows the complete reasoning, text and tool-call arguments through DSH's native `CodeBlock` with copy, with nothing truncated or sampled. The content is read directly from the durable `assistant/attempt` stream that DSH already writes for failed, retried or discarded attempts; the Host copies nothing and adds no session event, so the row survives reload, reopen, fork, and a later successful retry. This is the place to inspect what the model was already writing when an output-moderation failure interrupted it.

## Configuration

The bundle inserts one Host row with this default:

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

`timeoutMs` controls automatic release:

| Value | Effect |
|---|---|
| `0` (default) | Waits until you press Retry or Dismiss. |
| `5000`–`3600000` | Releases the turn after that many milliseconds; the failure row remains for a later retry. |

The automatic-retry settings are:

| Setting | Default | Effect |
|---|---|---|
| `autoRetryMax` | `3` | Maximum plugin-owned retries after built-in policies give up. `0` disables them. Range `0`–`10`. |
| `autoRetryInitialDelayMs` | `1000` | Delay before the first automatic retry; later delays double up to `autoRetryMaxDelayMs`. |
| `autoRetryMaxDelayMs` | `8000` | Upper bound for one retry delay. |

Keyword-triggered retries have their own settings:

| Setting | Default | Effect |
|---|---|---|
| `keywordRetryMax` | `1` | Maximum immediate retries of one response (successful visible text or failed error body) for containing a keyword. `0` disables keyword retries. Range `0`–`10`. |
| `keywordRetryKeywords` | `''` | Keywords that trigger a retry when found in a successful response's visible text or a failed request's error code/message. In Settings, edit one keyword per row; the stored string is newline-separated and also accepts commas, semicolons, Chinese `，；、`, or line breaks. Case-insensitive; surrounding whitespace is trimmed; case-only duplicates collapse; up to 100 keywords / 4000 characters are kept. Empty disables the feature. |

Values are validated in the Config inspector and clamped again at activation. A failure that is never answered keeps its turn open, so set a finite timeout if you run unattended sessions and do not want that.

The same six fields are available in a settings card under **Plugins → Model request retry → Settings**. The controls are DSH's shared UI primitives resolved at runtime from the page's baseline module table: `Input` for the five numeric fields and every keyword row, `Button` with `IconPlusOutlineRegular` / `IconTrashOutlineRegular` for the keyword list, and `FailureNotice` and `Button` for the in-conversation failure row; the keyword-retry request panel and emitted-content rows use `DisclosureRow` and `CodeBlock`. The card keeps the compact layout: the **Retry settings** heading and intro, four label-left / right-aligned 118px numeric rows, then a separated **Keyword-triggered retries** group with a title and rule sentence, the **Keyword retries** count row with its 0–10 help, and the **Retry keywords** list editor. The list has an **Add keyword** button in its field head, one full-width `Input` per keyword with a shared ghost remove button, an empty state when the list is empty, and 12/18 help copy; each row's placeholder shows an example keyword. Only a small scoped stylesheet (`dsh-mrr-*` layout and state helpers expressed with DSH tokens) complements the primitives: the row layout, right-aligned tabular numbers, the section divider, the field head and list rows, and the invalid and disabled states. Typography follows the unified user-plugin settings style: a 16/600/24 heading and group title, 13/20 secondary intro and group note, 14/22 primary labels, and 12/18 tertiary help and footer copy (error states keep the DSW error token).

Each numeric field saves itself through DSH `configForms` on blur or `Enter`; `Esc` discards its draft. Invalid or out-of-range numeric text (including an empty draft) stays visible with inline feedback and writes nothing. The keyword list reads both the stored newline form and legacy comma/semicolon strings into one row per keyword; typing is a draft until the list loses focus (moving focus to Add, another row, or remove is still inside the list) or receives `Enter`, `Esc` restores the stored rows, and the remove button persists the remaining list immediately. Saving trims rows, ignores blanks, collapses case-only duplicates, splits pasted separator lists, and writes one newline-separated string, so the editor always agrees with the Host parser. A list over 100 keywords or 4000 characters stays visible with every row marked invalid, an inline alert naming the limit, and no write. Removing the last keyword or clearing the list saves an empty string (which disables keyword retries). Success shows “Saved”; a refused or failed write keeps the last accepted value in effect, leaves the draft for correction, and reports “Save failed”. When the profile disallows writes, inputs and buttons are disabled and a read-only note is shown.

There is no provider filter. Any model route that reaches the agent loop's terminal failure boundary gets the row.

## Commands

| Command | Action |
|---|---|
| `/retry-model` | Retry the request that is waiting, or start a new turn if the turn already ended. |
| `/retry-model cancel` | Release the waiting turn without retrying. |
| `/retry-model <session-id>` | Retry a failed request owned by a subagent child. |
| `/retry-model cancel <session-id>` | Release a waiting subagent child. |

If the child agent is gone, the command reports that instead of doing nothing.

## Limitations

- Model calls made outside an Agent turn, such as run-level or wrapper calls, do not reach this plugin. Covering them needs a retry boundary in DSH itself.
- Automatic retry is bounded and intentionally excludes billing, auth, content-policy, context-overflow, and configuration/model-selection failures. Those reach the manual row; a content-policy rejection can still fail again if you choose Retry with unchanged input.
- A retry after the turn has ended always adds one visible user message. A same-step retry does not.
- A content-policy rejection can fail again with unchanged input.
- Historical failed turns keep their own rows. Retry continues from the current end of the conversation, not from the old turn.
- The row appears about 600 ms after the failure, so it does not flash while an automatic retry is being scheduled.
- Emitted-content rows rely on the durable `assistant/attempt` stream that DSH 0.4 writes for uncommitted attempts. A build or legacy path that does not write that event cannot show them.

## Development

```sh
npm test
npm run check
```

`npm run check` validates the JavaScript, then runs the protocol, Host, Client, and packaging tests. There is nothing to install; the tests use only Node built-ins.

```text
plugin/   DSH bundle (Host half, Client half, locales, detail page)
test/     protocol, Host, Client, and contract tests
```

## More

- [Plugin package reference](plugin/README.md)
- [npm package](https://www.npmjs.com/package/dsh-model-request-retry)
- [Comparison with other retry plugins](plugin/docs/COMPARISON.md) (Chinese)
- [Plugin detail page](plugin/docs/DETAIL.md)
- [Third-party notices](plugin/docs/THIRD-PARTY-NOTICES.md)

## Credits

`plugin/icon.svg` combines the Lucide `rotate-cw` retry arrow (lucide-static 1.96.0, ISC) and the Tabler Icons Filled `bolt` (3.61.0, MIT) as white and cyan foreground marks on this plugin's rounded blue gradient backplate. The third-party glyphs remain under their respective licenses and are not relicensed under MITNC-1.0. Earlier releases used a different Lucide-derived ring; attribution and license texts are in [THIRD-PARTY-NOTICES.md](plugin/docs/THIRD-PARTY-NOTICES.md).

## License

The original work in this repository, including the gradient backplate and composition in `plugin/icon.svg`, is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), a source-available license that is not OSI-approved open source. The adapted Lucide and Tabler glyphs remain under ISC and MIT respectively, as listed in [THIRD-PARTY-NOTICES.md](plugin/docs/THIRD-PARTY-NOTICES.md).
