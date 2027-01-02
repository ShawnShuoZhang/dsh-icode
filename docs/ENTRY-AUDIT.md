# iCode 入口和操作核对

当前基线（2027-01-02）：iCode-TUI **0.43.0**、DSH Web **0.4.0-rc.2**（bundled CLI）、DSH Desktop **0.4.0-rc.2**、dsh-icode **0.3.3**、Windows x64、Node `^24.22.3 || >=26.13.1`。本页说明 iCode 能力在 DSH 界面中的入口及与原 TUI 的主要差异；完整功能见 [COVERAGE.md](COVERAGE.md)，操作说明见 [DETAIL.md](DETAIL.md)（[English](DETAIL.en.md)）。

## 当前状态先读

- **t43 Round 2 独立验证仍为 FAIL（148 pass / 5 fail / 1 blocked，154）**：唯一产品阻塞 R2-01 为真实 Web 语言重建后 composer 变 inert，导致 `BASE-01`、`DSH-OPS-04`、`IC-CAP-26`、`IC-CMD-10`、`DSH-OPS-11` 五项红；双 Node 完整 full 均 passed12/failed1、Browser 22/23。详见 [ACCEPTANCE.md](ACCEPTANCE.md) 与 [Round 2 报告](compat/VERIFICATION-FINAL-ROUND2.md)。
- **R2-01 已修复并推送 `4ed6a72`**：等待 DSH 原生 `uiWorkspace.mainReference` 恢复后再 `selectPanel`；本地快速真实 `surfaces` 连续 3 次 exit0（28.0/28.0/28.1s），`frontend-i18n` 6/6，快速 offline 通过（仅 Node24.12 node-policy 警告）；**完整双 Node 独立复验 t64 未完成**，五项红待 t64 确认；`BASE-09` 未通过，不得称全部 verified/完美兼容/可发布。t62 hosted run `53091293554`（代码 `e4d00f24`）全绿仅托管证据（见 [NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md)、[WAVE2-ICODE.md](compat/WAVE2-ICODE.md) §8）。
- 以下操作只在 iCode 标签开放；原生 28 条主命令、5 个别名、22 条扩展命令均可通过 DSH 输入框访问，技能/插件/快捷提示随工作目录、Agent 和配置变化。

## 主界面入口对照

| 操作 | 从哪里进入 | 实际行为 |
| --- | --- | --- |
| 会话顶部标签 | 打开已有会话或欢迎页发首条消息 | 「对话」看消息，「执行轨迹」看耗时/诊断，「运行状态」跟进任务；输入框与侧栏保持可用。 |
| 运行环境 | 点会话标题旁原生工具数/运行状态 | 看当前模型、审批方式、工作目录、工具与技能。 |
| DSH 轨迹 | 标签栏「…」或「执行轨迹」→明细 | DSH 原生时间线、搜索、模型/工具调用；显示取决于 DSH 通用设置「显示代码工作视图」。 |
| 上下文与用量 | 输入框下上下文百分比、Token 数 | DSH 浮层摘要；底部按钮打开用量统计/上下文与压缩历史。 |
| 顺便问 | 右栏「开始」→「顺便问」或 `/btw 问题` | 右侧带问号标签页；复制/选中引用/追问/取消；主聊天可继续，未发追问按会话保存。 |
| 文件变更 | 右栏「开始」→「文件变更」或 `/diff` | 按轮次统一/并排比较，选行评论追加到草稿；切走再回保留行评论；窄屏用侧边弹窗。 |
| 会话记录、状态 | 标题旁「更多操作」、`F1`、`/sessions`；标题盾牌/工具数/进度/钩子数 | 显示轮数、存档大小、模型与全文搜索；运行结束更新当前行；待处理请求优先显示。 |
| 浮动伙伴 | 点/拖输入框旁头像、`/buddy` | 28 物种待机/眨眼/抚摸帧、等级/属性进度、闪光、改名、静音、重置；`/buddy pet` 或摸摸请求伙伴模型，默认当前模型，可在 iCode 设置指定；可产生费用，失败用本地短句；不写主会话。 |
| 侧栏与更多 | 右栏「＋」新建「开始」；左下「更多」 | 待办/后台命令用 DSH 会话面板；日志、指南、DSH 工具、iCode 设置、钩子记录、调试事件在「更多」。 |

## 逐项补齐的操作

| 项目 | 入口与结果 | 核对依据/边界 |
| --- | --- | --- |
| 会话标题与存档 | 左侧会话菜单或 F1 行内「会话信息」；留空/恢复自动标题、复制 ID/路径/恢复命令、打开存档目录 | `screens/dialogs/session_title.py`；实际系统文件夹弹出不在当前已验收范围 |
| 会话分支 | `/fork` 或消息分支按钮；可留在原会话/切换/复制恢复命令/新终端 | `screens/dialogs/fork_session.py`；Desktop 不支持时复制命令 |
| 回滚文件 | 消息撤回或 `/rollback`：预览反向差异、排除项、恢复所选/另存副本；无备份项不提供另存 | `screens/diff/rollback_modal.py`；确认前不执行 |
| 轨迹与存档 | 顶部「执行轨迹」/`F12`/`/trajectory`；关键路径、等待占比、诊断、逐轮定位、只读 `session.json`、跨页搜索 | `widgets/trajectory/panel.py`、`widgets/chat/session_json.py`；F12 完整原始档加载前确认 |
| 用量 | Token 数→「用量统计」或 `/usage`；周/月/小时/模型/配置/目录/来源与周合计 | `screens/dialogs/usage.py`；首尾不完整周只计区间 |
| 后台任务/钩子 | 「运行状态」或 `/tasks` 看输出/复制日志路径；任务与钩子分别隐藏/恢复结束项并保留日志 | `widgets/sidebar/tasks.py`、`hooks.py`、`screens/dialogs/background_task.py` |
| 草稿编辑与 Vim | `Ctrl+O`/`/editor`，`F3` 或下拉切换标准/Emacs/Vim；调用原生编辑器，保存回草稿，发送前可检查 | `screens/dialogs/editor.py`、`widgets/editor/`；原生编辑器上限 50 万字符 |

表中 TUI 路径相对 `chrys/app/tui/`。真实 Desktop PTY/目录选择已在 Desktop 场景覆盖；`openTerminal`/新终端窗口与文件管理器的真实系统弹出仍不作为当前已验收项。

## 与原版的交互差异

- 关闭「顺便问」保留在途提问；停止请点对应回答旁方块；切换会话右栏跟随当前会话。
- 编辑器初始模式沿用 iCode `ui.editor.keymap`，临时切换仅当前页；浏览器/OS 可能保留个别键。
- 快捷提示支持选取、填参数、执行前确认；终端内占位符跳转、可编辑展开、临时解除模型/Agent 绑定未额外移植。
- 沿用 DSH 轨迹时间线、模型选择器和输入框；`!` 进入工作区终端，`/exit` 返回 DSH，`/help` 介绍 Web 操作，`/man` 部分说明面向终端，空正文命令有可读元数据 fallback。

## 更深入口

- 运行环境/技能/MCP/重载：空闲点标题工具数，或 `/runtime`、`/skills`、`/mcp`、`/reload`。
- 快捷提示/提示历史：`/shortcuts`、`/` 选择；焦点在输入框时 `Ctrl+R` 或 `/history`。
- 补充/调整/恢复：`/inject`、`/steer`、`/retry` 或顶部「运行状态」；发送区已有队列/插话/停止/继续。
- 权限/记忆授权/审批基线/沙箱：`/approval`、`/grants`、`/sandbox`，模型菜单与设置也可管理。
- 压缩前消息：上下文百分比→「上下文与压缩历史」或 `/fold history`。
- 钩子/调试/日志：左下「更多」→钩子记录→配置钩子，或 `/hooks`；调试事件/日志（`F6`），`/logs`、`/export` 导出。
- 终端交接/迁移：会话菜单「终端交接」；`F1`→「会话迁移」或 `/migrate`。
- 终端主题/指南/图表/评测：`F9`、`F8`、`/diagram`（Mermaid 子集）、`/rsi`。

## 核对方法与边界

- 真实 Textual TUI 测试核对聊天/工作流/侧栏/设置/功能键；`MainSlashCommandRegistry` 与命令测试、真实浏览器逐命令执行核对入口；名称可达不代表所有参数组合已验收。
- 真实 Web/Desktop 证据与残余见 [VERIFICATION-FINAL-ROUND2.md](compat/VERIFICATION-FINAL-ROUND2.md)、[WAVE2-ICODE.md](compat/WAVE2-ICODE.md)、[WAVE2-DSH-REAL-GUI.md](compat/WAVE2-DSH-REAL-GUI.md)、[WAVE2-REMAINING-EVIDENCE.md](compat/WAVE2-REMAINING-EVIDENCE.md)；R2-01 修复后完整独立复验 t64 未完成。
- 外部模型/远程 MCP/付费 RSI/真实登录账号未联机实测；生产 300s 未等满；Windows 上 iCode 0.43 无可用原生沙箱（仅强制启用拒绝/降级提示）；macOS/Linux 不提供支持；`icode run` 的管道输入/机器输出/退出码与终端专用管理留在终端；排除 ACP 与依赖其的外部 Agent。
- 事故披露：[TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)（t49 早期调试误触真实 profile，已最小清理并复扫，wet 数据不作验证证据）。
