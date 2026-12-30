# 模型请求重试

`plugin/` 目录中 DSH bundle 的包参考。安装方式、截图和面向用户的说明见[项目 README](../README.zh.md)。

## 包信息

| 字段 | 值 |
|---|---|
| 名称 | `dsh-model-request-retry` |
| 版本 | `3.0.1` |
| DSH | `^0.4.0-rc.1` |
| 分发方式 | npm [`dsh-model-request-retry`](https://www.npmjs.com/package/dsh-model-request-retry) |
| 许可 | 原创部分为 [MITNC-1.0](LICENSE)（source-available，非 OSI 认可的开源许可）；图标另含 ISC 与 MIT 部分 |

bundle 通过 `cordis.patch.yml` 插入一行 Host 配置，并通过 `dsh.client` 加载一个 Client 模块。

## 组成

Host 半部分（`index.js`）在 DSH 0.4 监听 `agent/request-finish`，在 DSH 0.3 保留 `agent/request-error`，都在内置重试策略之后运行。成功的 `request-finish` 直接透传，只有 `error`/`aborted` 结束才可能被处理。内置策略放弃后，插件对符合条件的网络/瞬时错误和请求参数错误再自动重试最多 `autoRetryMax` 次，并带退避；这些重试写入官方 `llm/retry` / `llm/retry-started` 事件，内置重试行因此会显示进度。次数用尽后，终态失败才保持打开，等用户决定。重试返回 `{ kind: 'retry' }`，Agent 循环在同一个打开的 turn 内重跑该 step；放弃则释放 turn。

自动重试不包含计费/配额、凭据/鉴权、内容审核、上下文溢出和配置/模型选择错误；这些直接进入手动行。`510` 或非内容审核的 `INVALID_REQUEST` 属于请求参数错误，会自动重试；内容审核类 `400` 不会。

`/retry-model` 命令负责把 Client 行接到 Host。没有打开的 step 时，它用 `Agent.followup()` 发一条简短用户消息，从现有历史开新 turn。子会话已经不在运行时返回明确错误。

Client 半部分（`client.js`）注册一个按 turn 键控的 Conversation Definition，并在 `conversation.chat.node` 下以 `model-request-retry` 为 key 注册渲染器。失败信息来自持久的 `assistant/attempt` 流和 `turn/end.reason.error`，不新增 Session 事件类型。八种语言的运行时字典也在这个文件里。

## 设置卡片

四个字段在 Host Config schema 中声明为 `.volatile()`，通过 DSH `configForms` 实时编辑。Client 用 `configForms.get('model-request-retry')` 取得表单，用 `configForms.whileServed()` 等待 namespace，再注册以 `dsh-model-request-retry` 为 key 的 `plugins.bundle.config` 卡片。卡片出现在 **Plugins** > **dsh-model-request-retry** > **设置** 页面。控件是经由 baseline 模块表解析到的 DSH 共享界面原语——`require('@deepseek-ai/dsh-client-ui-primitives/client')` 提供四个数字输入使用的 `Input`（以及失败行使用的 `FailureNotice` 与 `Button`）——因此原生 32px 高度、圆角、边框、背景和焦点边框都来自 DSH 自己的 `Input` 样式。卡片恢复改造前的紧凑布局：**重试设置** 标题与说明、四行标签在左 / 右侧 118px 数字右对齐输入框，以及底部自动保存提示。一小段作用域样式（仅 `dsh-mrr-*` 类名、仅 DSW token）只负责布局和状态辅助：`Input` 外层 wrapper 固定为 118px，内部原生 input 数字右对齐并使用等宽数字，非法态将 wrapper 边框映射为 `--dsw-alias-state-error-primary`，禁用态映射为 0.5 透明度。排版遵循统一的用户插件设置页风格：容器 max-width 960px、上下 padding 4px；标题 16/600/24；导语 13/20 secondary；行标签 14/22 primary；两栏行 gap 24px、上下 padding 10px（≤520px 时 gap 14px）；页脚与状态文案 12/18 tertiary，错误态使用 `--dsw-alias-state-error-primary`。每个字段在失焦或按 `Enter` 时通过 `configForm.set` 自动保存，按 `Esc` 放弃草稿；不合法或超出范围的输入（包括空草稿）会就地提示且不写入任何内容；写入成功显示**已保存**，写入被拒绝或失败时保留上一个有效值、保留草稿供修正并提示**保存失败**。缺少 `configForms` 服务时卡片直接不显示。

## 配置

```yaml
- id: model-request-retry
  name: 'dsh-model-request-retry'
  config:
    timeoutMs: 0
    autoRetryMax: 3
    autoRetryInitialDelayMs: 1000
    autoRetryMaxDelayMs: 8000
```

`timeoutMs: 0` 表示等待用户。正数 `5000` 到 `3600000` 会在该时长后释放 turn；失败行仍然保留，之后可以再次重试。`autoRetryMax` 范围 `0`–`10`（默认 `3`）。`autoRetryInitialDelayMs`（默认 `1000`）每次重试后翻倍，上限为 `autoRetryMaxDelayMs`（默认 `8000`）。能从 DSH 安装解析到 Schemastery 时使用原生 Config schema，否则使用 Standard Schema 回退，保证激活校验仍然可用。

## 兼容性

- DSH `0.4.0-rc.1` 或更高的 `0.4.x` 版本。
- 可以作为 npm 包 `dsh-model-request-retry` 安装，也可以从本仓库的本地检出安装。
- 使用运行中 DSH 自带的 Node.js。
- Client 依赖：`dsh-api-remotes`、`dsh-api-session-controller`、`dsh-client-locale`、`dsh-client-ui-chat`、`dsh-client-ui-conversation`、`dsh-client-ui-plugin-manager`、`dsh-client-ui-settings`、`dsh-client-ui-slots`。
- 共享 UI：`@deepseek-ai/dsh-client-ui-primitives` 是隐式 baseline external，通过 loader 的 `require` 解析（不是运行时依赖，也不打包副本）。这里使用的原语（`Input`、`FailureNotice`、`Button`）需要 DSH `0.4.0-rc.1` 或更高的 0.4 版本。
- 不替换内置的 `model-retry` 和 `turn-error` 渲染器。

## 文件

| 路径 | 作用 |
|---|---|
| `index.js` | Host：有限自动重试、失败等待、`/retry-model`、Config 导出 |
| `src/protocol.js` | 纯函数：超时、自动重试分类、命令解析、是否挂起、稳定文案 |
| `src/config.js` | Config schema 与 Standard Schema 回退 |
| `client.js` | Conversation Definition、行渲染、设置卡片、locale 字典 |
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

测试覆盖 protocol 辅助函数、自动重试分类与生命周期、Host 等待生命周期、Client Definition 与渲染、设置卡片的原生 `Input` 组件树与自动保存行为（失焦与 Enter、Esc、范围校验、写入被拒绝、只读、加载与不可用状态）、locale/清单契约，以及样式契约：证明客户端 require 共享原语、不渲染自绘原生控件或内联样式，且只携带一段作用域 `dsh-mrr-*` 布局样式——类名与布局/状态属性均在白名单内、只使用 DSW token、无硬编码颜色、无控件皮肤、无伪类/伪元素选择器。没有测试依赖。

## 限制

完整列表见[项目 README](../README.zh.md#限制)。最需要注意的三点：

- Agent turn 之外的模型调用不会到达这个插件。
- turn 结束后的重试会新增一条可见用户消息。
- 内容审核拒绝在输入不变时可能再次失败。

## 许可

本插件原创内容（包括圆角渐变底衬与图标组合）采用 [MIT + NO CLAUDE 许可证（MITNC-1.0）](LICENSE)。该许可属于 source-available 自定义许可，不是 OSI 认可的开源许可证。主字形改编自 Lucide `rotate-cw`（ISC）与 Tabler Icons Filled `bolt`（MIT），这些部分不按 MITNC-1.0 再许可。声明与许可全文见 [THIRD-PARTY-NOTICES.md](docs/THIRD-PARTY-NOTICES.md)。
