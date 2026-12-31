# Wave 1A — DSH 生态与运行时硬化实现记录（t6）

## 后续修订 / 最新状态（2027-01-01，晚于 t6 原始记录）

> 本文件 §0–§4 保留为 t6（2026-12-31）的原始实现记录，不重写历史。后续修复与独立复验已改变其中多项状态；**当前事实以本顶部说明、[WAVE1-ICODE.md](WAVE1-ICODE.md) §6/§7、[VERIFICATION-WAVE1-ROUND3.md](VERIFICATION-WAVE1-ROUND3.md)（Round 3，产品 `0ff57d5`）及冻结合同/矩阵/路线为准**。下方“环境阻塞/未验证/仅 independent 默认暴露”等句子仅为 t6 当时状态，不得当作当前事实。
>
> - **工具默认策略已被 t20 修订（R3-F01，P1，已在 `0ff57d5` 关闭）**：真实 DSH 0.4.0-rc.2 元数据把共享 Team 任务板 `team_task_create/list/get/update` 也标为 `host:'independent'`，t6 的“仅 `independent` 默认暴露”因此会把这 4 个共享状态工具暴露给 iCode `/tools`、runtime 与模型（Round 3 独立 survey 确认真实元数据 `host:'independent'`）。**当前默认 = `host==='independent'` 且不属于已知共享/会话状态族**（前缀 `agent_teams_`、`team_task_`、`session_`、`terminal_`、`user_terminal_`、`remote_ssh_`、`mover_`、`subagent_`、`job_`、`ops_`、`schedule_`、`mcp__`、`skill_`，以及精确名 `enter_worktree`/`exit_worktree`、`list_agents`/`wait_agent`/`list_subagent_models`/`subagent_fork`、`read_image`、`ask_user_question`、`get_goal`/`create_goal`/`update_goal`、`web_search`/`web_fetch`、`bash`/`pwsh`、`write`/`edit`/`apply_patch`、`skill`、`present`、`plugin_manager`、`cordis_inspect`、`sidebar_open`、`cua_run_code`、`render_ui`/`validate_dsh_ui`/`write_visual_file` 等）；**显式 `allow` 是授权这些共享/状态工具的唯一路径**，`deny` 优先，`enabled:false`/unload/abort 不变。真实默认探针 `tests/compat/probe-real-default-tools.mjs`（受支持 Node 24.22.3 + 真实 DSH 0.4.0-rc.2 + iCode 0.43.0）输出 `REAL_DEFAULT_TOOLS_OK`：`items:[]`、`runtimeDshTools:[]`、`modelDshTools:[]`；显式 allow 真机 Web 回归通过；`tests/tools.test.js` 由 t6 的 6 项扩为 7 项。**残余**：未知第三方若自报 `independent` 且内部写共享状态仍可能绕过默认；87 个可见工具逐项 host/逐项 allow 尚未完备映射；真实 each-ask/guard/hook、真实 attachments/ToolFailure/offload 合同日志仍为 blocked 证据缺口（Round 3 R3-F03）。
> - **最新独立复验（Round 3，2027-01-01，产品 `0ff57d5`）**：官方 Node 24.22.3 上 `node scripts/ci/verify.mjs --suite full --require-supported-node` **exit 0，13/13 PASS、warnings 0、skipped 0**（`npm test` 79/79、TUI 10.4s、真实 Web 23/23、真实 Desktop 0.4.0-rc.2 全场景 PASS）；官方 Node 26.13.1 为历史严格 offline 已证（本轮未重跑其 native full），**原生 `full` 尚未运行（待 t23）**；远端离线四 job 绿（run 52998693663），自托管 native job **skipped**、无成功日志。**Round 3 总体仍为 FAIL/未完全通过**：P0 26 为 18 pass / 0 fail / 8 blocked（`BASE-02/03/04/09`、`DSH-INT-07/25/32/33`）、Wave 1 必达 P1 56 为 41 pass / 0 fail / 15 blocked；R3-F01 已关闭，R3-F02..R3-F05 是证据缺口而非新的产品失败。**不得把本轮分项 PASS 写成“完美兼容/全部已验证”或“远端 native 通过”。**
> - **后续独立复验纠正的旧句范围**：除上述工具默认策略外，下文 P1-03 传输拒绝/allowlist、P0-03 primitives loader/导出探测、P0-04 私有适配守卫、P0-05 CI、真实 iframe/PTY/Desktop 状态均已被 t18/t20/t21 改写或补证；当前状态以 WAVE1-ICODE.md、Round 3 报告与合同/矩阵/路线为准。

日期：2026-12-31。基线：**最新版 DSH Desktop 0.4.0-rc.2 + iCode 0.43.0 + 受支持 Node `^24.22.3 || >=26.13.1`**。本轮不专门实现或验证 DSH 0.3.0-rc.1 / 0.4.0-rc.1 / iCode 0.42.0；保留由 `package.json engines.dsh` 解析出的 `supportedDshVersions` 列表与能力探测/适配层接口，方便未来扩展多代兼容而不把实现锁死到单一版本。

验证口径：【代码/单元】=改动已落地且离线单测通过；【专项实测】=本机针对性执行并通过；【环境阻塞】=因本机系统 Node 24.12.0 不受支持、缺少 Playwright/兼容 npm CLI/真实 iframe 操作而未执行或未通过，未把 SKIP 当通过；【未验证】=需真实 Desktop/Web UI 或受支持 Node runner。

> **阅读提示（历史标记）**：以下 §0–§4 为 t6 当时的实现记录；已被后续修复/复验改写的条目（尤其 §0 的 `src/tools.js` 默认策略、§1 的 P1-02/P1-03/P0-03/P0-04 状态与 §2–§3 的环境阻塞）不是当前状态。现行状态见顶部“后续修订 / 最新状态”、WAVE1-ICODE.md 与 Round 3 报告。

## 0. 本轮改动文件

- `package.json`、`package-lock.json`：`engines.dsh: "0.4.0-rc.2"`（仅声明当前实测版本；解析层支持 `||` 列表扩展），`engines.node` 保持 `^24.22.3 || >=26.13.1`。
- `scripts/runtime.js`（新增）：从 `package.json` 读取引擎范围，提供 `isSupportedNode` / `requireSupportedNode`；不受支持 Node 默认明确拒绝产品入口（仅诊断可设 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1`，打印“不支持运行时的诊断运行 … 请勿据此声明支持”）。
- `scripts/dsh.js`：`supportedDshVersions`/`testedVersion` 由 manifest `engines.dsh` 派生（当前 `0.4.0-rc.2`，不再手写过期常量）；新增 `findCliInfo()` 返回 `{path, kind: npm|bundled|wrapper, version}`；校验 `DSH_CLI` 存在/包版本/包装器 `--version`，只接受支持列表版本；自动搜索 npm 全局、npx 缓存，并识别 Desktop bundled `dsh.cmd`（通过环境变量引用路径避免空格/特殊字符注入）。`findCli()` 仍返回路径以兼容既有调用。
- `scripts/start.js`：产品入口 Node 门禁；打印 CLI 形态/版本/路径；npm CLI 走 `runCli` 导入，bundled `.cmd` 通过 `cmd.exe /d /v:off /s /c` 环境变量引用执行 `plugin`/`web`；不再硬编码旧版本。
- `scripts/desktop.js`：Desktop 入口 Node 门禁；旧链接升级时先显式 `plugin remove dsh-icode` 再 `add`（避免 DSH “已安装同名包”拒绝）；错误提示保留。
- `scripts/package.py`：内置 `required` 扩展到 `locale/*.json`、`icon.svg`、`cordis.patch.yml`、`README.md`、`docs/**/*`（含 compat）、`scripts/**/*`、`src/**/*`、`tests/**/*`（含 CI 文件），并显式要求 `docs/compat/contract.md|matrix.json|roadmap.md`；打包由内置校验直接发现缺项。
- `src/index.js`：Host `inject` 仅保留传输必需 `webServer`、`connection`；`tools`/`attachments`/`clientModules` 经 `ctx.get` 可选获取；`pluginEvents/follow` 在 `clientModules.graphFor` 缺失/失败时返回最小合法 baseline 并记录诊断；`DshTools` 接收 logger。
- `src/tools.js`（**t6 历史记录；默认策略已被 t20/t21 修订，现行策略见顶部“后续修订 / 最新状态”，不得把本句当作现行事实**）：默认策略由名称正则改为 **`independent` 元数据分类**：仅 `definition.host === 'independent'` 默认暴露；`agent_teams_*`/`session_search*`/`terminal_*`/`bash`/`write`/`edit`/`apply_patch`/`cua_run_code`/`ops_*`/`remote_ssh_*`/`skill`/未知工具默认 0 泄漏；仅 `config.tools.allow` 显式授权才可见；`deny` 优先；`getAll` 冲突/Registry 不可用被捕获为 `status().problem` 并降级为空清单；`ToolFailure` 读取 `error.info.reason/message/info.code`；附件服务缺失或图片/文件块缺引用时明确失败而非静默丢字节；`status()` 给出模式/生效 allow/deny/摘要。
- `src/worker.js`、`backend/main.py`、`src/views.js`：工具调用消息附带 `toolStatus`；后端在 `session/tools`、`icode/runtime`、`backend/info` 响应中回传 `bridge` 状态；`/tools` 面板显示生效规则/告警。
- `src/client.js`：新增集中 `loadUi(require)` 适配器：受控 `try/catch` 加载 primitives，对 iCode 使用的每个控件/图标逐项探测；`Button/Tooltip/Menu/UserMessageBubble/writeClipboard` 与全部图标缺失时使用内置控件/备用 SVG，缺失清单进入可见诊断，slot 不抛 `slot item crashed`；`configForms` 形状检查；`forkSession`/`layout.panelInfo`/`uiWorkspace.selection`/会话投影/`entriesOfSlot`/`entries`/label 改写均加存在性/可扩展性/形状守卫与可见诊断；可选 Client 服务缺失时逐项报告；`panel.install*` 失败不崩。
- `src/boot.js`：集成诊断数组与 `window.dshIcode.reportCapability/integration()`（去重、日志+诊断面板可见）；Desktop 传输地址形状异常时先记录诊断再抛可读错误；shortcuts registry/config 缺失或冻结时记录降级（原生快捷键与菜单可用）；iframe 传输对 DSH 原生外壳功能（pluginManager 除 listBundles、account、connectorAccounts、connectors、mcpManager、cuaAccess、deviceHub、schedule、automation）返回明确“请在 DSH 标签使用”错误并记录诊断，不再默认落入 iCode RPC worker。
- `src/support-ui.js`：`/diagnostics` 顶部显示“DSH 集成自检 · N 项已降级”列表（feature + 原因），保留原模块日志。
- `src/terminal.js`：新增 `terminalAnchors()`/`resolveTerminalModules()`，从运行 Host 自己拥有的锚点（Electron `process.argv[1]`、支持 npm CLI、测试显式 `DSH_ICODE_TERMINAL_MODULES`）解析 `node-pty`、`@xterm/headless`、`@xterm/addon-serialize`；缺失时返回可操作中文诊断，不再裸 `require` 错误。
- `src/style.css`：删除已无匹配对象的 `html[data-di-desktop-active] [data-windows-menu]` 死规则（GAP-DOM-01）；保留仍存在的 `data-windows-titlebar`、`--dsh-windows-titlebar-height` 等规则。
- 测试：`tests/client.test.js`（+2 项适配器/标记/诊断）、`tests/tools.test.js`（重写为元数据过滤/降级/附件失败/终端解析测试共 6 项）、`tests/launcher.test.js`（版本/CLI 诊断/Node 门禁，共 3 项）、`tests/fixture.js`（测试插件在 fixture 中显式 `tools.allow: [test_echo, test_media]`，真实生产默认仍保守）。

## 1. 路线项逐项结果（如实状态）

> **§1 表说明（历史）**：表中“实施状态/仍需验证”为 t6 当时记录；其中 P1-02（默认工具策略与真机默认探针）、P0-02（Web/PTY）、P0-03、P0-04、P1-03、P1-04、P1-08 等在 t18/t20/t21 已被修复、补证或改写为 Round 3 的 pass/blocked 状态。当前以顶部说明、WAVE1-ICODE.md 与 Round 3 报告为准；下文原句仅作历史证据保留。

| 路线/合同项 | 实施状态 | 本轮证据 | 仍需验证/剩余 |
| --- | --- | --- | --- |
| **DSH-GAP-P0-01** / `COMPAT-DSH-VERSION-01`（engines.dsh、testedVersion、能力探测） | **代码/单元完成** | `package.json`/lock `engines.dsh: "0.4.0-rc.2"`；`testedVersion` 从 manifest 派生为 0.4.0-rc.2；`scripts/runtime.js` Node 门禁单测；Host 可选服务拆分、Client 适配/守卫、诊断面板；`node --test tests/client.test.js tests/tools.test.js tests/launcher.test.js` 13/13 通过 | 未在真实旧版（0.3.0-rc.1/0.4.0-rc.1）或越界/未来 DSH 上做隔离安装加载；旧版/缺服务现有单元夹具验证，无真实多版本运行；DSH 加载器对 `engines.dsh` 的 `incompatible-version` 拒绝由安装文档保证，本机未改真实 profile 实测；真实 0.4.0-rc.2 重载插件需部署新副本（当前运行仍加载旧安装目录 0.3.0 源码） |
| **DSH-GAP-P0-02** / `COMPAT-DSH-CLI-01`（CLI 发现/Web） | **代码/专项完成；Web 全链路受环境阻塞** | `findCliInfo()` 在本机解析 bundled `dsh.cmd` 版本 0.4.0-rc.2；launcher 2 项测试通过（`start.cmd --help` 经 bundled CLI 输出 `--port`，临时 `.local` overlay 仅测试目录；Desktop profile 隔离保持）；`tests/launcher.test.js` 第 3 项覆盖缺失 `DSH_CLI`、版本 0.2.3-alpha.1 拒绝、0.4.0-rc.2 接受、Node 24.12 产品入口拒绝 | 本机系统 Node 24.12.0 不受支持，未运行 `npm start -- --port 0` 实际起 Web（受支持 Node runner/CI 执行）；bundled-only 形态已在 `findCliInfo` 接受并实际用于 `--help`/plugin remove 测试，但 `npm start` 完整 Web 启动、浏览器 23 组、终端 PTY 未在本机跑；`tests/terminal.test.js` 推进到真实 `Terminals.create` 后因系统 Node 无法读取 `app.asar` 内 `@xterm` 报可读依赖降级错误（环境阻塞，非通过） |
| **DSH-GAP-P0-03** / `COMPAT-CLIENT-PRIMITIVES-01` | **代码/单元完成；真实 iframe 未验证** | `loadUi` 逐导出探测（41 个名称清单含全部 iCode 使用符号）并在缺失时提供内置 Button/Tooltip/Menu/UserMessageBubble/writeClipboard/备用 SVG；`tests/client.test.js` 通过 vm 实际执行工厂：完整代用品零诊断，空代用品记录 `ui.primitives` 缺失且 `module.apply` 正常；直接 require 被收敛到唯一 try/catch 适配器 | 未在真实 0.4.0-rc.2 iframe 中执行渲染/console 无崩溃；未逐一模拟删单个真实导出；精确版本锁定依赖 `engines.dsh`，升级需导出快照门禁（尚未在 CI 增加自动导出快照） |
| **DSH-GAP-P0-04** / `COMPAT-DSH-INTERNALS-01` | **部分（核心守卫/诊断已加）；真实全路径未验证** | 已守卫：configForms、forkSession、panelInfo、selection、retainAgentScope/binding/projections/resync、slots.entriesOfSlot/entries/label、shortcuts.registry/config、Desktop transport shape；`reportCapability` 汇入 `/diagnostics` 集成自检；`tests/client.test.js` 校验源码守卫与诊断；外层 slot 仍 active（旧安装副本） | 未在真实 iframe 执行快捷键/fork/历史重置/下载上传/localStorage 隔离；`ctx.remote.$on`、`scope.sessions.refresh`、`conversation.input.for`、`binding().ctx`、`api.panel.linkStats`、`__DSH_FILE_UPLOAD__` 写入等仍未全部加形状探测；填充/diagnostic 真实 UI 未验；未归档真实版本截图/日志；不声称 P0-04 已验证关闭 |
| **DSH-GAP-DOM-01** / `COMPAT-DOM-MARKERS-01` | **静态修复完成；真实视觉未验证** | 移除 `data-windows-menu` 死规则；`client.test.js` 断言 CSS 无该标记、保留 `data-windows-titlebar`/`--dsh-windows-titlebar-height`、boot 含诊断与 `data-sidebar-collapsed`；当前 0.4.0-rc.2 产物扫描结论见 t16 | 未在真实 Windows Desktop 0.4.0-rc.2 做展开/收起/全屏/菜单 boundingRect 与浅深截图；未新增自动扫描真实 `app.asar` 的离线检查（跨平台不可用） |
| **DSH-GAP-P1-01** / `COMPAT-HOST-INJECT-01` | **部分（Host 拆分/客户端诊断已加）；真实缺服务配置未验证** | `src/index.js inject` 改为仅 `webServer/connection`；tools/attachments/clientModules 可选获取并有 status/降级；Client apply 对 shortcuts/configForms/sessionPanelActivities/contextMenus/sidebarRightTabs/sidebarRight/commandUi/remote:workspaceFiles/sessions/uiWorkspace/layout 缺失逐项 `reportCapability`；测试假 ctx 缺 tools/attachments/clientModules 时 `apply` 不崩且返回合法入口（client.test） | 未在隔离 DSH profile 真实禁用这些服务行；部分 `ctx.inject` 回调内缺 `commandUi.decorate` 等形状未逐项 try/catch；`deviceHub` 等 stub 仍静态假帧；真实 iframe 各功能显式降级提示未验 |
| **DSH-GAP-P1-02** / `COMPAT-TOOLS-BRIDGE-01` | **核心过滤/降级/状态代码与单元完成；真实审批/guard/hook/附件回传未验证** | `src/tools.js` 改为 independent 元数据分类+显式 allow 才扩展；6 项单测覆盖默认 0 泄漏（含 `agent_teams_*` 等 11 个状态/未知名）、显式 allow/deny、`getAll` 冲突/Registry 不可用可读降级、ToolFailure info、附件缺失/缺引用不静默丢字节、终端依赖可读降级；Worker/后端 `/tools` 状态回传与 UI 显示；fixture 显式 allow 测试插件 | 真实 DSH 0.4.0-rc.2 `ctx.tools.getAll()` 返回的 ToolDefinition 是否实际带 `host:'independent'` 未在真实 profile 验证；若真实安全测试工具未标 independent，默认 /tools 可为空（安全保守，需在 fixture allow 或真实插件元数据确认）；未实测 agentless DSH each-ask/guard/hook 行为与真实图片/文件回传；旧 native `ownership:104`/`workflow:209` 超时/断言仍存在（归 t7 夹具迁移与真实环境） |
| **DSH-GAP-P1-03** / `COMPAT-TRANSPORT-ALLOWLIST-01` | **部分（明确拒绝原生外壳 RPC + 诊断）；真实 iframe 未验证** | `boot.js` 对 pluginManager 非 listBundles/account/connectorAccounts/connectors/mcpManager/cuaAccess/deviceHub/schedule/automation 返回可读“请在 DSH 标签使用”错误并记录诊断；原有 shared allowlist、version special cases 保持；`index.js` 可选 clientModules 降级最小 baseline | 未真实遍历 iframe 设置/账号/插件/Connectors/终端/文件选择/导出/工作区编辑；7 个 stub 流帧未逐字段与 0.4 前端核对；私有 WS/RPC 24MiB/multipart/ZIP 未真实运行；拒绝规则可能仍需按真实 iframe 请求集调整（例如合法 DSH 外壳设置 RPC 被误拦） |
| **DSH-GAP-P1-04** / `COMPAT-TERMINAL-DEPS-01` | **代码/单元完成；真实 PTY 环境阻塞** | `src/terminal.js` 集中锚点解析、可读降级诊断；`tools.test.js` 新增终端缺依赖断言通过；`tests/terminal.test.js` 在系统 Node 24.12.0 上已越过 findCli 到达真实 `resolveTerminalModules`，报“DSH 终端依赖不可用…”（可操作错误，非裸 require） | 未在受支持 Node/Desktop Host 真实创建 PTY、中文输入、缩放、退出码、清理；未实测缺模块时 UI 入口隐藏（仅后端错误与诊断文本）；未在 Electron-as-Node 测试中运行；需 runner 验证 |
| **DSH-GAP-P1-08** / `COMPAT-NODE-GATE-01` | **产品代码/本地诊断完成；受支持 Node native full 未验证** | `runtime.js` 从 `engines.node` 派生范围；`start.js`/`desktop.js` 入口默认拒绝 Node 24.12.0（错误信息明确；测试以 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1` 做诊断路径并打印不支持警告）；`launcher.test` 验证拒绝/override 与版本范围判定（24.12 拒、24.22.3/26.13.1 接受）；engines.node 未降低 | 本机仅 Node 24.12.0，未在两受支持 Node 上实际重跑 native full；前置官方临时二进制离线证据见 `docs/compat/CI.md`；Node 26.13.1 真实 DSH/iCode 运行未验证；CI 远端 native job 未执行 |
| **RM-W1-DSH-E2E** | **未完成（环境阻塞）** | 本机未运行真实 iframe/Desktop/Web；仅静态契约、外层旧安装 slot 与单元夹具证据 | 需将新源码部署到安装副本/独立测试 profile 后在真实 Desktop 0.4.0-rc.2 + Playwright/兼容 CLI 下完整 E2E；结果不得由本轮单元测试推断 |

## 2. 本轮实际验证结果

- `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline`：在本机 Node v24.12.0（低于 engines，仅诊断）退出 **0**；Summary `passed 8, failed 0, warnings 1, skipped/blocked 0`，`node-policy` 显式 WARN；`static-manifest`（engines.dsh/Node/lock/exports/locale/patch）PASS；`static-js` 70 文件 PASS；`static-python` 31 文件 PASS；`package-build` 205 ZIP / 204 tgz 成员（含新增 runtime.js/文档/CI 文件）；`package-artifacts` 与两次 `package-reproducible` 摘要清单逐字节一致；`tests-core` 10 项通过（client 4 + tools 6）；`tests-ci` 9 项通过。离线 PASS 只证明静态/打包/纯 Node 单元，不代表原生或 E2E 通过。
- `node --test tests/client.test.js tests/tools.test.js tests/launcher.test.js`：**13/13 通过**（client 4、tools 6、launcher 3；总耗时约 5 秒）；launcher 在当前不支持 Node 上走 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1` 诊断路径，输出明确不支持警告；`start.cmd --help` 通过 bundled DSH CLI 0.4.0-rc.2 输出 `--port`，并在仓库 `.local/dsh-icode.yml` 写测试 overlay（`.local` 被 gitignore；测试后清理）。
- `node --test tests/terminal.test.js`：**仍失败（1 项，环境阻塞）**——已不再因 `findCli()` 失败；进入真实 `Terminals.create` 后 `resolveTerminalModules` 报 `DSH 终端依赖不可用（node-pty / @xterm）…请在 DSH 标签使用终端…`，因为当前系统 Node 无法读取 `app.asar` 内 `@xterm/headless`，而 `app.asar.unpacked` 只有 `node-pty`。这不是 PTY 功能通过；需受支持 Node + 可访问的 npm DSH CLI/依赖或 Electron-as-Node Host 环境执行。
- 未运行：`npm start -- --port 0` 实际启动 Web（Node 24.12 产品入口拒绝）、浏览器 23 组、真实 Desktop E2E、`npm test` 全量、TUI、远端 GitHub Actions；均不作为通过证据。`tests/desktop.js`/native 旧夹具未改，真实 DSH profile/安装未写入。
- 本轮仅修改上述源码/测试/文档范围；未改 `contract.md`、`matrix.json`、`roadmap.md`、审计报告、README、CHANGELOG、`.github/`；未发布。

## 3. 明示剩余缺口（不得据此宣称 Wave 1A 全绿）

1. 真实 0.4.0-rc.2 Desktop/Web iframe 的完整 E2E、受支持 Node 的 native full、浏览器 23 组、真实 PTY 尚未执行（环境无受支持 Node/Playwright/可解析 npm CLI，且运行中应用仍加载旧安装副本）。本轮未把新代码装入真实 profile 或应用。
2. P0-04 仍有若干私有访问未完全守卫；诊断面板只在新代码加载后的 iframe 可见；未验证真实形状/不变量。
3. P1-02 真实 `ctx.tools.getAll()` 的 `host` 元数据分布、agentless `tools/pre-execute`/guard/hook/审批语义、图片/文件回传未实测；真实旧 iCode 0.43 子 Agent 夹具失败仍归 t7/真实环境。
4. P1-03 真实 iframe 请求集未遍历；7 个 stub 帧、私有协议边界未实测；拒绝名单可能需按真实请求补全/放宽。
5. P1-04 终端真实 PTY/ABI、缺模块时 UI 入口隐藏、Web 形态依赖未实测。
6. P0-02 的 bundled-only Web 启动在受支持 Node 上未实际验证；本机 Node 24.12 被拒是设计正确行为，不能把拒绝本身说成 Web 可用。Node 26.13.1 与 native full 需 t8/CI runner。
7. 版本扩展接口保留（`engines.dsh` 可用 `||` 列多版本、`supportedDshVersions` 解析、运行时能力守卫不按版本分支硬拒），但当前仅声明/验收 0.4.0-rc.2；未来扩展旧版前需逐版能力探测与真实夹具，不在本轮范围。

## 4. 复核命令

```powershell
cd D:\dsh-icode
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node --test tests/client.test.js tests/tools.test.js tests/launcher.test.js
node --test tests/terminal.test.js   # 当前环境阻塞：依赖解析可读降级失败，未通过
```

在受支持 Node（24.22.3/26.13.1）且具备可解析兼容 DSH CLI/Playwright 的环境，应由 t7/t8 在隔离 profile 上运行 `node scripts/ci/verify.mjs --suite full --require-supported-node` 并以真实日志判定 Wave 1 门禁；本轮不声称该门禁通过。
