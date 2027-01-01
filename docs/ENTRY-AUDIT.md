# iCode 入口和操作核对

当前基线（2027-01-01，t44 刷新；产品/测试代码 t42 `632da51`，其后 `1df096b` 仅 t46 合同文档）：iCode-TUI 0.43.0、DSH Web 0.4.0-rc.2（bundled CLI）、DSH Desktop 0.4.0-rc.2 和 dsh-icode 0.3.0，受支持 Node `^24.22.3 || >=26.13.1`。**t12 对 Wave 2 最终提交 `b196abc` 的独立最终验证为 FAIL**：本地官方 Node 24.22.3 与 26.13.1 `full` 13/13（`npm test` 实测 **104/104**、TUI、真实 Web **23/23**、真实 Desktop PASS），但真实 F-01 `/man workflow`+`/man help` 空正文、F-05 安全模式诊断、F-02 最终 b196 hosted native 缺口等（F-01..F-07）使逐项判定为 **135 pass / 7 fail / 12 blocked（154）**，`BASE-09` 未到。**t42 修复进展（自测，待 t43 独立复验）**：clean 快照 offline 8/8（static-js **98**、package **265 ZIP / 264 tgz**、tests-core17、tests-ci9）、官方 Node24.22.3 wave1 **passed15/15**（QA `wave2-final-regression` 10/10、真实 safe-mode 探针 exit0），尚未重跑完整 full、完整浏览器 23 组、Desktop E2E、Node26 full 或托管 CI。当前静态测试定义 **106 项**（t12 实测 104 + t42 `tests/tools.test.js`、`tests/wave2-dsh.test.js` 各 +1；完整 106 实跑待 t43）；旧 Round5 的 82/82 与 t39 的 85 项、Round 3 的 79 项为历史口径。**最终 hosted native 成功仅历史 Round 5 `0c3c8cc` 的 run 53028922738**；`a550`/`b196`/`632da51` 尚无 hosted native 成功结果（push native skipped，t45 待跑），`BASE-03/04/09` 未闭合。**英文 UI 未完成（F-04）**：当前仅 en 元数据（标题/描述）英文，Plugin Manager 详情 `docs/DETAIL.md`、插件自有面板/错误/帮助与原生后端消息仍为中文/zh-Hans 回退；t42 未实现全 UI，t46 已裁决真实 iCode 0.43 具完整 en+zh-Hans 且 DSH Locale 可注册插件字典，**完整英文 UI 可达且必须实现**，回退仅临时残余、不是已接受边界，待 `RM-F04-I18N-01`（t49 前端/DSH locale、t50 后端）完成并独立复验；未完成前不得称英文 UI 完成。**不得称全部已验证/完美兼容/已发布/所有 P0 pass**。原 2026-12-31/Round 3 记录中的 iCode 0.42.0、DSH Web 0.4.0-rc.1、旧计数与 FAIL 等为历史口径，仅作溯源，不作为当前支持或已验证证据。以下操作只在 iCode 标签开放。原生的 28 条主命令、5 个别名和 22 条扩展命令均可通过 DSH 输入框访问。技能、插件和快捷提示随工作目录、Agent 和配置变化。完整清单见[功能核对表](COVERAGE.md)。

Windows [Desktop 实测](../tests/desktop.js)覆盖应用内的安装和卸载、原生标题栏和快捷键、双后端并发、工具审批、伙伴、工作区、右侧「开始」和重启恢复。其余详细场景在共享后端、Web 和 TUI 中核对。**历史 Round 5（`0c3c8cc`）的本地 full 13/13（npm test 82/82、TUI、Web 23/23、真实 Desktop PASS）与托管 native run 53028922738 success 仅代表当时 Wave 1 范围**；后续 t39（`4876fbd`）已补 W1-R 并新增回归但未重跑完整 full。当前以 [t12 最终验证](compat/VERIFICATION-FINAL.md) 为准：**t12 在 `b196abc` 上本地双 Node full 13/13（`npm test` 104/104、TUI、Web 23/23、真实 Desktop PASS），但总体 FAIL**（F-01/F-05 等）；**t42 `632da51` 已修复 F-01/F-05 并补 F-03/F-06 真实探针，自测 offline 265 ZIP/264 tgz、wave1 15/15，仍待 t43 独立复验**；最终 hosted native 仅历史 `0c3c8cc`，`b196`/`632da51` 尚无 hosted native（t45 待跑），`BASE-09` 未到。不得写成全部已验证/完美兼容/可发布。

## 主界面

| 操作 | 从哪里进入 | 实际行为 |
| --- | --- | --- |
| [会话顶部标签](session-tabs.png) | 打开已有会话，或在欢迎页发送第一条消息 | 「对话」处理消息，[执行轨迹](analysis.png)回看每轮耗时，[运行状态](run-status.png)跟进任务。输入框和[并排侧栏](tabs-side.png)保持可用。 |
| [运行环境](runtime.png) | 点会话标题旁的原生工具数 | 打开弹窗查看当前模型、审批方式、工作目录、工具和技能。 |
| [DSH 轨迹](requests-detail.png) | 会话标签栏的[「…」](dsh-trajectory-entry.png)，或「执行轨迹」→[明细](trace-details.png) | DSH 的原生时间线，支持搜索及查看模型与工具调用。是否显示取决于 DSH 通用设置中的「显示代码工作视图」。 |
| [上下文](context.png)和[用量统计](usage.png) | 输入框下方的[上下文百分比](context-pill.png)和[Token 数](usage-pill.png) | DSH 浮层显示摘要，底部的详情按钮打开弹窗。指示器缺失时，会话「更多操作」提供对应入口。 |
| [顺便问](btw.png) | 右栏[「开始」](side-start.png) →「顺便问」或 `/btw 问题` | 右侧带问号的 DSH 标签页。回答下方可复制、选中引用或追问。上箭头发送，方块取消。主聊天可继续编辑和运行。换标签不重复发送，未发出的追问按会话保存在本窗口。 |
| [文件变更](diff.png) | 右栏「开始」→「文件变更」或 `/diff` | 右侧按轮次比较，支持统一和并排显示，选行评论后追加到聊天草稿。切到「顺便问」再返回会保留行评论。窄屏命令和工作流使用[侧边弹窗](btw-mobile.png)。 |
| [会话记录](session-history.png) | 会话标题的「更多操作」、`F1` 或 `/sessions` | 显示运行状态、轮数、存档大小和模型，可查全文。运行结束后更新对应一行，保留搜索内容。 |
| [会话状态提示](active-hook.png) | 会话标题旁 | 点盾牌检查沙箱，点运行中的钩子数打开记录。空闲时点工具数看环境，运行时点进度看任务，待处理请求优先显示。 |
| [浮动伙伴](buddy-composer.png) | 直接点击或拖动头像，`/buddy` | 有空间时使用输入框旁的留白，窄屏自动避让。原版 28 个物种的待机、眨眼和抚摸帧，等级和属性进度条，闪光标记、改名、静音、重置位置。 |

点详情头像、「摸摸」或输入 `/buddy pet` 会计数并请求伙伴模型。达到经验上限时仍[播放动作并计数](buddy-pat.gif)。回复正在生成时重复点击会被忽略。`/buddy pet` 直接显示短提示。默认使用当前模型，可在「iCode 设置」→「模型与智能体」指定其他配置。请求带有当前会话最近的对话片段，可能产生费用。模型不可用、请求失败或超时时使用原版本地短句。静音时点击仍会播放动作并计数，命令会提示已静音，两者都不请求模型。模型回应只回给发起的窗口，不写入主会话。

打开右栏后，点「＋」可新建「开始」页。放不下的会话标签由 DSH 收进标签栏的「…」。待办和后台命令继续使用 DSH 会话面板。日志、指南、DSH 工具、iCode 设置、钩子记录和调试事件放在左下角「更多」。左侧没有单独的任务入口。

## 逐项补齐的操作

| 项目 | 入口和结果 | 核对依据 |
| --- | --- | --- |
| [会话标题和存档](session-info.png) | 左侧会话菜单或 F1 行内的「会话信息」。留空保存或点「恢复自动标题」，复制原生 ID、路径、恢复命令，在本机打开存档目录。 | `screens/dialogs/session_title.py` |
| 会话分支 | `/fork` 或消息上的分支按钮。新建后可留在原会话、切换到分支、复制恢复命令或用新终端打开分支。桌面不支持时可复制命令。 | `screens/dialogs/fork_session.py` |
| [回滚文件](rollback.png) | 消息撤回按钮或 `/rollback`。检查原生反向差异、排除项和警告。默认只回退对话，可改为恢复所选文件或只另存旧版副本。没有可用备份的文件不提供另存。 | `screens/diff/rollback_modal.py` |
| [轨迹和存档](analysis.png) | 会话顶部「执行轨迹」、`F12` 或 `/trajectory`。查看计算和响应关键路径、等待占比、诊断及逐轮定位。确认后可只读查看当前会话的原始 `session.json`，支持分页、跨页搜索和复制路径。 | `widgets/trajectory/panel.py`、`widgets/chat/session_json.py` |
| [用量](usage.png) | 点输入框下方的 Token 数 →「用量统计」或输入 `/usage`，选择「按周」或日历右侧的「周合计」。趋势图的首尾部分周只统计查询区间内的日期。 | `screens/dialogs/usage.py` |
| [后台任务](tasks.png)和[钩子](hooks.png) | 在「运行状态」或 `/tasks` 中查看命令输出和复制日志路径。后台命令和钩子列表分别隐藏或恢复已结束项，保留日志。 | `widgets/sidebar/tasks.py`、`widgets/sidebar/hooks.py`、`screens/dialogs/background_task.py` |
| [普通编辑](editor.png)和[Vim 键位](editor-vim.png) | `Ctrl+O` 或 `/editor`，用下拉框或 F3 切换标准、Emacs、Vim。调用 iCode 原生编辑器处理命令。保存回草稿，发出前仍可检查。 | `screens/dialogs/editor.py`、`widgets/editor/` |

表中 TUI 路径均相对 `chrys/app/tui/`。桌面窗口操作在测试中核对传给本机 API 的会话 ID、工作目录和存档目录；Desktop 内置 PTY 与目录选择已在真实 Desktop 场景覆盖，`openTerminal`/新终端窗口与文件管理器的真实系统弹出仍未作为当前已验收项。

## 与原版的交互差异

- 关闭「顺便问」保留在途提问。若要停止，请先点对应回答旁的方块。切换到其他会话时右栏跟随当前会话。
- 编辑器初始模式沿用 iCode 的 `ui.editor.keymap`。临时切换只对当前页面生效。浏览器和操作系统可能保留个别键。原生键位编辑器上限为 50 万字符，超出时保留标准输入。
- 快捷提示支持选取、填参数和执行前确认。终端内的占位符跳转、可编辑展开和临时解除模型或 Agent 绑定没有额外移植。
- DSH 原有的轨迹时间线、模型选择器和输入框继续沿用。`!` 进入工作区终端，`/exit` 返回 DSH。`/help` 介绍 Web 操作，`/man` 中部分说明面向终端。

## 入口比较深的功能

| 操作 | 已有入口 |
| --- | --- |
| 运行环境、技能、MCP、重载 | 空闲时点标题的原生工具数，或输入 `/runtime`、`/skills`、`/mcp`、`/reload`。 |
| 快捷提示、提示历史 | `/shortcuts` 管理，`/` 选择。焦点在输入框时按 `Ctrl+R` 或输入 `/history` 查找旧提示。 |
| 运行时补充、调整、恢复 | `/inject`、`/steer`、`/retry` 或顶部「运行状态」。DSH 发送区已有队列、插话、停止和继续操作。 |
| 权限、记忆授权、审批基线、沙箱 | `/approval`、`/grants`、`/sandbox`。模型菜单和设置里也能管理相关配置。 |
| 压缩前的消息 | 输入框下方的上下文百分比 →「上下文与压缩历史」，或 `/fold history`。 |
| 钩子配置、调试和日志 | 左下角「更多」→「钩子记录」→「配置钩子」，或 `/hooks`。「调试事件」看会话事件，「日志」或 `F6` 看进程日志。`/logs` 和 `/export` 导出会话。 |
| 终端交接、存储迁移 | 会话菜单「终端交接」。`F1` →「会话迁移」或 `/migrate`。 |
| 终端主题、指南、离线图表、评测 | `F9`、`F8`、`/diagram`、`/rsi`。图表查看器只支持一部分 Mermaid 语法。 |

## 核对方法和边界

- 用[真实 Textual 界面测试](../tests/fixtures/tui.py)核对聊天、工作流、侧栏七页、六组设置、功能键和中断继续。用[命令注册测试](../tests/activity.test.js)比对 `MainSlashCommandRegistry`，用[浏览器命令测试](../tests/web-commands.js)从输入框逐条执行。固定名称能到达，不代表所有参数和组合均已验收。
- 核对了 [Web 菜单](../src/client.js)、[输入框](../src/composer.js)、[会话操作](../src/views.js)、[用量、任务和伙伴](../src/reports-ui.js)、[轨迹](../src/trajectory-ui.js)、[原生键位](../backend/draft_keys.py)、[原生数据读取](../backend/reports.py)、[管理命令](../backend/management.py)以及本机 TUI 对应组件。[专项测试](../tests/refinements.test.js)覆盖原生模型、键位、轨迹、存档和桌面接口。[右侧面板测试](../tests/web-side.js)覆盖桌面和窄屏。只在可控环境执行了测试，未连用户的外部模型或付费评测。
- `chrys/app/cli/app.py` 的 agent、model、approval、sandbox、hook、plugin、workflow、workspace、trajectory、rsi 在 Web 中有对应功能。`icode run` 的交互式等价操作由聊天、任务文件导入等承接，管道输入、机器输出、退出码和各命令的全部 CLI 开关留在终端。`serve`、安装卸载、终端标题栏、终端专用快捷键和进程管理保持原用途。按本项目要求排除 ACP 及依赖它的外部 Agent。
