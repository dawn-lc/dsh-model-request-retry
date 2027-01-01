# 为 DeepSeek Harness 增加模型请求重试

[![npm](https://img.shields.io/npm/v/dsh-model-request-retry.svg)](https://www.npmjs.com/package/dsh-model-request-retry)
[![CI](https://github.com/dawn-lc/dsh-model-request-retry/actions/workflows/ci.yml/badge.svg)](https://github.com/dawn-lc/dsh-model-request-retry/actions/workflows/ci.yml)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

DeepSeek Harness 会按 provider 或 retry policy 自动重试模型请求。自动重试也放弃之后，这个插件把决定权交回对话。

![模型请求失败行，带“重试”和“放弃”按钮](plugin/docs/preview.svg)

失败位置会出现一行提示，带 **重试** 和 **放弃**。重试会重新发起请求；放弃则让本轮正常结束。插件不会在官方重试之外再叠一套自动机制，只在自动策略停止后接管。

已在 DeepSeek Harness `0.4.0-rc.1` 上验证。设置卡片使用 DSH 共享的 `Input`、`Button`、`IconPlusOutlineRegular` 与 `IconTrashOutlineRegular` 原语，失败行使用共享的 `FailureNotice` 与 `Button` 原语，关键词重试的请求内容面板与已输出内容行使用共享的 `DisclosureRow` 与 `CodeBlock` 原语，因此 Client 需要 DSH `0.4.0-rc.1` 随附的 `@deepseek-ai/dsh-client-ui-primitives` baseline 模块。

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
- 模型尝试失败或被重试丢弃前如果已经输出推理、文本或工具调用参数，对话中会保留一行默认折叠的 **已输出内容**，便于回看模型当时写出的内容；该行从持久会话日志重建，之后重试成功也会保留。

## 行为

| 情况 | 重试做什么 |
|---|---|
| 失败的 step 仍然打开 | 重跑同一个 step，不新增用户消息。 |
| 本轮已经结束 | 从现有历史开新 turn，新增一条可见消息。 |
| 自动重试已调度 | 手动行隐藏，内置重试行显示进度。 |
| 内置策略放弃后仍是网络、服务端或请求参数错误 | 按 `autoRetryMax` 自动重试并退避；次数用尽后才出现手动行。 |
| 计费、鉴权、内容审核、上下文或配置错误 | 不自动重试，直接出现手动行。 |
| 成功响应的可见正文包含配置的关键词 | 丢弃该响应并立即重跑同一请求，最多 `keywordRetryMax` 次；用尽后接受该响应。 |
| 请求失败且错误正文（失败码或错误消息，消息里含 provider 返回的原始错误 JSON）包含配置的关键词 | 立即重跑同一请求，最多 `keywordRetryMax` 次；用尽后按普通失败继续（自动重试／手动行）。 |
| 失败码为 `AUTH` | 不显示 provider 原文，只保留 `AUTH` 码。 |

若失败请求的错误正文命中关键词，会先按关键词策略立即重试，用尽后才进入自动重试或手动决策行；其余终态失败仍然都会出现手动决策行。自动重试的范围更窄：传输/超时/流断开、HTTP 5xx/429/408，以及非内容审核的请求参数错误（例如 `INVALID_REQUEST`，包括 provider 返回的 `510`）。计费/配额、凭据/鉴权、内容审核、上下文溢出、配置/模型选择错误不会自动重试。这些排除项优先于状态码；例如内容审核类 `400` 不会被自动重试。

子代理会话也可以使用。按钮显示在子会话里，命令通过最近的普通父会话执行。子 Agent 已经不在运行时，轮次结束后的重试会失败并给出提示。

### 关键词触发的重试

如果配置了 `keywordRetryKeywords`（设置中每行一个关键词；保存的字符串也可用逗号、分号或换行分隔）且 `keywordRetryMax` 不为 0，以下两种情况都会触发立即重试（不会新增用户消息）：

- **成功响应**的可见正文包含任一关键词：该响应被丢弃并重新发送同一请求，不会执行该响应中的工具调用。匹配不区分大小写，只扫描 assistant 的可见正文（不含推理/思考、tool-call 参数和工具输出）。
- **失败请求**的错误正文包含任一关键词：错误正文指失败码和错误消息，而 provider 返回的原始错误 JSON 就在错误消息里（例如 `400 data: {"error":{"code":"data_inspection_failed",...}}`）。因此把 `data_inspection_failed` 这类错误码填进关键词列表，就能让内容审核等本来自动重试不会处理的失败也立即重跑。匹配同样不区分大小写；被用户中止的请求、下游策略已决定重试的请求以及 `always` 策略不参与。注意关键词只按文字匹配：输出审核错误 `PI_AI_ERROR`（`Output data may contain inappropriate content.`）不含 `data_inspection_failed`，若希望它也自动重试，请把 `PI_AI_ERROR` 或该提示语加入关键词列表；未命中关键词的失败仍会显示手动失败行和折叠的请求内容面板。

重试立即进行，每个 step 最多 `keywordRetryMax` 次，成功与失败命中共享同一条计数链；用尽后，成功响应被接受，失败的请求则按普通路径继续（自动重试或手动决策行）。Chat 会把它显示为内置重试行（policy key `model-request-retry:keyword`，失败码 `KEYWORD_MATCH`）。关键词列表留空或把 `keywordRetryMax` 设为 `0` 即关闭该功能。它与失败自动重试的次数相互独立。

每次关键词重试（无论命中的是成功响应还是失败请求）还会在对话里显示一行 **实际发送给模型的内容**：命中关键词、重试序号、消息数与工具数，以及那次请求的完整 JSON——包括 provider/model 等请求配置、`messages`、`tools`、`toolHistory` 和 `sessionId`。Host 在该次尝试开始流式输出时从会话边界（`requestHeader()`、`deriveMessages()`、`toolHistory()`）捕获请求，并让失败尝试的快照跨过流结束事件保留到 `request-finish`；随官方 `llm/retry` 事件持久化，因此刷新、重开或 fork 后仍可查看。内容不截断、不采样，请求再大也完整显示。该行默认折叠——标题仍显示命中关键词、重试序号、消息数与工具数；点击展开后显示完整 JSON，再次点击收起，并可用 `CodeBlock` 自带的复制按钮复制全文。

此外，插件接住的每个失败请求——包括没有命中任何关键词、只显示重试／放弃的手动失败行（例如输出审核 `PI_AI_ERROR`）——也会带一行默认折叠的 **实际发送给模型的内容（本次失败请求）**。该次失败尝试的请求由 Host 记在内存里，展开时 Client 通过已认证的本机路由 `GET /api/local/dsh-model-request-retry/request?sessionId=…&turn=…` 读取；只有 Host 仍持有该快照时才显示这一行，Host 重启或会话已释放后的旧失败行保持原样。展开后同样显示完整不截断的 JSON 并可复制。

任何未被提交为普通助手消息、且已经输出过内容的模型尝试，也会在对话里保留一行默认折叠的 **已输出内容**：错误结束时标题为 **已输出内容（请求失败前）**，其他未保留的情况为 **已输出内容（本次请求未保留）**。标题显示推理/文本字符数与工具调用数；展开后以 DSH 原生 `CodeBlock`（可复制）显示完整的推理、文本与工具调用参数，不截断、不采样。内容直接读取自 DSH 已为失败、重试或丢弃尝试写入的持久 `assistant/attempt` 流，Host 不复制内容、不新增会话事件，因此刷新、重开、fork 后仍在，并且之后手动或自动重试成功后也会继续保留。输出审核中断模型生成时，可以在这里回看模型当时已经写出的内容。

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
    keywordRetryMax: 1
    keywordRetryKeywords: ''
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

关键词触发的重试有独立配置：

| 配置 | 默认值 | 作用 |
|---|---|---|
| `keywordRetryMax` | `1` | 一次响应（成功正文或失败错误正文）命中关键词后最多被立即重试几次。`0` 表示关闭关键词重试。范围 `0`–`10`。 |
| `keywordRetryKeywords` | `''` | 成功响应的可见正文或失败请求的错误码／错误消息中出现这些关键词时触发重试。在设置中每行编辑一个关键词；保存的字符串用换行分隔，也接受英文逗号、分号、中文 `，；、` 或换行。不区分大小写；两侧空白会被去除；仅大小写不同的重复项会合并；最多保留 100 个关键词 / 4000 字符。留空即关闭。 |

这些值会在 Config 检查器中校验，并在激活时再次钳制。没人处理的失败会让本轮一直打开；如果运行无人值守会话且不希望这样，请设置一个有限超时。

同样的六个字段也出现在 **插件 → 模型请求重试 → 设置** 的卡片里。控件来自 DSH 共享的界面原语，在运行时从页面的 baseline 模块表解析：五个数字输入和每个关键词行使用 `Input`，关键词列表使用带 `IconPlusOutlineRegular` / `IconTrashOutlineRegular` 图标的 `Button`，会话内失败行使用 `FailureNotice` 与 `Button`；关键词重试的请求内容面板与已输出内容行使用 `DisclosureRow` 与 `CodeBlock`。卡片保持紧凑布局：**重试设置** 标题与说明、四行标签在左 / 右侧 118px 数字右对齐输入框，随后是以分隔线隔开的 **关键词触发的重试** 分组，包含标题与规则说明、带 0–10 帮助的 **关键词重试次数** 行，以及 **关键词列表** 编辑器。列表的字段头有 **添加关键词** 按钮，每个关键词是一整行的 `Input` 加共享的幽灵删除按钮，空列表显示空态，下方有 12/18 帮助文案；输入框用占位符给出关键词示例。仅用一小段作用域样式（`dsh-mrr-*` 布局与状态辅助，全部使用 DSH token）补齐原语未覆盖的部分：行布局、数字右对齐与等宽数字、分组分隔线、字段头与列表行，以及非法和禁用状态。排版遵循统一的用户插件设置页风格：标题与分组标题 16/600/24、导语与分组说明 13/20 使用 secondary 色、行标签 14/22 使用 primary 色、帮助与页脚文案 12/18 使用 tertiary 色（错误态保持 DSW error token）。

每个数字字段在失焦或按 `Enter` 时通过 DSH `configForms` 自动保存，按 `Esc` 放弃草稿；不合法或超出范围的数字输入（包括空草稿）会保留在输入框中并在字段下方提示，且不写入任何内容。关键词列表会把已保存的换行形式与旧的逗号／分号字符串都读成每行一个关键词；输入内容在列表失焦（焦点移到添加、其他行或删除按钮仍算在列表内）或按 `Enter` 前只是草稿，按 `Esc` 恢复为已保存的行，点击删除按钮则立即持久化剩余列表。保存时逐行去除空白、忽略空行、大小写不敏感去重、拆分粘贴的分隔符列表，并写成一个换行分隔的字符串，使编辑器始终与 Host 解析器一致。超过 100 个关键词或 4000 个字符时，列表会完整保留、每一行标记为非法、在列表下方提示具体限制，并且不写入。删除最后一个关键词或清空列表会保存空字符串（关闭关键词重试）。保存成功显示“已保存”；写入被拒绝或失败时，上一个有效值继续生效，草稿保留供修正，并提示“保存失败”。profile 不允许写入时，输入框和按钮都会被禁用，并显示只读说明。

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
- 已输出内容行依赖 DSH 0.4 为未提交尝试写入的持久 `assistant/attempt` 流；不写入该事件的旧路径无法显示。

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
