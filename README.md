# dsh-simple-cost

DeepSeek Harness 的**账户余额 + 本会话计费**挂件。

> A DeepSeek Harness widget that keeps your account balance in the sidebar, shows the running cost of the
> current conversation, and offers a one-click AI breakdown of any single turn that burns more than a
> configurable token threshold. Each request is priced by its own start time and model, and child-agent
> spending is reported separately. Peak / off-peak pricing follows the official DeepSeek price list.
> No dependencies beyond DSH itself.

> **界面说明（0.4.2 起）**：DSH 0.3 把 `sidebar.footer.action` 改成了与「知识库」等动作并排的横向工具条，0.3.x 及更早版本的全宽竖卡片会被压窄。0.4.0 先改成紧凑按钮；0.4.2 进一步把可见的余额徽标移出 footer 排版流，固定在**左侧栏品牌行右侧**（通过 portal 挂在应用顶层，footer 里只留一个隐藏的测量锚点），不再挤占知识库的位置。点击徽标后，详情以**实心背景、最大宽度 236px** 的浮层紧贴徽标下方向下展开，并限制在侧栏宽度内；窄窗口下也不会越出视口。下方截图是 0.3.x 及更早版本的界面，用于示意会话信息条与逐轮费用两处落点，侧栏部分以文字说明为准。

![dsh-simple-cost 0.3.x 界面示意：侧边栏的余额与时段、每一轮动作行末尾的本轮费用与 A 按钮、输入框下方信息条里的本会话累计费用](assets/screenshot-1.png)

_0.3.x 截图：侧边栏账户余额 + 高峰/空闲时段 + 距下次切换；每轮动作行：`用量 xxM tok` 之后是本轮费用，再往后是 AI 分析的 **A** 按钮；输入框下方：本会话累计费用。（对话内容已打码。）_

## 它显示什么（三个落点）

| 落点 | Slot | 内容 |
|---|---|---|
| **侧栏品牌行右侧的余额徽标** | 借用 `sidebar.footer.action` 挂一个隐藏锚点，徽标 portal 到 `document.body` | ① 一个紧凑触发按钮：时段圆点 + 账户余额（`¥` / `$`，如 `¥6.32`），固定在侧栏品牌行右侧空白处，不占「知识库 / 到期提醒 / 会话知识库」那一行的位置；悬停/读屏可读完整状态 ② 点击后在徽标正下方的实心浮层里展开详情（最大宽 236px、收在侧栏宽度内）：标题与关闭按钮、账户余额（含赠送余额；多钱包逐项列出）、**高峰时段** / **空闲时段** 徽标、距下次切换的分钟数（如「90 分钟后转为高峰时段」）与「刷新」按钮。点击外部、再次点击徽标、点「关闭」或按 `Esc` 收起 |
| **会话页底部居中的信息条** | `conversation.composer.dock` | 本会话累计花费，如「本会话 ¥1.2345」。有子代理时在旁边另显示「子会话 ¥0.1234」（不计入本会话数字；悬停可见本会话 + 子会话参考合计、未取整原值及读取缺失提示）。累计 token 与轮数由 DSH 自带的 `ContextMeter` 显示，本插件不再重复 |
| **每一轮回答的动作行** | `conversation.chat.assistant-actions` | ① 紧跟「用量 xxM tok」之后的「· 本轮对话约 ¥0.1234」；一轮跨峰谷或切换模型时带「跨峰谷/模型」小徽标，悬停说明按步骤分别计价 ② 排在「存入记忆 / 开新分支」之后的「AI 分析」按钮（自绘 **A** 图标），本轮总 token ≥ 阈值时才出现 |

设计取向：**侧栏只在品牌行右侧留一个紧凑的「余额 + 时段色点」徽标，完整明细按需在侧栏内向下展开**；`sidebar.footer.action` 只作为隐藏测量锚点，知识库等宿主底部动作保持原位。所有与本会话/单轮有关的信息都放进对话流本身，避免同一份数字在两处重复。

## 计费口径

依据 DeepSeek 官方价目表（本插件内置版本戳 `PRICE_VERSION = 2026-09-10`，抓取日期 2026-10-13）。**每次 assistant 请求（一个 step）有 usage 就单独计价，再把同一轮的各步金额相加**：

```
cost = 命中输入/1e6 × P_hit + 未命中输入/1e6 × P_miss + 输出/1e6 × P_out
```

- `P_*` 由 **(模型, 高峰|空闲)** 决定；**空闲价 = 高峰价 × 50%**（官方是两套并列的价目表，不是折扣）。
- **高峰时段** = 北京时间**周一至周五（不含中国法定节假日）09:00–12:00 与 14:00–18:00**；其余全部空闲，**含周末全天与法定节假日全天**。
- **调休上班日例外**：官方通知明确写「X 月 X 日上班」的周末按**工作日**处理，高峰时段照常生效、按高峰价计价（2027 年：1/31、2/14、5/8、9/26、10/9）。可用 `config.workdays` 追加，`config.holidays` 与它同日冲突时以节假日为先。
- 缓存写入（`cacheWriteTokens`）官方没有独立单价，本插件按**未命中输入**计价。
- 思考 token（`reasoningTokens`）计入输出计费——官方页面只分输入命中/未命中/输出三档，未单列思考价。
- **CNY 与 USD 是两套独立价目表**，按余额接口返回的 `currency` 选表，不做汇率换算。
- **时段归属按每个 step 自己的发起时刻（`step/start`）判定**，模型取该步实际响应的 `message.source.model`。一轮几十个请求可能横跨午休/晚高峰切换或中途换模型；不能拿整轮第一刻或最后一个模型一刀切。
- 缺少 `step/start` 的旧日志该步回退到轮开始时刻；连步骤账本都没有的旧数据回退为整轮一次计价（兼容旧版）。
- 同轮出现多种时段或模型时，响应的 `cost.band` / `cost.model` 为 `'mixed'`，界面显示「跨峰谷/模型」徽标；其余情况保留单一值 `peak` / `off` 与计价模型键。
- **子代理另计**：通过 `subagent/catalog` 事件与 `sessionPersistence` / `sessions.list()` 的 `parentSession` 关系递归找到所有后代子会话（含孙代理），各自走同一套逐步骤计价，汇总到 `subagents`。`totals` 只统计当前会话，不混入子代理；界面另显示「子会话」金额。缺失的子会话计入 `subagents.missing`，不阻断其余汇总。

内置价目表（元 / 百万 tokens）：

| 模型 | 命中·空闲 | 命中·高峰 | 未命中·空闲 | 未命中·高峰 | 输出·空闲 | 输出·高峰 |
|---|---|---|---|---|---|---|
| deepseek-flash | 0.02 | 0.04 | 1 | 2 | 4 | 8 |
| deepseek-v4-pro | 0.15 | 0.30 | 4.5 | 9.0 | 13.5 | 27.0 |

> 价格与时段规则由 DeepSeek 单方面调整，且**价目表页面本身不印生效日期**。所以它们在本插件里是**常量而非硬编码在逻辑中**：改价改 `index.js` 顶部的 `BASE_PRICES` 并把 `PRICE_VERSION` 往后挪；改节假日/调休改 `BASE_HOLIDAYS` / `BASE_WORKDAYS` 并把 `CALENDAR_VERSION` 往后挪。两个版本戳都会出现在 `/dsh-simple-cost/state` 响应里（`priceVersion` / `holidayVersion`），可用来确认加载的是哪一版。价格变动不在界面上做提醒。

## 架构（为什么逻辑在 Host 半边）

浏览器半边拿不到这些数据：

- **逐轮 token 用量**只存在于 Host 的会话日志里（`ctx.sessions.get(id).snapshotEvents()`）；客户端只能看到被压缩改写过的窗口。
- **账户钱包**要经 `ctx.deepseekAccount`（其文档明确「only Host consumers can obtain a request credential」）。
- **AI 分析**要跑 `ctx.llm.stream`；而客户端 Remote 面的 `llm` namespace 只暴露 `discoverModels` / `listProviders` / `listConfigurableProviders`，**没有任何生成接口**。

而 DSH 的客户端 Remote namespace 集合是**构建期固定**的（`dsh-api-remotes` 里逐个显式导入并 `$mount`），第三方插件**无法注册自己的 namespace**。所以本插件走第三条路：

```
浏览器半边 client.js  ──fetch 同源──▶  Host 半边 index.js 注册的两条回环路由
                                        GET  /dsh-simple-cost/state?sessionId=
                                        POST /dsh-simple-cost/analyze
```

这与 `dsh-client-modules` 把自己的 bundle 挂在 `webServer` 上是同一条路。路由只接受回环地址（`127.0.0.1` / `::1`）。

**会话 id 的来源**：注册在会话作用域 slot（`conversation.composer.dock` / `conversation.chat.assistant-actions`）里的组件，其标准属性自带 `sessionId`。页面 URL 里既没有 token 也没有会话 id（首页会 303 跳回 `./`），所以不依赖 URL。

## 依赖

**除 DSH 本身外没有任何依赖。**

- `package.json` 没有 `dependencies` / `peerDependencies` / `optionalDependencies` / `devDependencies` 字段。
- `index.js`（Host 半边）**没有任何静态 import**——`@deepseek-ai/*` 只存在于 app.asar 内，从工作区目录静态导入会 `ERR_MODULE_NOT_FOUND`。全部依赖经 `ctx.get()` 软取：`inject` 里只有硬依赖 `webServer`，`credentials` / `deepseekAccount` / `sessions` / `sessionPersistence` / `llm` 缺失时各自降级。
- `client.js`（浏览器半边）只 `require("react")` 与 `require("react-dom")`（后者仅用于 `createPortal`），两者都来自 DSH 客户端自己的冻结模块表；不 import 任何 `@deepseek-ai/*` 包。
- 唯一的外部网络目标是 `https://api.deepseek.com`（你自己的 DeepSeek 账户接口），可用环境变量 `DEEPSEEK_BASE_URL` 覆盖。

## 文件

| 文件 | 作用 |
|---|---|
| `index.js` | Host 半边：余额读取、事件流折叠成逐步骤记录（`stepStarts_` + 每步时刻/模型/usage）、逐请求峰谷与模型计价、子代理递归汇总、AI 分析、两条 HTTP 路由。**无任何静态 import** |
| `client.js` | 浏览器半边：侧栏品牌行右侧余额徽标与实心详情浮层 + 会话信息条（含子会话另计）+ 逐轮行（含跨峰谷/模型徽标）+ AI 分析面板 |
| `cordis.patch.yml` | bundle patch：把 Host 半边插入 profile |
| `package.json` | `version`、`engines.dsh` 兼容声明、`dsh.bundle.patch` + `dsh.client`（`platform: web`）声明 |

## 已知限制

- 余额优先走官方公开接口 `GET https://api.deepseek.com/user/balance`（能区分充值/赠送余额、CNY/USD 多币种）；取不到时回退到 DSH 自己的平台钱包读取，该路径没有赠送余额拆分。
- 本插件是**估算**，不是平台账单：官方按请求结算，插件只在 DSH 写入了带 usage 的 `assistant/message` 事件时才知道这次调用的用量。标题生成、搜索摘要、你点击的「AI 分析」等附带请求没有 usage 事件，不在统计内；并发会话、自动化会话、其他账号消费也不在当前会话数字内。需要逐分对账请用平台「用量信息」页导出的账单。
- 跨峰谷轮次、单轮内切换模型现在按各步分别为准；如果某步缺少 `step/start` 或用旧格式日志，只能回退轮开始时刻/整轮口径，可能与平台有偏差。子代理费用仅覆盖能找到日志或目录事件的同账号后代会话，读取失败的会话在子会话提示中注明缺失个数。
- 法定节假日表内置到 **2027 年**（2026 年：国办发明电〔2025〕7 号；2027 年：国办发明电〔2026〕10 号）。跨年需要补表。2026 年的**调休上班日**没有逐日收录（该年剩余日子已无调休上班日），需要时用 `config.workdays` 追加。
- 会话总额按 **1e-6 货币单位的整数**累加（响应里的 `totals.costMicro`），逐轮值各自再求和不会漂移；界面上的 2/4 位小数只是展示取整，鼠标悬停可看到未取整原值。
- 调休上班日按**工作日**计价，内置 2027 年的 1/31、2/14、5/8、9/26、10/9；与 `config.holidays` 同日冲突时以节假日为准。
- 会话日志里的 `reasoningTokens` 若某轮没有上报，则该轮按 0 计——这与官方「思考按输出价计费」的口径一致，不会重复计价。
- **AI 分析的成本上限是「思考 + 正文」的总量**：`deepseek-flash` / `deepseek-v4-pro` 官方默认开思考模式，思考 token 也计入 `maxTokens`。实测 `maxTokens=1200` 时整份预算被思考吃光（`finish.reason.kind === 'max-tokens'`），只回思考不回正文；现已改为 `6000`，并且即便正文为空也会把思考内容作为降级结果返回。
- 逐轮/会话费用与实际账单可能仍有**末位差**：每步按未取整金额相加，每轮最后舍入到 1e-6 的整数（`cost.micro`），会话再按整数累加（`totals.costMicro`）；界面四舍五入到 2/4 位小数，悬停可看未取整原值。平台整段结算与本地估算模型仍可能有细微差异，不能当作扣款凭证。
- 0.4.0 起 `engines.dsh` 声明为 `^0.3.0-rc.4`（按运行版本声明下界，只承诺 0.3 这一条线；0.3.0 正式版及其他 0.3.x 在范围内，0.4 起需重新适配）。DSH 0.3.0-rc.4 的 `sidebar.footer.action` 是 flex 横排；本插件只放隐藏锚点，可见徽标固定到品牌行右侧，既不撑宽底栏也不占知识库位置；底栏同排其他插件的占用宽度由宿主/对应插件负责。

## 安装

本插件**不在 npm 上发布**，只从 GitHub 仓库安装。安装方式二选一：

**① 从本仓库安装**——克隆到本地任意目录，然后让 DSH 按目录安装：

```
git clone https://github.com/lhylhy2024/dsh-simple-cost.git
plugin_manager { action: "install_bundle", target: "<克隆下来的绝对路径>" }
```

**② 从插件市场安装**——本插件正在提交至 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 精选列表；被收录后即可在 DSH 内置的插件市场（`dshmarket`）里一键安装，无需手动克隆。

安装后刷新页面即可看到三处落点。改 `client.js` 后刷新页面即可生效；改 `index.js`（Host 半边）时，DSH 0.2.2 起会热重载模块，0.3.0-rc.4 实测无需重启进程，旧版本可能仍需重启——判断依据是 `/dsh-simple-cost/state` 里的 `holidayVersion` / `priceVersion` 是否已经是新值。侧栏徽标可在应用内直接验证：宽侧栏时在品牌行右侧显示「圆点 + 余额」，底栏的知识库 / 到期提醒 / 会话知识库保持原位；点击徽标在侧栏内展开实心详情浮层，刷新保持展开、点外部或按 `Esc` 收起；DSH 0.3.0-rc.4 折叠侧栏成窄栏时宿主不渲染该 slot，展开侧栏后徽标即恢复。

## 自检

时段判定与计价也能不开界面直接验（宿主启用了路由鉴权时直接 `curl` 会得到 `401 unauthorized`，此时以界面或带鉴权的请求为准）：

```
# 当前时段快照（含峰谷、余额、本会话逐轮与总额）
curl "http://127.0.0.1:<DSH 端口>/dsh-simple-cost/state"

# 钉住某个时刻看判定：核对节假日表 / 调休上班日表 / 倒计时文案
curl "http://127.0.0.1:<DSH 端口>/dsh-simple-cost/state?at=2027-02-14T10:00:00%2B08:00"
```

`at` 只影响「现在几点」这一个输入（接受 epoch 毫秒或 ISO 字符串），余额、会话折叠与金额照常真实计算；两个路由都只接受回环地址。
