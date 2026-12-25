// dsh-simple-cost — 浏览器半边（dsh.client bundle）。
//
// 三个落点（全部由本文件注册，互不重叠）：
//
// 落点一：`sidebar.footer.action`（root 作用域）。只借这个 slot 挂载一个 display:none 的测量锚点，
//   不占横向 footer 工具条（「知识库」等动作）的宽度。可见的余额徽标（时段圆点 + 余额数字）portal
//   到 document.body 后固定在侧栏品牌行右侧；点击在同样挂 body 的 portal 浮层里向下展开完整余额、
//   多钱包、峰谷倒计时与刷新按钮，宽度不超过侧栏内容区。DSH 0.3.0-rc.4 折叠侧栏时不渲染这个 slot；
//   若宿主在折叠态以 props.wide === false 挂载，则退化为 18px 的窄徽标，不打开浮层。
//
// 落点二：`conversation.composer.dock`（session 作用域，输入框下方居中的信息条）。
//   一行小字「本会话费用 ¥0.0560」，与官方 `mf/stats` 同一视觉层级；standardProps 里带 sessionId。
//
// 落点三：`conversation.chat.assistant-actions`（session 作用域，每轮对话动作行）。
//   动作行的容器是 display:flex，内置项（复制 / 存入记忆 / 开新分支 / 用量·耗时）都没写 CSS order
//   （默认 0），所以本条目在根元素上写 `style={{ order: 2 }}`，视觉上就排到「用量 17M tok」之后。
//   内容：`本轮对话约¥0.0560` + 一个 16px 的「A」按钮，点开在 portal 浮层里做本轮 AI 分析。
//
// 数据：三个落点共用**同一个模块级 store 与同一个轮询器**（逐轮条目可能同时存在几十个，
// 绝不能每个实例各起一个 setInterval）。每条会话作用域条目在挂载时把 standardProps.sessionId
// 写进 store，因此不再需要「会话信标」那一套回写设计。
//
// 数据都来自同一个 Host 插件注册的两条回环 HTTP 路由（同源，直接 fetch 相对路径）：
//   GET  /dsh-simple-cost/state?sessionId=<可选>  → 余额 / 逐轮用量 / 峰谷时段快照
//   POST /dsh-simple-cost/analyze                 → 单轮 AI 分析（可能跑 30–120 秒）
// 浏览器半边看不到会话事件流，也拿不到账户凭据，所以这些数字只能由 Host 侧算好下发。
//
// 加载方式：由 dsh-client-modules 作为页面里的普通 JS 模块提供给页面，经
// window.__ModuleLoader__.load 的惰性模块表执行（文件里没有任何静态 import）。
// 只 require("react") 与 require("react-dom")（后者仅用于 createPortal），
// 不 import 任何 @deepseek-ai/* 包 —— 所有控件都用 h() 自绘，降低与宿主版本耦合的风险。
window.__ModuleLoader__.load({
  id: "dsh-simple-cost",
  factory: (require) => {
    const React = require("react");
    const ReactDOM = require("react-dom");
    const h = React.createElement;
    const Fragment = React.Fragment;
    // 具名取出用到的 hook；文件里没有静态 import，也没有解构 require 之外的依赖。
    const { useState, useEffect, useRef } = React;
    // createPortal 拿不到时退化成行内面板（不阻断功能，只是位置不理想）。
    const createPortal = ReactDOM && typeof ReactDOM.createPortal === "function" ? ReactDOM.createPortal : null;

    /** 语言字典命名空间。 */
    const NS = "simpleCost";
    /** 条目 id 前缀（各落点自己拼后缀）。 */
    const ENTRY_ID = "simple-cost";
    /** 落点一：Settings 旁边的 sidebar footer 动作区（root 作用域）。 */
    const SLOT_SIDEBAR = "sidebar.footer.action";
    /** 落点二：输入框下方信息条（session 作用域，standardProps 带 sessionId）。 */
    const SLOT_DOCK = "conversation.composer.dock";
    /** 落点三：每轮对话的动作行（session 作用域，ownerProps 带 messageId）。 */
    const SLOT_TURN_ACTIONS = "conversation.chat.assistant-actions";
    /** Host 侧两条回环路由。 */
    const ROUTE_STATE = "/dsh-simple-cost/state";
    const ROUTE_ANALYZE = "/dsh-simple-cost/analyze";
    /** 轮询兜底间隔（毫秒）；响应里带 pollMs 时以响应为准。 */
    const DEFAULT_POLL_MS = 5000;
    /** 数据还没回来时的占位符。 */
    const PLACEHOLDER = "—";
    /**
     * 逐轮条目在动作行里的 CSS order。
     * 动作行是 display:flex，且内置项都没写 order（默认 0），所以写 2 就排到
     * 「用量 xxM tok / 耗时」那一组之后，同时也在「存入记忆 / 开新分支」之后。
     */
    const TURN_ACTION_ORDER = 2;
    /** AI 分析浮层锚点与尺寸。 */
    const POP_MAX_WIDTH = 560;
    const POP_Z_INDEX = 60;
    /** 余额徽标浮在侧栏品牌行右侧；height 24，中心与 0.3 的品牌行对齐。 */
    const SIDEBAR_CHIP_TOP = 46;
    /** 余额详情浮层最大宽度：0.3 展开侧栏约 280px，留出两侧安全边距后收到 236。 */
    const BALANCE_POP_MAX_WIDTH = 236;
    /**
     * 两个 portal 浮层共用的表面样式。背景必须用实心表面色（不是半透明的 overlay 色），
     * 否则后面的对话文字会透出来干扰阅读。余额浮层和逐轮分析各自挂载，不能依赖另一处
     * 已经注入过这段样式。
     */
    const POP_STYLES = `
.dsc-pop{position:fixed;z-index:${POP_Z_INDEX};display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:8px;background:var(--dsw-alias-bg-layer-1,#ffffff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 12px 32px rgba(0,0,0,.28);font-size:12px;line-height:1.5;text-align:left;isolation:isolate}
`;

    /* ---------------------------------------------------------------- 字典 */

    const zh = {
      label: "DeepSeek 余额",
      title: "DeepSeek 余额与花费",
      refresh: "刷新",
      refreshTitle: "立即拉取一次余额",
      balanceLabel: "账户余额",
      balanceUnavailable: "余额不可用",
      balanceSignedOut: "未登录",
      balanceLow: "余额不足，可能影响调用",
      balanceLoading: "正在读取…",
      bonusLabel: "赠送",
      sessionCostLabel: "本会话费用",
      recentBadge: "≈",
      recentBadgeTitle: "未锁定到当前对话，显示的是最近有活动的会话",
      turnCostLabel: "本轮对话约{amount}",
      subagentCostLabel: "子会话",
      subagentCostTitle: "子会话另计 {amount}（{count} 个，不计入本会话费用）",
      subagentMissingTitle: "另有 {n} 个子会话未能读取",
      costTitleOwn: "{amount}（未取整，估算）",
      costTitleWithSub: "本会话 {own} + 子会话 {sub} ≈ 合计 {total}（未取整，估算）",
      turnMixedTitle: "各步骤按自己的发起时刻和模型分别计价 · {amount}（未取整，估算）",
      turnMixedBadge: "跨峰谷/模型",
      turnAnalyze: "AI 分析本轮对话",
      analysisLoading: "分析中…",
      analysisLoadingHint: "正在分析这一轮的 token 去向，可能需要 30–120 秒，请不要关闭页面。",
      analysisTitle: "AI 分析 · 第 {n} 轮",
      analysisClose: "关闭",
      collapse: "收起",
      analysisFailed: "分析失败",
      analysisRouteLabel: "分析模型",
      analysisDegraded: "思考预算被上限截断，以下是模型的思考内容：",
      errHttp: "请求失败",
      errParse: "响应解析失败",
      errNetwork: "请求出错",
      summaryBalance: "余额",
      summaryPhase: "时段",
      bandPeak: "高峰",
      bandOff: "空闲",
      nextSwitchHours: "{hours} 小时 {minutes} 分钟后转为{band}时段",
      nextSwitchWholeHours: "{hours} 小时后转为{band}时段",
      nextSwitchMinutes: "{minutes} 分钟后转为{band}时段",
    };

    const en = {
      label: "DeepSeek Balance",
      title: "DeepSeek balance & spend",
      refresh: "Refresh",
      refreshTitle: "Fetch balance right now",
      balanceLabel: "Balance",
      balanceUnavailable: "Balance unavailable",
      balanceSignedOut: "Not signed in",
      balanceLow: "Low balance, calls may start failing",
      balanceLoading: "Loading…",
      bonusLabel: "bonus",
      sessionCostLabel: "This session",
      recentBadge: "≈",
      recentBadgeTitle: "Not locked to the current chat — showing the session with the most recent activity",
      turnCostLabel: "This turn ≈ {amount}",
      subagentCostLabel: "Subagents",
      subagentCostTitle: "Subagents billed separately: {amount} ({count}), not included in this session",
      subagentMissingTitle: "{n} more subagent session(s) could not be read",
      costTitleOwn: "{amount} (unrounded estimate)",
      costTitleWithSub: "This session {own} + subagents {sub} ≈ total {total} (unrounded estimate)",
      turnMixedTitle: "Each step is priced at its own start time and model · {amount} (unrounded estimate)",
      turnMixedBadge: "mixed rates",
      turnAnalyze: "Analyze this turn with AI",
      analysisLoading: "Analyzing…",
      analysisLoadingHint: "Analyzing where this turn's tokens went. This can take 30–120 seconds; keep this page open.",
      analysisTitle: "AI analysis · turn {n}",
      analysisClose: "Close",
      collapse: "Collapse",
      analysisFailed: "Analysis failed",
      analysisRouteLabel: "Model",
      analysisDegraded: "The thinking budget was cut off by the token limit; showing the model's reasoning:",
      errHttp: "Request failed",
      errParse: "Could not parse the response",
      errNetwork: "Request error",
      summaryBalance: "Balance",
      summaryPhase: "Rate",
      bandPeak: "peak",
      bandOff: "off-peak",
      nextSwitchHours: "{band} in {hours} h {minutes} min",
      nextSwitchWholeHours: "{band} in {hours} h",
      nextSwitchMinutes: "{band} in {minutes} min",
    };

    /* ---------------------------------------------------------------- 样式 */

    /*
     * 三段样式各自跟着自己的落点注入（组件根节点内联 <style>），这样即使侧栏按钮没挂载，
     * 信息条与逐轮条目也能独立成style。只引用 --dsw-alias-* 主题令牌（14 个合法令牌之内），
     * 每个令牌都给字面量兜底。
     */

    /**
     * 落点一：侧栏品牌行右侧的紧凑余额徽标 + 详情浮层。
     *
     * DSH 0.3 起 `sidebar.footer.action` 是与其他底部动作（知识库、Cordis 面板等）并排的
     * 横向工具条。这个槽位本身仍负责组件的挂载生命周期，但余额触发器用 fixed 定位浮到
     * 品牌行右侧，不参与底部工具条的 flex 排版，也就不再挤压「知识库」。
     * 完整明细（刷新、多钱包、赠送余额、下一时段倒计时）收进点击后打开的浮层；浮层改挂
     * 到 document.body 并带上 border-box，宽度跟着侧栏收缩，完整落在左侧栏内部。
     */
    const CARD_STYLES = `
${POP_STYLES}
.dsc-root{position:fixed;z-index:${POP_Z_INDEX - 1};box-sizing:border-box;font-size:11px;line-height:1.4;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-chip{display:inline-flex;align-items:center;gap:4px;height:24px;max-width:100%;box-sizing:border-box;padding:0 5px;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer}
.dsc-chip:hover,.dsc-chip.is-open{background:var(--dsw-alias-bg-layer-2,#f5f6f7)}
.dsc-chip:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
.dsc-chip-text{min-width:0;overflow:hidden;text-overflow:ellipsis}
.dsc-balance-pop{box-sizing:border-box;overflow:auto;gap:5px;padding:8px 9px}
.dsc-block{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsc-row{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.dsc-label{color:var(--dsw-alias-label-secondary,#8a8f98)}
.dsc-amount{font-weight:600;color:var(--dsw-alias-label-primary,#1f2328);font-variant-numeric:tabular-nums}
.dsc-amount-lg{font-size:18px}
.dsc-extra{color:var(--dsw-alias-label-secondary,#9aa0a6)}
.dsc-note{color:var(--dsw-alias-label-secondary,#9aa0a6);word-break:break-word}
.dsc-error{border-left:3px solid var(--dsw-alias-state-error-primary,#d92d20);border-radius:6px;padding:4px 6px;background:var(--dsw-alias-bg-layer-2,#f5f6f7);color:var(--dsw-alias-state-error-primary,#d92d20);word-break:break-word}
.dsc-phase{display:flex;flex-direction:column;gap:0;padding-left:6px;border-left:3px solid transparent;color:var(--dsw-alias-label-secondary,#8a8f98)}
.dsc-phase-main{overflow:hidden;text-overflow:ellipsis}
.dsc-phase-sub{color:var(--dsw-alias-label-secondary,#9aa0a6)}
.dsc-phase.is-peak{border-left-color:var(--dsw-alias-state-warn-primary,#e08a00);color:var(--dsw-alias-state-warn-primary,#e08a00)}
.dsc-phase.is-peak .dsc-phase-main{font-weight:700}
.dsc-phase.is-off{border-left-color:var(--dsw-alias-state-success-primary,#12a150);color:var(--dsw-alias-state-success-primary,#12a150)}
.dsc-btn{display:inline-flex;align-items:center;height:20px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary,#8a8f98);font:inherit;font-size:11px;line-height:1;cursor:pointer}
.dsc-btn:hover:enabled{border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsc-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
.dsc-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-secondary,#9aa0a6)}
.dsc-dot.is-peak{background:var(--dsw-alias-state-warn-primary,#e08a00)}
.dsc-dot.is-off{background:var(--dsw-alias-state-success-primary,#12a150)}
.dsc-mini{display:flex;align-items:center;justify-content:center;gap:3px;height:18px;max-width:100%;box-sizing:border-box;padding:0 4px;border-radius:5px;background:var(--dsw-alias-bg-layer-2,#f5f6f7);color:var(--dsw-alias-label-secondary,#8a8f98);font-size:10px;line-height:18px;font-variant-numeric:tabular-nums;cursor:default}
.dsc-mini-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

    /** 落点二：输入框下方信息条里的一行小字（不是块级卡片）。 */
    const DOCK_STYLES = `
.dsc-dock{display:inline-flex;align-items:center;gap:4px;min-width:0;font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--dsw-alias-label-secondary,#8a8f98)}
.dsc-dock-label{color:var(--dsw-alias-label-secondary,#8a8f98)}
.dsc-dock-cost{color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-dock-sub{flex:none;padding-left:6px;border-left:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.22));color:var(--dsw-alias-label-secondary,#8a8f98);cursor:help}
.dsc-approx{flex:none;padding:0 3px;border-radius:4px;background:var(--dsw-alias-bg-layer-2,#f5f6f7);color:var(--dsw-alias-label-secondary,#9aa0a6);cursor:help}
`;

    /** 落点三：逐轮条目 + AI 分析浮层。 */
    const TURN_STYLES = `
${POP_STYLES}
.dsc-turn-action{display:inline-flex;align-items:center;gap:8px;min-width:0;font-size:12px;line-height:1;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#8a8f98)}
.dsc-turn-cost{white-space:nowrap;color:var(--dsw-alias-label-secondary,#8a8f98)}
.dsc-turn-mixed{flex:none;margin-left:4px;padding:0 3px;border-radius:4px;background:var(--dsw-alias-bg-layer-2,#f5f6f7);color:var(--dsw-alias-label-secondary,#9aa0a6);font-size:10px;cursor:help}
.dsc-abtn{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary,#8a8f98);font:inherit;font-size:10px;line-height:1;cursor:pointer}
.dsc-abtn:hover:enabled{border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsc-abtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:1px}
.dsc-abtn:disabled{opacity:.6;cursor:default}
.dsc-abtn.is-open{border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsc-pop-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.dsc-pop-title{font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-pop-tools{display:inline-flex;align-items:center;gap:6px;min-width:0}
.dsc-pop-route{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary,#9aa0a6)}
.dsc-pop-close{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary,#8a8f98);font:inherit;font-size:11px;line-height:1;cursor:pointer}
.dsc-pop-close:hover{border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-brand-primary,#4d6bfe)}
.dsc-pop-text{white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-pop-loading{color:var(--dsw-alias-label-secondary,#9aa0a6)}
.dsc-pop-error{color:var(--dsw-alias-state-error-primary,#d92d20);word-break:break-word}
.dsc-pop-degraded{margin-bottom:4px;color:var(--dsw-alias-state-warn-primary,#b54708)}
`;

    /* ------------------------------------------------------------ 数值格式化 */

    /** 千分位分组（只处理整数部分，负号与小数不受影响）。 */
    function groupDigits(text) {
      return text.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }

    /** 任何输入都收敛成一个有限数字；非数字按 0 处理，避免渲染出 NaN。 */
    function toNumber(value) {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    }

    /** 固定小数位 + 千分位 + tabular-nums 友好的数字文本。 */
    function numberText(value, digits) {
      const d = Number.isFinite(digits) && digits >= 0 ? Math.floor(digits) : 0;
      const parts = toNumber(value).toFixed(d).split(".");
      const head = groupDigits(parts[0]);
      return parts.length > 1 ? `${head}.${parts[1]}` : head;
    }

    /** 金额：符号在前、负号在最前，例如 -¥1.20。 */
    function moneyText(value, symbol, digits) {
      const n = toNumber(value);
      const sign = n < 0 ? "-" : "";
      return `${sign}${symbol || ""}${numberText(Math.abs(n), digits)}`;
    }

    /** 余额一律两位小数；费用小额用四位，≥1 元用两位。 */
    function costText(value, symbol) {
      return moneyText(value, symbol, Math.abs(toNumber(value)) >= 1 ? 2 : 4);
    }

    /**
     * 未取整的金额文本，只放在 title 里给对账用。
     * 后端给的 total 是完整精度的浮点（会话总额按 1e-6 整数累加后还原），
     * 界面上的 2/4 位小数是展示取整，两者不该被混为一谈。
     */
    function exactText(value, symbol) {
      return moneyText(value, symbol, 6);
    }

    /** 币种符号；后端会下发 symbol，这里只是缺省兜底。 */
    function symbolOf(currency, fallback) {
      if (currency === "USD") return "$";
      if (currency === "CNY") return "¥";
      return fallback || "¥";
    }

    /** 极简 {n} 插值：不依赖宿主 t() 是否支持参数。 */
    function fmt(t, key, params) {
      let text = String(t(key));
      if (params !== undefined && params !== null) {
        for (const name of Object.keys(params)) {
          text = text.split(`{${name}}`).join(String(params[name]));
        }
      }
      return text;
    }

    /** 槽位标准属性里的会话 id 归一化：只有非空字符串才算数。 */
    function normalizeId(value) {
      return typeof value === "string" && value.length > 0 ? value : "";
    }

    /* ------------------------------------------------------------ 共享 store */

    /*
     * 三个落点共用同一份快照：侧栏按钮只读余额与时段，信息条读本会话费用，
     * 逐轮条目读某一轮的费用。逐轮条目数量随对话轮数增长，所以：
     *   · 只允许有一个轮询器（startPolling 幂等，第一个订阅者开启）；
     *   · 没有订阅者时立刻停掉定时器（stopPolling），不留后台请求；
     *   · 会话作用域条目挂载时用 setSession 声明自己在看哪个会话。
     * 组件侧用 useState(版本号) + useEffect(subscribe) 订阅，不依赖 useSyncExternalStore，
     * 避免绑死宿主 React 版本。
     */
    const store = {
      /** 最近一次成功的 /state 响应。 */
      snapshot: null,
      /** 最近一次失败；成功一次即清空。 */
      error: null,
      /** 当前关注的会话 id（由会话作用域条目写入）。 */
      sessionId: null,
      /** 订阅者集合（三个落点的所有存活实例）。 */
      listeners: new Set(),
      /** 轮询定时器句柄；null 表示没在轮询。 */
      timer: null,
      /** 是否已有一次 /state 在飞：防止慢响应堆叠。 */
      inflight: false,
      /** 轮询间隔（毫秒），以后端下发的 pollMs 为准。 */
      pollMs: DEFAULT_POLL_MS,
      /** 单调递增的版本号，订阅者拿它当 useState 的值。 */
      revision: 0,
    };

    /** 当前快照（渲染期直接读）。 */
    function getSnapshot() {
      return store.snapshot;
    }

    /** 最近一次失败（渲染期直接读）。 */
    function getError() {
      return store.error;
    }

    /** 版本号：每次 notify 自增，订阅者用它触发重渲染。 */
    function getRevision() {
      return store.revision;
    }

    /** 通知所有订阅者；某个订阅者抛异常不能拖垮其它人。 */
    function notify() {
      store.revision += 1;
      for (const listener of store.listeners) {
        try {
          listener();
        } catch (cause) {
          console.warn("[dsh-simple-cost] 订阅者回调报错：", cause);
        }
      }
    }

    /** 起轮询（幂等），回调里在页面隐藏时直接跳过。 */
    function startPolling() {
      if (store.timer !== null) return;
      store.timer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden === true) return;
        void load();
      }, store.pollMs);
    }

    /** 停轮询：没有订阅者时不留任何定时器。 */
    function stopPolling() {
      if (store.timer === null) return;
      clearInterval(store.timer);
      store.timer = null;
    }

    /** 拉一次 /state；已有请求在飞时直接跳过。 */
    async function load() {
      if (store.inflight) return;
      store.inflight = true;
      let restartTimer = false;
      try {
        const body = await fetchState(store.sessionId);
        store.snapshot = body;
        store.error = null;
        const next = Number(body && body.pollMs);
        if (Number.isFinite(next) && next >= 1000 && next !== store.pollMs) {
          store.pollMs = next;
          restartTimer = true;
        }
      } catch (cause) {
        store.error = cause;
      } finally {
        store.inflight = false;
      }
      // 后端改了轮询间隔就按新间隔重建定时器（只在有订阅者时）。
      if (restartTimer && store.timer !== null) {
        stopPolling();
        startPolling();
      }
      notify();
    }

    /** 订阅共享快照；第一个订阅者到来时立刻拉一次并开启轮询。 */
    function subscribe(listener) {
      store.listeners.add(listener);
      if (store.timer === null) {
        startPolling();
        void load();
      }
      return () => {
        store.listeners.delete(listener);
        if (store.listeners.size === 0) stopPolling();
      };
    }

    /** 会话作用域条目声明「我在看哪个会话」；值变化时立刻重拉一次。 */
    function setSession(id) {
      const next = normalizeId(id) || null;
      if (next === store.sessionId) return;
      store.sessionId = next;
      void load();
    }

    /* ---------------------------------------------------------------- 网络 */

    /** 带上错误码的错误，便于组件侧映射到本地化文案。 */
    function requestError(code, detail) {
      const error = new Error(detail === undefined || detail === null ? "" : String(detail));
      error.dsbCode = code;
      return error;
    }

    /** 统一处理「非 200 / 不是 JSON」两种情况。 */
    async function readJson(response) {
      let body = null;
      try {
        body = await response.json();
      } catch {
        throw requestError("parse", response && response.status ? `HTTP ${response.status}` : "");
      }
      if (!response || !response.ok) {
        throw requestError("http", (body && body.error) || (response ? `HTTP ${response.status}` : ""));
      }
      return body;
    }

    /** 拉一次全量快照；没有会话 id 时后端回退到「最近有事件的会话」。 */
    async function fetchState(sessionId) {
      const url = normalizeId(sessionId) ? `${ROUTE_STATE}?sessionId=${encodeURIComponent(sessionId)}` : ROUTE_STATE;
      const response = await fetch(url, {
        method: "GET",
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      return await readJson(response);
    }

    /**
     * 触发一轮 AI 分析。这条请求可能跑 30–120 秒，所以调用方必须先渲染 loading。
     * 后端契约：无论成败一律 HTTP 200，用 body.ok 区分。
     */
    async function fetchAnalyze(turnNo, sessionId) {
      const payload = { turn: turnNo };
      if (normalizeId(sessionId)) payload.sessionId = sessionId;
      const response = await fetch(ROUTE_ANALYZE, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await readJson(response);
      if (body === null || body.ok !== true) {
        return { ok: false, error: String((body && body.error) || "") };
      }
      return {
        ok: true,
        text: String(body.text || ""),
        model: String((body.route && body.route.model) || ""),
        provider: String((body.route && body.route.provider) || ""),
        degraded: String(body.degraded || ""),
      };
    }

    /** 把内部错误对象转成一行可读文案。 */
    function errorText(error, t) {
      if (error === null || error === undefined) return "";
      const code = error.dsbCode;
      const head = code === "http" ? t("errHttp") : code === "parse" ? t("errParse") : t("errNetwork");
      const detail = String((error && error.message) || "").trim();
      return detail ? `${head}：${detail}` : head;
    }

    /** 组件里统一取本地化函数（apply 会注入，拿不到就退化成 key 本身）。 */
    function binderOf(props) {
      const options = props === undefined || props === null ? {} : props;
      return typeof options.t === "function" ? options.t : (key) => String(key);
    }

    /**
     * 订阅共享快照：返回 [版本号, 数据, 错误] 三件套。
     * 会话作用域条目传入自己的 sessionId：先声明会话（改变时立刻重拉），再订阅；
     * root 作用域的卡片不传，避免把别人写好的会话 id 重置掉。
     */
    function useSharedState(sessionId) {
      const [revision, setRevision] = useState(getRevision());
      const id = normalizeId(sessionId);
      useEffect(() => {
        if (id !== "") setSession(id);
        return subscribe(() => setRevision(getRevision()));
      }, [id]);
      return [revision, getSnapshot(), getError()];
    }

    /* ---------------------------------------------------------- 落点一：侧栏 */

    /**
     * 找挂载点所在的侧栏底栏区域。DSH 的 slot 包装层可能是 display:contents（量出来是
     * 0×0），所以沿父链找第一个真正有宽度、且明显窄于主区域的侧栏级容器。
     * 只用于拿侧栏的 left/right/width，不修改宿主 DOM。
     */
    function sidebarRowRect(root) {
      if (!root || typeof window === "undefined") return null;
      const viewportWidth = window.innerWidth > 0 ? window.innerWidth : 1280;
      let node = root.parentElement;
      while (node && node !== document.body && node !== document.documentElement) {
        const rect = node.getBoundingClientRect();
        if (rect.width >= 160 && rect.height > 0 && rect.width <= Math.min(460, viewportWidth * 0.5)) return rect;
        node = node.parentElement;
      }
      return null;
    }

    /**
     * 侧栏底部的余额 / 时段卡片（root 作用域）。
     * @param props.wide - 侧栏是否宽布局；false（折叠态）时只渲染 18px 徽标。
     * @param props.t - 本地化函数（由 apply 闭包注入，不依赖宿主传参）。
     *
     * 这里只有两个 useState（版本号 + 无），声明顺序固定，外部桩渲染依赖它。
     */
    function Card(props) {
      const options = props === undefined || props === null ? {} : props;
      /** 缺省按宽布局渲染：只有明确拿到 wide === false 才折叠。 */
      const wide = options.wide !== false;
      const t = binderOf(props);
      const [, data, error] = useSharedState();
      const phase = (data && data.phase) || null;
      const peak = !!(phase && phase.peak);
      const symbol = (data && data.symbol) || symbolOf(data && data.currency, "¥");
      const balance = (data && data.balance) || null;
      /** 宽布局下详情浮层的开关与锚点（相对视口）；折叠态不打开浮层。 */
      const [open, setOpen] = useState(false);
      const [anchor, setAnchor] = useState(null);
      /** 触发器在视口里的 fixed 坐标；先量出挂载它的 footer 行再显形，避免首帧闪现。 */
      const [place, setPlace] = useState(null);
      const rootRef = useRef(null);
      /** 留在 footer 里的零尺寸锚点：只用来量侧栏几何，不参与横向排版。 */
      const anchorRef = useRef(null);
      const panelRef = useRef(null);

      /**
       * 只借用 `sidebar.footer.action` 这个挂载点，不占它的排版宽度：
       * `.dsc-root` 是 fixed，右边缘跟随 footer 行的右边缘（也就是侧栏内容区右边缘），
       * 视觉上落在品牌行右侧的空白里。窗口缩放、侧栏宽度变化时重新量。
       */
      useEffect(() => {
        if (!wide) return undefined;
        const measure = () => {
          const hostRect = sidebarRowRect(anchorRef.current);
          if (!hostRect) return;
          const viewportWidth = typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 1280;
          const right = Math.round(Math.max(8, viewportWidth - hostRect.right));
          setPlace((prev) => (prev !== null && prev.right === right ? prev : { top: SIDEBAR_CHIP_TOP, right }));
        };
        measure();
        const observer = typeof ResizeObserver !== "undefined" && typeof document !== "undefined" ? new ResizeObserver(measure) : null;
        if (observer) observer.observe(document.body);
        if (typeof window !== "undefined") window.addEventListener("resize", measure);
        return () => {
          if (observer) observer.disconnect();
          if (typeof window !== "undefined") window.removeEventListener("resize", measure);
        };
      }, [wide]);

      /**
       * 浮层挂在 document.body 上，点击触发器和浮层本身之外的地方或按 Escape 时收起。
       * 刷新按钮在浮层内，不会触发这里的外部点击关闭。
       */
      useEffect(() => {
        if (!open) return undefined;
        const onPointerDown = (event) => {
          const target = event.target;
          if (rootRef.current && rootRef.current.contains(target)) return;
          if (panelRef.current && panelRef.current.contains(target)) return;
          setOpen(false);
        };
        const onKeyDown = (event) => {
          if (event.key === "Escape") setOpen(false);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("keydown", onKeyDown);
        return () => {
          document.removeEventListener("pointerdown", onPointerDown, true);
          document.removeEventListener("keydown", onKeyDown);
        };
      }, [open]);

      /**
       * 点开详情：浮层从品牌行徽标下方向下展开，宽度不超过侧栏内容宽度，右边缘与徽标对齐。
       * 随后再按视口夹一次，窗口缩到很窄时也不会越出屏幕。
       */
      const toggleDetails = (event) => {
        if (open) {
          setOpen(false);
          return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        const viewportWidth = typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 1280;
        const viewportHeight = typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 800;
        const pad = 8;
        const hostRect = sidebarRowRect(anchorRef.current);
        const sidebarWidth = hostRect && hostRect.width > 0 ? hostRect.width : BALANCE_POP_MAX_WIDTH;
        const width = Math.max(196, Math.min(BALANCE_POP_MAX_WIDTH, Math.floor(sidebarWidth), viewportWidth - pad * 2));
        const sidebarRight = hostRect && hostRect.width > 0 ? Math.min(hostRect.right, viewportWidth - pad) : rect.right;
        const top = Math.max(pad, rect.bottom + 6);
        setAnchor({
          left: Math.max(pad, Math.min(rect.right, sidebarRight) - width),
          top,
          width,
          maxHeight: Math.max(96, viewportHeight - top - pad),
        });
        setOpen(true);
      };

      /** 余额主行：只有 status === 'ready' 才显示数字，其余显示明确原因（绝不显示 0）。 */
      const wallets = balance && balance.status === "ready" && Array.isArray(balance.wallets) ? balance.wallets : [];
      const bonusWallets = balance && Array.isArray(balance.bonusWallets) ? balance.bonusWallets : [];
      let balanceMain = PLACEHOLDER;
      let balanceNote = "";
      if (data === null) {
        balanceMain = t("balanceLoading");
      } else if (balance === null) {
        balanceMain = t("balanceUnavailable");
      } else if (balance.status === "ready") {
        balanceMain = wallets.length > 0
          ? moneyText(wallets[0].total, symbolOf(wallets[0].currency, symbol), 2)
          : moneyText(0, symbol, 2);
        if (balance.isAvailable === false) balanceNote = t("balanceLow");
      } else if (balance.status === "signed-out") {
        balanceMain = t("balanceSignedOut");
      } else {
        balanceMain = t("balanceUnavailable");
        balanceNote = String(balance.error || "");
      }
      /** 多钱包 / 赠送余额的补充行。 */
      const extraWallets = [];
      for (const wallet of wallets.slice(1)) {
        extraWallets.push({ key: `w-${wallet.currency}`, text: moneyText(wallet.total, symbolOf(wallet.currency, symbol), 2) });
      }
      for (const wallet of bonusWallets) {
        extraWallets.push({
          key: `b-${wallet.currency}`,
          text: `${t("bonusLabel")} ${moneyText(wallet.total, symbolOf(wallet.currency, symbol), 2)}`,
        });
      }

      /** 折叠态 title 里的纯文本摘要（只有余额与时段）。 */
      const summaryParts = [
        `${t("summaryBalance")} ${balanceMain}${balanceNote ? `（${balanceNote}）` : ""}`,
        phase === null ? "" : `${t("summaryPhase")} ${phase.label}`,
      ].filter((part) => part.length > 0);
      const summary = `${t("title")} · ${summaryParts.join(" · ")}`;

      /* -------------------------------------------------- 折叠态：18px 徽标 */

      if (!wide) {
        const compact = balance !== null && balance.status === "ready" && wallets.length > 0
          ? moneyText(wallets[0].total, symbolOf(wallets[0].currency, symbol), Math.abs(toNumber(wallets[0].total)) < 100 ? 1 : 0)
          : PLACEHOLDER;
        return h(
          "div",
          { className: "dsc-mini", title: summary, "aria-label": summary },
          h("span", { key: "dot", className: `dsc-dot ${peak ? "is-peak" : "is-off"}` }),
          h("span", { key: "text", className: "dsc-mini-text" }, compact),
        );
      }

      /* -------------------------------------------------------------- 主题卡 */

      const blocks = [];

      if (error !== null) {
        const text = errorText(error, t);
        blocks.push(h("div", { key: "error", className: "dsc-error", title: text }, text));
      }

      blocks.push(h(
        "div",
        { key: "balance", className: "dsc-block" },
        h(
          "div",
          { key: "row", className: "dsc-row" },
          h("span", { key: "label", className: "dsc-label" }, t("balanceLabel")),
          h("button", { key: "refresh", type: "button", className: "dsc-btn", title: t("refreshTitle"), onClick: () => void load() }, t("refresh")),
        ),
        h("div", { key: "main", className: "dsc-amount dsc-amount-lg", title: balanceNote || undefined }, balanceMain),
        // 失败原因 / 余额不足提醒：小字可见，鼠标悬停还能看全文。
        balanceNote ? h("div", { key: "note", className: "dsc-note", title: balanceNote }, balanceNote) : null,
        ...extraWallets.map((wallet) => h("div", { key: wallet.key, className: "dsc-extra" }, wallet.text)),
      ));

      // 时段只保留「空闲时段 / 高峰时段」四个字 + 下一档切换时间，倍率与北京时间不再上卡片。
      blocks.push(h(
        "div",
        { key: "phase", className: `dsc-phase ${peak ? "is-peak" : "is-off"}` },
        h("div", { key: "main", className: "dsc-phase-main" }, phase === null ? PLACEHOLDER : String(phase.label || "")),
        h(
          "div",
          { key: "sub", className: "dsc-phase-sub" },
          phaseCountdown(t, phase),
        ),
      ));

      /** 触发器里只放一个紧凑数字；读不到时用占位符，完整状态在 title 与详情浮层里。 */
      const chipText = balance !== null && balance.status === "ready"
        ? (wallets.length > 0
          ? moneyText(wallets[0].total, symbolOf(wallets[0].currency, symbol), 2)
          : moneyText(0, symbol, 2))
        : PLACEHOLDER;

      /**
       * 详情浮层：DSH 0.3 的 footer 动作区空间有限，完整卡片（刷新、余额提示、多钱包、
       * 峰谷倒计时）放到点击后展开的 portal 里；portal 挂 document.body，避开侧栏 overflow 裁剪。
       */
      const details = open && anchor !== null && createPortal !== null && typeof document !== "undefined"
        ? createPortal(
          h(
            "div",
            {
              ref: panelRef,
              className: "dsc-pop dsc-balance-pop",
              role: "dialog",
              "aria-label": t("title"),
              style: {
                left: anchor.left,
                top: anchor.top,
                width: anchor.width,
                maxHeight: anchor.maxHeight,
              },
            },
            h(
              "div",
              { className: "dsc-pop-head" },
              h("span", { className: "dsc-pop-title" }, t("title")),
              h(
                "button",
                { type: "button", className: "dsc-pop-close", onClick: () => setOpen(false) },
                t("analysisClose"),
              ),
            ),
            blocks,
          ),
          document.body,
        )
        : null;

      const trigger = h(
        "div",
        {
          ref: rootRef,
          className: "dsc-root",
          style: {
            top: place === null ? SIDEBAR_CHIP_TOP : place.top,
            right: place === null ? 8 : place.right,
            visibility: place === null ? "hidden" : "visible",
          },
        },
        h("style", { key: "style" }, CARD_STYLES),
        h(
          "button",
          {
            type: "button",
            className: `dsc-chip ${open ? "is-open" : ""}`,
            title: summary,
            "aria-label": summary,
            "aria-haspopup": "dialog",
            "aria-expanded": open,
            onClick: toggleDetails,
          },
          h("span", { className: `dsc-dot ${peak ? "is-peak" : "is-off"}` }),
          h("span", { className: "dsc-chip-text" }, chipText),
        ),
        details,
      );
      /**
       * 品牌行右边、底栏上方都是宿主区域；如果只把 fixed 元素留在 footer 的 React
       * 子树里，它会落在该祖先的 stacking context 内，被品牌行盖住导致点不到。
       * 所以整个触发器也 portal 到 body；footer 里只留一个 display:none 的测量锚点，
       * 既拿得到侧栏宽度，也完全不占「知识库」那一行的位置。
       */
      if (createPortal === null || typeof document === "undefined") return trigger;
      return h(
        "span",
        { ref: anchorRef, className: "dsc-anchor", "aria-hidden": "true", style: { display: "none" } },
        createPortal(trigger, document.body),
      );
    }

    /** 用户明确要求去掉「约 96 分钟后…」里的「约」；后端若已去掉，这里是空操作。 */
    function stripApprox(text) {
      return text.replace(/^约\s*/, "");
    }

    /**
     * 时段倒计时文案：剩余超过 1 小时按「x 小时 y 分钟」显示（整小时省掉分钟段），
     * 进入最后一小时才只说分钟。
     *
     * 用绝对时间戳 `phase.nextSwitchAt` 现算而不是直接用后端下发的字符串 ——
     * 这样每次轮询都会自动走字，且改这里不需要重启 DSH 的 Host 半边。
     * `nextSwitchAt` 缺失时（旧版宿主）才退回后端文案。
     */
    function phaseCountdown(t, phase) {
      if (phase === null || phase === undefined) return "";
      // 时段一定会翻转：现在是高峰，下一次切换就是转空闲，反之亦然。
      const band = phase.peak === true ? t("bandOff") : t("bandPeak");
      const at = Number(phase.nextSwitchAt);
      if (Number.isFinite(at) && at > 0) {
        const minutes = Math.max(1, Math.round((at - Date.now()) / 60000));
        if (minutes >= 60) {
          const hours = Math.floor(minutes / 60);
          const rest = minutes % 60;
          if (rest === 0) return fmt(t, "nextSwitchWholeHours", { hours, band });
          return fmt(t, "nextSwitchHours", { hours, minutes: rest, band });
        }
        return fmt(t, "nextSwitchMinutes", { minutes, band });
      }
      const fallback = phase.nextSwitchLabel;
      return fallback === undefined || fallback === null ? "" : stripApprox(String(fallback));
    }

    /* ------------------------------------------------- 落点二：信息条会话费用 */

    /**
     * 输入框下方信息条里的「本会话费用」一行小字。
     * @param props.sessionId - 槽位标准属性，当前会话 id。
     * @param props.t - 本地化函数。
     */
    function SessionCostEntry(props) {
      const options = props === undefined || props === null ? {} : props;
      const t = binderOf(props);
      const sessionId = normalizeId(options.sessionId);
      // 订阅共享快照；把本条目看到的会话 id 交给 store（变化时立刻重拉一次）。
      const [, data] = useSharedState(sessionId);

      const session = (data && data.session) || null;
      const symbol = (data && data.symbol) || symbolOf(data && data.currency, "¥");
      /** ≈：没拿到会话 id，或拿到了但后端没匹配上（显示的是最近有活动的会话）。 */
      const approx = session !== null && (sessionId === "" || (data && data.sessionResolved === "recent"));
      const cost = session === null ? PLACEHOLDER : costText(session.totals && session.totals.cost, symbol);
      /** 子会话另计：只展示摘要，不并入本会话的 cost；缺失的会话由 tooltip 说明。 */
      const subagents = session !== null && session.subagents && typeof session.subagents === "object" ? session.subagents : null;
      const subCount = subagents !== null && Number(subagents.count) > 0 ? Number(subagents.count) : 0;
      const subMissing = subagents !== null && Number(subagents.missing) > 0 ? Number(subagents.missing) : 0;
      const subCost = subCount > 0 && subagents.totals ? toNumber(subagents.totals.cost) : 0;
      const ownCost = session !== null && session.totals ? toNumber(session.totals.cost) : 0;
      const missingNote = subMissing > 0 ? fmt(t, "subagentMissingTitle", { n: subMissing }) : "";
      /** 悬停看未取整原值；有子会话时给出本会话 + 子会话的参考合计。 */
      let costTitle;
      if (session === null) {
        costTitle = undefined;
      } else {
        costTitle = subCount > 0
          ? fmt(t, "costTitleWithSub", {
            own: exactText(ownCost, symbol),
            sub: exactText(subCost, symbol),
            total: exactText(ownCost + subCost, symbol),
          })
          : fmt(t, "costTitleOwn", { amount: exactText(ownCost, symbol) });
        if (missingNote !== "") costTitle += "\n" + missingNote;
      }
      const subTitle = subCount > 0
        ? fmt(t, "subagentCostTitle", { amount: exactText(subCost, symbol), count: subCount })
        : missingNote;

      return h(
        "span",
        { className: "dsc-dock" },
        h("style", { key: "style" }, DOCK_STYLES),
        h("span", { key: "label", className: "dsc-dock-label" }, t("sessionCostLabel")),
        h("span", { key: "cost", className: "dsc-dock-cost", title: costTitle }, cost),
        subCount > 0 || subMissing > 0
          ? h("span", { key: "sub", className: "dsc-dock-sub", title: subTitle }, subCount > 0 ? t("subagentCostLabel") + " " + costText(subCost, symbol) : t("subagentCostLabel"))
          : null,
        approx
          ? h("span", { key: "approx", className: "dsc-approx", title: t("recentBadgeTitle") }, t("recentBadge"))
          : null,
      );
    }

    /* --------------------------------------------- 落点三：逐轮费用 + AI 分析 */

    /** 给浮层算一个不会被视口切掉的位置（锚在按钮上方）。 */
    function popPlacement(rect) {
      const viewWidth = typeof window !== "undefined" && Number.isFinite(window.innerWidth) ? window.innerWidth : 1024;
      const viewHeight = typeof window !== "undefined" && Number.isFinite(window.innerHeight) ? window.innerHeight : 768;
      const maxWidth = Math.min(POP_MAX_WIDTH, Math.max(240, Math.round(viewWidth * 0.9)));
      const left = Math.max(8, Math.min(toNumber(rect && rect.left), Math.max(8, viewWidth - maxWidth - 8)));
      const bottom = Math.max(8, viewHeight - toNumber(rect && rect.top) + 8);
      return {
        left: `${left}px`,
        bottom: `${bottom}px`,
        maxWidth: `min(${POP_MAX_WIDTH}px, 90vw)`,
        maxHeight: "50vh",
        overflow: "auto",
      };
    }

    /**
     * 每轮动作行里的「本轮对话约¥x.xxxx」+「A」按钮，点开在本轮下方（portal 浮层）做 AI 分析。
     * @param props.messageId - 槽位 ownerProps，这一轮的 assistant 消息 id。
     * @param props.sessionId - 槽位标准属性，当前会话 id。
     * @param props.t - 本地化函数。
     *
     * 轮次定位：只用 /state 里 turns[].messageIds 认领自己的那一轮（Host 侧下发）；
     * 命中不了就 return null —— 这一轮什么也不渲染，绝不拿别的轮次的金额顶替。
     * useState 顺序固定：版本号 / 面板是否展开 / 锚点矩形 / 分析结果（早退在所有 hook 之后）。
     */
    function TurnCostAction(props) {
      const options = props === undefined || props === null ? {} : props;
      const t = binderOf(props);
      const sessionId = normalizeId(options.sessionId);
      const messageId = normalizeId(options.messageId);

      // 订阅共享快照；会话 id 来自槽位标准属性（变化时立刻重拉一次）。
      const [, data] = useSharedState(sessionId);
      const [open, setOpen] = useState(false);
      const [anchor, setAnchor] = useState(null);
      const [node, setNode] = useState(null);
      const rootRef = useRef(null);
      const panelRef = useRef(null);
      /** 组件是否还挂着：卸载后不再 setState。 */
      const alive = useRef(true);

      useEffect(() => {
        alive.current = true;
        return () => {
          alive.current = false;
        };
      }, []);

      /** Esc 或点面板/按钮之外的地方关闭浮层。 */
      useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event) => {
          if (event && (event.key === "Escape" || event.key === "Esc")) setOpen(false);
        };
        const onPointerDown = (event) => {
          const target = event && event.target;
          const panel = panelRef.current;
          const root = rootRef.current;
          if (panel && target && typeof panel.contains === "function" && panel.contains(target)) return;
          if (root && target && typeof root.contains === "function" && root.contains(target)) return;
          setOpen(false);
        };
        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("mousedown", onPointerDown, true);
        return () => {
          document.removeEventListener("keydown", onKeyDown);
          document.removeEventListener("mousedown", onPointerDown, true);
        };
      }, [open]);

      const session = (data && data.session) || null;
      const turns = session && Array.isArray(session.turns) ? session.turns : [];

      /**
       * 用 /state 下发的 turns[].messageIds 认领本轮：
       * 命中不了（宿主进程还是旧的、没下发这个字段，或这个 id 不在任何一轮里）就整条返回 null。
       * 绝不退回 lastTurn / 最后一轮 —— 那会让每一轮都显示同一笔钱，属于假数字。
       */
      let turn = null;
      if (messageId !== "") {
        for (const item of turns) {
          if (item && Array.isArray(item.messageIds) && item.messageIds.indexOf(messageId) >= 0) {
            turn = item;
            break;
          }
        }
      }
      if (turn === null) return null;

      const turnNo = typeof turn.turn === "number" ? turn.turn : null;
      const baseSymbol = (data && data.symbol) || symbolOf(data && data.currency, "¥");
      const symbol = turn.cost && turn.cost.currency ? symbolOf(turn.cost.currency, baseSymbol) : baseSymbol;
      const amount = costText(turn.cost && turn.cost.total, symbol);
      /**
       * 混合口径：一轮里有的步骤走空闲、有的走高峰，或用了不同模型。
       * 后端 cost.model / cost.band 此时为 'mixed'；标注出来避免把它当成单一单价。
       */
      const costModel = turn.cost && turn.cost.model;
      const costBand = turn.cost && turn.cost.band;
      const mixed = costModel === "mixed" || costBand === "mixed";
      const exactCost = exactText(turn.cost && turn.cost.total, symbol);
      const costTitle = mixed ? fmt(t, "turnMixedTitle", { amount: exactCost }) : exactCost;
      const loading = !!(node && node.status === "loading");
      const opened = open && anchor !== null;

      /**
       * 「超阈值才给分析按钮」——这是最初的需求，也是 README 与插件市场条目里的原话。
       * 金额照旧每轮都显示，只有按钮受阈值约束。
       * 阈值信息缺失时按「超阈值」处理（fail-open）：宁可多给一个按钮，也不要静默把功能藏掉。
       */
      const totalTokens = turn.tokens && typeof turn.tokens.totalTokens === "number" ? turn.tokens.totalTokens : null;
      const limitTokens = data && typeof data.thresholdTokens === "number" ? data.thresholdTokens : null;
      const overThreshold = typeof turn.overThreshold === "boolean"
        ? turn.overThreshold
        : totalTokens !== null && limitTokens !== null
          ? totalTokens >= limitTokens
          : true;

      /** 请求本轮分析结果；写进本条目自己的 state（各条目互不共享）。 */
      const runAnalyze = async (turnNoToUse) => {
        setNode({ status: "loading" });
        try {
          const result = await fetchAnalyze(turnNoToUse, sessionId);
          if (!alive.current) return;
          if (result.ok) {
            setNode({ status: "done", text: result.text, model: result.model, provider: result.provider, degraded: result.degraded });
          } else {
            setNode({ status: "error", error: result.error });
          }
        } catch (cause) {
          if (!alive.current) return;
          setNode({ status: "error", error: errorText(cause, t) });
        }
      };

      /** 点「A」：已展开就收起；没展开就展开，并在没有缓存结果时发起请求。 */
      const toggle = (event) => {
        if (opened) {
          setOpen(false);
          return;
        }
        const target = event && event.currentTarget;
        const rect = target && typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : null;
        setAnchor(rect || null);
        setOpen(true);
        if (turnNo === null) return;
        if (node !== null && node.status !== "error") return;
        void runAnalyze(turnNo);
      };

      /* ------------------------------------------------------------ 浮层内容 */

      let panel = null;
      if (opened) {
        const head = h(
          "div",
          { key: "head", className: "dsc-pop-head" },
          h("span", { key: "title", className: "dsc-pop-title" }, turnNo === null ? t("turnAnalyze") : fmt(t, "analysisTitle", { n: turnNo })),
          h(
            "span",
            { key: "tools", className: "dsc-pop-tools" },
            node && node.model
              ? h(
                "span",
                { key: "route", className: "dsc-pop-route", title: `${node.provider || ""} / ${node.model}` },
                `${t("analysisRouteLabel")}: ${node.model}`,
              )
              : null,
            h("button", { key: "close", type: "button", className: "dsc-pop-close", onClick: () => setOpen(false) }, t("analysisClose")),
          ),
        );
        let body = null;
        if (node === null || node.status === "loading") {
          body = h("div", { key: "body", className: "dsc-pop-loading" }, t("analysisLoadingHint"));
        } else if (node.status === "error") {
          body = h(
            "div",
            { key: "body", className: "dsc-pop-error" },
            `${t("analysisFailed")}${node.error ? `：${node.error}` : ""}`,
          );
        } else {
          // 纯文本渲染（React 会自动转义），绝不 setInnerHTML。
          body = h(
            "div",
            { key: "body" },
            node.degraded ? h("div", { key: "degraded", className: "dsc-pop-degraded" }, t("analysisDegraded")) : null,
            h("div", { key: "text", className: "dsc-pop-text" }, node.text),
          );
        }
        panel = h("div", { key: "panel", ref: panelRef, className: "dsc-pop", style: popPlacement(anchor) }, head, body);
      }

      const portalTarget = typeof document !== "undefined" ? document.body : null;
      const overlay = opened && panel !== null && createPortal !== null && portalTarget !== null
        ? createPortal(panel, portalTarget)
        : opened ? panel : null;

      return h(
        Fragment,
        null,
        h(
          "span",
          { key: "action", ref: rootRef, className: "dsc-turn-action", style: { order: TURN_ACTION_ORDER } },
          h("style", { key: "style" }, TURN_STYLES),
          h("span", { key: "cost", className: "dsc-turn-cost", title: costTitle }, fmt(t, "turnCostLabel", { amount })),
          mixed
            ? h("span", { key: "mixed", className: "dsc-turn-mixed", title: costTitle }, t("turnMixedBadge"))
            : null,
          overThreshold ? h(
            "button",
            {
              key: "btn",
              type: "button",
              className: `dsc-abtn${opened ? " is-open" : ""}`,
              disabled: loading || turnNo === null,
              title: loading ? t("analysisLoading") : t("turnAnalyze"),
              "aria-label": t("turnAnalyze"),
              onClick: toggle,
            },
            loading ? "…" : opened ? t("collapse") : "A",
          ) : null,
        ),
        overlay,
      );
    }

    /* ---------------------------------------------------------------- 挂载 */

    /**
     * 注册三个落点：侧栏余额+时段卡片、信息条会话费用、逐轮费用+AI 分析按钮。
     * @param ctx - 客户端 cordis 上下文。
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-simple-cost: dictionaries");
      const t = ctx.locale.bind(NS);

      // 落点一：侧栏品牌行右侧的余额徽标 + 详情浮层（借用 footer slot 的隐藏锚点，root 作用域，不需要 sessionId）。
      ctx.slots.inject(SLOT_SIDEBAR, () =>
        ctx.slots.register(
          {
            name: SLOT_SIDEBAR,
            id: ENTRY_ID,
            order: 5,
            label: () => t("label"),
            locale: NS,
          },
          (props) => h(Card, { wide: !!(props && props.wide), t }),
        ),
      );

      // 落点二：输入框下方信息条里的一行小字（session 作用域，standardProps 带 sessionId）。
      ctx.slots.inject(SLOT_DOCK, () =>
        ctx.slots.register(
          {
            name: SLOT_DOCK,
            id: `${ENTRY_ID}.session-cost`,
            order: 10,
            locale: NS,
          },
          (props) => h(SessionCostEntry, { sessionId: props ? props.sessionId : undefined, t }),
        ),
      );

      // 落点三：每轮动作行（session 作用域，ownerProps 带 messageId，standardProps 带 sessionId）。
      ctx.slots.inject(SLOT_TURN_ACTIONS, () =>
        ctx.slots.register(
          {
            name: SLOT_TURN_ACTIONS,
            id: `${ENTRY_ID}.turn-cost`,
            order: 950,
            locale: NS,
          },
          (props) => h(TurnCostAction, {
            messageId: props ? props.messageId : undefined,
            sessionId: props ? props.sessionId : undefined,
            t,
          }),
        ),
      );
    }

    return { inject: ["slots", "locale"], apply };
  },
});
