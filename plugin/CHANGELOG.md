## [3.4.0] - 2027-01-01

### Removed

- **Keyword lists no longer have artificial count or length caps.** The Host parser no longer stops at 100 keywords, `readKeywordRetry` no longer cuts the stored keyword text at 4000 characters, and the Client editor no longer validates, marks rows invalid, or shows limit alerts. `parseKeywordList` keeps every deduplicated entry and `readKeywordRetry` only trims the stored string. The exports `MAX_KEYWORD_COUNT` and `MAX_KEYWORD_TEXT_LENGTH`, the Client bound-check helper, the locale keys `settings.keywordLimitCount` / `settings.keywordLimitLength`, and the keyword-row invalid style were removed. Tests now save a pasted 101-keyword list as 101 rows and a 5000-character keyword verbatim; the contract asserts the old limits are absent.

### Changed

- Version 3.4.0; scoped stylesheet 42 rules (one dead keyword invalid rule removed). Keyword parsing and normalization behavior (trim, ignore blanks, split separators, collapse case-only duplicates, save newline-separated) is unchanged.

## [3.3.1] - 2027-01-01

### Changed

- **Keyword list help no longer recites the Host's storage bounds.** The "Up to 100 keywords, 4000 characters total" sentence was implementation detail repeated on every settings view; the help now says only **One keyword per row. Matching ignores case.** (localized in all eight languages). The 100-keyword / 4000-character caps still apply and are still named in the inline alert that appears only when an edited list crosses one; the editor still refuses to write an over-limit list instead of letting the Host truncate it.
- Version 3.3.1; no behavior, Host, or protocol changes beyond the shorter help copy and updated tests.

## [3.3.0] - 2027-01-01

### Added

- **Keyword retry settings are now a rule-style list editor.** The settings card groups the keyword options under **Keyword-triggered retries**, explains the trigger rule, and gives **Keyword retries** its own 0–10 help. **Retry keywords** follows the list-editing pattern of sibling plugins: an **Add keyword** button with DSH's plus icon in the field head, one full-width native `Input` per keyword, a shared ghost remove button with the trash icon (localized `aria-label` and title), an empty state, and list help copy. New rows start empty; typing stays a draft until the list loses focus or receives `Enter`, `Esc` restores the stored rows, focus moving within the list (Add, another row, remove) does not commit, and removing a row saves the remaining list immediately. Legacy comma/semicolon/Chinese-separator strings are read into rows; saving writes the normalized list newline-separated (the Host format), trimming rows, ignoring blanks, collapsing case-only duplicates, and splitting pasted separator lists so the editor and Host parser always agree. A list over the Host bounds (100 keywords / 4000 characters) stays fully visible with every row marked invalid, an inline alert naming the limit, and no write, instead of silently truncating after save. Clearing all rows saves `''` and returns to the empty state. The Host schema and protocol are unchanged: the stored value remains a string.
- Tests cover the new editor: legacy separator parsing and deduplication, empty state, Add and immediate remove persistence, draft/blur/internal focus/Enter/Esc behavior, pasted-list splitting, count and length limit errors, read-only, refused and failed writes, localized labels, and the shared icon primitives.

### Changed

- Client bundle: `plugin/client.js` adds the keyword section and list classes (section, field head, label stack, help, keyword list/row/input/empty; 43 scoped CSS rules total), imports `IconPlusOutlineRegular` and `IconTrashOutlineRegular`, and replaces the single keyword text `Input` and its placeholder with the list editor. Eight locale dictionaries add the section, help, empty-state, placeholder, add/remove, and limit messages and drop the obsolete keyword-list placeholder key.
- Docs and contract: the READMEs describe the new editor; the contract pins the section/list styles, icon imports, and class whitelist.

## [3.2.0] - 2027-01-01

### Added

- **Output already emitted by an uncommitted attempt is preserved for troubleshooting.** DSH settles every attempt that is not committed as a normal `assistant/message` — a failed request, an attempt later retried automatically, an aborted attempt, or a successful response discarded by a keyword retry — as a durable `assistant/attempt` event whose compact `stream` keeps the complete output. The Client now registers a third Conversation Definition, kind `model-request-retry-output`, that reads that durable stream directly and renders one collapsed row per attempt that emitted reasoning, visible text or tool-call arguments. The title names the payload and state — **Content already emitted (before this request failed)** for an error finish, **Content already emitted (this request was not kept)** otherwise — and shows reasoning/text character counts plus the tool-call count; expanding shows the complete output through DSH's native `DisclosureRow` and `CodeBlock` with copy. Nothing is truncated or sampled, completed blocks use their authoritative `block-end` content without duplicating deltas, incomplete blocks keep their collected deltas, and malformed records are skipped without hiding the rest. The row is rebuilt from the session log on reload, reopen and fork, and **stays visible after a later manual or automatic retry succeeds**; because the content already lives in `assistant/attempt`, the Host does not copy it into another event and keeps no extra memory. This covers failures that bypass the plugin's own keyword/manual paths too (for example a request handled only by a built-in retry policy) as long as the attempt emitted content.

### Changed

- Client bundle: `plugin/client.js` gains `readAttemptOutput`, output formatting/summary helpers, the `model-request-retry-output` Definition and `AttemptOutputRow` renderer, and four scoped CSS rules for the standalone disclosure (`.dsh-mrr-output`, `.dsh-mrr-output-disclosure`, `.dsh-mrr-output-icon`, `.dsh-mrr-output-code`; 32 rules total). Eight locale dictionaries gain `output.failedTitle`, `output.discardedTitle`, `output.expand`, `output.collapse`, `output.reasoning`, `output.text`, `output.toolCalls`, and `output.chars`; copy labels reuse `request.copy`/`request.copied`.
- Tests: client tests cover the output Definition (failed and stop-finish attempts, ordering, block-end authority and fallback, malformed records, empty attempts, and a 300,000-character output retained verbatim) and renderer (collapsed by default, title counts, native primitives, toggle, full open text, hidden/empty nodes, and Chinese copy) plus registration and contract assertions. The Host half and existing failure/request rows are unchanged.

## [3.1.3] - 2026-12-31

### Fixed

- **Dismiss stays beside Retry when a failure row carries the request panel.** In 3.1.2 the failure card gained `flex-wrap:wrap` plus a full-width request panel, while the failure notice kept `flex:1 1 auto`. With a long provider error message the notice's auto flex basis filled the whole first line and pushed the trailing ghost Dismiss button underneath it (the user saw Dismiss on its own line below the notice). The notice now uses a zero flex basis (`flex:1 1 0;min-width:0`), so the notice and the trailing Dismiss/stopping slot shrink together on the first line, Retry remains inline inside the notice, and only the full-width request panel wraps to the row below; the 12px right inset stays intact. Measured with DSH's real primitive CSS and compiled Button/FailureNotice rules: before, the notice spanned 1114px and Dismiss sat at x=33 on the next line; after, the notice is 1058px, Retry right edge 1079, Dismiss at x=1091–1135 on the same centre line (y=252), with the request panel starting beneath at y=302 and 12px side insets. The contract test pins the notice's `flex:1 1 0` so the auto basis cannot regress.

### Changed

- Version 3.1.3: scoped stylesheet rule count unchanged (28 rules; only the notice's flex value changed). The contract test pins the zero-basis notice layout and the plugin README (both languages) describes it.

# Changelog

Notable changes to `dsh-model-request-retry` are documented here.

## [3.1.2] - 2026-12-31

### Added

- **Manual failure rows can show the request that actually failed.** Every failure held for the user now exposes a collapsed **Content sent to the model (this failed request)** disclosure beneath the failure card — including failures that match no keyword and offer only Retry/Dismiss, such as the provider's output-moderation `PI_AI_ERROR` (`Output data may contain inappropriate content.`). After `shouldHold` passes, the Host keeps the failed attempt's start-captured request snapshot in a bounded in-memory `requestSnapshots` map (`agentId:turn`, up to 64 entries, replaced by a later failure in the same turn, cleared on agent disposal or plugin unload; never written to the session log). It serves that snapshot read-only through the optional `connection` service at `GET /api/local/dsh-model-request-retry/request?sessionId=…&turn=…` (DSH's authenticated owner-only fetch channel; exact `sessionId` and decimal `turn` only; invalid queries return 400, unknown snapshots 404, non-GET 405, responses are `no-store` JSON). The Client's failure row probes the route once on mount; only when a snapshot is returned does it render the disclosure, collapsed, with message/tool counts in its title. Expanding shows the complete untruncated JSON through DSH's native `CodeBlock` with copy; historical rows, a restarted Host, a released turn, or a missing route render no request panel at all (the failure row stays exactly as before). The manual-row snapshot lives only in Host memory; keyword-retry snapshots remain durable in the session log.

### Changed

- **The keyword-retry request panel is now collapsed by default.** The row still shows its title plus the matched keyword, retry number, message count, and tool count; clicking it expands the full pretty-printed request JSON (nothing truncated or sampled, however large), and clicking again collapses it. This keeps long conversations compact where an expanded multi-hundred-message request would dominate the view; the complete content is one click away and persists in the session log as before.
- The failure card can wrap: `.dsh-mrr-failure` gains `flex-wrap:wrap` so its new request panel sits on its own full-width row beneath the notice and Retry/Dismiss pair with the card's 12px side insets; the scoped stylesheet gains one rule (28 total). Locale dictionaries gain `request.failureTitle` in all eight languages.
- Tests and documentation: client rendering tests assert that a fresh keyword request row starts collapsed (no CodeBlock rendered), that expanding shows the verbatim JSON and copy labels, and that toggling collapses it again, in English and Chinese; they also cover the failure-row panel's probe wiring, collapsed/open/unavailable states, a 300,000-character failed request, the injected loader's URL/query/credentials and its fail-closed handling, plus 404/400/405 route responses on the Host side. READMEs (root and plugin, both languages) describe the collapsed-by-default behavior and the manual-failure request panel. Version 3.1.2.

## [3.1.1] - 2026-12-31

### Fixed

- **Keywords now also match failed requests' error bodies.** A keyword such as `data_inspection_failed` is usually absent from a successful response text; it appears in the provider's error reply, which DSH folds into the failure message (`400 data: {"error":{"code":"data_inspection_failed",...}}`). 3.1.0 only scanned successful visible responses, so the configured keyword never fired for that failure and only the manual failure row appeared. Failed attempts now match their configured keywords (case-insensitive) against the failure `code` and `message`. A match retries the same request immediately under the keyword policy (`model-request-retry:keyword`, `delayMs: 0`, failure code `KEYWORD_MATCH`) — even for failures such as content-inspection `INVALID_REQUEST` that `autoRetryMax` never retries. After the keyword budget is spent the failure continues down the normal path (`autoRetryMax` / manual row); unmatched failures behave exactly as before, and downstream `retry` decisions, aborted requests, and `always`-mode policies are not overridden.
- **The outbound request is recorded for error-triggered keyword retries too.** A failed attempt settles as `assistant/attempt` and publishes the stream's `end` frame before `agent/request-finish` runs; the Host now moves that attempt's start-captured request snapshot into a bounded `failedSnapshots` map so the failure handler attaches the exact request that was rejected to the keyword `llm/retry` event. The Client's existing **Content sent to the model** row then shows the matched keyword, retry number, counts, and complete request JSON exactly as for successful-response retries.
- **Request capture is resilient per field.** `requestHeader()`, `deriveMessages()`, and `toolHistory()` are read independently; a failing accessor omits only its fields and lists them in `request.unavailable`, so a missing `toolHistory` state no longer drops messages and config from the displayed snapshot.

### Changed

- Successful and failed keyword matches in one turn/step share one keyword budget and `retryId` chain. A failure that matches no keyword keeps the chain state (it no longer resets the retry sequence), so a later keyword match in the same step continues with the next `retry` number and the durable `llm/retry` policy chain remains valid on reload.
- `src/protocol.js` exports `failureKeywordText(failure)` (failure code + message). Host tests grew from 16 to 27 keyword-related/lifecycle cases, including the real `data_inspection_failed` error body, failure-code matching, end-frame snapshot hand-off, failure->success chain continuity, budget exhaustion falling through to the manual wait, DSH 0.3 `request-error` capture, and partial snapshot capture.

## [3.1.0] - 2026-12-31

### Added

- **Keyword-triggered retries.** Configure `keywordRetryKeywords` (a comma-, semicolon-, or line-break-separated list; Chinese `，；、` also work; up to 100 keywords / 4000 characters; case-insensitive substring match) and `keywordRetryMax` (`0`–`10`, default `1`). When a **successful** model request streams a visible response body containing any configured keyword, the attempt is discarded and the same request is retried immediately — the response is not committed and none of its tool calls run. Reasoning/thinking blocks, tool-call arguments and tool output are not scanned. Retries are bounded per turn/step by `keywordRetryMax`, independent of `autoRetryMax`; when the keyword budget is exhausted the response is accepted. Each keyword retry is recorded as the official `llm/retry` / `llm/retry-started` pair under policy key `model-request-retry:keyword` with `delayMs: 0` and failure code `KEYWORD_MATCH`, so Chat renders its built-in retry progress row. The durable reason never echoes the response text, and logs never print response text or keywords. A downstream retry decision (for example a built-in retry policy) wins and is not counted as a keyword retry. Empty keywords or `keywordRetryMax: 0` disables the feature.
- **Settings card rows.** The plugin settings page now has **Keyword retries** (0–10, default 1) and **Retry keywords** (single-line native `Input` up to 320px wide and 60% of the row, left-aligned, placeholder explaining the format; auto-saves trimmed text on blur/Enter, Esc discards, clearing saves an empty string and disables keyword retries). Eight locale dictionaries carry the new labels and placeholder.
- **Outbound request shown for keyword retries.** Each keyword-triggered retry now displays a row titled **Content sent to the model** in the conversation (eight locales): the matched keyword, retry number, message/tool counts, and the complete pretty-printed request JSON — request configuration (provider, model, and the other request fields), `messages`, `tools`, `toolHistory`, and `sessionId`. The Host captures the canonical request from the session when the triggering attempt starts streaming (`requestHeader()`, `deriveMessages()`, `toolHistory()`) and persists it as `request` (with `keyword`) on the official `llm/retry` event, so the row survives reload, reopen, and fork. Nothing is truncated or sampled: very large requests are shown in full. The row is expanded by default, can be collapsed and reopened, and uses DSH's native `DisclosureRow` and `CodeBlock` (with copy). If the session state is unreadable the retry still runs with `keyword` only; failed attempts and non-keyword retry policies never record a request.

### Changed

- `src/protocol.js` exports `parseKeywordList`, `readKeywordRetry`, `findKeyword`, `KEYWORD_RETRY_POLICY_KEY`, `KEYWORD_RETRY_FAILURE_CODE`, `DEFAULT_KEYWORD_RETRY_MAX`, `MAX_KEYWORD_RETRY`, `MAX_KEYWORD_COUNT` and `MAX_KEYWORD_TEXT_LENGTH`.
- The Host tracks streamed visible text per attempt (`agent/assistant-stream` `text-delta`, with a final `block-end` text fallback) in a bounded in-memory map and forgets it when the attempt ends, a successful finish is evaluated, the agent is disposed, or the plugin unloads.
- The Host Config schema and `cordis.patch.yml` default config gain `keywordRetryMax` and `keywordRetryKeywords`; the scoped stylesheet gains two rules for the keyword input and four layout hooks for the request panel (27 rules total).
- The Client registers a second Conversation Definition (`model-request-retry-request`) and `conversation.chat.node` renderer that reads the durable `request`/`keyword` fields of keyword-policy `llm/retry` events.
- Tests: protocol helpers, host keyword retry lifecycle (16 cases, including exact request capture, huge-request completeness, capture fallback, and 300,000-character payloads), settings card keyword field behaviour and validation, client request Definition/rendering (verbatim non-truncated JSON, default-expanded and collapsed states, locales), and the style contract now cover the new feature.

## [3.0.3] - 2026-12-30

### Fixed

- **The failure row now actually carries its stylesheet.** 3.0.1 and 3.0.2 added the row layout rules to the plugin's scoped CSS array, but that array was only rendered as a `<style>` element by the settings card (`ConfigPanel`). A conversation never mounts the settings card, so the failure row's `dsh-mrr-*` classes had no rules in the running app and “放弃” stayed a plain block below the notice. The row now renders the same scoped stylesheet itself through the shared `scopedStyle` helper, so the flex line and continued card surface take effect without opening the plugin settings: **重试** and **放弃** sit side by side on the right inside one card, vertically centred and 12px apart, with Dismiss 12px from the card edge. Retry/dismiss behaviour, busy states and message styling are unchanged.

## [3.0.2] - 2026-12-30

### Changed

- **Dismiss now sits together with Retry inside the notice card.** 3.0.1 put Dismiss on the same line but outside the `FailureNotice` surface. The failure row now carries the primitive's own card tokens (`--dsw-alias-bg-module-platform`, `--dsw-radius-md`) so the card continues behind the trailing slot: the native outline **Retry** button and the shared ghost **Dismiss** button — or the stopping status — appear side by side on the right inside one card, vertically centred and 12px apart (the notice's own right inset), with Dismiss keeping the same 12px inset to the card edge. Dismiss still never shrinks or wraps its label; message styling, inline Retry busy/disabled behaviour and all retry/dismiss semantics are unchanged.

## [3.0.1] - 2026-12-28

### Fixed

- **Failure-row actions stay together.** 3.0.0 rendered Dismiss as the next block after the native `FailureNotice` card, so “放弃” dropped onto its own line at the left below the notice, and the cancelling status did the same. The failure row is now one scoped flex line: the native notice keeps the remaining width while the shared ghost Dismiss button — or the stopping status — sits beside it on the right, vertically centred. Dismiss no longer shrinks or wraps its label, and `FailureNotice` still supplies the message styling, inline Retry button and busy spinner. Behaviour is unchanged.

## [3.0.0] - 2026-12-28

### Changed

- **Settings card restored to the compact auto-saving layout on DSH's native `Input`.** The four numeric fields now use `@deepseek-ai/dsh-client-ui-primitives/client`'s `Input` primitive (native 32px wrapper, radius, border, background, and focus ring) in label-left / right-aligned 118px rows under the **Retry settings** heading and intro, with the “Changes save automatically and apply immediately. No restart is needed.” footer. The explicit SettingsForm / Save / Discard / Overridden / Reset chrome is gone.
- Each field saves itself through `configForms` on blur or `Enter`; `Esc` discards its draft. Invalid or out-of-range drafts (including an empty draft) stay visible with inline feedback and write nothing; a refused or failed write keeps the last accepted value in effect, leaves the draft visible, and reports **Save failed**. Read-only profiles disable the native inputs and show the read-only note.
- The failure row keeps the shared `FailureNotice` — including its native inline Retry button and busy/disabled states — and the shared `Button` for Dismiss.
- A small scoped stylesheet supplies only the compact layout and state helpers (`dsh-mrr-*` classes only, DSW tokens only, no hard-coded colors, no control skins, no pseudo selectors): the 118px `Input` wrapper, right-aligned tabular numerals, the invalid wrapper border mapped to `--dsw-alias-state-error-primary`, and disabled opacity. The styling contract now enforces this scoped whitelist and requires the `Input`, `FailureNotice`, and `Button` primitives.
- **Unified settings-page typography (v3).** The settings footer and the status/read-only notes now use 12/18 copy with `--dsw-alias-label-tertiary` instead of the secondary label token; error states keep `--dsw-alias-state-error-primary`. The container (max-width 960px, padding 4px 0), 16/600/24 heading, 13/20 secondary intro, 14/22 primary labels, two-column rows (gap 24px, padding 10px 0, 14px gap at ≤520px), and native 118px right-aligned tabular `Input` were checked against the shared user-plugin settings style and are now asserted explicitly by the contract test.
