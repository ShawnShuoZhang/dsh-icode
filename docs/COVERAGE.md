# iCode 功能核对表

当前适用基线为 dsh-icode 0.3.0、DSH Desktop 0.4.0-rc.2、DSH Web 0.4.0-rc.2（bundled CLI，真实 Chrome 实测）、iCode（iCode-TUI）0.43.0，受支持 Node 为 `^24.22.3 || >=26.13.1`。当前产品/测试代码基线为 **t58 `9c2d211`**（父 t55 失败证据文档 `06b3b71`；祖先 e9febff t57 文档、c2da919 t54、b16ccd2 t56 事故文档、c0718da t45 失败文档、3a86ec3 t52、83d0ec8 t50、9d7e13e t49；本次 t60 最后中间刷新，t51 依据 t59 最终实际结果补最终 hosted/验收）。**t58 同一最终字节本地自测/offline strict 通过（待 t59/t43；不写成最终通过）**：Node24.22.3+干净 iCode0.43 `tests/i18n.test.js`+`tests/refinements.test.js` **16/16 exit0**；`wave2_edges.py` **exit0**（原严格 line88-114 保留+首次重试/持续 native→回退/两阶段失败/备份失败/Windows 真实 8.3 短路径回退）；相关 wave2-dsh/configuration/backend/support **25/25 exit0**；offline strict exit0 **passed9/failed0/warnings0/skipped0**：static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**。t58 修复 t55 两项 npm 失败：i18n 默认断言按真实 native `normalize_locale('system')` 动态（actual+simulate en/zh/不可用；en 或 zh-Hans 与兼容消息/默认标签对应、en 无 CJK；产品默认未改）；view.json 恢复写失败不再静默（Windows 8.3 短路径原生 `SecureFileError` 被旧 `except OSError: pass` 吞掉 → native owner-only 3 次短退避重试，持续失败仅 UI view.json 同目录 mkstemp+fsync+`replace_with_retry` 原子回退，最终失败抛 `ViewWriteError(EIO)`；备份失败原文件不动且明示未重置、写失败保留备份/corrupt 且明示未重置、成功保留严格文案+回退标记、二次写失败可见告警；英文诊断无 CJK；不改 UI 行为/产品默认）。**t54 `c2da919` 已记录真机/自测证据（历史代码/时点）**：真实 Web **23/23 exit0（697.5s）**、真实 Windows Desktop **exit0（79.2s，13组）**、i18n 探针 exit0（55.5s/55.8s，`REAL_GUI_I18N_OK`/`REAL_DESKTOP_I18N_OK`）、offline 339 ZIP/338 tgz static-js116/py42、`npm test` **114/114**（339.4s）；**t58 未重跑完整 npm/双 Node/Web/Desktop**，t54 114/114 与静态计数仅历史自测，t58 完整 npm 实际计数/结果待 t59/t43 核实。**完整英文 UI（t46 裁决 M1–M5）仍由 t49/t50/t52/t54 实现并有 t54 真机证据**，t58 仅测试正确性/view 恢复持久化；边界见当前验证状态与 [WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md) §8；不自行改矩阵 status。t47/t48 真实双 GUI/草稿恢复/OS 动作与真实配置页/双端视觉矩阵/hooks-skills 双向隔离证据已有，交 t43/t14 独立复验。**hosted native（最后中间状态）**：**t55 run `53084461492`（head `c2da919`）completed failure 保留失败历史/修复依据，不再作为当前最终 hosted 状态**——4 个 offline job 全 success（各 passed9）、native verify full **passed 12 / failed 1**：TUI、真实 Browser **23/23**、真实 Desktop 均 PASS，唯一 npm-test **112/114** 两失败（i18n 默认 locale 硬期望、wave2_edges.py:98 恢复后磁盘未写）；t58 已修对应根因，待 **t59 新 hosted run（head `9c2d211`）**，**t59 进行中/未判结果、不预判**；更早 t45 run `53072737720`（9d7e13e）failure、t53 run `53075810175` cancelled 作废、Round5 `0c3c8cc` run `53028922738` success 均仅历史。`t43` 独立最终验证、`t13` 最终独立审查、`t14` 整合/就绪、`t15` 发布准备未完成，**`BASE-09` 未闭合，不得称全矩阵已验证/完美兼容/可发布/所有 P0 pass**。残余：t55 hosted 实际 OSError 因旧代码吞错未入日志，根因由源码+本地真实 8.3 短路径复现支持，尚需 t59 直接确认；其他持久 OSError 若回退成功则落盘并标记，否则 recovery 明示未重置+原始原因，交 t61/t59。**测试隔离事故披露**：t49 首版调试探针 `{...fx.env, ...process.env}` 误叠 ambient 启动真实 profile，读取元数据并新建 `I18N-WARM-EN-49`、一次真实请求 HTTP 402 Insufficient Balance（无成功用量）；发现后最终探针仅 `fx.env`，t49 最终及 t52/t54/t58 证据均来自隔离 fixture，wet/真实 profile 数据不作验证证据；已备份并最小清理、复扫 0 命中，详见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)。旧 t57 的 339/338、npm 114 当时口径、t54 静态计数、t12 104、t42 106、t52 113、Round5 82/85、Round3 79 与旧包计数仅历史时点（设置字段 85 仍为 iCode 0.43.0 实测口径）。以下逐项对照 iCode 0.43.0 的 `MainSlashCommandRegistry`。在 iCode 标签可以直接输入命令。需要选择、填写参数、检查影响范围或确认的操作会打开放在 DSH 界面中的面板。旧文档中的 iCode 0.42.0、DSH Web 0.4.0-rc.1 及更早的旧测试/字段计数为历史口径，不作为当前支持或已验证证据。

新增操作、入口和终端交互差异见[入口核对表](ENTRY-AUDIT.md)。下表的覆盖范围以命令和主要路径为准。

## iCode TUI 一级界面对照

用 iCode 0.43.0 的 Textual 应用打开空会话、完成两轮本地对话并逐项查看侧栏、底栏和设置。下表给出在 DSH 界面中的对应操作。左上角切换后端，iCode 扩展只在选中 iCode 时生效。

| TUI | DSH Desktop / Web |
| --- | --- |
| 聊天、工作流 | 默认聊天，左上角「工作流」打开主面板。再点一次或按 Esc 回到聊天。 |
| 工作区、会话、对话目录 | DSH 工作区、搜索、会话列表和长对话定位。F1 或 `/sessions` 处理 iCode 原生历史，左侧会话菜单负责终端交接。 |
| 任务 | 会话面板按当前会话显示待办和后台命令。点待办或输入 `/tasks` 打开顶部「运行状态」。展开后台任务可查看输出和停止命令。 |
| 钩子、调试 | 「更多」中的「钩子记录」「调试事件」各自打开弹窗。支持筛选、实时刷新和详情，调试事件可暂停更新。 |
| 上下文、状态和用量 | DSH 输入框下的上下文和用量指示先显示摘要，浮层中的详情按钮打开弹窗。会话标题显示文件沙箱、执行中的钩子、原生工具数、运行状态或待处理请求。`/usage` 看跨会话统计。 |
| 模型、Agent、权限 | DSH 原有选择器。设置和表单用显示名及实际模型 ID 区分配置。模型菜单内增加管理模型和编辑 Agent 预设，分别对应 F4 和 F2。 |
| 编辑、文件、终端、发送、停止 | DSH 输入框和右侧栏。中断后由原发送按钮继续生成或续发队列。支持 `Ctrl+O`、`#`、`$`、`/`、`@`、`!` 和 `Ctrl+J`。 |
| 日志、指南、伙伴 | 左下角「更多」打开日志和指南。伙伴浮在输入框旁，拖动可换位置，点击打开详情。 |
| 主题和设置 | 左下角「更多」中的「iCode 设置」打开与 DSH 同布局的设置弹窗，Web 外观和终端配色分别管理。 |
| 轨迹、变更、压缩 | 会话顶部「执行轨迹」分析耗时、诊断、打开明细和导出。从右栏[「开始」](side-start.png)打开「顺便问」和「文件变更」。点输入框下的上下文百分比展开压缩历史入口。 |
| 插件和工具 | 左上「iCode 插件」管理 iCode 原生插件。左下角「更多」中的「DSH 工具」控制 DSH 插件工具的共享范围。 |

[主界面](home.png) · [输入命令](slash.png) · [设置](settings.png) · [逐轮回滚预览](undo.png)

## 28 条主界面内置命令

| 命令 | 在 iCode 标签中的行为 | 验收位置 |
| --- | --- | --- |
| `/new` | 在当前工作区开新聊天，保留已有对话。 | navigation、support |
| `/clear` | 确认后删除当前原生会话并新建。工作目录文件保留。 | navigation、native |
| `/exit` | 返回 DSH，保留 iCode 进程及其他正在运行的任务。 | navigation |
| `/resume` | 打开最近保存的聊天，也可以按原生 ID 或唯一前缀选择。 | activity |
| `/fork` | 从当前或指定轮次新建独立分支。成功后选择留在原会话、切换、复制恢复命令或交给新终端。 | extended、navigation、native |
| `/btw` | 在右侧「顺便问」提问、复制、引用选中内容、追问、取消、查历史，独立保存。 | icons、side、extended、activity |
| `/rename` | 会话信息弹窗或直接提供标题，清空恢复自动标题，可复制 ID 或打开存档目录。 | extended、review |
| `/sessions` | 查看轮数、大小和模型，搜索、打开、归档、重命名、删除、交还终端、请求空闲终端交接，跳转工作流历史。 | navigation、review、ownership、handoff、queue |
| `/theme` | 调整 DSH 深浅色、跟随系统和字号，单独预览、编辑及应用 iCode 终端主题。 | surfaces、editor、support |
| `/language` | 切换 DSH 语言并保存 iCode 的 `ui.locale` 设置；`/language` 与 iCode 设置外观语言统一：先持久化 `ui.locale` 再调用 DSH 官方 `locale.setLocale`；DSH `zh` 映射 `zh-Hans`，`en` 及 ja/es/fr/de/ru/pt/自定义均传 `en` 并使用英文插件字典、不回落中文；不直接改写 DSH 外壳。t49/t50/t52/t54 已实现完整中英字典（1744 键）、英文元数据/`docs/DETAIL.en.md`、后端原生消息本地化；t54 修复 official bound 权威优先与首屏/切换竞态（Web 写 official hint、Desktop 不预写跨进程瞬时 hint；显式热切换 1600ms 去抖后重建隔离 iframe）。t58 仅修测试默认断言与 view 恢复持久化，不改本项行为。真机 Web/Desktop 证据见 [WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md) §8；仍待 t59/t43 独立复验，边界见当前验证状态。 | surfaces、configuration |
| `/workspace` | 注册、切换、重命名、增加或移除附加目录、移除注册，保留本机文件。 | standard、navigation、native |
| `/chdir` | 更改当前会话的工作目录，浏览常用和最近目录，或将聊天切换至命名工作区。 | navigation、native |
| `/copy` | 按角色、条数或全部历史提取可见内容，剪贴板不可用时展示文本框。 | reports、activity |
| `/fold` | 展开或收起 DSH 的轮次、步骤、工具卡片，`/fold history` 按需读取 iCode 的压缩摘要和原始历史。 | reports、search |
| `/diff` | 在右侧按轮次查看改动、统一或并排差异，选择行、填写评论并插入草稿。 | side、support、native |
| `/rollback` | 预览反向差异和排除项，确认后仅回退对话、恢复所选文件或另存可用备份。 | extended、native |
| `/approval` | 手动、自动审核或跳过审批。支持查看审核意见、修改委派指令、授权范围及超时。 | navigation、activity、review |
| `/models` | 新建、复制、编辑、测试连接、发现模型、选用和删除，私密值留空可保留。 | blank、extended、configuration |
| `/buddy` | 孵化、查看、改名、抚摸、静音、等级和属性进度条、浮动头像、[28 种原版动画](buddy-species.gif)、[点击抚摸](buddy-pat.gif)与经验上限。伙伴模型按当前会话回复，失败时使用本地短句。 | reports、refinements、activity、test:tui |
| `/agents` | 切换和编辑本地 Agent，包括指令、模型、工具、审批、子 Agent、技能、记忆、MCP 和压缩。 | extended、navigation、configuration |
| `/reload` | 重新加载当前会话配置，更新模型、Agent、技能和快捷提示。 | admin、configuration、native |
| `/runtime` | 查看运行中的 Agent、模型、原生与 DSH 工具、记忆、MCP、技能、扩展和 Hook。 | reports、admin |
| `/usage` | 按日、周、小时、模型、配置、目录和调用来源分析用量，含日历周合计、趋势和缓存指标。 | reports、activity |
| `/settings` | 按本机 iCode 可持久化设置生成表单。当前基线 iCode 0.43.0 实测 **85 个**可持久化字段（测试精确锁定 85 键集合；旧 0.42.0 的 83 项为历史口径），可搜索设置、查看来源、重置及保存。即时项更新活跃宿主。 | extended、support、configuration |
| `/plugins` | 管理用户或工作目录范围的 iCode 插件，检查来源、预览变更、确认、配置、启停和移除。 | admin、configuration |
| `/workflow` | 发现、源码检查、七阶段校验与报告、运行目录、预览、绑定、流程图、运行、回答、重试、取消、继续、历史、回退和导出。 | extended、review、workflow、handoff |
| `/help` | DSH 中使用 iCode 的操作指南和快捷键。 | activity |
| `/man` | 本机内置命令手册、参数和扩展命令清单。 | reports、activity |

原生别名为 `/quit`、`/cd`、`/agent`、`/config`、`/details`。可用的技能、快捷提示和插件命令随工作区和配置动态变化。在 DSH 输入框键入 `/` 后输入名称片段来筛选命令，`/man` 查阅用法。

## 22 条扩展命令和其他操作

| 入口 | 能力及验收 |
| --- | --- |
| `/retry`、`/inject`、`/steer` | 重试中断或失败任务，补充重试说明，插入、撤回和立即调整指令。后端测试覆盖队列、重试等待、跳过等待和停止。「运行状态」可跳过正在执行的休眠，`activity` 核对 iCode 回执。 |
| `/tasks` | 查看进度、待办、工具参数和结果、子 Agent 调用树、暂停时的重试和中止、运行中命令转后台、输出和停止。可复制日志路径，分别隐藏或恢复已结束的命令和钩子。 |
| `/tools` | DSH 工具按会话授权，主会话、子 Agent 和工作流可分别控制。**当前默认 `default-closed`**：无显式 `allow` 时不暴露任何 DSH 工具（t12 于 `b196` 真机默认探针确认 `/tools`、runtime、模型零 `dsh_*`、`items:[]`、`mode: default-closed`、`allow:null`；t39 起取消对自报 `host:'independent'` 的未知/第三方工具默认信任，仅显式 `allow` 可授权），`deny` 优先。**默认关闭时面板为空并明确提示不能在面板内自助开启，需管理员在 `tools.yml`/DSH 配置补丁中显式 `tools.allow` 后刷新/重启（W2-R-01）**。t12 发现安全模式诊断被清空/误归因（F-05）；t42 已修复并自测真实安全模式探针 exit0（工具零泄漏、终端可读拒绝、DSH/iCode 原生对话可用），仍待 t43 独立复验。iCode agentless 桥遇 DSH each-ask 返回 `APPROVAL_UNAVAILABLE` fail closed、不执行 body，可见诊断在 `/tools`/trace/Host 日志；allowed-once 仅 DSH 自有 Agent 路径正向证据；真实审批/guard/hook、真实附件/offload 回传已由 t12 独立重跑 host 探针 exit0；超时以受控短超时（fixture 250ms / iCode 1s）与取消验证，生产 300s 未端到端等满。未知第三方显式 allow 风险仍属合同边界，不写成全部已验证。 |
| `/permission` | 兼容 DSH 底部权限选择器，选择自动或跳过审批时保留确认。 |
| `/trajectory`、`/export`、`/logs` | 响应和计算关键路径、等待和耗时定位、只读浏览原始 `session.json`，导出 JSON、Perfetto、CSV 等，下载 iCode 会话 ZIP、复制 Markdown。 |
| `/history`、`/editor` | 查找提示历史，用标准、Emacs 或 Vim 键位编辑草稿、导入任务文本、查找文字、移动和预览文件、图片及会话等引用。支持关闭提示历史。 |
| `/diagram`、`/guide`、`/diagnostics` | 离线查看聊天中的 Mermaid 子集，浏览本机中英文指南，按模块和级别过滤当前进程日志。 |
| `/migrate` | 预览并复制原生会话。跳过活动、繁忙及已存在条目，保留源，结果可下载。 |
| `/skills`、`/shortcuts`、`/hooks` | 管理项目与全局文件，处理快捷提示参数和命令确认，查看 Hook 来源、诊断、执行和确认。 |
| `/mcp` | Agent 的 MCP 服务配置、连接检查及从其他客户端导入。导入时可选条目，默认禁用。测试实际启动本机 stdio MCP 服务并调用工具。 |
| `/sandbox`、`/grants` | 沙箱状态、探测、授权及审批基线。支持与否由本机 iCode 和操作系统决定。 |
| `/rsi` | RSI 任务管理、评测、优化、演化树和候选配置。验证了隔离环境下的模拟流程。 |
| 输入框和侧栏 | 文本、文件、图片、`@` 文件、会话和插件引用、`#` Agent、`$` 模型、`!` 终端、上下文、搜索、已读状态、反馈、Git 分支、通知。 |
| 快捷键 | `Ctrl+Alt+,`、`Ctrl+,` 或 `Ctrl+Alt+I` 设置，`Ctrl+G` 收放侧栏，`Ctrl+R` 提示历史，`Ctrl+O` 编辑，`Ctrl+J` 换行，`Ctrl+B` 停止，`Ctrl+T` 将运行中的命令转后台，`Ctrl+Alt+P` 文件树。F1、F2、F4、F6、F8、F9、F10、F12 分别对应会话、Agent、模型、日志、指南、终端配色、设置、执行轨迹。浏览器可能保留部分快捷键，可用相应菜单、任务面板或斜杠命令。 |

![工作流预览和节点检查](graph.png)

## 如何复验

在解压后的插件目录运行以下测试。准备环境参见 [README](../README.md)。

- `npm test` / 当前计数（t58 `9c2d211`）：**t58 当前已确认的是 offline strict 与定向/相关证据**——Node24.22.3 offline strict exit0 **passed9/failed0/warnings0/skipped0**：static-js **116**、static-python **43**（新增测试探针 `tests/fixtures/i18n_defaults.py`）、package **340 ZIP / 339 tgz** 两次摘要一致、tests-core **17/17**、tests-ci **9/9**。t58 本地 `tests/i18n.test.js`+`tests/refinements.test.js` **16/16 exit0**；`wave2_edges.py` exit0（保留原严格 line88-114，新增首次重试、持续 native→回退、两阶段失败、备份失败、Windows 真实 8.3 短路径回退）；相关 wave2-dsh/configuration/backend/support **25/25 exit0**。**t58 未重跑完整 `npm test`/双 Node/Web/Desktop**；完整 `npm test` 最后一次实测为 **t54 `c2da919` 的 114/114（339.4s，历史自测）**，t54 时点静态定义 114 同为历史；t58 改动后最终完整 npm 实际计数/结果由 **t59/t43** 核实，不预判。旧 t57 的 339 ZIP/338 tgz、static-python 42、npm 114 当时口径，以及 t12 104、t42 106、t52 113、旧包 262/261、265/264、Round5 82/85、Round3 79 等均仅历史时点，不适用当前。覆盖前端脚本、后端、工具与兼容证据。
- `npm run test:tui` 使用本机 iCode 的 Textual 无窗口模式，核对聊天和工作流切换、侧栏各页、快捷键、斜杠菜单、设置分组和回复中的操作。
- `npm run test:browser` 逐组启动真实 DSH Web、Chrome 和 iCode。`missing-icode` 单独模拟 iCode 不可用。可用 `npm run test:browser -- tabs layout entries activity` 复测主界面。
- `npm run test:desktop` 在 Windows 正式应用内验证独立插件配置、双后端、原生按键、窗口操作、会话恢复、审批和侧栏。表中的其他测试组针对共享后端及 Web 客户端。平台差异见[桌面操作](DETAIL.md)。

| 浏览器组 | 验收内容 |
| --- | --- |
| tabs | 会话顶部三个常用标签、运行事件筛选、底部两个摘要和三个详情弹窗、DSH 轨迹、五种轨迹下载、阅读时延后刷新、草稿和切换恢复、手机溢出菜单 |
| icons | 检查 DSH 主题实际绘制的图标、悬停提示、复制反馈、选中引用、键盘追问、输入法、发送与停止，以及浅色和深色下的消息与按钮样式 |
| layout、entries | 与 DSH 设置弹窗对照、**85 个字段**（iCode 0.43.0 精确键集合）、桌面和手机布局、侧栏、草稿、菜单、快捷键、逐轮撤回和后端隔离 |
| standard、installed、missing-icode | 双后端切换、工具审批、重启恢复、常驻安装和移除、缺少 iCode 时回到 DSH |
| commands | 从 DSH 输入框逐个执行 55 个固定命令名，核对本地面板和操作，检查命令不会误作普通提示发送 |
| side | 「开始」页入口、键盘打开、复用标签、右栏随会话及后端切换、草稿保留、手机侧边弹窗、会话信息、恢复自动标题及沙箱状态 |
| extended、blank | 顺便问、回滚、分支、工作流检查和恢复、模型与 Agent 编辑、空配置首次启动 |
| admin、tools、activity | 本机插件、技能、Hook、RSI 模拟、原生子 Agent 使用 DSH 工具、待办、真实钩子回执和原生后台任务卡 |
| media、surfaces、editor | 图片回退和模型切换、工具多媒体回执、文件浏览、终端、主题、草稿编辑与预览、快捷选择 |
| navigation、handoff | 切换工作区、引用会话、原生 CLI 续写、忙碌或空闲交接、草稿和附件保留、独立工作流目录 |
| queue、reports | 搜索、排队编辑、停止和续发、原生继续生成、重试与刷新、用量、轨迹、导出、实际压缩和展开原始记录 |
| support、review | 文件差异批注、提示历史、迁移、指南、通知、流程图、自动审核、删除当前会话后续聊 |

## 验收边界

- [后端测试](../tests/) 与 [浏览器场景](../tests/run-web.js) 使用临时目录及本机回环模型。命令测试检查每条固定命令的名称与入口，功能用例检查主要执行路径。并非每个可选参数、主题组合和远端提供商均逐一运行。
- 验收针对本机 DSH Desktop 和 Web 所有者窗口。DSH TUI 和远程访客不在本次范围内。账号、电脑操作与定时任务由 DSH 原标签提供。插件直接使用原生 iCode 后端，依赖 ACP 的外部 Agent 不在选择列表。
- 浏览器端和 iCode 终端的界面各有外观和语言设置。iCode 终端专用的键位、字体渲染等设置由 iCode TUI 使用。通知测试验证到浏览器接口，真实系统弹窗和声音取决于浏览器设置。**完整英文 UI（t46 M1–M5）仍由 t49/t50/t52/t54 实现并有 t54 真机证据**：英文元数据/详情 `docs/DETAIL.en.md`、DSH 官方 Locale 的 1744 个 zh/en 插件字典键、后端原生消息/指南/手册/错误本地化、`/language` 与 DSH locale 一致不改外壳；边界：英文详情为浓缩改写版、显式热切换 1600ms 去抖后仅重建隔离 iframe 刷新模块常量（外层 DSH React 即时重渲染不重载）、Desktop outer/inner 启动瞬时 official 可短暂不同、旧文档历史诊断不原地重翻（新文档按收敛语言生成）。t58 仅修测试默认 locale 断言与 view 恢复持久化，不改 UI 行为；t54 真机证据见 [WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md) §8，t58 完整真机/双 Node/npm 复验待 t59/t43；最终关闭 F-04/相关矩阵项由 t43/t14 独立复验决定。当前测试证据均来自隔离 fixture；t49 首版调试探针事故及最小清理见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)（wet 数据不作证据）。
- 本机 Windows 上 iCode 0.43.0 缺少可用的原生文件沙箱后端。已测试强制启用时拒绝启动和允许降级时给出提示。未验证其他系统的内核隔离。
- 尚未逐个连接外部模型、远程 MCP 或真实第三方插件服务，也未执行付费 RSI 优化。测试重现的是本机可控场景，不承诺第三方网络或版本组合的可用性。

**当前验证状态（2027-01-01，t60 最后中间刷新；产品/测试代码 t58 `9c2d211`，父 t55 失败文档 `06b3b71`；详见 [t54 i18n 报告](compat/WAVE2-I18N-FRONTEND.md) §8、[t50 后端报告](compat/WAVE2-I18N-BACKEND.md) §7、[t58 view 修复记录](compat/WAVE2-ICODE.md) §6、[t46 F-04 裁决](compat/ROUND5-DECISIONS.md)、[NATIVE-CI-EVIDENCE](compat/NATIVE-CI-EVIDENCE.md)（t55 历史/t59 待补）与 [事故披露](compat/TEST-ISOLATION-INCIDENT.md)）**：**t58 同一最终字节本地自测/offline strict（不写成最终通过；完整 npm/双 Node/真机复验待 t59/t43）**：Node24.22.3+干净 iCode0.43 `tests/i18n.test.js`+`tests/refinements.test.js` **16/16 exit0**；`wave2_edges.py` exit0（原严格 line88-114 保留+首次重试/持续 native→回退/两阶段失败可见/备份失败/Windows 真实 8.3 短路径回退，真实原生 writer 失败后回退落盘 `{}`）；相关 wave2-dsh/configuration/backend/support **25/25 exit0**；offline strict exit0 **passed9/failed0/warnings0/skipped0**：static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**。**t58 两项修复**：A) i18n 默认 locale 测试改为真实 native `normalize_locale('system')` 动态 actual + simulate en-US/zh-CN/不可用；默认断言与 en 或 zh-Hans 的兼容消息/默认标签对应、en 无 CJK，显式/持久/ja 回退保留，产品未改默认；B) view.json 损坏恢复写失败不再静默：Windows 8.3 短路径原生 `SecureFileError` 在 replace 前被旧 `_recover_view except OSError: pass` 吞掉；现 native owner-only 3 次短退避重试，持续失败仅 UI view.json 同目录 mkstemp+fsync+`replace_with_retry` 原子回退，最终失败抛 `ViewWriteError(EIO)`；备份失败原文件不动并明示未重置、写失败保留备份/原 corrupt 并明示未重置、成功保留严格文案+回退标记、二次写失败可见；英文诊断无 CJK；不改 UI 行为/产品默认。**t54 `c2da919` 已记录真机/自测证据（历史代码/时点）**：真实 Web **23/23 exit0（697.5s）**、真实 Desktop **exit0（79.2s，13组）**；i18n 探针 exit0（55.5s/55.8s，`REAL_GUI_I18N_OK`/`REAL_DESKTOP_I18N_OK`，边界见 t54报告§8）；offline 339 ZIP/338 tgz、static-js116/py42；`npm test` **114/114**（339.4s）。**t58 未重跑完整 npm/双 Node/Web/Desktop**；t54 的 114/114 与静态计数 114 仅历史自测；t58 最终完整 npm 计数/结果由 t59/t43 核实。**完整英文 UI（t46 M1–M5）仍由 t49/t50/t52/t54 实现并有 t54 真机证据**，t58 仅测试正确性/view 恢复持久化；边界：英文详情浓缩改写版、显式热切换 1600ms 去抖后重建隔离 iframe（外层 DSH React 不重载）、Desktop outer/inner 启动瞬时 official 可短暂不同、旧文档历史诊断不原地重翻而新文档按收敛语言生成；不自行改矩阵 status。t47/t48 真实双 GUI/草稿/OS 动作与真实配置页/双端视觉矩阵/hooks-skills 双向隔离证据已有，交 t43/t14 独立复验；存储隔离为同源功能边界**非安全沙箱**。**hosted native（最后中间状态）**：**t55 run `53084461492`（head `c2da919`）completed failure 保留失败历史/修复依据，不再作为当前最终 hosted 状态**——4 个 offline job 全 success（各 passed9）；native verify full **passed 12 / failed 1**：TUI、真实 Browser **23/23**、真实 Windows Desktop PASS，唯一 `npm-test` **112/114** 两失败（i18n 默认 locale 硬期望、`wave2_edges.py:98` 恢复后磁盘未写）；t58 已修对应根因，待 **t59 新 hosted run（head `9c2d211`）**，**t59 进行中/未判结果、不预判**，结果由 t51 填入。更早 t45 run `53072737720`（9d7e13e）failure、t53 run `53075810175` cancelled 作废、Round5 `0c3c8cc` run `53028922738` success 均仅历史。`t43` 独立最终验证、`t13` 最终独立审查、`t14` 整合/就绪、`t15` 发布准备未完成，**`BASE-09` 未闭合，不得称完美兼容/可发布/全部 verified/所有 P0 pass**。**残余**：t55 hosted 实际 OSError 因旧代码吞错未入日志，根因由源码+本地真实 8.3 短路径复现支持，尚需 t59 直接确认；其他持久 OSError 若回退成功则落盘并标记，两阶段失败则明示未重置+原始原因，交 t61/t59。**隔离事故**：t49 首版调试探针 `{...fx.env, ...process.env}` 误启动真实 profile，读取元数据并新建 `I18N-WARM-EN-49`、一次请求 HTTP402 Insufficient Balance 无成功用量；后仅 `fx.env`，t49 最终及 t52/t54/t58 证据全隔离 fixture；已备份+最小清理+复扫0，wet 数据不作证据，详见 TEST-ISOLATION-INCIDENT.md。F-06 存储隔离为同源功能边界非安全沙箱。旧 t57 的 339/338、npm 114 当时口径、t54 静态计数、t12/t42/t52/Round5 旧包与旧 run/事故文档只作历史时点保留。本表只列功能覆盖与验收位置，不表示每个可选参数、主题组合或旧版均已验证；旧 Round5/0c3c8cc PASS 与 Round3/4 旧口径仅见各自历史报告，不再代表当前状态。
