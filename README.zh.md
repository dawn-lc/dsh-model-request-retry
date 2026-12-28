# 为 DeepSeek Harness 增加模型请求重试

[![npm](https://img.shields.io/npm/v/dsh-model-request-retry.svg)](https://www.npmjs.com/package/dsh-model-request-retry)
[![CI](https://github.com/dawn-lc/dsh-model-request-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/dawn-lc/dsh-model-request-retry/actions/workflows/ci.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

DeepSeek Harness 会按 provider 或 retry policy 自动重试模型请求。自动重试也放弃之后，这个插件把决定权交回对话。

![模型请求失败行，带“重试”和“放弃”按钮](plugin/docs/preview.svg)

失败位置会出现一行提示，带 **重试** 和 **放弃**。重试会重新发起请求；放弃则让本轮正常结束。插件不会在官方重试之外再叠一套自动机制，只在自动策略停止后接管。

已在 DeepSeek Harness `0.4.0-rc.1` 上验证。设置卡片使用 DSH 共享的 `Input` 原语，失败行使用共享的 `FailureNotice` 与 `Button` 原语，因此 Client 需要 DSH `0.4.0-rc.1` 随附的 `@deepseek-ai/dsh-client-ui-primitives` baseline 模块。

## 要求

- DeepSeek Harness `0.4.0-rc.1` 或更高的 `0.4.x` 版本。
- 使用 DSH 自带的 Node.js 运行时。插件没有运行时 npm 依赖。

## 安装

在 DSH 的插件管理中选择 **添加插件**，安装 npm 包
[`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry)。
确认 **Model request retry** 已启用，然后新建一个会话。

从本地检出安装：

```sh
git clone https://github.com/dawn-lc/dsh-model-request-retry.git
```

然后在同一个插件对话框中选择 **Local directory**，选中仓库里的 `plugin/` 目录。

请安装 `plugin/` 目录，而不是仓库根目录。根目录只是测试工作区，bundle 清单在 `plugin/` 里。
## 会看到什么

```text
● 模型请求失败   HTTP 502   SERVER   [重试] [放弃]
```

- **重试**：从现有会话历史重新发起请求。
- **放弃**：释放本轮，保留正常的错误行。
- 内置重试策略仍然先执行。它们放弃后，插件会对符合条件的网络/瞬时错误和请求参数错误再自动重试最多 3 次，并带退避。自动重试进行中时，手动行不会出现。
- 如果本轮已经结束，失败行仍会保留。此时重试会从当前历史开新一轮，并新增一条简短的用户消息，因为已经没有打开的 step 可以续跑。

## 行为

| 情况 | 重试做什么 |
|---|---|
| 失败的 step 仍然打开 | 重跑同一个 step，不新增用户消息。 |
| 本轮已经结束 | 从现有历史开新 turn，新增一条可见消息。 |
| 自动重试已调度 | 手动行隐藏，内置重试行显示进度。 |
| 内置策略放弃后仍是网络、服务端或请求参数错误 | 按 `autoRetryMax` 自动重试并退避；次数用尽后才出现手动行。 |
| 计费、鉴权、内容审核、上下文或配置错误 | 不自动重试，直接出现手动行。 |
| 失败码为 `AUTH` | 不显示 provider 原文，只保留 `AUTH` 码。 |

所有终态失败仍然都会出现手动决策行。自动重试的范围更窄：传输/超时/流断开、HTTP 5xx/429/408，以及非内容审核的请求参数错误（例如 `INVALID_REQUEST`，包括 provider 返回的 `510`）。计费/配额、凭据/鉴权、内容审核、上下文溢出、配置/模型选择错误不会自动重试。这些排除项优先于状态码；例如内容审核类 `400` 不会被自动重试。

子代理会话也可以使用。按钮显示在子会话里，命令通过最近的普通父会话执行。子 Agent 已经不在运行时，轮次结束后的重试会失败并给出提示。

## 配置

bundle 插入一行 Host 配置，默认值如下：

```yaml
- id: model-request-retry
  name: 'dsh-model-request-retry'
  config:
    timeoutMs: 0
    autoRetryMax: 3
    autoRetryInitialDelayMs: 1000
    autoRetryMaxDelayMs: 8000
```

`timeoutMs` 控制是否自动释放：

| 值 | 效果 |
|---|---|
| `0`（默认） | 一直等到你点重试或放弃。 |
| `5000`–`3600000` | 到时间后释放本轮；失败行仍保留，之后还能重试。 |

自动重试配置如下：

| 配置 | 默认值 | 作用 |
|---|---|---|
| `autoRetryMax` | `3` | 内置策略放弃后，插件最多自动重试几次。`0` 表示关闭。范围 `0`–`10`。 |
| `autoRetryInitialDelayMs` | `1000` | 首次自动重试前的延迟；之后每次翻倍，直到 `autoRetryMaxDelayMs`。 |
| `autoRetryMaxDelayMs` | `8000` | 单次重试延迟上限。 |

这些值会在 Config 检查器中校验，并在激活时再次钳制。没人处理的失败会让本轮一直打开；如果运行无人值守会话且不希望这样，请设置一个有限超时。

同样的四个字段也出现在 **插件 → 模型请求重试 → 设置** 的卡片里。控件来自 DSH 共享的界面原语，在运行时从页面的 baseline 模块表解析：四个数字输入使用 `Input`，会话内失败行使用 `FailureNotice` 与 `Button`。卡片保持紧凑布局——**重试设置** 标题与说明、四行标签在左 / 右侧 118px 数字右对齐输入框，以及底部“更改会自动保存并立即生效，无需重启。”提示。仅用一小段作用域样式（`dsh-mrr-*` 布局与状态辅助，全部使用 DSH token）补齐原语未覆盖的部分，例如行布局、数字右对齐以及非法和禁用状态。排版遵循统一的用户插件设置页风格：标题 16/600/24、导语 13/20 使用 secondary 色、行标签 14/22 使用 primary 色、页脚与状态文案 12/18 使用 tertiary 色（错误态保持 DSW error token）。每个字段在失焦或按 `Enter` 时通过 DSH `configForms` 自动保存，按 `Esc` 放弃草稿；不合法或超出范围的输入（包括空草稿）会保留在输入框中并在字段下方提示，且不写入任何内容。保存成功显示“已保存”；写入被拒绝或失败时，上一个有效值继续生效，草稿保留供修正，并提示“保存失败”。profile 不允许写入时，原生输入框被禁用并显示只读说明。

没有 provider 过滤。任何到达 Agent 循环终态失败边界的模型路由都会出现该行。

## 命令

| 命令 | 作用 |
|---|---|
| `/retry-model` | 重试正在等待的请求；本轮已结束时开新 turn。 |
| `/retry-model cancel` | 释放等待中的本轮，不重试。 |
| `/retry-model <session-id>` | 重试子代理子会话拥有的失败请求。 |
| `/retry-model cancel <session-id>` | 释放等待中的子代理子会话。 |

子 Agent 已不存在时，命令会返回错误，而不是静默忽略。

## 限制

- Agent 轮次之外的模型调用（run-level/wrapper）不会到达这个插件；要覆盖它们，需要 DSH 本身提供重试边界。
- 自动重试有次数上限，并明确排除计费、鉴权、内容审核、上下文溢出和配置/模型选择错误；这些错误直接进入手动行。内容审核拒绝即使你选择重试，在输入不变时仍可能再次失败。
- 本轮结束后的重试一定会新增一条可见用户消息；同 step 重试不会。
- 内容审核拒绝在输入不变时可能再次失败。
- 历史失败 turn 会各自保留一行。重试从当前会话末尾继续，不会回到旧 turn。
- 失败行约在 600 ms 后出现，避免自动重试调度瞬间闪烁。

## 开发

```sh
npm test
npm run check
```

`npm run check` 先做 JavaScript 语法检查，再跑 protocol、Host、Client 和打包契约测试。没有依赖需要安装，测试只用 Node 内置模块。

```text
plugin/   DSH bundle（Host、Client、locale、详情页）
test/     protocol、Host、Client、契约测试
```

## 更多

- [插件包参考](plugin/README.zh.md)
- [npm 包](https://www.npmjs.com/package/dsh-model-request-retry)
- [同类重试插件对比](plugin/docs/COMPARISON.md)
- [插件详情页](plugin/docs/DETAIL.zh.md)
- [第三方声明](plugin/docs/THIRD-PARTY-NOTICES.md)

## 致谢

`plugin/icon.svg` 在插件的圆角蓝渐变底衬上，以白色前景使用 Lucide `rotate-cw` 重试箭头（lucide-static 1.96.0，ISC），以青色前景使用 Tabler Icons Filled `bolt`（3.61.0，MIT）。第三方字形继续适用各自许可，不按 MITNC-1.0 再许可；先前版本使用了另一种 Lucide 派生圆环，署名与许可全文见 [THIRD-PARTY-NOTICES.md](plugin/docs/THIRD-PARTY-NOTICES.md)。

## 许可

本仓库原创内容（包括 `plugin/icon.svg` 中的渐变底衬与组合）采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](LICENSE)。该许可属于 source-available 自定义许可，不是 OSI 认可的开源许可证。改编自 Lucide 与 Tabler 的字形分别继续适用 ISC 与 MIT 许可，详见 [THIRD-PARTY-NOTICES.md](plugin/docs/THIRD-PARTY-NOTICES.md)。
