# iCode 功能核对表

当前适用基线为 dsh-icode 0.3.0、DSH Desktop 0.4.0-rc.2、DSH Web 0.4.0-rc.2（bundled CLI，真实 Chrome 实测）、iCode（iCode-TUI）0.43.0，受支持 Node 为 `^24.22.3 || >=26.13.1`。**Round 5 已在产品/测试代码 `0c3c8cc` 上以官方 Node 24.22.3 与 26.13.1 双版本完成 `full` 13/13（npm test 82/82、TUI、Web 23/23、Desktop PASS），Wave 1 门禁 PASS（适用 P0 25/25、必达 P1 56/56），托管 native run 53028922738 success**；当前 HEAD `4876fbd`（t39 修 W1-R-01..13 并新增回归）尚未重跑完整 full/Desktop/Node26/托管 CI，最终 HEAD 以 t40/t12 为准；`BASE-09` 最终发布门禁未到、Wave 2 剩余项待后续，不等于全矩阵已验证或可发布。以下逐项对照 iCode 0.43.0 的 `MainSlashCommandRegistry`。在 iCode 标签可以直接输入命令。需要选择、填写参数、检查影响范围或确认的操作会打开放在 DSH 界面中的面板。旧文档中的 iCode 0.42.0、DSH Web 0.4.0-rc.1 及更早的旧测试/字段计数为历史口径，不作为当前支持或已验证证据。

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
| `/language` | 切换 DSH 语言，也提供 iCode 的 `ui.locale` 设置。插件扩展面板主要使用中文。 | surfaces、configuration |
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
| `/tools` | DSH 工具按会话授权，主会话、子 Agent 和工作流可分别控制。**当前默认 `default-closed`**：无显式 `allow` 时不暴露任何 DSH 工具（Round 5 真机默认探针在 `0c3c8cc` 上确认 `/tools`、runtime、模型零 `dsh_*`；t39 `4876fbd` 进一步取消对自报 `host:'independent'` 的未知/第三方工具默认信任，仅显式 `allow` 可授权），`deny` 优先。iCode agentless 桥遇 DSH each-ask 返回 `APPROVAL_UNAVAILABLE` fail closed、不执行 body，可见诊断在 `/tools`/trace/Host 日志；allowed-once 仅 DSH 自有 Agent 路径正向证据；真实审批/guard/hook、真实附件/offload 回传已有 Round 5 探针证据；超时以受控短超时（fixture 250ms / iCode 1s）与取消验证，生产 300s 未端到端等满。未知第三方显式 allow 风险仍属合同边界，不写成全部已验证。 |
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

- `npm test`：**Round 5 在 `0c3c8cc` 上用官方 Node 24.22.3 与 26.13.1 实测 82/82**；当前 HEAD `4876fbd`（t39）新增回归后静态计数为 **85 项**（`tests/refinements.test.js` +1、`tests/review-fixes.test.js` +2），t39 未重跑全量 npm test，最终计数与通过以 t40/t12 为准。更早的测试计数口径为历史，不适用当前。覆盖前端脚本、后端、工具与兼容证据。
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
- 浏览器端和 iCode 终端的界面各有外观和语言设置。iCode 终端专用的键位、字体渲染等设置由 iCode TUI 使用。通知测试验证到浏览器接口，真实系统弹窗和声音取决于浏览器权限及系统设置。
- 本机 Windows 上 iCode 0.43.0 缺少可用的原生文件沙箱后端。已测试强制启用时拒绝启动和允许降级时给出提示。未验证其他系统的内核隔离。
- 尚未逐个连接外部模型、远程 MCP 或真实第三方插件服务，也未执行付费 RSI 优化。测试重现的是本机可控场景，不承诺第三方网络或版本组合的可用性。

**当前验证状态（Round 5，产品/测试代码 `0c3c8cc`，HEAD `24f8e41`；t39 后待最终复验）**：官方 Node 24.22.3 与 26.13.1 上受支持 Node `full --require-supported-node` 均 13/13 PASS、0 FAIL、0 SKIP（`npm test` 82/82、TUI、真实 Web 23/23、真实 Windows Desktop 全场景、PTY）；托管 windows-latest native run 53028922738（head `0c3c8cc`）success，托管 offline 四 job 与最终 push run 亦 success。**Wave 1 门禁 PASS**：Wave 1 适用 P0 25/25（不含最终发布门禁 `BASE-09`）、Wave 1 必达 P1 56/56；全部 P0 为 25 pass / 0 fail / 1 blocked（仅 `BASE-09` final gate，未到），Wave 2 的 8 个 P1 与剩余 P2/中低项待后续，**尚未最终发布/未完成最终独立审查**。t9 审查（`d2d4791`）为 needs_revision；t39 `4876fbd` 已补 W1-R-01..13（W1-R-03 由本轮用户文档更新关闭）并新增回归；当前 HEAD 的 `npm test` 测试定义静态计数为 **85 项**（Round 5 在 `0c3c8cc` 为 82/82），t39 未重跑完整 full/Desktop/Node26/托管 CI，最终 HEAD 以 t40/t12 为准。本表只列功能覆盖与验收位置，不表示每个可选参数、主题组合或旧版均已验证；“未来前向兼容原则”不是当前支持；Round 3/Round 4 的 FAIL/blocked 旧口径仅见各自历史报告，不再代表当前状态。
