# 模型请求重试

`plugin/` 目录中 DSH bundle 的包参考。安装方式、截图和面向用户的说明见[项目 README](../README.zh.md)。

## 包信息

| 字段 | 值 |
|---|---|
| 名称 | `dsh-model-request-retry` |
| 版本 | `3.3.1` |
| DSH | `^0.4.0-rc.1` |
| 分发方式 | npm [`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry) |
| 许可 | 原创部分为 [MITNC-1.0](LICENSE)（source-available，非 OSI 认可的开源许可）；图标另含 ISC 与 MIT 部分 |

bundle 通过 `cordis.patch.yml` 插入一行 Host 配置，并通过 `dsh.client` 加载一个 Client 模块。

## 组成

Host 半部分（`index.js`）在 DSH 0.4 监听 `agent/request-finish`，在 DSH 0.3 保留 `agent/request-error`，都在内置重试策略之后运行。`error`/`aborted` 结束走下面的失败路径。成功的 `request-finish` 先运行下游 waterfall，下游没有要求重试时，插件检查响应正文是否包含配置的关键词，并可能重跑同一 step（见 **关键词重试**）。内置策略放弃后，插件对符合条件的网络/瞬时错误和请求参数错误再自动重试最多 `autoRetryMax` 次，并带退避；这些重试写入官方 `llm/retry` / `llm/retry-started` 事件，内置重试行因此会显示进度。次数用尽后，终态失败才保持打开，等用户决定。重试返回 `{ kind: 'retry' }`，Agent 循环在同一个打开的 turn 内重跑该 step；放弃则释放 turn。

自动重试不包含计费/配额、凭据/鉴权、内容审核、上下文溢出和配置/模型选择错误；这些直接进入手动行。`510` 或非内容审核的 `INVALID_REQUEST` 属于请求参数错误，会自动重试；内容审核类 `400` 不会。

### 关键词重试

当 `keywordRetryKeywords` 非空且 `keywordRetryMax` 至少为 1 时，请求返回的正文包含任一配置的关键词就会触发立即重试，最多 `keywordRetryMax` 次。计数按 turn/step 归属，与 `autoRetryMax` 相互独立。

- **成功响应**：可见文本包含关键词时，该次响应会被丢弃并重新发送同一请求。
- **失败请求**：错误正文包含关键词时同样立即重跑同一请求，即使这个失败按 `autoRetryMax` 不会自动重试（例如内容审核 `data_inspection_failed`）。错误正文指失败对象的 `code` 与 `message`：provider 返回的原始错误 JSON 就在 `message` 里（如 `400 data: {"error":{"code":"data_inspection_failed",...}}`）。匹配不区分大小写。用户中止的请求（`signal.aborted` / `ABORTED`）、下游已返回 `retry` 的请求以及 `always` 策略不参与关键词重试。关键词只做文字匹配：输出审核 `PI_AI_ERROR`（`Output data may contain inappropriate content.`）不含 `data_inspection_failed`，要让它自动重试需把 `PI_AI_ERROR` 或该提示语加入关键词列表；未命中关键词的失败仍显示手动失败行及其请求面板。
- 顺序：下游 waterfall 先运行；若下游没有要求重试，失败的请求先检查关键词（命中则立即重试），未命中才进入插件自动重试，再未命中或次数用尽则出现手动失败行。成功的关键词重试优先于接受响应。

- 响应正文指 assistant 的可见文本块，来自 `agent/assistant-stream` 的 `text-delta` 流（仅有 `block-end` 文本块时也会兜底收集）；推理/思考块、tool-call 参数和工具输出不在扫描范围内。匹配是大小写不敏感的整段子串匹配，因此跨行也能命中，中文无需词边界。
- 在设置中关键词每行编辑一个，保存为换行分隔的字符串；Host 配置字符串仍接受英文逗号、分号、中文 `，；、` 或换行。两侧空白会被去除，仅大小写不同的重复项会合并，最多保留 100 个关键词 / 4000 字符；设置编辑器同样校验该上限，并在保存前拆分粘贴的分隔符列表。
- 关键词触发的重试（无论来自成功响应还是失败请求）都以自己的 policyKey `model-request-retry:keyword` 写入官方 `llm/retry` / `llm/retry-started` 事件，`delayMs: 0`（立即重试），并使用中性失败码 `KEYWORD_MATCH`。因此 Chat 会显示内置重试行和 `retry/max` 进度。持久化原因不会回显响应正文，日志也不会打印响应正文、错误正文或关键词。
- **为排查问题显示实际发出的请求。** 安排关键词重试时（成功响应或失败请求皆然），该条 `llm/retry` 事件还会携带 `keyword`（命中的关键词，保留配置里的写法）和 `request`：DSH 为产生命中正文的那次尝试构建的规范请求。Host 在 `agent/assistant-stream` 的 `start` 帧到达时 —— 此时 `buildRequest()` 已记录请求头、追加 developer 消息并派生边界消息 —— 从会话读取 `session.requestHeader()`（`config`、`adapterDefaults`、`tools`）、`session.deriveMessages()`、`session.toolHistory()` 和 `session.id`。这正是传给 provider adapter 的对象 `{ ...config, messages, toolHistory, tools?, sessionId }`（不含中止信号）。快照持有会话自己的冻结值，只有关键词真正触发重试时才序列化；不截断、不采样，请求再大也完整保留。失败尝试在 `agent/assistant-stream` 的 `end` 帧（`outcome.eventType === 'assistant/attempt'`，该帧早于 `agent/request-finish` 到达）时把 start 帧捕获的快照转入 `failedSnapshots`，由失败处理器取用；每个读取方法独立容错，某个字段读不到时仅省略该字段并在 `request.unavailable` 中列出，全部读不到才不带 `request`。重试仍会进行。其他重试策略（`auto`）从不记录请求。
- Client 注册第二个 Conversation Definition（kind `model-request-retry-request`），只匹配带关键词 policyKey 且含 `request` 字段的 `llm/retry` 事件。每次这样的重试都会得到一行 **实际发送给模型的内容**：命中关键词、重试序号、消息数/工具数，以及用 DSH 原生 `DisclosureRow` 与 `CodeBlock`（带复制按钮）渲染的完整请求 JSON。该行默认折叠（标题仍显示命中关键词、重试序号、消息数/工具数），点击展开后显示完整 JSON，可再次收起；刷新、重开或 fork 后会从持久化的会话日志重建。由于快照保存在会话日志里，触发一次关键词重试会把请求的完整大小写入该会话；只有关键词真正触发重试时才会产生这份开销。
- **手动失败行也显示本次失败请求。** `handleFailure` 在 `shouldHold` 通过后把该次失败尝试的请求快照存入内存 `requestSnapshots`（键 `agentId:turn`，最多 64 条，同一 turn 的新失败覆盖，agent 销毁或插件卸载时清除；不写入会话日志）。Host 通过可选的 `connection` 服务注册只读本机路由 `GET /api/local/dsh-model-request-retry/request?sessionId=…&turn=…`（走 DSH 已认证的 owner-only fetch 通道，只按精确 `sessionId` 与十进制 `turn` 查询；`connection` 不存在时不注册）。Client 的失败行挂载后探测一次该路由：只有拿到快照才在失败卡片下方渲染默认折叠的 `DisclosureRow` **实际发送给模型的内容（本次失败请求）**（标题含消息数/工具数），展开后以 `CodeBlock` 显示完整不截断的 JSON 并可复制；拿不到快照（旧失败行、Host 重启、本轮已释放、路由缺失）则不渲染任何请求面板，失败行保持原样。失败卡片用 `flex-wrap:wrap`，请求面板 `flex:1 1 100%` 独占下一行；失败通知本身用 `flex:1 1 0`（零基准）而不是 `flex:1 1 auto`，所以即使有请求面板，重试与放弃仍留在第一行的同一右侧槽位，不会把放弃挤到下一行。因此未命中关键词的 `PI_AI_ERROR` 等失败也能在仍持有快照时查看实际请求，但该快照只在 Host 内存中，重启后不可用；关键词重试行的快照则是持久化的。
- **未保留尝试的已输出内容也会保留供排查。** 凡是未被提交为普通 `assistant/message` 的尝试——失败请求、之后被自动重试的失败尝试、被中止的尝试，以及被关键词重试丢弃的成功响应——DSH 都会结算为持久的 `assistant/attempt` 事件，其紧凑 `stream` 保存了完整输出。Client 注册第三个 Conversation Definition（kind `model-request-retry-output`），直接读取该持久流，为每个输出了推理、可见文本或工具调用参数的尝试渲染一行默认折叠的 `DisclosureRow`：标题按状态显示 **已输出内容（请求失败前）**（错误结束）或 **已输出内容（本次请求未保留）**，并带推理/文本字符数与工具调用数；展开后通过原生 `CodeBlock`（可复制）显示完整输出，不截断、不采样。已完成的块以权威的 `block-end` 内容为准且不重复累加 delta，未完成的块保留已收集的 delta，损坏记录被跳过而不影响其余内容。该行从会话日志重建，刷新、重开、fork 后仍在，并且**在之后手动或自动重试成功后依然保留**；由于内容本来就在 `assistant/attempt` 中，Host 不把它复制到其他事件，也不额外占用内存。任何产生过输出的未提交尝试都会显示该行，包括只由内置重试策略处理、未进入本插件关键词/手动路径的失败。
- 同一 step 的关键词重试链共用一个 `retryId`，成功命中与失败命中共享同一条链与次数预算。失败但未命中关键词的尝试会保留这条链（不重置序号），因此同一 step 之后若再次命中关键词会继续递增 `retry`，不会重复已记录的重试序号。
- `keywordRetryMax` 次关键词重试用尽后：成功响应会被接受（并清空该链）；失败请求则按普通失败路径继续（`autoRetryMax` / 手动行），链状态保留以避免后续命中时重复序号。成功且未命中关键词的响应会清空本 step 的关键词链。`keywordRetryKeywords` 为空或 `keywordRetryMax` 为 `0` 时完全关闭关键词重试。下游（例如内置策略）返回的 `retry` 决策优先，且不计入关键词重试次数。

`/retry-model` 命令负责把 Client 行接到 Host。没有打开的 step 时，它用 `Agent.followup()` 发一条简短用户消息，从现有历史开新 turn。子会话已经不在运行时返回明确错误。

Client 半部分（`client.js`）在 `conversation.chat.node` 下注册三个 Conversation Definition 及其渲染器：按 turn 键控的失败行（key `model-request-retry`，失败信息来自持久的 `assistant/attempt` 流和 `turn/end.reason.error`），关键词请求面板（key `model-request-retry-request`，读取关键词策略 `llm/retry` 事件上的 `request` 与 `keyword` 字段），以及未提交尝试的已输出内容行（key `model-request-retry-output`，直接读取 `assistant/attempt` 流）。不新增 Session 事件类型。八种语言的运行时字典也在这个文件里。

## 设置卡片

六个字段在 Host Config schema 中声明为 `.volatile()`，通过 DSH `configForms` 实时编辑。Client 用 `configForms.get('model-request-retry')` 取得表单，用 `configForms.whileServed()` 等待 namespace，再注册以 `dsh-model-request-retry` 为 key 的 `plugins.bundle.config` 卡片。卡片出现在 **Plugins** > **dsh-model-request-retry** > **设置** 页面。控件是经由 baseline 模块表解析到的 DSH 共享界面原语：`require('@deepseek-ai/dsh-client-ui-primitives/client')` 提供五个数字输入与每个关键词行使用的 `Input`、关键词列表使用的 `Button` 与 `IconPlusOutlineRegular` / `IconTrashOutlineRegular`，以及失败行使用的 `Button` 与 `FailureNotice`；关键词请求面板与已输出内容行使用 `DisclosureRow` 与 `CodeBlock`。原生 32px 高度、圆角、边框、背景和焦点边框都来自 DSH 自己的 `Input` 样式。卡片保持紧凑布局：**重试设置** 标题与说明、四行标签在左 / 右侧 118px 数字右对齐输入框，随后是分隔开的 **关键词触发的重试** 分组（标题与规则说明、带 0–10 帮助的 **关键词重试次数** 行、**关键词列表** 编辑器）。列表的字段头有 **添加关键词** 按钮，每个关键词是一整行的 `Input`（带示例占位符）加共享的幽灵删除按钮，空列表显示空态，下方有 12/18 帮助文案。一小段作用域样式（仅 `dsh-mrr-*` 类名、仅 DSW token）只负责布局和状态辅助：数字 `Input` 外层 wrapper 固定 118px、内部原生 input 数字右对齐并使用等宽数字；分组分隔线、字段头、列表行与关键词输入 wrapper；非法边框与禁用透明度；以及列表的空态和错误态。

排版遵循统一的用户插件设置页风格：容器 max-width 960px、上下 padding 4px；标题与分组标题 16/600/24；导语与分组说明 13/20 secondary；行标签 14/22 primary；两栏行上下 padding 10px、gap 24px（≤520px 时 gap 14px）；帮助、页脚与状态文案 12/18 tertiary，错误态使用 `--dsw-alias-state-error-primary`。

每个数字字段在失焦或按 `Enter` 时通过 `configForm.set` 自动保存，按 `Esc` 放弃草稿；数字字段只接受范围内的整数，不合法或超出范围的输入（包括空草稿）会就地提示且不写入任何内容。关键词列表会把已保存的换行形式，以及旧的逗号／分号／中文分隔符字符串都读成每行一个关键词。输入内容在列表失焦（焦点移到添加、其他行或删除按钮仍算在列表内）或按 `Enter` 前只是草稿；按 `Esc` 恢复为已保存的行，点击删除按钮则立即持久化剩余列表。保存时逐行去除空白、忽略空行、大小写不敏感去重、拆分粘贴的分隔符列表，并写成一个换行分隔的字符串，使编辑器始终与 Host 解析器一致；同时校验 100 个关键词 / 4000 个字符的上限，超限时在列表下方提示并把每一行标记为非法，而不是静默截断。删除最后一个关键词或清空列表会保存空字符串（关闭关键词重试）。写入成功显示**已保存**；写入被拒绝或失败时保留上一个有效值、保留草稿供修正并提示**保存失败**。profile 或操作只读时，输入框与按钮都会被禁用并显示只读说明。缺少 `configForms` 服务时卡片直接不显示。

## 配置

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

`timeoutMs: 0` 表示等待用户。正数 `5000` 到 `3600000` 会在该时长后释放 turn；失败行仍然保留，之后可以再次重试。`autoRetryMax` 范围 `0`–`10`（默认 `3`）。`autoRetryInitialDelayMs`（默认 `1000`）每次重试后翻倍，上限为 `autoRetryMaxDelayMs`（默认 `8000`）。

`keywordRetryMax` 范围 `0`–`10`（默认 `1`），限制一次成功响应因命中关键词最多被重试几次。`keywordRetryKeywords` 是字符串（默认空，即关闭该功能）：设置卡片中每行编辑一个关键词并保存为换行分隔的字符串；Host 配置字符串仍接受英文逗号、分号、中文 `，；、` 或换行；匹配不区分大小写；两侧空白会被去除，仅大小写不同的重复项会合并，最多保留 100 个关键词 / 4000 字符。能从 DSH 安装解析到 Schemastery 时使用原生 Config schema，否则使用 Standard Schema 回退，保证激活校验仍然可用。

## 兼容性

- DSH `0.4.0-rc.1` 或更高的 `0.4.x` 版本。
- 可以作为 npm 包 `dsh-model-request-retry` 安装，也可以从本仓库的本地检出安装。
- 使用运行中 DSH 自带的 Node.js。
- Client 依赖：`dsh-api-remotes`、`dsh-api-session-controller`、`dsh-client-locale`、`dsh-client-ui-chat`、`dsh-client-ui-conversation`、`dsh-client-ui-plugin-manager`、`dsh-client-ui-settings`、`dsh-client-ui-slots`。
- 共享 UI：`@deepseek-ai/dsh-client-ui-primitives` 是隐式 baseline external，通过 loader 的 `require` 解析（不是运行时依赖，也不打包副本）。这里使用的原语（`Input`、`Button`、`FailureNotice`、`DisclosureRow`、`CodeBlock`、`IconPlusOutlineRegular`、`IconTrashOutlineRegular`）需要 DSH `0.4.0-rc.1` 或更高的 0.4 版本。
- 不替换内置的 `model-retry` 和 `turn-error` 渲染器。

## 文件

| 路径 | 作用 |
|---|---|
| `index.js` | Host：有限自动重试、关键词触发重试（含实际请求快照）、失败等待、`/retry-model`、Config 导出 |
| `src/protocol.js` | 纯函数：超时、自动重试分类、关键词解析与匹配、命令解析、是否挂起、稳定文案 |
| `src/config.js` | Config schema 与 Standard Schema 回退 |
| `client.js` | Conversation Definition（失败行、关键词请求面板与未提交尝试输出行）、行渲染（失败行探测本机请求快照路由）、设置卡片、locale 字典 |
| `cordis.patch.yml` | 插入 Host 行和默认配置 |
| `locale/*.json` | Plugin Manager 标题、描述、详情页路径 |
| `icon.svg` | 圆角蓝渐变底衬，白色 Lucide 重试箭头与青色 Tabler 闪电 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md`、`docs/preview.svg` | 详情页和唯一插图 |
| `docs/COMPARISON.md` | 同类重试插件对比 |
| `docs/THIRD-PARTY-NOTICES.md` | 图标的 ISC 与 MIT 声明 |
| `LICENSE` | MITNC-1.0 许可文本 |

## 测试

在仓库根目录运行：

```sh
npm test
npm run check
```

测试覆盖 protocol 辅助函数（含关键词列表解析与匹配）、自动重试分类与生命周期、关键词触发重试（流式正文累积、大小写不敏感匹配、重试上限链、官方重试事件、跳过推理文本、清理，以及实际请求快照——包括超大请求与读不到会话状态的情况）、Host 等待生命周期、Client Definition 与渲染（含请求面板默认折叠、展开后完整不截断 JSON、再次收起与多语言；以及未提交尝试输出行从持久流的提取、block-end 与 delta 处理、损坏记录、30 万字符输出和默认折叠/展开）、关键词设置编辑器（旧分隔符解析与去重、空态、添加与立即删除持久化、失焦/Enter/Esc、列表内焦点移动、粘贴列表拆分、数量/长度上限提示、写入被拒绝、只读、加载与不可用状态）、locale/清单契约，以及样式契约：证明客户端 require 共享原语、不渲染自绘原生控件或内联样式，且只携带一段作用域 `dsh-mrr-*` 布局样式（43 条规则）——类名与布局/状态属性均在白名单内、只使用 DSW token、无硬编码颜色、无控件皮肤、无伪类/伪元素选择器。没有测试依赖。

## 限制

完整列表见[项目 README](../README.zh.md#限制)。最需要注意的三点：

- Agent turn 之外的模型调用不会到达这个插件。
- turn 结束后的重试会新增一条可见用户消息。
- 内容审核拒绝在输入不变时可能再次失败。

## 许可

本插件原创内容（包括圆角渐变底衬与图标组合）采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](LICENSE)。该许可属于 source-available 自定义许可，不是 OSI 认可的开源许可证。主字形改编自 Lucide `rotate-cw`（ISC）与 Tabler Icons Filled `bolt`（MIT），这些部分不按 MITNC-1.0 再许可。声明与许可全文见 [THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md)。
