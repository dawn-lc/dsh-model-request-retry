# Changelog

Notable changes to `dsh-model-request-retry` are documented here.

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
