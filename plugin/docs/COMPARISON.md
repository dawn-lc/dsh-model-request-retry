# 深层比较：DSH 模型请求失败处理插件（同类实现原理与评价）

> 检索日期：2026-12-14；运行环境复核：2026-12-15。对比样本读取自 DeepSeek Harness Desktop `0.3.0-rc.2`（profile `desktop`）；样本的扩展点描述保留当时版本。本插件当前已在 `0.4.0-alpha.1` 上运行验证；0.4 起改监听 `agent/request-finish`，旧 `agent/request-error` 仅作为 0.3 兼容路径保留。
> 本文比较对象是「模型请求失败后的恢复」这一场景下的官方执行器与第三方插件，
> 以及少数相邻场景（消息级回退重发、客户端自动续发）的实现。
> 第三方信息以当日 GitHub/npm 公开元数据与 README 为准；标注了逐行核对代码的样本除外。

## 检索方法

1. **官方实现**：直接读取当前安装（`app.asar` 内 `@deepseek-ai/dsh@0.3.0-rc.2`）的
   `dsh-llm-retry` README、源码（`src/index.ts` 等）、`agent/request-error` 事件契约、
   以及 `dsh-client-ui-chat` 内置 `model-retry`/`turn-error` Chat 节点源码。
2. **第三方插件**：GitHub 仓库搜索（`deepseek harness retry`、`dsh plugin retry`）、
   npm registry 搜索（`deepseek harness retry`），再逐个抓取 README（raw）与关键源文件。
3. **筛选标准**：扩展点落在 `agent/request-error` 或会话历史操作上，且明确声明支持
   某个 DSH 版本区间的公开插件。

## 一、失败恢复的扩展点全景

DSH 的模型请求失败有且只有一个恢复边界：

```
请求失败（终态 finish chunk）
  → assistant/attempt 落盘（含完整失败流）
  → agent/request-error waterfall（此时 step 仍然打开）
       监听器按注册顺序（外层优先）依次决策：
       返回 { kind: 'retry' } 且不调用 next() → 循环在同一 step 内重跑请求
       调用 next() → 把失败交给下一个监听器
       所有监听器都不接管 → 失败终态，turn 以 error 结束
```

所有自动重试插件（官方与第三方）都挂在这个 waterfall 上，差别只在四个维度：

| 维度 | 取值 |
|---|---|
| 挂载顺序 | prepend（抢在官方之前）vs 普通（官方之后，只接官方让出的） |
| 预算 | 有限次数 vs 无限 vs 定向（只管特定 code） |
| 持久化 | 写 `llm/retry` 事件 vs 只写日志不写事件 |
| 交互 | 全自动 vs 等用户手动决定（本插件） |

## 二、样本清单

### 1. 官方 `@deepseek-ai/dsh-llm-retry`（已逐行核对安装版源码与 README）

- **扩展点**：`agent/request-error` waterfall，由 `dsh-base` 挂载（最早注册 → 最外层）。
- **策略**：策略本身在 provider 适配器配置里（`retryPolicy`），执行器读 payload 里的
  resolved policy。`normal` 模式：有界次数（默认 5）、code 白名单
  （`EMPTY_RESPONSE/RATE_LIMIT/SERVER/TIMEOUT/TRANSPORT`，另有 `INVALID_TOOL_ARGUMENTS`）、
  500ms→10s 指数退避 + 10% 抖动、尊重 provider `Retry-After`；`always` 模式：先问下游、
  之后无限重试直到成功/取消/插件卸载。
- **持久化**：每次调度先写 `llm/retry`（携带 retryId、provider、policyKey、retry 序号、
  maxRetries、delayMs、failure），等待后写 `llm/retry-started`。
  「先持久后等待」是它的核心设计：崩溃后日志里留有可见的调度记录。
- **UI**：`dsh-client-ui-chat` 的 `model-retry` 节点按 retryId 关联整条链，渲染倒计时、
  次数、失败 code；`retryState: cancelled` 由「step/turn 关闭但最后一次调度未启动」推导。
- **不变量**：同一链内 retryId 恒定、retry 序号从 1 连续递增且不超过 maxRetries ——
  会话加载器会校验这条流，违反会让会话打不开（见 zxmqq1234 的事故）。
- **模型可见性**：完全不可见；重试重建同一请求，不进入派生消息。

### 2. `aqiu817/dsh-plugin-auto-retry`（lib/index.js 已逐行核对；README 核对面板与测试描述）

- **定位**：官方放弃后的「追加预算」。挂在官方之后（普通注册），只在 `next()` 返回
  undefined（所有下游都放弃）时接管 —— 物理上不可能与官方双重试。
- **预算与退避**：`extraRetries`（默认 3，0–10）是官方预算之外的额度；退避接续官方曲线
  —— 从官方投影（`ctx.sessionProjections.stateOf(session, 'llmRetry')`）读官方已试次数，
  以官方 policy 参数继续推指数，而不是从 1 秒重来。provider `Retry-After` 超上限时
  钳制后仍然重试（与官方「直接放弃」的有意分歧）。
- **持久化**：完全复用官方事件词汇 `llm/retry` / `llm/retry-started`，用自己的 policyKey
  命名空间（`'["auto-retry",…]'`）与官方计数隔离；追加失败即放弃重试（fail closed）。
- **配置**：六个 `.volatile()` 字段 + 组合包级 `plugins.bundle.config` slot 配置页；
  宿主 `readSettings()` 对每个字段类型检查 + 钳制，空白名单回落默认（防手滑关闸）。
- **UI**：原生已渲染官方事件（无需重写）；按其 README 自述，另在 `conversation.chat.turnTail` 加默认折叠
  面板，展示官方投影丢弃的完整报错（AUTH/QUOTA 原文还原、HTTP status、requestId、等待时长）。
- **硬拒绝**：AUTH/MISSING_CREDENTIAL/INVALID_CREDENTIAL/NO_ADAPTER/INVALID_MODEL/
  INVALID_CONFIG/CONTEXT_WINDOW_EXCEEDED/IMAGE_OFFLOAD_REQUIRED/ABORTED 永不重试，
  优先于可配置白名单。
- **兼容**：README 面向 `0.2.x`（peer 按安装版）；README 自述五层测试（policy 纯函数、waterfall 契约、
  client、加载契约、真实 SlotCore 注册）。

### 3. `JnmLee/dsh-plugin-infinite-retry`（已逐行核对 index.js 与 package.json）

- **挂载**：`ctx.on('agent/request-error', …, { prepend: true })` —— 抢在官方之前，
  自己决定时直接返回 `{ kind: 'retry' }` 不调 `next()`；关闭开关时 `return next()` 放行官方。
- **策略**：无限重试，指数退避（1s 起、封顶 60s、抖动 0.2、尊重 Retry-After 但钳到 60s）；
  per-agent 计数器在 `agent/status` idle 时清零。
- **持久化**：**不写任何会话事件** —— 转录里看不到它在重试（它自己的 README 承认这点）。
- **开关**：设置存 `$DSH_HOME/infinite-retry/settings.json`（原子写 + 串行队列），浏览器半部
  通过自建 `/infinite-retry/rpc` HTTP 端点读写（自带 `connection.requestRejection` 鉴权）。
- **风险**（README 自述）：认证失败、无效请求等永久错误也会无限重试 —— 无预算闸门。
- **兼容**：`0.2.x`（peer/engines 未在 manifest 里核对到 0.3 声明）。

### 4. `zxmqq1234/dsh-auto-retry`（README 核对，未逐行读代码）

- **定位**：三层防线：①请求级补充重试（8 种失败码逐项勾选、次数 0–20、指数/固定间隔）；
  ②回合级自动继续（失败轮次延迟 N 秒自动发"继续"消息，带熔断）；③无响应看门狗
  （零活动超时主动取消当前请求再交②接管）。
- **可观测性**：底部实时倒计时横幅 + 右上角弹窗 + 本地统计看板
  （`~/.dsh/auto-retry-stats.json`，按 code/provider/日期分布），并"代为显示"官方隐藏的重试。
- **事故记录**（README v0.3.1 自述）：v0.3.0 写 `llm/retry` 事件时把"预算计数"误用为
  "链内序号"，违反会话加载器不变量 —— 运行时正常但**重启后整个会话 `SessionFormatError`
  打不开**。修复方式是改写事件字段 + 新增链容量闸门。这是所有"写 `llm/retry`"插件必须
  面对的风险样本。
- **兼容**：核对到 `0.2.1-alpha.3`（peer 声明列出各 alpha）。

### 5. `dsh-labs/dsh-omp-retry`（README 核对）

- **定位**：两种官方不管的失败 —— HTTP 429（官方 5 次 500ms–10s 耗尽但 TPM/RPM 窗口
  还没过去）与 thinking-block 签名绑定拒绝（按 provider 文本匹配而非 code，防网关重映射）。
- **挂载**：prepend 抢在官方前，只接管这两种失败，其余放行。
- **策略**：429 —— 10 次、`max(30s, Retry-After)`、超过 5 分钟终止；绑定拒绝 —— 5 次、
  500ms→8s、25% 抖动；独立预算（不等 provider policy）。
- **持久化**：写官方 `llm/retry` / `llm/retry-started` 事件，复用内置 UI。
- **兼容**：`"engines": { "dsh": ">=0.2.1-rc.5 <0.3.0-0" }` —— 明确**不支持 0.3**。
- **诚实度**：README 逐条列出依赖的三个内部契约（payload 形状、`llmRetry` 投影键、
  事件词汇），并承诺"契约变化则 fail closed"。这是第三方插件依赖内部 API 的良好示范。

### 6. `TyroneXie/dsh-retry`（npm `dsh-retry`，README/npm 元数据核对）

- **定位**：消息级重试 —— 每条用户消息旁 ⟳「从此重试」/ ✏「编辑重发」，回退到该消息
  （图片一并还原）后原样或修改后重发。
- **实现**：基于 `SiriLee/dsh-rewind`（MIT）的回退引擎：往会话日志追加规范标记"遮蔽"
  目标消息之后的内容（append-only、可审计），请求按遮蔽后的历史重建；文件还原由局部
  检查点驱动（`<dsh home>/rewind-snapshots/`，每会话保留 100 个检查点）。
- **附加**：卡住检测（60s 无输出自动回退重发，次数可配）。
- **兼容**：`"engines": { "dsh": ">=0.2.2-rc.1 <0.3.0-0" }` —— 明确**不支持 0.3**。

### 7. `susices/dsh-plugin-message-retry`（README 核对）

- **定位**：用户消息级重试按钮（悬浮出现在消息操作行）。
- **实现**：点击后会话**回退到该消息之前的最后一个已结束轮次**再重发；与 6 不同的是
  **不改原会话** —— 重试发生在 fork 出的新会话里（第一条消息则新建空白会话）。
  Shift+点击退化为追加发送。按钮用颜色反馈进行中/成功/失败状态。
- **测试**：自带最小 DOM 与假 ctx 的 smoke/behaviour 两个自包含测试，无需安装依赖。
- **兼容**：README 未声明 engines（代码面向当时的 0.2.x UI）。

### 8. `Frog755/dsh-client-auto-retry`（README 核对）

- **定位**：纯客户端插件 —— 轮次中断/出错/超长时**自动发送"继续"消息**。
- **实现**：无 Host 半部，不碰 `agent/request-error`；在轮次结束后由客户端模拟用户输入。
  带设置卡片。
- **局限**：不是请求级重试（上下文已关闭后才触发，恢复的是"新轮次继续"而不是"同 step
  重跑"）；与官方重试无冲突，但也得不到官方的退避与预算管理。

### 9. `HowBoring/dsh-retry`（npm/GitHub 元数据核对；README raw 已 404）

- **定位**：失败或用户停止的轮次的手动 `/retry`（任务续发）体验。
- **元数据**：peer 钉在 `0.2.1-rc.5` 一族（dsh-agent/commands/llm/session），README 不可读，
  以 package.json 与 npm 描述为准；不做深入评价，列为"同类手动续发方向"样本。

### 其他入选但未展开的样本

- `Oliver13211/dsh-plugin-niupi-retry`：固定/递增/无间隔无限重试，侧栏设置（间隔、provider
  排除、临时开关）。
- `xalor888/dsh-unlimited-retry`：无限模型请求重试。
- `omdsh-dev/dsh-llm-fallbacks`：基于角色的 LLM 重试+fallback 路由策略。
- `zmy15/dsh-plugin-retry-backoff`：429/限流的自定义指数退避，网页与桌面共用设置。
- `cyanseek/dsh-autofix`：工具错误（非模型请求）的自动恢复，属相邻场景。

## 三、逐维度对比

| 插件 | 扩展点 | 边界 | 会话事件 | 用户控制 | 子代理 | 兼容声明 | 凭据安全 | 测试 |
|---|---|---|---|---|---|---|---|---|
| 官方 `dsh-llm-retry` | waterfall（最外层） | 同 step，自动 | `llm/retry(-started)` | 全自动，无 UI 决策 | 覆盖（scoped dispatch） | 随发行版 | 失败入日志不展示原文（AUTH 替换） | 随 DSH |
| `aqiu817/auto-retry` | waterfall（官方后） | 同 step，自动 | 官方事件 + 自 policyKey | 全自动 + 详情面板 | 覆盖 | 0.2.x | 硬拒绝含 AUTH；面板保真展示宿主记录部分 | 5 层含真实 SlotCore |
| `JnmLee/infinite-retry` | waterfall（prepend） | 同 step，无限 | **不写** | 全自动（全局开关） | 覆盖（root 注册） | 0.2.x | 无预算闸门，AUTH 也会重试 | 导出 `__test` |
| `zxmqq1234/auto-retry` | waterfall + 客户端 | 同 step + 新轮次继续 | 写（曾损坏会话） | 全自动 + 横幅/看板 | 主/子分治 | ≤0.2.1-alpha.3 | 可配置，含 AUTH 白名单开关 | 未核对 |
| `dsh-labs/omp-retry` | waterfall（prepend） | 同 step，定向 | 官方事件 | 全自动（两策略开关） | 覆盖 | **<0.3.0** | AUTH/QUOTA 永不重试 | node:test 对 dist |
| `TyroneXie/dsh-retry` | 会话遮蔽 + 检查点 | **回退重发**（新位置） | 追加遮蔽标记 | 手动按钮 + 可选自动 | 按会话 | **<0.3.0** | 不涉及凭据 | vitest |
| `susices/message-retry` | fork 新会话 | **fork 重发** | 不改原会话 | 手动按钮 | 不涉及 | 未声明 | 不涉及 | 自包含 smoke/behaviour |
| `Frog755/client-auto-retry` | 纯客户端 | 新轮次（发"继续"） | 用户消息 | 全自动 + 设置 | 不覆盖 | 0.2.x | 不涉及 | 未核对 |
| `HowBoring/dsh-retry` | 命令/续发 | 新轮次续发 | 未核对 | 手动 | 未核对 | 钉 0.2.1-rc.5 | 未核对 | 未核对 |
| **本插件** | `agent/request-finish`（0.4）/ `agent/request-error`（0.3），官方后 + turn/end 回退 | **有限自动 + 同 step 手动 + turn 结束后持久手动** | 官方 `llm/retry`（插件自己的自动重试也写官方形状） | **网络/参数错误有限自动；其余手动；默认不超时** | 子代理祖先桥 | **`^0.3.0-rc.4 \|\| ^0.4.0-alpha.1`**（0.4.0-alpha.1 已验证） | AUTH 不入 UI/日志 | protocol/host/client/contract |

## 四、实现原理评述

### 4.1 挂载顺序是第三方插件的第一设计决策

官方执行器由 `dsh-base` 挂载、注册最早，永远处于 waterfall 最外层；且官方**决定重试时
不调用 `next()`**，所以下游插件物理上收不到官方已接管的失败。这带来两个流派：

- **下游流派**（aqiu817、本插件）：注册在官方之后，只处理 `next()` 返回 undefined 的失败。
  零冲突保证来自 waterfall 语义本身，代码上不需要任何协调。本插件更进一步 ——
  下游返回 retry 时原样透传，只在"所有策略放弃"后才介入。
- **prepend 流派**（JnmLee、omp-retry）：抢在官方之前完全接管（或按 code 定向接管）。
  灵活但责任更重：必须自己处理官方原本会处理的所有情况，`next()` 放行路径要写对。

对 0.3.0-rc.2 的适配工作里我们保持下游流派：官方行为未来变化时（例如白名单调整），
本插件的"只接终态"语义不变。

### 4.2 持久化是一把双刃剑

写 `llm/retry` 事件的插件得到：内置倒计时 UI、崩溃后可追溯、重启后投影可重建。
代价是：必须满足会话加载器对重试事件流的不变量（retryId 链内恒定、序号从 1 连续且
不超过 maxRetries）。zxmqq1234 的事故证明违反它的代价是**整个会话打不开**，而坏数据
在暴露前持续积累。

本插件选择不写任何事件：失败信号直接来自已存在的 `assistant/attempt`（官方本来就落盘），
用户决定保存在进程内的 waiter 里。对于绕过 waterfall 或在 attempt 开始前失败的 turn，
Client 从 `turn/end.reason.error` 恢复同一行；重试通过 `Agent.followup()` 从现有历史开新
turn，而不是重跑旧 step。这换来：

- 零不变量风险（不触碰会话格式）；
- 历史重建安全（回放时只读 attempt，不重放"等待用户"的状态）；
- 与官方自动重试零耦合。

代价是：同 step 的挂起状态不跨 DSH 重启（Client 用 `error.expired` 文案如实说明）；
不过 turn 结束后的失败行能从持久 `turn/end` 重建，重试入口不会因为重启/超时而丢失。
用户"曾选择放弃"仍没有持久标记，重载后失败行会重新出现。对"手动决策"这个场景，
这个取舍是合理的：等待本身不是可恢复状态，但失败事实是。

### 4.3 自动与手动是两个正交的需求

| 场景 | 更合适的方案 |
|---|---|
| 无人值守长任务（夜间挂机、批量任务） | 自动补充重试（aqiu817 模式） |
| 交互式工作、在意成本、想审查失败 | 手动决策（本插件） |
| 永久性错误（凭据、配置） | 都不该自动重试（aqiu817 硬拒绝集 / 本插件靠用户判断） |
| 想回退上下文重试 | 消息级回退（TyroneXie / susices），完全不同的边界 |

无限重试插件（JnmLee）的 README 自己警告了永久错误循环的风险；aqiu817 的硬拒绝集合
（AUTH、CONTEXT_WINDOW_EXCEEDED、ABORTED 等永不重试，且优先于用户白名单）是同类中
最完善的安全设计，值得借鉴。

### 4.4 凭据安全的生态现状

官方 `displayFailure()` 对 `AUTH` code 清空 message（防凭据回显进 UI 状态）。
本插件在 0.3 适配中对齐了这一行为，并且比官方多走一步：Host 日志也不写 failure message。
生态里大部分自动重试插件把 failure 原文写进 `llm/retry` 事件（该事件是持久的、会被
UI 读取）——aqiu817 的 README 自述其面板会特意"还原官方丢弃的 AUTH 原文"，这在**调试便利**与
**凭据暴露面**之间是个真实的取舍，值得使用者知情：它的面板数据来自宿主记录的部分，
原始响应完整性本就无法保证（适配器可能已截断）。

### 4.5 兼容性声明生态

2026-12 时点：官方执行器随 0.3.0-rc.2 发行；第三方样本中 aqiu817/JnmLee/zxmqq1234/Frog755
面向 0.2.x，omp-retry 与 TyroneXie 明确钉 `<0.3.0-0`。0.3 的 Chat 节点 hooks
（`usePresentation` 等）、React 19、会话数据服务迁移对第三方客户端半部有实际影响。
本插件显式声明 `engines.dsh: ^0.3.0-rc.4 || ^0.4.0-alpha.1`（已在 0.4.0-alpha.1 验证），
把兼容范围写成硬约束（官方文档明确：写了 engines 就以它为准，DSH 直接拒绝不满足的版本，
而不是运行时炸掉）。0.4 的 `agent/request-finish` 对成功尝试也会派发，插件只对
`error`/`aborted` 结束挂起，其他结束原因原样调用 `next()`。

## 五、对本项目的评价

### 优势

1. **唯一性**：样本中唯一同时具备"手动决策 + 同 step 重试 + turn 结束后持久重试 +
   不新增会话事件 + 子代理 UI 桥 + 0.3 硬兼容声明"的插件。
2. **零冲突**：下游注册 + `next()` 语义保证不重复官方重试；透传下游 retry 决策。
3. **零格式风险**：不写 `llm/retry`，不触碰会话格式不变量（对比 zxmqq1234 事故）。
4. **凭据安全**：AUTH 双侧脱敏（UI + Host 日志），与官方投影行为对齐且更进一步。
5. **可预期成本**：每次重试都是用户按的按钮；没有无限循环、没有预算耗尽焦虑。

### 劣势

1. **需要人在场**：默认 `timeoutMs: 0` 会一直等待用户决定；如果显式配置了超时且
   用户不在，轮次会释放，但失败行仍保留、可开新 turn 重试。无人值守的"自动恢复"
   仍需要自动补充重试插件。
2. **同 step 状态与放弃决定不持久化**：DSH 重启后同 step 挂起消失；turn 结束后的
   失败行会从日志重建，但"用户曾选择放弃"没有持久标记。
3. **没有失败详情面板**：自动插件（aqiu817）的 turnTail 面板展示的失败上下文
   （HTTP status、requestId、等待时长）比本插件的一行更丰富。本插件保留了 code 与
   message，inspectRequest（0.3 Chat 的请求检查器入口）在 Chat 层已可用作深入排查。
4. **依赖命令桥**：重试动作经由全局 `/retry-model` 命令（`commands.execute` 的
   会话查找拒绝子代理），子代理场景需要祖先桥接 —— 多一跳，多一种错误形态
   （已用真实错误透传缓解）。

### 风险案例教训

- **zxmqq1234 事件不变量事故**：写官方事件词汇的插件必须像官方一样满足加载器不变量，
  并要有会话损坏后的修复故事。本插件"不写事件"的选择从根上回避了它。
- **JnmLee 无预算无限重试**：AUTH/配置错误也会循环 —— 任何自动方案都必须有硬拒绝集。
- **HowBoring README 404**：文档不可达的插件难以评估；本插件的 README/README.zh/
  COMPARISON 都随包发布并进 `files`。

### 结论

生态呈现清晰的三层：官方执行器管"有界的、provider 策略内的自动恢复"；自动补充插件
管"官方放弃后的无人值守续命"，其中 aqiu817 的实现（下游注册、接续退避、硬拒绝、
fail-closed 持久化、五层测试）是质量标杆；本插件占住的是第三层 —— **人在环上的
终态决策**：不抢自动恢复的活，只在一切自动手段用尽后把决定权交给用户。三层互不重叠，
可以共存（本插件与官方执行器在同一 waterfall 上天然协作；与 aqiu817 类插件共存时，
后者接管后本插件收不到失败，同样是零冲突的）。

如果未来要补自动能力，正确路径是参考 aqiu817：保持同 step 边界与下游注册，
增加预算字段与硬拒绝集，持久化走官方事件词汇 + 独立 policyKey —— 但那是一次
独立的安全设计，本次不做。

## 附：来源

| 样本 | 来源 |
|---|---|
| 官方 `@deepseek-ai/dsh-llm-retry` | 安装内 README 与 `src/index.ts`（DSH 0.3.0-rc.2）；npm: `@deepseek-ai/dsh-llm-retry` |
| `aqiu817/dsh-plugin-auto-retry` | <https://github.com/aqiu817/dsh-plugin-auto-retry>（README.zh 与 lib/index.js、package.json 已核对；client 面板仅 README 核对） |
| `JnmLee/dsh-plugin-infinite-retry` | <https://github.com/JnmLee/dsh-plugin-infinite-retry>（README、index.js、package.json 已核对） |
| `zxmqq1234/dsh-auto-retry` | <https://github.com/zxmqq1234/dsh-auto-retry>（README，含 v0.3.1 事故记录） |
| `dsh-labs/dsh-omp-retry` | <https://github.com/dsh-labs/dsh-omp-retry>（README，engines <0.3.0） |
| `TyroneXie/dsh-retry` | npm: <https://www.npmjs.com/package/dsh-retry>；<https://github.com/TyroneXie/dsh-retry>（engines <0.3.0） |
| `susices/dsh-plugin-message-retry` | <https://github.com/susices/dsh-plugin-message-retry> |
| `Frog755/dsh-client-auto-retry` | <https://github.com/Frog755/dsh-client-auto-retry> |
| `HowBoring/dsh-retry` | <https://github.com/HowBoring/dsh-retry>（npm 元数据；README raw 404） |
| 其余 | `Oliver13211/dsh-plugin-niupi-retry`、`xalor888/dsh-unlimited-retry`、`omdsh-dev/dsh-llm-fallbacks`、`zmy15/dsh-plugin-retry-backoff`、`cyanseek/dsh-autofix`（GitHub 检索元数据） |

第三方 README 可能滞后于其代码；本文对仅核对 README 的样本按"作者自述"对待，
代码级结论只对标注"已逐行核对"的样本负责。
