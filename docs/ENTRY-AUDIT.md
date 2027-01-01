# iCode 入口和操作核对

当前基线（2027-01-01，t60 最后中间刷新；产品/测试代码 t58 `9c2d211`，父 t55 失败文档 `06b3b71`）：iCode-TUI 0.43.0、DSH Web 0.4.0-rc.2（bundled CLI）、DSH Desktop 0.4.0-rc.2 和 dsh-icode 0.3.0，受支持 Node `^24.22.3 || >=26.13.1`。**t58 同一最终字节本地自测/offline strict 通过（完整 npm/双 Node/真机复验待 t59/t43；不写成最终通过）**：Node24.22.3+干净 iCode0.43 `tests/i18n.test.js`+`tests/refinements.test.js` **16/16 exit0**；`wave2_edges.py` exit0（原严格 line88-114 保留+首次重试/持续 native→回退/两阶段失败可见/备份失败/Windows 真实 8.3 短路径回退）；相关 wave2-dsh/configuration/backend/support **25/25 exit0**；offline strict exit0 **passed9/failed0/warnings0/skipped0**：static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**。t58 修复 t55 两项 npm 失败：A) i18n 默认断言按真实 native `normalize_locale('system')` 动态（actual+simulate en/zh/不可用，en 或 zh-Hans 与兼容消息/默认标签对应、en 无 CJK；产品默认未改）；B) view.json 恢复写失败不再静默——Windows 8.3 短路径原生 `SecureFileError` 在 replace 前被旧 `except OSError: pass` 吞掉→native owner-only 3 次短退避重试、持续失败仅 UI view 同目录 mkstemp+fsync+`replace_with_retry` 原子回退、最终失败抛 `ViewWriteError(EIO)`；备份失败原文件不动且明示未重置、写失败保留备份/原 corrupt 且明示未重置、成功保留原严格文案+回退标记、二次写失败可见告警；英文诊断无 CJK；仅测试正确性与 view 持久化修复，不改 UI 行为/产品默认。**t54 `c2da919` 已记录真机/自测证据（历史代码/时点）**：真实 Web **23/23 exit0（697.5s）**、真实 Windows Desktop **exit0（79.2s，13组）**、两 i18n 探针 exit0（55.5s/55.8s，`REAL_GUI_I18N_OK`/`REAL_DESKTOP_I18N_OK`）、offline 339 ZIP/338 tgz static-js116/py42、`npm test` **114/114**（339.4s）；**t58 未重跑完整 npm/双 Node/Web/Desktop**，t54 的 114/114 与静态计数仅历史自测，t58 最终完整 npm 实际计数/结果由 t59/t43 核实，不预判。**完整英文 UI（t46 裁决 M1–M5，见 [ROUND5-DECISIONS.md](compat/ROUND5-DECISIONS.md)）仍由 t49/t50/t52/t54 实现并有 t54 真机证据**（英文元数据/真实英文详情 `docs/DETAIL.en.md`、DSH 官方 Locale 的 1744 个 zh/en 字典键、后端原生消息/手册/指南/错误本地化、`/language` 与 DSH locale 一致不改写外壳；边界与证据见 [WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md) §8 与当前验证状态）；t58 不改 UI 行为；t47/t48 真实双 GUI/草稿恢复/OS 动作与配置页/双端视觉矩阵/hooks-skills 双向隔离证据已有，交 t43/t14 独立复验。**hosted native（最后中间状态）**：**t55 run `53084461492`（head `c2da919`）completed failure 保留失败历史/修复依据，不再作为当前最终 hosted 状态**——4 个 offline job 全 success（各 passed9）、native verify full **passed 12 / failed 1**：TUI、真实 Browser **23/23**、真实 Windows Desktop 均 PASS，唯一 npm-test **112/114** 两失败（i18n 默认 locale 硬期望、wave2_edges.py:98 恢复后磁盘未写）；t58 已修对应根因，**t59 新 hosted run（head `9c2d211`）进行中/未判结果、不预判**，结果由 t51 填入。更早 t45 run `53072737720` failure、t53 run `53075810175` cancelled 作废、Round5 `0c3c8cc` run `53028922738` success 均仅历史。`t43` 独立最终验证、`t13` 最终独立审查、`t14` 整合/就绪、`t15` 发布准备未完成，**`BASE-09` 未闭合，不得称全部已验证/完美兼容/已发布/所有 P0 pass**。残余：t55 hosted 实际 OSError 因旧代码吞错未入日志，根因由源码+本地真实 8.3 短路径复现支持；其他持久 OSError 若回退成功则落盘并标记，否则明示未重置+原始原因，交 t61/t59。**测试隔离事故披露**：t49 首版调试探针 `{...fx.env, ...process.env}` 误叠 ambient 启动真实 `%USERPROFILE%\.dsh`，读取真实元数据并新建 `I18N-WARM-EN-49` 会话、一次真实请求 HTTP 402 Insufficient Balance（无成功用量）；发现后最终探针仅 `fx.env`，t49 最终及 t52/t54/t58 证据全部来自隔离 fixture、wet/真实 profile 数据不作验证证据；已备份并最小清理、复扫 0 命中，详见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)。旧 t57 的 339/338、npm 114 当时口径、t54 静态计数、t12 104、t42 106、t52 113、Round5 82/85 与旧包计数只作历史时点，不适用当前。原 2026-12-31/Round3 的 iCode 0.42.0、DSH Web 0.4.0-rc.1、旧计数与 FAIL 为历史口径，仅作溯源，不作为当前支持或已验证证据。以下操作只在 iCode 标签开放。原生的 28 条主命令、5 个别名和 22 条扩展命令均可通过 DSH 输入框访问。技能、插件和快捷提示随工作目录、Agent 和配置变化。完整清单见[功能核对表](COVERAGE.md)。

Windows [Desktop 实测](../tests/desktop.js)覆盖应用内的安装和卸载、原生标题栏和快捷键、双后端并发、工具审批、伙伴、工作区、右侧「开始」和重启恢复。其余详细场景在共享后端、Web 和 TUI 中核对。**当前 t58 `9c2d211` 的本地定向/相关/offline strict 已通过（不写成最终通过；完整 npm/双 Node/真机复验待 t59/t43）；t54 `c2da919` 已记录的真实 Web 23/23（697.5s）、Windows Desktop 13组（79.2s）、两 i18n 探针与离线 339 ZIP/338 tgz、npm 114/114 为历史代码/时点自测证据；t58 仅修复测试默认断言与 view 恢复持久化。** **hosted native 中间状态**：t55 run `53084461492`（head `c2da919`）completed failure 保留为失败历史/修复依据——4 offline job 全 success（各 passed9）、TUI/Browser23/23/Desktop 均真实 PASS，唯一 npm-test 112/114 两失败（i18n 默认期望、wave2_edges 恢复磁盘未写），t58 已修对应根因；**t59 新 hosted run（head `9c2d211`）进行中/未判结果、不预判**，结果由 t51 填入。更早 t45 run `53072737720` failure、t53 run `53075810175` cancelled 作废、Round5 `0c3c8cc` run `53028922738` success 均仅历史。`t43` 独立最终验证、`t13` 最终审查、`t14` 整合、`t15` 发布未完成，`BASE-09` 未闭合，不得写成全部已验证/完美兼容/可发布。隔离事故与最小清理见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)：t49 首版调试探针误用真实 profile 后改为仅 `fx.env`，t49 最终及 t52/t54/t58 证据均来自隔离 fixture，wet 数据不作证据。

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
