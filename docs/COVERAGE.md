# iCode 功能核对表

当前适用基线为 dsh-icode 0.3.0、DSH Desktop 0.4.0-rc.2、DSH Web 0.4.0-rc.2（bundled CLI，真实 Chrome 实测）、iCode（iCode-TUI）0.43.0，受支持 Node 为 `^24.22.3 || >=26.13.1`。**最终产品/测试代码内容为 t61 `e4d00f24`**（父 t60 文档 `dc649219`；祖先 t58 `9c2d211`、t55 文档 `06b3b71`、t54 `c2da919`、t56 `b16ccd2`、t52 `3a86ec3`、t50 `83d0ec8`、t49 `9d7e13e` 等）。**t62 最终 hosted native 已全绿**：repo/run head=`4479ba52`（t59 失败证据 docs-only；父/代码内容 `e4d00f24`），真实手派 workflow_dispatch run **53091293554**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>）completed/success，5 job 全 success；t62 证据文档 `38ba9e7` 与本次 t51 用户文档均 **docs-only**，代码内容仍是 `e4d00f24`。t62 实测：offline **4/4** job 全 success，每份 **passed9/failed0/warnings0/skipped0**（static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**）；native `verify full` **passed 13 / failed 0 / warnings 0 / skipped0**：`npm test` **114/114**（tests114/pass114/fail0/skipped0）、真实 TUI PASS（TUI reference complete）、真实 Chrome/bundled DSH Web **Browser suites passed 23/23** 全 PASS（含 t59 失败的 missing-icode、extended 均转绿）、真实 Windows Desktop 全场景 PASS（含 PTY；entry-desktop 90128ms）；托管实际版本齐全（Node24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0、DSH CLI/Desktop0.4.0-rc.2 等），verify warnings0/failed0/skipped0；GitHub 平台 Node20 deprecation/punycode 提示非 verify warning。**t62 按 NATIVE 记录关闭 BASE-03/BASE-04 最终 hosted native 证据缺口**，但不替代 **t43 独立最终验证**（双 Node full、全部真机探针、最终 HEAD 绑定）、t13 最终独立审查、t14 整合追溯/就绪、t15 发布准备；**BASE-09 未闭合；不得称全部已验证/全部 verified/完美兼容/可发布/已发布/全矩阵已验证/所有 P0 pass/已建 tag 或 Release**。**完整英文 UI（t46 M1–M5）由 t49/t50/t52/t54 实现并有已记录真机证据**：t54 `c2da919` 真实 Web 23/23、Desktop 13组、两 i18n 探针、offline 339 ZIP/338 tgz、npm 114/114 仍为已记录自测、t43 待独立复验；边界英文详情浓缩改写版、显式热切换 1600ms 去抖后仅重建隔离 iframe 刷新模块常量（外层 DSH React 不重载）、Desktop outer/inner 启动瞬时 official 可短暂不同、旧文档历史诊断不原地重翻而新文档按收敛语言生成；不自行改矩阵 status。t47/t48 真实双 GUI/草稿/OS 与配置页/双端视觉矩阵/hooks-skills 双向证据已有，待独立复验。**历史失败与修复链**：t59 run **53088447404**（head `9c2d211`）failure——offline 4/4、TUI/Desktop PASS，`verify full` passed11/failed2：npm **113/114** 唯一失败 `wave2_edges.py:143 retry_calls`（actual3 vs expected2，t58 mock 第二次仍依赖宿主 native，hosted 8.3/ACL 继续 OSError 走回退；测试假设非产品 retry 缺陷）；Browser **21/23** 失败 `missing-icode`（goto 18s 超时）、`extended`（fork 精确中文消息 18s 等待超时；测试等待假设）；t58 i18n 默认断言与 line98 恢复写盘在 hosted 生效；**t61 `e4d00f24`** 修 retry mock 第二次确定性 `Path.write_text(payload)`（calls==2/无 fallback/磁盘 `{}`/备份/无 lock 断言保留）、web.js 仅 goto 显式 60000ms（默认 18s 与断言之保留）、web-extended 仅 fork 精确中文「已创建 iCode 分支」waitFor 60000ms（不删/不切语言/不放宽）；t61 本地 wave2_edges exit0、i18n+refinements 16/16、offline strict passed9、真实 Web missing-icode/extended 2/2 exit0，t62 hosted 直接验证转绿。t55 run **53084461492**（head `c2da919`）failure 仅 npm **112/114** 两失败（i18n 默认 locale 硬期望 + wave2_edges line98 view 恢复磁盘未写），t58 `9c2d211` 修 A 默认断言按真实 native `normalize_locale('system')` 动态 actual+simulate en/zh/不可用（产品默认未改）与 B（根因 Windows 8.3 短路径下原生 `_windows_secure_open` 对长 final_path 与短 abspath 比较失败，在 replace 前抛 `SecureFileError`（OSError 子类，errno/winerror=None）；旧 `_recover_view` 的 `except OSError: pass` 吞掉却称已重置）native owner-only 3次重试、仅 UI view 同目录 mkstemp+fsync+`replace_with_retry` 原子回退、最终失败抛 `ViewWriteError(EIO)` 永不静默、备份/写失败明示未重置、成功保留旧严格文案+回退标记、英文诊断无 CJK；t62 hosted 直接通过。更早 t45 run **53072737720**（`9d7e13e`）failure、t53 run **53075810175** cancelled 作废、Round5 `0c3c8cc` run **53028922738** success 均仅历史，保留不删改、不外推。**测试隔离事故披露**：t49 首版调试探针 `{...fx.env, ...process.env}` 误叠 ambient 启动真实 profile，读取元数据并新建 `I18N-WARM-EN-49`、一次真实请求 HTTP 402 Insufficient Balance（无成功用量）；发现后最终探针仅 `fx.env`，t49 最终及 t52/t54/t58/t61 本地证据来自隔离 fixture、t62 为 GitHub 托管一次性 runner 证据，wet/真实 profile 数据从未作验证证据；已备份并最小清理、复核（复扫）0命中，详见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)。**关键残余/合同边界**：真实已登录账号、第三方远程 MCP/真实第三方插件、付费 RSI 优化/真实外部模型等未实测（合同外部服务边界）；生产 300s 审批超时未端到端等满（仅受控短超时/取消与 fail-closed 验证，DSH 生产审批 UI 无内建超时）；Electron 冻结父桥/VM 降级、agentless each-ask fail-closed、i18n 热切换重建/英文详情浓缩等按合同与 owner 报告保留；不把这些写成全部实测/全部 verified。旧 t60/t57 中间状态与计数、t54 真机/npm 114 历史自测、t59/t55/t45 失败、t53 cancelled、t12/t42/Round5 旧计数仅历史时点（设置字段 85 仍为 iCode 0.43.0 实测口径）。以下逐项对照 iCode 0.43.0 的 `MainSlashCommandRegistry`。在 iCode 标签可以直接输入命令。需要选择、填写参数、检查影响范围或确认的操作会打开放在 DSH 界面中的面板。旧文档中的 iCode 0.42.0、DSH Web 0.4.0-rc.1 及更早的旧测试/字段计数为历史口径，不作为当前支持或已验证证据。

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
| `/language` | 切换 DSH 语言并保存 iCode 的 `ui.locale` 设置；`/language` 与 iCode 设置外观语言统一：先持久化 `ui.locale` 再调用 DSH 官方 `locale.setLocale`；DSH `zh` 映射 `zh-Hans`，`en` 及 ja/es/fr/de/ru/pt/自定义均传 `en` 并使用英文插件字典、不回落中文；不直接改写 DSH 外壳。t49/t50/t52/t54 已实现完整中英字典（1744 键）、英文元数据/`docs/DETAIL.en.md`、后端原生消息本地化；t54 修复 official bound 权威优先与首屏/切换竞态（Web 写 official hint、Desktop 不预写跨进程瞬时 hint；显式热切换 1600ms 去抖后重建隔离 iframe）。t58 仅修测试默认断言与 view 恢复持久化，t61 仅修测试 mock/等待，均不改本项 UI 行为；t62 最终 hosted 全绿。真机 Web/Desktop 证据见 [WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md) §8/§9；仍待 t43 独立复验，边界见当前验证状态。 | surfaces、configuration |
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

- `npm test` / 当前计数（最终 t62 hosted，代码 `e4d00f24` / run head `4479ba52`）：真实手派 GitHub hosted run **53091293554** completed/success，offline **4/4** 每份 **passed9/failed0/warnings0/skipped0**：static-js **116**、static-python **43**、package **340 ZIP / 339 tgz** 两次摘要一致可重现、tests-core **17/17**、tests-ci **9/9**；native `verify full` **passed 13 / failed 0 / warnings 0 / skipped0**：`npm test` **114/114 exit0**（tests114/pass114/fail0/skipped0）、Browser **23/23**、TUI PASS、真实 Desktop PASS。`npm test` 最后一次本地全量实测为 t54 `c2da919` **114/114（339.4s，历史自测）**，t54 时点 21 个顶层测试静态 114 同为历史；t59 为 **113/114**（唯一失败 retry_calls，已由 t61 修复并在 t62 hosted 通过）、Browser **21/23**（missing-icode/extended 已由 t61 修复并在 t62 hosted 通过），t55 为 **112/114**（两项已由 t58 修复并 hosted 通过），均只作历史/修复依据。旧 t60/t57 的 offline 计数、t12 104、t42 106、t52 113、旧包 262/261、265/264、Round5 82/85、Round3 79 等仅历史时点，不适用当前。覆盖前端脚本、后端、工具与兼容证据。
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
- 浏览器端和 iCode 终端的界面各有外观和语言设置。iCode 终端专用的键位、字体渲染等设置由 iCode TUI 使用。通知测试验证到浏览器接口，真实系统弹窗和声音取决于浏览器设置。**完整英文 UI（t46 M1–M5）仍由 t49/t50/t52/t54 实现并有 t54 已记录真机证据**：英文元数据/真实英文详情 `docs/DETAIL.en.md`、DSH 官方 Locale 的 1744 个 zh/en 插件字典键、后端原生消息/指南/手册/错误本地化、`/language` 与 DSH locale 一致不改外壳；边界：英文详情为浓缩改写版、显式热切换 1600ms 去抖后仅重建隔离 iframe 刷新模块常量（外层 DSH React 即时重渲染不重载）、Desktop outer/inner 启动瞬时 official 可短暂不同、旧文档历史诊断不原地重翻而新文档按收敛语言生成。t58 仅修默认 locale 测试断言/view 恢复持久化，t61 仅修 retry mock/两处慢载等待，均不改 UI 行为；t54 真机证据见 [WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md) §8/§9，t62 hosted 直接验证通过；最终关闭 F-04/相关矩阵项由 t43/t14 独立复验决定。当前 t49/t52/t54/t58/t61 本地证据来自隔离 fixture，t62 为 GitHub 托管一次性 runner；t49 首版调试探针事故及最小清理见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)（wet 数据不作证据）。
- 本机 Windows 上 iCode 0.43.0 缺少可用的原生文件沙箱后端。已测试强制启用时拒绝启动和允许降级时给出提示。未验证其他系统的内核隔离。
- 尚未逐个连接外部模型、远程 MCP 或真实第三方插件服务，也未执行付费 RSI 优化。测试重现的是本机可控场景，不承诺第三方网络或版本组合的可用性。

**当前验证状态（2027-01-01，t51 最终刷新；最终产品/测试代码内容 t61 `e4d00f24`；t62 证据 docs `38ba9e7`；详见 [NATIVE-CI-EVIDENCE](compat/NATIVE-CI-EVIDENCE.md) §0/§14、[CI 文档](compat/CI.md) §0.2、[t54 i18n 报告](compat/WAVE2-I18N-FRONTEND.md) §8/§9、[t50 后端报告](compat/WAVE2-I18N-BACKEND.md) §7、[t58/t61 修复记录](compat/WAVE2-ICODE.md) §6/§7、[t46 F-04 裁决](compat/ROUND5-DECISIONS.md)、[事故披露](compat/TEST-ISOLATION-INCIDENT.md)）**：**最终 HEAD/代码绑定**：repo HEAD `38ba9e7`（t62 证据 docs）→父 `4479ba52`（t59 失败证据 docs-only，即 hosted run head）→父 `e4d00f24`（t61 code/tests 修复，代码内容）；`git diff e4d00f24..4479ba52` 仅 NATIVE/CI 两文档；t62 与 t51 文档均 docs-only。**t62 最终 GitHub hosted 原生全绿**：手派 workflow_dispatch run **53091293554**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>）completed/success，5 job 全 success；run.head_sha=`4479ba52`（含 t59 docs；代码=e4d00f24），未复用 t59/旧 run。offline **4/4**：每份 `passed9 failed0 warnings0 skipped0`（static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**）；native verify full **passed 13 / failed 0 / warnings 0 / skipped0**：`npm test` **114/114 exit0**（tests114/pass114/fail0/skipped0）、`entry-tui` PASS（TUI reference complete）、`entry-browser` PASS（Browser suites **23/23** 全 PASS、无 Failed）、`entry-desktop` PASS 90128ms（真实 Windows Desktop 全场景含 PTY exit0）；实际版本 Node24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0、DSH CLI/Desktop0.4.0-rc.2 等齐全；verify warnings0/fail0/skip0，GitHub 平台 Node20 deprecation/punycode 提示非 verify warning。**t62 按 NATIVE 记录关闭 BASE-03/BASE-04 最终 hosted native 证据缺口；但不替代 t43 独立最终验证（双 Node full、全部真机探针、最终 HEAD 绑定）、t13 最终独立审查、t14 整合追溯/就绪、t15 发布准备；BASE-09 未闭合，不得称全部已验证/全部 verified/完美兼容/已发布/可发布/所有 P0 pass/已建 tag 或 Release。** **历史失败与修复链**：t59 run **53088447404**（head `9c2d211`）failure——offline 4/4、TUI/Desktop PASS，`verify full` passed11/failed2：npm **113/114** fail1 `wave2_edges.py:143 retry_calls`（实际3期望2；t58 mock第二次仍调用宿主 native，hosted 8.3/ACL下继续OSError走回退；测试假设非产品retry缺陷）；Browser **21/23** fail missing-icode（goto 18s超时）与 extended（fork精确中文消息18s等待超时；测试等待假设、无产品根因证据）；t58 已使 i18n 默认断言与 line98 恢复写盘 hosted 通过。**t61 `e4d00f24`** 修复：retry mock 第二次确定性 `Path.write_text(payload)` 成功不依赖宿主 native（`calls==2`、无 fallback、磁盘 `{}`、备份原字节、无 lock 等原断言保留）；`tests/web.js` 仅 `page.goto` 显式 60000ms 预算（默认18s与全部断言/抛错保留）；`tests/web-extended.js` 仅 fork 精确中文「已创建 iCode 分支」waitFor 60000ms（不删、不切语言、不放宽）；仅改测试/fixture/报告，不改 src/backend/产品逻辑；本地 wave2_edges exit0、i18n+refinements 16/16、offline strict passed9、真实 Web missing-icode/extended 2/2 exit0，t62 hosted 直接验证两项转绿且 retry 测试通过。t55 run **53084461492**（head `c2da919`）failure 仅 npm **112/114** 两失败（i18n 默认 locale 硬期望 + wave2_edges line98 view 恢复磁盘未写），**t58 `9c2d211`** 修复 A 默认断言按真实 native `normalize_locale('system')` 动态 actual+simulate en/zh/不可用（产品默认未改）与 B view 恢复 native owner-only 3次重试、仅 UI view 同目录 mkstemp+fsync+`replace_with_retry` 原子回退、最终失败抛 `ViewWriteError(EIO)` 永不静默、备份/写失败明示未重置、成功保留旧严格文案+回退标记、英文诊断无 CJK；t62 hosted 直接通过。更早 t45 run **53072737720**（9d7e13e）failure、t53 run **53075810175** cancelled 作废、Round5 `0c3c8cc` run53028922738 success均仅历史，保留不删改、不能外推。**完整英文 UI（t46 M1–M5）由 t49/t50/t52/t54 实现并有 t54 已记录真机证据**（真实 Web23/23 697.5s、Desktop79.2s 13组、两探针55.5s/55.8s `REAL_GUI_I18N_OK`/`REAL_DESKTOP_I18N_OK`、offline339 ZIP/338tgz py42、npm114/114；t43 待独立复验）；t58/t61 均未改 UI 行为；边界：英文详情浓缩改写版、显式热切换1600ms去抖后仅重建隔离iframe刷新模块常量（外层DSH React不重载）、Desktop outer/inner启动瞬时official可短暂不同、旧文档历史诊断不原地重翻而新文档按收敛语言生成；不自行改矩阵status。t47/t48真机证据已有待独立复验；存储隔离同源功能边界非安全沙箱。**残余/合同边界**：真实已登录账号、第三方远程MCP/真实第三方插件、付费RSI优化/真实外部模型等未实测，属合同外部服务边界；生产300s审批超时未端到端等满（受控短超时/取消与fail-closed验证，DSH生产审批UI无内建超时）；Electron冻结父桥/VM、agentless each-ask fail-closed、i18n热切换重建/详情浓缩等按合同与owner报告保留；t58根因的hosted原始OSError文本因旧代码吞错未入t55/t59日志，由源码+本地真实8.3短路径复现与t62 hosted转绿支持（t61 mock已与宿主native解耦），其他持久OSError仍由回退/明示未重置+原始原因诊断覆盖，不声称未知为零。**事故披露**：t49开发调试首版探针 `{...fx.env, ...process.env}` 误叠ambient启动真实 `%USERPROFILE%\.dsh`、读取元数据并新建 `I18N-WARM-EN-49`/`session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c`、一次真实请求 HTTP 402 Insufficient Balance（无成功用量）；发现后最终探针仅 `fx.env`，t49最终及t52/t54/t58/t61本地证据来自隔离fixture、t62为GitHub托管一次性runner证据，wet/真实profile数据从未作验证证据；captain备份 `C:\Users\Shawn\AppData\Local\Temp\t49-incident-backup-huqody6e`、仅移除事故projcache与对应workspace sessionIds条目、保留真实会话session-8d8512...与其它workspaces、t49已删其产生的.local/dsh-icode.yml、复核（复扫）storages/sessions/logs事故ID与标题0命中、未动其它真实会话/凭据/settings；影响仅核查范围不称未知为零。准确原文见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)，不得称“无任何真实数据访问/全程未触碰真实 profile/所有运行都隔离/零影响”。旧 t60/t57中间计数、t54真机/npm114历史自测、t59/t55/t45失败、t53 cancelled、t12/t42/Round5旧计数仅历史时点，不代替当前；t55/t59/t45失败与t56事故文档保留历史不删不改写为通过。本表只列功能覆盖与验收位置，不表示每个可选参数、主题组合或旧版均已验证；旧Round5/0c3c8cc PASS 与 Round3/4旧口径仅见各自历史报告，不再代表当前状态。
