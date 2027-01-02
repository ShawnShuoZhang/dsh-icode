# iCode 功能核对表

当前基线：dsh-icode 0.3.0、DSH Desktop/Web **0.4.0-rc.2**、iCode **0.43.0**、Windows x64、受支持 Node `^24.22.3 || >=26.13.1`。本文给出 iCode 0.43.0 的 `MainSlashCommandRegistry` 与 DSH 输入框/面板中的对应能力；操作细节见 [README](../README.md)、[使用说明](DETAIL.md) 与 [入口核对](ENTRY-AUDIT.md)。

## 当前状态与范围

- **当前验证**：t43 Round 2 独立最终验证在 `82bdb04` / 代码 `e4d00f24` 上为 **FAIL 148 pass / 5 fail / 1 blocked（154）**，唯一产品阻塞 R2-01 为语言重建后 Web composer inert（见 [ACCEPTANCE.md](ACCEPTANCE.md) 与 [Round 2 报告](compat/VERIFICATION-FINAL-ROUND2.md)）。
- **R2-01 修复**：`4ed6a72` 已修复并推送，本地快速真实 `surfaces` 连续 3 次 exit0；**完整双 Node 独立复验 t64 未完成**，5 项红待确认；`BASE-09` 未通过。t62 hosted run `53091293554`（代码 `e4d00f24`）全绿仅作托管证据。
- **双语**：完整 en/zh-Hans 由 t49/t50/t52/t54 实现：英文元数据/详情 [DETAIL.en.md](DETAIL.en.md)、DSH 官方 Locale 的 1746 个 zh/en 字典键、后端原生消息/手册/指南/错误本地化、`/language` 与 DSH locale 一致不改写外壳。边界：英文详情浓缩改写版；显式热切换约 1600ms 去抖后仅重建隔离 iframe 一次（外层 DSH React 不重载）；Desktop outer/inner 启动瞬时 official 可短暂不同；旧文档历史诊断不原地重翻；DSH 其它 locale 插件回退英文、不回落中文。
- **设置字段**：iCode 0.43.0 实测 85 个可持久化字段（`tests/configuration.test.js` 精确键集合）；旧 0.42.0 的 83 项为历史口径。
- **证据约束**：测试/真机证据使用隔离 fixture 或托管一次性 runner；t49 事故披露见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)，wet 数据不作验证证据。

## 主界面入口对照

| TUI 能力 | DSH Desktop / Web 入口 |
| --- | --- |
| 聊天与工作流 | 默认聊天；左上角「工作流」打开主面板，再点或 Esc 回聊天。 |
| 工作区、会话、目录 | DSH 工作区/搜索/会话列表；`F1` 或 `/sessions` 打开原生会话管理，左侧会话菜单负责终端交接。 |
| 任务、后台命令、钩子 | 会话面板待办与后台命令；`/tasks` 顶部「运行状态」；左下「更多」中的钩子记录/调试事件/日志。 |
| 上下文、用量、状态 | 输入框下上下文百分比与 Token 数先显示 DSH 摘要，浮层进入详情；标题旁工具数、进度、盾牌、钩子数对应环境/运行/沙箱状态。 |
| 模型、Agent、权限 | DSH 原选择器与 `F4`/`F2` 管理模型/编辑 Agent；`/approval`、`/grants`、`/sandbox` 管理审批基线。 |
| 编辑、文件、终端 | DSH 输入框与右栏「开始」；`Ctrl+O` 编辑/导入、`F3` 标准/Emacs/Vim、`#` Agent、`$` 模型、`!` 终端、`@` 引用；中断后原发送按钮变「继续生成/继续发送队列」。 |
| 轨迹、变更、压缩 | 顶部「执行轨迹」看耗时/诊断/明细/导出；右栏「顺便问」与「文件变更」；上下文百分比进入压缩历史；`/undo` 类撤回由消息撤回按钮/回滚面板提供。 |
| 插件、技能、MCP、RSI | 左上「iCode 插件」管理原生扩展；`/skills`、`/hooks`、`/mcp`、`/rsi` 与 `F8` 指南、`F9` 终端配色、`F6` 日志。 |
| 设置、主题、语言 | 左下「更多」→「iCode 设置」；`/theme` 管理 DSH 外观与独立 iCode 终端主题；`/language` 见双语。 |
| 伙伴 | 输入框旁浮动伙伴，`/buddy` 或点击/拖动；孵化、等级/属性、28 种原版动画、摸摸/静音/重置位置。 |

截图见 [DETAIL.md](DETAIL.md)（[English](DETAIL.en.md)）；旧截图与流程说明以使用手册为准。

## 28 条主界面内置命令

| 命令 | 能力（在 iCode 标签中） |
| --- | --- |
| `/new`、`/clear`、`/exit` | 当前工作区新聊天；确认后删当前原生会话并新建；返回 DSH 并保留 iCode 进程/任务。 |
| `/resume`、`/fork` | 恢复最近/按 ID 选择；从当前或指定轮次新建独立分支，可切换/复制恢复命令/新终端。 |
| `/btw`、`/rename`、`/sessions` | 右栏顺便问（复制/引用选中/追问/取消/历史）；会话标题与信息；原生历史搜索/归档/重命名/交接。 |
| `/theme`、`/language` | DSH 深浅色/字号与独立 iCode 终端主题；DSH 语言 + iCode `ui.locale`，驱动完整双语。 |
| `/workspace`、`/chdir` | 注册/切换/重命名/增删附加目录/移除注册并保留本机文件；切换会话工作目录或命名工作区。 |
| `/copy`、`/fold`、`/diff`、`/rollback` | 按角色/条数/历史复制；展开/收起消息与读取压缩摘要；右栏按轮次差异与行评论；预览反向差异/恢复/另存。 |
| `/approval`、`/permission` | 手动/自动/跳过审批与审核意见、委派、范围、超时；兼容底部权限选择器并保留确认。 |
| `/models`、`/agents`、`/reload` | 新建/复制/编辑/测试/发现/选用/删除模型；Agent 指令/模型/工具/审批/子 Agent/技能/记忆/MCP/压缩；重载配置。 |
| `/buddy`、`/runtime` | 伙伴孵化/互动/静音/进度/28 动画；运行中 Agent/模型/原生与 DSH 工具/记忆/MCP/技能/扩展/Hook。 |
| `/usage`、`/settings` | 日月周/小时/模型/配置/目录/来源用量与周合计；85 字段设置表单可搜索/来源/重置/保存。 |
| `/plugins`、`/workflow` | 用户/工作目录插件管理/来源/预览/配置/启停/移除；七阶段校验/运行/回答/重试/取消/继续/回退/导出。 |
| `/help`、`/man` | DSH 中 iCode 操作指南/快捷键；本机原生命令手册、参数、扩展命令（`workflow`/`help` 空正文有可读元数据 fallback）。 |

原生别名：`/quit`、`/cd`、`/agent`、`/config`、`/details`。技能、快捷提示、插件命令随工作区和配置动态变化，`/` 筛选、`/man` 查阅；命令清单与验收组对应见测试组：navigation、native、activity、configuration、support、ownership、workflow 等。

## 22 条扩展命令与其他入口

- `/retry`、`/inject`、`/steer`：重试中断/失败任务、补充重试说明、插入/撤回/立即调整指令；「运行状态」可跳过休眠。
- `/tasks`：待办/工具参数与结果/子 Agent 树/暂停重试/命令转后台/输出与停止/分别隐藏已结束项。
- `/tools`：DSH 工具按会话、子 Agent、工作流授权。**默认 `default-open` 开放可独立执行的 DSH 注册/插件工具，无需预先写 `allow`；不按前缀整类隐藏：`skill`、普通 `mcp__*` 工具、`remote_ssh_*`、`mover_list_sessions`/`mover_doctor`/`mover_create_workspace` 默认保留。`render_ui`/`validate_dsh_ui`/`write_visual_file` 与 `sidebar_open` 已适配：GenUI 的 `presentationMeta` 进入 iCode journal 的 `tool/result.meta`（DSH GenUI 客户端按 `render_ui` toolview 渲染，刷新/重放时从持久化的调用参数重建 spec），sidebar 请求由当前 iCode cwd 解析后通过客户端 toolview 打开 better-sidebar 文件/文件夹/浏览器页，重放不重复触发。按依赖隐藏：仍属 DSH 宿主专用语义的工具（如 `present`）、Agent 必需（`web_search`/`web_fetch`/goal/team/`send_message`、`timeline_*`/`document_*`、MCP `__load_tools`）、`host:bound` 文件与 Shell 工具（`read`/`write`/`edit`/`glob`/`grep`/`bash`/`pwsh`）、会话/终端/任务状态类、审批门控的 `mover_move_session`/`mover_repair_sessions`/`mover_rename_workspace`；需显式 `allow` 才暴露（独立执行报错或无界面的边界不变）。`deny` 优先，`allow: []`/`enabled:false` 可关闭，显式 `allow` 可收敛为白名单；安全模式强制关闭桥接**。iCode agentless 桥遇 DSH each-ask 为 `APPROVAL_UNAVAILABLE` fail-closed；真实 Host 审批/拒绝、guard/hook、附件回传有证据；超时仅受控短超时/取消，生产 300s 未等满。
- `/trajectory`、`/export`、`/logs`：关键路径/等待/诊断/明细；导出 JSON/Perfetto/CSV/会话 ZIP/复制 Markdown；只读查看原始 `session.json` 与过滤进程日志。
- `/history`、`/editor`：提示历史；标准/Emacs/Vim 草稿编辑、任务导入、查找、引用移动与预览。
- `/diagram`、`/guide`、`/diagnostics`：离线 Mermaid 子集；本机 en/zh 指南；集成自检/降级项/启动告警/模块日志。
- `/migrate`：预览并复制原生会话，跳过活动/繁忙/已存在项，保留源、结果可下载。
- `/skills`、`/shortcuts`、`/hooks`：项目/全局文件、快捷提示参数与命令确认、Hook 来源/诊断/执行/确认。
- `/mcp`：Agent 的 MCP 服务配置、连接检查、从其他客户端导入（默认禁用）；真实本机 stdio MCP 测试。
- `/sandbox`、`/grants`：沙箱状态/探测/授权/审批基线；取决于本机 iCode 与 OS。
- `/rsi`：任务管理、评测、优化、演化树与候选配置；仅隔离环境模拟，付费真实优化不在实测范围。
- 输入框/侧栏：文本、文件、图片、`@` 会话/插件引用、`#` Agent、`$` 模型、`!` 终端、上下文、搜索、已读反馈、Git 分支、通知。
- 快捷键：`Ctrl+Alt+,` / `Ctrl+,` / `Ctrl+Alt+I` 设置、`Ctrl+G` 侧栏、`Ctrl+R` 历史、`Ctrl+O` 编辑、`Ctrl+J` 换行、`Ctrl+B` 停止、`Ctrl+T` 命令转后台、`Ctrl+Alt+P` 文件树；`F1/F2/F4/F6/F8/F9/F10/F12` 对应会话/Agent/模型/日志/指南/终端配色/设置/执行轨迹。

## 如何复验

```powershell
npm ci
npm test
npm run test:tui
npm run test:web
npm run test:browser   # 23 组真实浏览器场景；可传组名子集
npm run test:desktop   # 真实 Windows Desktop 全场景
node scripts/ci/verify.mjs --suite offline --require-supported-node
node scripts/ci/verify.mjs --suite full --require-supported-node
```

- 测试按 R2-01 后的最终 HEAD 需独立重跑（t64 待完成）；R2-01 本地快速验证仅真实 `surfaces` 连续 3 次 exit0，不冒充完整 23 组或双 Node full。
- **打包/包大小**：`npm run package` 与 offline 校验对必需资源、归档与可重现摘要做双重校验；**ZIP/TGZ 条目数随仓库文档集变化，以最近一次 verify/package 输出为准**（不把历史 run 数字当当前值）。历史 run/计数保留于 [CI.md](compat/CI.md)、[NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md) 与 [VERIFICATION-FINAL-ROUND2.md](compat/VERIFICATION-FINAL-ROUND2.md)。
- 浏览器场景分组：tabs、icons、layout/entries、standard/installed/missing-icode、commands、side、extended/blank、admin/tools/activity、media/surfaces/editor、navigation/handoff、queue/reports、support/review、surfaces。各组的 DSH/Web/Desktop 真实证据与残余见对应 Wave 2 与 Final 报告。

## 验收边界

- 本机所有者窗口；DSH TUI、远程访客、macOS/Linux 不在当前范围；账号、自动化、电脑操作留在 DSH 原标签。
- 真实已登录账号/Connector 动态、第三方远程 MCP/真实第三方插件服务、付费 RSI/真实外部模型未实测；生产 300s 审批超时未端到端等满；存储隔离为同源命名空间功能边界、非安全沙箱；iCode 原生 TUI 语言/终端配色独立；DSH 0.4 无用户 hooks 文件 UI（用真实 Host 工具策略 hooks/guards 证据替代）；视觉为 computed/截图/DOM 非像素 diff/axe；last-writer-wins 不合并 view 快照。
- 事故披露与防再发：[TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)；原有 t49 探针误触真实 profile、已最小清理，wet 数据不作验证证据；不得称无任何真实访问、零影响或全部已验证。
