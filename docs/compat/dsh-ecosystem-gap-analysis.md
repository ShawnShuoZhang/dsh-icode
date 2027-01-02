# DSH 生态集成与兼容风险审计（dsh-icode 0.3.0）

审计日期：2026-12-31（Asia/Shanghai）。审计基线：fork `main` 的 `5cc01a2a51a3672e94e226d87d9a6c5cea5dd5d7`（上游 `c1e56ad9` 之上的 fork 初始文档提交；来源说明已归档清理）。本文只新增于此路径，不修改 `src/`、`backend/`、`scripts/`、`tests/`、`package.json`、`cordis.patch.yml`、`.github/`，不写入用户 profile，不启动、升级或卸载任何应用，不输出任何凭据。

证据分级：

- **【实测】**：本次对运行中 DSH 的只读探查，或对仓库源码、已安装副本、产物清单的直接读取/计算。
- **【上游声明】**：`README.md`、`docs/ACCEPTANCE.md`、`docs/COVERAGE.md` 等记录的既有验收结论；本次未重跑，不能当作本机已验证事实。
- **【需验证】**：需要真实应用、独立 profile、另一平台或未安装版本才能确认；兼容性合同不得把它们写成已通过。

## 0. 结论摘要（供兼容性合同直接引用）

| 结论 | 等级 | 关键证据 | 合同建议 |
| --- | --- | --- | --- |
| 本机运行的是 DSH **0.3.0-rc.1**，不是上游文档声明的 0.4.0-rc.1/0.4.0-rc.2 | P0 | `cordis_inspect` Runtime `getVersion` 返回 `0.3.0-rc.1`；`app.asar` 内 `@deepseek-ai/dsh-desktop-runtime` 也是 `0.3.0-rc.1`；`docs/ACCEPTANCE.md:3` 与 `README.md:49` 写的是 0.4.0-rc.2 / 0.4.0-rc.1 | 在真实安装上重新建立验收基线；0.4.0-rc 契约只可写“需验证” |
| 插件没有声明 `engines.dsh`，DSH 不会按版本拒绝加载 | P0 | `package.json:14-21,36` 只有 `engines.node`；DSH `dsh-version.md` 规定缺声明即任意版本可加载 | 必须补 `engines.dsh`（及可选 peer 约束），并在激活时探测所依赖服务/导出 |
| 当前 Desktop 的已安装副本与工作区源码一致，且外层客户端入口已被真实 DSH 加载 | 实测正面事实 | 已安装目录 `%USERPROFILE%\.dsh-plugins\dsh-icode` 与 `D:\dsh-icode` 的 src/backend/scripts/locale/package.json 逐文件哈希一致（仅 `__pycache__/*.pyc` 不同）；Client Slots 的 `sidebar.session.action` 占用项 `dsh-icode-switch` 为 `active:true` | 可声明“Windows Desktop 0.3.0-rc.1 已加载插件外层入口”；不得由此推断 iCode 全流程已验收 |
| 本机只有 Desktop 内置 CLI，仓库的 `findCli()` 找不到它，Web 启动/安装/移除和依赖它的测试不可运行 | P0 | 实测 `findCli()` 抛出 `未找到 DSH。请设置 DSH_CLI 为 dsh/lib/bin.js 的路径，或安装 @deepseek-ai/dsh@0.4.0-rc.1`；`where dsh` 指向 `resources\runtime\cli\bin\dsh.cmd`（转调 `dsh-desktop-host/lib/cli.js`） | Web 形态当前列为“不支持/需修复”；CLI 解析需覆盖 bundled CLI 并做版本/能力探测 |
| 客户端直接 `require('@deepseek-ai/dsh-client-ui-primitives/client')`，并大量改写 DSH 私有全局、私有服务方法与 DOM | P0（升级最易断裂） | `src/client.js:9,11-18,199,320-322,409-434,472-491`；`src/boot.js:37-116,127-222,329-351`；`src/panel.js:8-9,258-259`；DSH `practices.md` 明确要求不要 `require` 任何 Harness Client 包 | 把私有适配层集中、按 DSH 版本探测并降级；否则只能对逐个精确版本做白名单支持 |
| 现有“验收通过”不能在本机复现：单元测试是桩，集成测试依赖缺失的 npm DSH 0.4.0-rc.1，且仓库无 CI | P0 | `tests/client.test.js:9-32,52`、`tests/tools.test.js:7-26`、`tests/launcher.test.js:17,37`、`tests/terminal.test.js:8-10`、`tests/web.js:29`；无 `.github/`；`docs/COVERAGE.md:87` 写 69 项而 `docs/ACCEPTANCE.md:9` 写 71 项 | 兼容矩阵只接受真实 DSH + 真实客户端 + CI 可重跑的合同测试；桩测试仅作单元回归 |

本次审计未运行 `npm test`、`npm run test:browser`、`npm run test:desktop` 或 `npm run package`：它们会写入 `.local/`、`dist/`、截图或专用 profile，且本机缺 npm 版 DSH / 未确认 Playwright 与桌面测试前提。因此本文把上游验收记录一律标为【上游声明】。

---

## 1. 本机 DSH 安装与基线盘点（只读实测）

### 1.1 版本、运行时与安装形态

| 项目 | 实测值 | 证据/来源 |
| --- | --- | --- |
| 运行中的 DSH（CLI/服务口径） | `0.3.0-rc.1` | `cordis_inspect` Host `Runtime.getVersion`（只读） |
| Desktop 安装 | `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe` | `findDesktop()` 实测返回 `exe` 与 `resources\runtime\cli\bin\dsh.cmd` |
| ASAR 宿主包 | `@deepseek-ai/dsh-desktop-runtime@0.3.0-rc.1`；同包内 `@deepseek-ai/dsh@0.3.0-rc.1` 及约 392 个 `@deepseek-ai/*` 包 | 以 Desktop exe 的 `ELECTRON_RUN_AS_NODE=1` 只读 `app.asar\dsh\package.json` 与包目录计数 |
| Electron / 内置 Node / Chromium | Electron `44.11.5`；Node `v24.22.3`；Chrome `152.0.7977.169`；V8 `15.2.124.45-electron.0`；实测 `process.version` 为 `v24.22.3` | Desktop exe 以 `ELECTRON_RUN_AS_NODE=1` 读取 `process.versions` |
| Desktop 自带运行时清单 | `resources\runtime\versions.json`：`node 24.22.3`、`pnpm 11.28.5`；`runtime\bin\node` 与 `node.cmd` 存在 | 安装目录只读 |
| 系统 Node / Python / uv | `node v24.12.0`（**低于** `engines.node` 下限）；系统 `python 3.12.2`；`uv` 在 PATH；`pythonPath()` 实测解析到 `%APPDATA%\uv\tools\icode-tui\Scripts\python.exe`（Python 3.14.9） | `node --version`、`python --version`、导入 `src/worker.js` 的 `pythonPath()` 只读探测 |
| iCode CLI | `icode --version` 实测 `0.43.0`；`icode-tui` Python 环境存在；`importlib.metadata` 分发包名 `iCode-TUI` | 只读探测。与文档声明的 iCode `0.42.0` 也有版本漂移；iCode 自身能力非本任务范围，另项审计 |
| 其他 DSH 安装 | PATH 上的 `dsh` 只有 Desktop 的 `dsh.cmd`；npm 全局 `node_modules\@deepseek-ai` 不存在；npm `_npx` 缓存无 DSH；desktop profile 的 `node_modules\@deepseek-ai` 仅有 `cosmokit@1.10.1`、`schemastery@3.20.1`、`dsh-notion@0.3.0-rc.1` | 只读目录检查。**未找到任何 0.4.0-rc 系列安装** |

### 1.2 DSH_HOME、profile 与当前加载状态

- **【实测】** `DSH_HOME=%USERPROFILE%\.dsh`，`DSH_PROFILE=desktop`，`DSH_PROFILE_DIR=%USERPROFILE%\.dsh\profiles\desktop`，`DSH_INSTALL_DIR` 位于 `app.asar\dsh\node_modules\@deepseek-ai\dsh`，`DSH_NODE_EXECUTABLE` 指向 Desktop exe；GUI URL 为 `http://127.0.0.1:2878`。
- **【实测】** `%USERPROFILE%\.dsh\profiles` 下有 `desktop` 与 `web` 两个 profile。`desktop` 的 `package.json` 含 20 个第三方/官方依赖条目，`dsh.profile.bundles` 末尾含 `dsh-icode`，依赖写作 `"dsh-icode": "link:C:/Users/.../.dsh-plugins/dsh-icode"`（此处省略用户名）；`node_modules\dsh-icode` 是 **Junction**，目标即 `%USERPROFILE%\.dsh-plugins\dsh-icode`，该目录是独立副本（无 `.git`、`dist`、`.local`），含 `node_modules\ws` 与运行生成的 `backend\__pycache__`（20 个 `cpython-314.pyc`）。
- **【实测】** 工作区 `D:\dsh-icode` 与已安装副本逐文件比对：`package.json`、`cordis.patch.yml`、`start.cmd`、`start-desktop.cmd`、`README.md`、`icon.svg`、`locale/`、`src/`、`scripts/`、`backend/` 源码哈希全一致；差异仅为本机运行生成的 `__pycache__`。工作区有 `node_modules\ws`，没有 `dist/`、`.local/`。
- **【实测】** `cordis_inspect` Host `Config.listConfigs {name:"dsh-icode"}` 返回 `id:"include:dsh-icode"`、`patchId:"dsh-icode"`、`name:"dsh-icode"`、`status:"absent"`、`packageDir:%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-icode`。此处 `absent` 是“该插件行没有导出 Config schema”，不是加载失败；`src/index.js` 未导出 `Config`，`apply(ctx, config={})` 直接接收裸配置。
- **【实测】** `cordis_inspect` Client `Slots.listSubTree {root:"sidebar.session.action"}`：占用项 `{registrant:"Nv", id:"dsh-icode-switch", order:-100, active:true}`。这证明当前 Desktop 真实页面里 `src/client.js` 已通过 `window.__ModuleLoader__.load` 激活外层工厂并注册切换入口。注意外层执行时 `api.isIcode=false`，`require('@deepseek-ai/dsh-client-ui-primitives/client')` 分支（`src/client.js:9`）**不会**执行；iCode iframe 内部那一份完整客户端才是高风险路径，本次未做 UI 操作验证。
- **【实测】** `%USERPROFILE%\.dsh\profiles\web\package.json` 只有 `dsh-better-sidebar ^0.28.0`、`dsh-cost-meter ^1.9.26`、`dsh-plugin github:...`、`dshmarket ^1.69.0`，bundles 为 base/web-app/dshmarket/dsh-plugin/dsh-cost-meter，**不含 `dsh-icode`**。因此 Web 的常驻安装/卸载在本机是未执行路径。
- **【实测】** `desktop` profile 的 `node_modules` 还含大量第三方插件（如 `dshmarket`、`dsh-better-sidebar`、`@nanmicoder/dsh-agent-teams`、`dsh-context`、`@changfenhuang/dsh-genui` 等约 268 个顶层目录）。它们与 iCode 注入点/DOM 修改的共存冲突本次未验证，标 **【需验证】**。

### 1.3 内置 CLI 语义与可用契约

- **【实测】** `where.exe dsh` → `...\resources\runtime\cli\bin\dsh.cmd`。该批处理设 `ELECTRON_RUN_AS_NODE=1`，以 Desktop exe `--expose-internals` 运行 `...\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js %*`。它是 Desktop 自带命令运行时，不是 npm 的 `@deepseek-ai/dsh/lib/bin.js`。
- **【实测】** `scripts/dsh.js` 的 `findCli()` 依次尝试：`DSH_CLI`（直接 `realpath`，不校验版本）、`createRequire(import.meta.url).resolve('@deepseek-ai/dsh/lib/bin.js')`（不校验版本）、`npm_config_prefix` / `%APPDATA%\npm` / `resolve(process.execPath,'../../lib')` 下 `node_modules/@deepseek-ai/dsh/lib/bin.js`（不校验版本）、npm `_npx` 缓存（仅在缓存分支要求 `pkg.version === '0.4.0-rc.1'`）。本机这些位置都没有该文件，实测抛出第 1 节所引错误。
- **【实测】** `findDesktop()` 可以定位本机 exe，并拼出 `resources\runtime\cli\bin\dsh.cmd`（存在）。因此 Desktop 管理路径 `scripts/desktop.js` 在 CLI 定位层能工作；它执行的命令语义为 `cmd /d /v:off /s /c ... plugin --profile desktop add "<root>"` 或 `... remove dsh-icode`。实际修改 profile 的操作本次未执行。
- **【实测】** 内置包 `@deepseek-ai/dsh@0.3.0-rc.1` 自带 `docs/`（`docs/user`、`docs/subsystems`、`docs/cookbook`、`docs/cordis-api`、`docs/upgrade-guide` 等）。`docs/upgrade-guide/README.md` 的版本目录从 `v0.1.7-rc.2` 到 **`v0.3.0-alpha.1`**，没有 0.4.0-rc 系列的契约或升级指南。**0.4.0-rc 的插件/客户端契约在本机无法查证，一律【需验证】。**

### 1.4 当前 DSH 0.3.0-rc.1 可观察到的契约面（Inspector）

- **【实测】Host 服务目录**（节选与 `inject` 相关）：包含 `webServer`、`connection`、`tools`、`clientModules`、`attachments`、`workspaceFiles`、`commands`、`settings`、`pluginManager`、`connectors`、`mcpManager`、`terminals`、`terminalController`、`sandbox`、`sandboxPolicy` 等；`tools` 目录列出 `register/include/restrict/get/getAll/setRoot/setHosts/execute/guard/checkGuards`；`attachments` 列出 `readImage/saveImage/saveImages/admitPromptContent/readFileStream/imageHostPath/fileHostPath/...`；`webServer` 列出 `register/registerUpgrade/registerFallback/readResource/tapIndex/applyIndexTaps/collectIndexInjections/renderIndex/getOrigin`；`clientModules` 列出 `graph/graphFor/clientPath/fetchBundle/...`；`workspaceFiles` 列出 `read/readBytes/stat/list/search/changes/scopeOf`。
- **【实测】Client 服务目录**只有 8 个顶层 Cordis 服务：`layout`、`locale`、`sessions`、`slots`、`theme`、`timer`、`uiWorkspace`、`workspaces`。iCode 在 `ctx.inject([...])` 里使用的 `shortcuts`、`configForms`、`sessionPanelActivities`、`contextMenus`、`sidebarRightTabs`、`sidebarRight`、`commandUi`、`remote:workspaceFiles` 等不在该目录；它们由可选客户端插件提供，存在性随启用组合变化。
- **【实测】Host 事件目录**包含 `webserver/index-inject`（`emit`，签名 `(table: IndexInjection[], peer: PeerScope): void`）、`webserver/request`、`webserver/upgrade`、`ready` 所属的 Cordis 核心事件、`tools/pre-execute/execute/post-execute/result` 等。**Client 事件目录**只有 `connection/reset`、`locale/change`、`slots/changed`、`theme/change`；`src/client.js` 监听的 `command/executed` 和 `ctx.remote.$on('api-session/*'/'icode/*')` 不在该目录，属于额外/内部通道。
- **【实测】主题令牌目录** `Theme.listTokens` 只返回 14 个 `--dsw-alias-*` / `--dsw-specific-sidebar-fill` 令牌；iCode CSS 引用的许多 `--dsw-*`、`--dsh-*` 变量不在该清单中（见 P2-02）。
- **【实测】IndexInjection 结构**（内置 `dsh-host-webserver/src/injections.ts:27-31,56-67` 及 `lib/index.js`）：支持 `kind:'script'` + `placement` + `text`、`kind:'style'` + `text`（注释要求 `text` 不得含 `</style`），以及 `script-src`、`script-preload`、`global`、`html`。iCode 的 `{kind:'style',text}` 与 `{kind:'script',placement:'body',text}` 形状在 0.3.0-rc.1 仍有效；源码 `src/` 中检索不到 `</script` 或 `</style`，不会提前闭合内联标签。
- **【实测】模块解析**：以 Desktop Host（`@deepseek-ai/dsh-desktop-host/lib/index.js`）或内置 CLI（`@deepseek-ai/dsh/lib/bin.js`）为基址可 `require.resolve` 到内置 `node-pty`、`@xterm/headless`、`@xterm/addon-serialize`（均在 `app.asar\dsh\node_modules`）；以插件目录为基址则解析不到。这解释了 `src/terminal.js:74` 只能在 Desktop/内置 CLI 锚点上工作的原因。

---

## 2. DSH 集成面清单

### 2.1 包与加载契约

| # | 集成面 | dsh-icode 位置 | DSH 侧依据 | 公开程度 | 升级断裂风险 | 当前证据 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 包身份 `dsh-icode@0.3.0`、`private:true`、`type:module` | `package.json:2-6` | DSH 本地 bundle/Profile 包命名 | 公开 manifest 惯例 | 低 | 【实测】profile 依赖与 junction 一致 |
| 2 | `exports`：`.`→`src/index.js`，`./client`→`src/client.js`，`./package.json`、`./icon`、`./locale/*.json` | `package.json:7-13` | Host/Client 资源解析；`meta.title/description/detail` 从 locale 与 `./icon` 读取（`host-plugin.md`） | 公开导出清理曾在 `v0.2.2-rc.1/rc.2` 发生 | 中（子路径语义变化） | 【实测】`locale/en.json`、`zh.json` 仅含 `meta`；`zh.json` 的 `detail:"docs/DETAIL.md"`，`en.json` 无 `detail`，会回退 README |
| 3 | `dsh.bundle.patch`→`cordis.patch.yml`；只 `insert` 一行 `id/name: dsh-icode` | `package.json:14-15`；`cordis.patch.yml:1-3` | `host-plugin.md` Bundle/Patch 公开契约；Loader YAML 语法 | 公开 | 低-中（Loader 语法/行合并行为会变） | 【实测】0.3.0-rc.1 profile 已合成 `include:dsh-icode` |
| 4 | `dsh.client`：`platform:'web'`、`immediately:true`、`inject:['@deepseek-ai/dsh-client-ui-sidebar','@deepseek-ai/dsh-client-ui-primitives']` | `package.json:16-20` | `ui-plugin.md`/`client-modules` README：`inject` 只排激活顺序，不提供运行时导出保证 | 声明公开；语义易被误解为依赖保障 | 高（若误以为 inject 保证 primitives 可用） | 【实测】0.3.0-rc.1 两包均为 `dsh.client` 动态包（primitives 为 `immediately:true`） |
| 5 | 客户端入口是手写 `window.__ModuleLoader__.load({id:'dsh-icode',factory(require){...}})` | `src/client.js:1-505` | DSH 客户端实际用模块表/打包产物；`client.js` 是源码字符串直接注入 | **内部格式**（文档只说明注册 lazy factory、React 来自模块表） | 高 | 【实测】已在 0.3.0-rc.1 外层执行；其他 DSH 版本【需验证】 |
| 6 | 运行环境 `engines.node: ^24.22.3 || >=26.13.1`；依赖 `ws 8.23.4` 且 `bundleDependencies:["ws"]` | `package.json:36-39`；`package-lock.json:7-18,20-40` | Node 门槛与 DSH `v0.2.3-alpha.1/node-24-22-3` 升级项一致 | Node engines 公开；但 DSH 不读插件 `engines.node` | 中（用户系统 Node 可低于门槛） | 【实测】系统 Node 24.12.0 不满足；Desktop 内置 24.22.3 满足；Node 26.13.1 未安装 |
| 7 | **缺少** `engines.dsh`、peerDependencies、`dsh` 版本能力声明 | `package.json:14-21,36` | DSH `dsh-version.md`：无声明则任意版本可加载；有声明才做 SemVer 拒绝 | 公开契约的缺项 | **高** | 【实测】Config/Inspector 无版本告警；运行时为 0.3.0-rc.1，脚本常量却为 0.4.0-rc.1 |
| 8 | `files`：`src`、`backend/*.py`、`scripts`、`docs`、`locale`、`tests`、`icon.svg`、`cordis.patch.yml`、`README.md`、两个 `.cmd` | `package.json:37` | npm pack 与 DSH 本地链接安装 | 公开 packaging | 中（新增运行文件若不在 `files`/脚本清单会漏） | 【实测】已安装副本完整；`docs/compat/` 为新增未在打包校验名单（见 P2-04） |
| 9 | 无 `export const Config`；配置通过覆盖行 `- id: dsh-icode config.tools.{enabled,allow,deny}` | `src/index.js:103-104`；`src/tools.js:8-14`；`README.md:118-129` | `host-plugin.md`：建议可调值放 `Config`；Config provider 读 schema | 裸配置读取是 Cordis 能力，但 schema 缺失 | 中（无法在 DSH 设置/插件页校验与展示） | 【实测】`Config.listConfigs` 报 `status:"absent"` |

### 2.2 Host 侧（`src/index.js`、`src/worker.js`、`src/tools.js`、`src/terminal.js`、`src/files.js`）

| # | 集成面 | 位置 | 性质与版本敏感点 | 风险 |
| --- | --- | --- | --- | --- |
| 10 | `export const inject = ['webServer','connection','tools','clientModules','attachments']`；`apply(ctx,config)`；`ctx.effect`、`ctx.on('ready')` | `src/index.js:9-10,103-114,201-203` | Cordis 生命周期是公开基础；5 个服务均为硬依赖，任一缺席插件整行不激活，没有“无工具/无附件仍提供 UI”的降级 | 中-高（自定义/minimal profile；服务更名） |
| 11 | `ctx.tools.getAll()`、`.get(name)`、`.execute({calls,signal})`；依赖 `agent` 缺省时执行、`results[0].result.content/isError/error` | `src/tools.js:21-65` | `dsh-tools` README 公开 `ToolRegistry` 与独立执行（`agent` 可缺省）；内容块/错误结构是版本化的内部数据形状；pre-execute/guard/hooks/ask 在无 Agent 调用时如何表现【需验证】 | 高 |
| 12 | 工具允许模型：正则前缀排除 `agent_team/team_task/subagent/session_control/session_query/goal/schedule/job/plugin_manager/ask_user_question/update_plan/todo_write/plan_mode/run_code` 及其派生名；`deny`/`allow` 覆盖 | `src/tools.js:5,8-19` | 工具名清单随 DSH 插件增减变化；不是能力/上下文可用性探测 | 高（新状态型工具默认泄漏） |
| 13 | `ctx.attachments.readImage(ref,signal)`、`.imageHostPath(ref)`、`.fileHostPath(ref)`、`.readFileStream(ref,signal)`；把文本/图片/文件内容块回传 iCode | `src/tools.js:37-65` | `dsh-attachment` 服务在 0.3.0-rc.1 目录中存在；`v0.2.1-rc.3/attachment-read-access`、`v0.2.2-rc.1/attachment-error-codes` 已改过语义；offloaded 图片/文件退化为文本路径摘要 | 中-高 |
| 14 | `ctx.webServer.register({path:'/dsh-icode-view',kind:'exact',auth:'required',resource(request,peer)})`；`readResource(new Request('http://localhost/'),peer)` 取回 Host 正常 index，加 `Cache-Control:no-store` 与 `CSP frame-ancestors 'self'` | `src/index.js:124-143` | `dsh-host-webserver` README 说明 exact/prefix、resource 仅 GET/HEAD、placeholder origin、`readResource` 返回渲染后 index；依赖 Desktop 文档与 preload 形态（`boot.js:6,32-46,297-301`） | 高（Desktop 壳文档来源/认证方式变化） |
| 15 | `ctx.webServer.registerUpgrade({path:'/icode/api/remote.mux',auth:'required',handler(req,socket,head,peer)})` + 自建 `ws` WebSocketServer（`noServer`、24 MiB、`perMessageDeflate:false`、owner 校验） | `src/index.js:17,40-101,107-108,144-150` | `webserver/upgrade`/`registerUpgrade` 公开 README；协议、帧、流上限与 7 个 lifecycle stub 全是私有约定 | 高（DSH 侧升级/认证/请求生命周期变动） |
| 16 | `ctx.webServer.register({path:'/icode/rpc',kind:'exact',auth:'required',handler(req,res,peer)})`：仅 POST+JSON、24 MiB、`isOwner`、自定义 `{type:'client-request',rpcId,method,payload}`、二进制 multipart `attachments` codec | `src/index.js:15-38,151-200`；`src/files.js:106-117` | Connection RPC 的二进制 multipart 约定被模仿（`files.js:106` 注释）；非 DSH 公共 RPC，纯私有协议 | 高 |
| 17 | `/icode/session.export` 仅 `sessionId` 匹配 `^icode-[a-zA-Z0-9_-]+$`、GET/HEAD、返回 ZIP；worker `session/export` | `src/index.js:151-166` | iCode 归档导出；DSH log-export 的路由被 boot.js 重写到这里 | 中 |
| 18 | `ctx.on('webserver/index-inject',(rows,peer)=>...)`：只对 `principal.kind==='owner'` 且未 abort 注入，把 4 个 CSS + `scripts` 白名单里的 17 个 JS 拼成一大段内联 script/body 和 style | `src/index.js:11-14,16,116-123` | 事件与 `IndexInjection` 形状在 0.3.0-rc.1 实测有效；每次文档加载重读全部私有 UI 源码；所有 owner 的 DSH 原始页面也会执行 `boot.js` | 中-高（脚本清单手工枚举、注入 CSP/缓存策略、代码体积与行为影响所有页面） |
| 19 | 生命周期 stub 流：`remoteAccess/follow`→`{type:'baseline',owner:true}`、`cuaAccess/sessionApps`→`[]`、`productAnalytics/watchPolicy`→`false`、`pluginEvents/follow`→`{type:'baseline',graph:ctx.clientModules.graphFor(peer.principal)}`、`deviceHub/presence`、`account/watch`→signed-out、`connectorAccounts/watch`→`[]` | `src/index.js:82-93` | 这些是 DSH 各前端功能实际 Remote stream 的请求名与帧协议，iCode iframe 内用假数据满足它们；不保证字段完整或后端语义；`clientModules.graphFor` 是 0.3.0-rc.1 实测存在的方法 | 高（假基线可能让功能显示不可用/错误；未来增加字段崩溃） |
| 20 | `ctx.get('workspaceFiles')`；调用 `files.list/search/read/stat/readBytes/changes(scope,location,signal)`；自定义 `fileScope` 只用 `worker.call('session/roots')` 校验本机根，拒绝符号链接越界 | `src/files.js:11-47,51-86,88-104`；`src/index.js:184-186` | 服务缺失时抛“请在 DSH 中启用工作区文件插件”；API 参数/返回形状依赖 DSH 0.3.0-rc.1 的 `workspaceFiles`/`WorkspaceFileScope`，降级不是静默而是文件面板报错 | 中-高 |
| 21 | 终端：`createRequire(process.versions.electron ? process.argv[1] : findCli())` 后 `require('node-pty')`、`require('@xterm/headless')`、`require('@xterm/addon-serialize')` | `src/terminal.js:3-8,24-174`（关键 `72-77`） | **内部打包布局依赖**：从 Desktop Host 入口或 npm CLI 入口解析内置依赖；0.3.0-rc.1 Desktop 实测三者可解析；Web 形态依赖 npm CLI 随包提供；插件自身只依赖 `ws` | 高（非官方插件契约；找不到即 `/term` 创建时抛错） |
| 22 | 内置终端协议：`terminal/environment/shells/list/create/close/rename/handBack`、streams `terminal/watch/retain/attach`、帧 `state/output/snapshot/ack`；`handBack` 恒为 `'unavailable'` | `src/terminal.js:42-174`；`src/index.js:94-95,182-184`；`src/client.js:160-166,384` | iCode iframe 内的 DSH 终端前端被重定向到插件自有内存 PTY，不复用 DSH `terminals/terminalController`；协议为 DSH 终端面板内部形状的复制品 | 高 |
| 23 | 独立 Python worker：`spawn(pythonPath(), ['-u','-E','-X','utf8',backend/main.py], {cwd:workingDirectory(), env})`；清理子进程 `DSH_*`（仅保留 `DSH_ICODE_DEBUG`）、`ELECTRON_*`、`PYTHONPATH/PYTHONHOME`；私有行 JSON 协议 `call/open/reply/data/end/tool/tool-result/cancel-tool`；不监听 TCP | `src/worker.js:9-35,48-103,123-162` | iCode 运行环境而非 DSH 契约；`workingDirectory()` 在 Electron 下强制 `%USERPROFILE%\Documents\iCode` 并 `mkdirSync`，非 Electron 用 `process.cwd()`（可被 `DSH_ICODE_WORKDIR` 覆盖） | 中（路径语义依安装形态漂移；缺 iCode/uv 时有中文诊断并拒绝） |
| 24 | 工具执行回环：Python `ToolBridge` 发 `{kind:'tool',id,name,args}`→Worker `execute`→`ctx.tools.execute`→`{kind:'tool-result',id,result|error}`；`ToolBridge.call` 300s 超时、取消发 `cancel-tool`；`DshProvider` 以 `dsh_<name>` 公开 | `src/worker.js:100-117`；`src/tools.js:28-36`；`backend/tools_bridge.py:50-54,57-80,83-134` | 私有管道；`declare_requires_approval(tool)` 只触发 iCode 原生审批，不接入 DSH 的 approval/ask UI；DSH 工具前置策略是否仍执行【需验证】 | 高（见 P1-02） |

### 2.3 Client 侧（`src/client.js`、`src/boot.js`、`src/panel.js`、`src/composer.js`、`src/sidebar.js` 等）

| # | 集成面 | 位置 | 性质与版本敏感点 | 风险 |
| --- | --- | --- | --- | --- |
| 25 | 模块表 `require('react')`、`require('react-dom')`、`require('react-dom/client')`，以及 **`require('@deepseek-ai/dsh-client-ui-primitives/client')`**；用到 `Button/Tooltip/Menu/UserMessageBubble/writeClipboard` 与约 25+ `Icon*` 导出 | `src/client.js:6,9,11-18,162-269,288-296,320-322,359`；`src/aside-ui.js`、`src/trajectory-ui.js` 经 `ui` 传入 | React 来自浏览器模块表是公开规则；直接 require 任意 Harness Client 包被 `practices.md` **明确禁止**；primitives README 称 `/client` 跨包导出是“historical exception that will be reduced over time”；`v0.2.2-rc.2/shared-search-filter` 已删过导出 | **最高**：升级删/改任一导出会使 slot entry 抛错崩溃（文档称 `slot entry crashed in '<slot>'`） |
| 26 | Cordis Client 入口 `ctx.inject(['shortcuts'],...)`、`['configForms']`、`['sessionPanelActivities']`、`['contextMenus']`、`['sidebarRightTabs','sidebarRight']`、`['sessions','uiWorkspace','layout']`、`['commandUi']`、`['remote','remote:workspaceFiles']`；顶层 `inject:['slots','remote']` | `src/client.js:298-502` | 可选服务缺省时 `ctx.inject` 回调不运行（部分功能静默消失）；服务名/回调 shape 多在包 README 而非通用插件指南，升级变动概率高 | 高 |
| 27 | `ctx.slots.inject/register` 注册 ~15 类 slot（`sidebar.session.action`、`sidebar.footer.action`、`main`、`conversation.view`×3、`conversation.input.*`、`conversation.chat.user-actions`、`conversation.session.header.actions`、`conversation.session.panel.activity.icon`、`sidebar.right.pane.tab`、`sidebar.right.pane.tab.title`、`contextMenu.icon`、`conversation.input.model.options`、`conversation.input.overlay`、`conversation.trajectory.images`） | `src/client.js:346-501` | Slot 注册 API 是公开扩展面；具体 slot 名、props、store/inject、key/order 规则随 UI 重构变；已在 `v0.2.2-alpha.2/context-menu-target`、`v0.2.3-alpha.2/list-item-roots,hoc-slot-children-outlet,slot-class-name-props,theme-standard-prop` 多次变动 | 高 |
| 28 | **读取/改写 slot 内部条目**：`ctx.slots.entriesOfSlot('conversation.session.header')[0]` 取 `header.store`/`header.inject`；`ctx.slots.entries('conversation.view').find(...).options.label=detail` 改写原始 options | `src/client.js:469-492` | `entriesOfSlot`/`entries` 不在 `Slots` 服务目录的公开方法列表（只列 `register/registerFactory/inject`）；依赖内部条目对象可变；`label` 仅防 `Object.isFrozen` | 高 |
| 29 | **猴补丁宿主服务**：`scope.uiWorkspace.forkSession = fork`（成功后插入 iCode 目的地选择，退出时仅当仍等同时还原）；`scope.layout.panelInfo.subscribe/getSnapshot`；`scope.uiWorkspace.selection.subscribe`；`ctx.icon` 标签改写 | `src/client.js:408-445,472-492` | `forkSession` 是公开 `uiWorkspace` 方法但替换实现影响所有调用者/其它插件；`panelInfo`/`selection` 是未列出的内部状态对象；`v0.2.2-rc.3/session-retain-conversation-facet`、`v0.2.1-rc.2/context-menu-services` 显示这类接口会改 | 高 |
| 30 | **调用会话/投影内部**：`scope.sessions.retainAgentScope(id)`、`binding(id).session.projections.clear()`、`session.resync()`；`scope.sessions.refresh()`、`scope.sessions.searchStream(...)`、`binding(id).ctx`、`conversation.input.for(binding.ctx)` | `src/client.js:423-435,439-441`；`src/panel.js:258-259`；`src/composer.js:8-9`；`src/views.js:137` | 这些不是 `sessions` 服务目录列出的公开方法（目录只有 `retain/using/retainInfo/refreshProjections/search/fork/scope/binding` 等），`projections.clear/resync` 与 `conversation.input.for`、`searchStream` 属内部实现；升级 Sessions/Conversation 重构会直接断裂 | **最高** |
| 31 | `ctx.shortcuts.registry.dispatch/invoke` 猴补丁与 `shortcuts.config.getSnapshot()`；`boot.js` 在 Desktop 外层捕获快捷键 `bindShortcuts`，iframe 内转发到 `parent.dshIcode.shortcutConfig()` | `src/boot.js:51-100,329-351`；`src/client.js:301-304` | `dsh-client-shortcuts` README 公开的是 `ctx.shortcuts` 命令注册/固定输入；`registry.dispatch/invoke` 与 `config.getSnapshot` 是内部对象；`v0.2.2` 已重构过快捷键/菜单；用 `Object.isExtensible` 探测后才补丁，无可补丁时快捷键行为退化【需验证】 | **最高** |
| 32 | 自定义全局/桥：`window.__DSH_TRANSPORT__`（被覆盖为 `{streamBaseUrl,fetch}`）、`window.__DSH_FILE_UPLOAD__`、`window.__DSH_DIRECTORY_PICKER__`、`window.__DSH_HOST_PATHS__`、`window.__ModuleLoader__`、`parent.__DSH_TRANSPORT__`、`parent.__DSH_DIRECTORY_PICKER__`、`parent.__DSH_HOST_PATHS__`、`parent.dshDesktop`、`parent.dshIcode`、`window.dshDesktop` | `src/boot.js:2,35-53,80-99,158-223,328-352`；`src/client.js:2-9`；`src/support-ui.js:21-27` | 均为 DSH preload/客户端私有桥；`parent.dshDesktop` 仅有 `protocolVersion:1` 属性存在性检查；Desktop 本地服务要求 `ownsHost` 且 `127.0.0.1`+端口；任何字段/命名变化会令 iCode iframe 无法启动或白屏 | **最高** |
| 33 | 改写浏览器全局：`window.fetch`（拦截 `session.export`/`session.markdown` 路径）、`HTMLAnchorElement.prototype.click`（改下载锚点 href）、`Object.defineProperty(window,'localStorage',{value:prefix-wrapper})`；创建自定义事件 `icode:show/hide/view/status/...` | `src/boot.js:118-157,225-245,302-327`；`src/client.js:24-46,89-99,137-159` | iCode iframe 通过替换全局来把 DSH 原生客户端“改道”到 iCode RPC；依赖原生 DSH 的导出路由名、DOM localStorage 用法与 anchor 下载方式；DSH 改用 fetch 封装、IndexedDB、sessionStorage 或新导出路由都会失配 | 高 |
| 34 | iframe 传输白名单：`window.__DSH_TRANSPORT__.fetch` 对 `api/` 前缀剥掉后：`session/prompt`→`window.dshIcode.sendPrompt`；`commands/execute` 的 `/permission` 特例转 iCode RPC 并重放 `panel.handle`；`pluginManager/listBundles` 改 sessionId 转 iCode RPC；`settings/mutate` 仅 `ui-theme`/`locale` 放行；其余只在 `shared = {settings/describe,pluginInventory/list,web/listProviders,directoryPicker/pick|list|createDirectory,remoteConnection/status}` 中放行给 DSH，**其他请求一律 `fetch('icode/rpc',init)`** | `src/boot.js:179-222`；`src/composer.js:38-64` | 用“白名单给 DSH、其余给 iCode”的反向路由。iCode iframe 里 DSH 外壳组件（插件管理、设置、账号、其他命令执行、终端控制等）发出的未列入白名单请求会落到 iCode worker 或得到 generic error，原 DSH 功能不保证可用；新增 DSH RPC 也会默认错路 | 高 |
| 35 | Desktop 专用适配：读取父文档 `html` 的 `data-platform`、`data-windows-titlebar`、`data-fullscreen`、`data-sidebar-collapsed`，复制 `--dsh-windows-titlebar-height`，MutationObserver 写 `--di-caption-start`；用 `parent.dshDesktop.keyboard/shortcuts`，`data-sidebar-browser-frame`、iframe 名称 `dsh-icode-<uuid>` | `src/boot.js:47-117,297-310,329-351`；`src/style.css:15-24` | 依赖 Electron Desktop preload 全局、Windows 标题栏实现、sidebar frame 命名与 DOM 属性；mac/Linux 标题栏不同；Desktop 升级改布局或移除 `dshDesktop` 后快捷键/标题栏退化 | 高（仅 Desktop） |
| 36 | DOM/CSS 选择器与内部变量：`[data-dockkit-tab]`、`[data-dockkit-strip-tabs]`、`.xterm`、`dialog[open]`、`[role="dialog"][aria-modal="true"]`、`[data-sidebar-opener]`、`[data-sidebar-right-guide-entry^="icode-"]`、`[data-windows-menu]`、`[data-composer-input]`、`[data-shortcut-modal]`；`--dsh-content-font-size/delta`、`--dsh-frame-overlay-top`、`--dsh-composer-model-*`、`--dsw-*` | `src/client.js:76-84`；`src/boot.js:73-74,101-113`；`src/panel.js:171,237,303,457,551,565`；`src/sidebar.css:8-17,50`；`src/settings.css:3-62`；`src/panel.css:4-208` | 通过 DOM 结构和内部 CSS 变量定位/避让/图标颜色；`v0.2.3-alpha.2/hoc-slot-children-outlet,list-item-roots` 已改 DOM 直接子节点；`v0.2.2-alpha.2/css-anchored-menus` 已改菜单定位 | 中-高（外观/滚动定位可能坏，不一定崩功能） |
| 37 | 宿主语言/主题桥：`ctx.inject(['configForms'])` 的 `forms.describe().ensure({refresh:true})`、`forms.developerTools.enabled.getSnapshot()`、`forms.get('ui-chat')`；`ctx.remote.$on('api-session/status'/'added'/'removed')`；`ctx.on('command/executed')`；`service('theme')`/`service('locale')`；`service('sidebarRight')`、`service('sessions')`、`service('uiWorkspace')`、`service('conversation')` | `src/client.js:24-46,301-341,460-464`；`src/panel.js:258-259,411,585`；`src/reports-ui.js:509-527`；`src/settings-ui.js:36`；`src/views.js:33,268` | `configForms`、`conversation`、`sidebarRight` 等不是顶层 8 个 Client 服务之一；`command/executed` 不在 Client 事件目录；Remote 事件 payload `SessionSummary` 等随 DSH 升级会变；可选时缺失只让对应功能静默不启用 | 高 |
| 38 | iCode 自有面板与弹窗：通过传回的 `react`/`react-dom/client`/primitives 由 `panel.installAside/installTraceMenus` 挂载；`panel.js` 直接 `document.createElement` 构建所有页面并用原生 `<dialog>`/`document.body.append` | `src/client.js:6,321-322`；`src/panel.js:1-589`；`src/aside-ui.js:1-159`；`src/trajectory-ui.js:150-226` | `practices.md` 要求插件页面用 React 组件在 slot 中渲染、用主题令牌、不要替换根或 append 第二应用；iCode 在 iframe 内部有自己的 shadow DOM 结构（非 DSH 主页面）并用宿主 primitives 混搭手写 DOM。功能可独立运行，但与 DSH 主题/字号/语言/滚动布局的同步依赖手工代码 | 中（视觉一致性/主题升级易漂移） |
| 39 | 事件隔离手段：iCode iframe 内 `localStorage` 被改为 `dsh-icode:` 前缀包装；外层与 iframe 共享原始 `dsh-icode.active` 偏好；`root.inert=true` 且 iframe fixed 覆盖；capture `keydown` 拦截未选中文档事件；只有 `selected()` 才执行 iCode RPC；iCode 活动只以 `data-di-other-running` 布尔共享 | `src/boot.js:4-29,147-157,262-327`；`src/style.css:15-24` | 草稿/会话状态在两份 JS realm 内各自保留；iframe 隐藏而非销毁，所以切后端保留未发草稿；但仅 localStorage 名称被前缀化，sessionStorage/IndexedDB/cookie/Service Worker 等未隔离；刷新后草稿持久化【需验证】 | 中（见 P2-06；隔离依赖 DSH 继续只写 localStorage） |

### 2.4 生态能力对应关系（共享 / 不共享）

| DSH 生态能力 | iCode 标签是否复用 DSH | 实际实现/边界 | 风险/待验证 |
| --- | --- | --- | --- |
| DSH 原生会话、Agent 循环、工具审批、计划任务、Teams | 否（仅外层 DSH 标签） | `src/client.js:319-498` 仅在 `isIcode` 时在 iframe 里注册 iCode 视图并接 iCode 后端；外层 DSH Agent 进程不受影响 | 设计优点；两边并行运行与共享 UI 状态见 P1-06【需验证】 |
| DSH 插件工具共享 | **是（唯一共享执行面）** | Host `ctx.tools` 全局 root 注册表 → `DshTools` 读取描述/参数 → Python 注册 `dsh_` 前缀的 `FunctionTool` 并要求 iCode 原生审批 → 工具调用从私有 stdio 回 Host `ctx.tools.execute` | 默认过滤、审批/策略、图片/文件回传、命名冲突见 P1-02【需验证】 |
| DSH 审批 UI / `tools/pre-execute` / guards / hooks | 仅可能作为 DSH 工具自身策略被执行；iCode 不展示 DSH 审批 UI | `backend/tools_bridge.py:111-117` 只 `declare_requires_approval` iCode 侧；`src/tools.js:28-36` 直接 `registry.execute`，未传 `agent` | 无 Agent 时 DSH pre-execute 返回 `ask` 会怎样、global guard 是否生效、DSH hook 是否观察调用【需验证】；当前单元测试只断言 `agent===undefined` |
| iCode 原生工具、审批、沙箱、模型、Agent 预设 | 否，全部走本机 iCode Python | `backend/engine.py` 等调用 `ChrysSessionHost`；iCode 自己的 models/config/MCP/hook/skills/plugins/RSI；`docs/DETAIL.md` 数据归属表 | 仅 iCode 0.43.0 环境部分实测存在；全量能力另项审计 |
| DSH MCP 管理/连接 (mcpManager、connectors) | 否 | iCode `/mcp` 管理自己的配置文件并可启动 iCode 的 stdio MCP 子进程（`tests/fixtures/mcp.mjs`、`docs/COVERAGE.md:75`）；DSH 的连接器/MCP 账号不会进入 iCode `/mcp`；iCode MCP 工具不会作为 DSH Agent 工具出现，除非有 DSH 工具插件另行包装 | 需明确为“两套 MCP，不互通”；是否可把 DSH MCP 工具通过 root registry 桥接【需验证】 |
| DSH hooks / 技能 | 否 | iCode hooks/skills 是自己的原生配置和工作目录；DSH 技能/钩子只在 DSH 标签生效。仅 DSH 工具的描述参数可以进入 iCode 模型请求 | 用户可能误以为 iCode 能用 DSH 技能；需在能力矩阵标“独立” |
| DSH 模型配置/账号/模型选择器 | 部分 UI 共享，数据不共享 | DSH 模型/账号/automations/CUA 留在原标签；iCode 模型来自本机 iCode 配置，使用 `/models`、模型菜单管理自己的配置；`client.js:366-368` 只在 iCode iframe 追加“管理模型/编辑 Agent 预设”入口 | DSH 账号在 iCode 外壳被 stub 为 `signed-out`（`src/index.js:88`）【需验证】是否误导 DSH 设置页 |
| 文件系统/工作区文件面板 | 只读复用 DSH `workspaceFiles` 服务 | `src/files.js` 用 iCode 会话 roots 构造 `WorkspaceFileScope`，调用 DSH 只读文件 API；写操作仍由 iCode 工具/DSH 工具各自执行 | 服务缺失时文件面板报错；DSH 返回结构漂移风险 |
| 终端面板 | 协议仿制，不复用 DSH 终端服务 | `src/terminal.js` 自己 spawn 本机 PTY，进程表在插件内存；DSH `terminals/terminalController` 不知道 iCode 终端 | 独立 Host 进程的终端互不可见；Node-pty 依赖见 P1-04 |
| DSH 主题/语言/字号/通用设置 | 部分共享（`ui-theme`、`locale`、`developerTools`、`ui-chat.performanceUsage` 等白名单） | `boot.js:216-219` 只放行 `settings/mutate` 的 `ui-theme`/`locale`；`client.js:24-46` 同步 `developerTools.enabled` 与用量显示；iCode 自身另有 `ui.theme`/`ui.locale` | 主题令牌/语言覆盖不全见 P2-02/P2-03；其它 DSH 设置修改在 iframe 会走 iCode RPC 而不是 DSH |
| RSI / 工作流 / 会话交接 | iCode 原生 | iCode 自有工作流、RSI、终端交接；DSH 工作流/automations/schedule 不互通 | 边界声明即可 |

---

## 3. 风险与缺口清单（P0 / P1 / P2）

### 3.1 P0：在兼容性合同中必须保持“未关闭”，阻止泛化支持声明

#### P0-01 版本基线不一致且无 `engines.dsh` / 能力探测（建议测试 ID：`COMPAT-DSH-VERSION-01`）

- **位置**：`package.json:14-21,36`；`scripts/dsh.js:6`；`docs/ACCEPTANCE.md:3,13`；`docs/COVERAGE.md:3`；`README.md:49`。
- **影响**：DSH 升级规则规定“无 `engines.dsh`、无 peer 依赖的插件在任意版本加载”。因此 0.3.0-rc.1、0.4.0-rc.x 或未来破坏性版本都会进入 `apply`；若私有导出/服务缺失，可能显示部分 UI 或抛错，而非被 DSH 明确拒绝。同时仓库声称验收于 DSH Desktop 0.4.0-rc.2 / Web 0.4.0-rc.1 / Node 26.13.1，脚本常量是 0.4.0-rc.1，本机实际却是 Desktop 0.3.0-rc.1。真实 iCode CLI 实测 `0.43.0` 也与文档 `0.42.0` 漂移。
- **复现/验证步骤**：
  1. `cordis_inspect` Host `Runtime.getVersion` → `0.3.0-rc.1`（【实测】）。
  2. 读取 `app.asar\dsh\package.json` → `@deepseek-ai/dsh-desktop-runtime@0.3.0-rc.1`。
  3. `node --input-type=module -e "import {testedVersion} from './scripts/dsh.js'; console.log(testedVersion)"` → `0.4.0-rc.1`。
  4. 对比 `docs/ACCEPTANCE.md:3`、`README.md:49` 的 0.4.0-rc.x/Node 26.13.1 文本。
  5. 安装一个 0.4.0-rc.1/0.4.0-rc.2 或更高 DSH（独立目录/独立 DSH_HOME）后重跑同一套合同；当前本机没有该版本，0.4 契约【需验证】。
- **建议**：在 `package.json` 加 `engines.dsh`，范围只覆盖实际验收过的版本（需先确定 0.3.0-rc.1 是否纳入；若只支持 0.4.0-rc.x 必须以真实 0.4 安装重验）；激活时以只读探测确认必需服务/导出/版本并给出可理解提示；同步修订文档基线并把“上游声明”与“分叉实测”分开记录。升级触发：任何 DSH 版本变化都必须把本项重开。

#### P0-02 `findCli()` 不识别本机唯一的 bundled CLI；Web 安装/启动/相关测试失效（建议测试 ID：`COMPAT-DSH-CLI-01`）

- **位置**：`scripts/dsh.js:6-35,43-46`；`scripts/start.js:7-30`；`src/terminal.js:6,74`；`tests/web.js:29`；`tests/launcher.test.js:17,37`；`tests/terminal.test.js:8-10`；`README.md:38,51-56`。
- **影响**：
  - 本机 `where dsh` 只有 `resources\runtime\cli\bin\dsh.cmd`（转调 `dsh-desktop-host/lib/cli.js`）。`findCli()` 只认 `@deepseek-ai/dsh/lib/bin.js`；实测抛错。`npm start`、`start.cmd`、`install:web`、`remove:web`、浏览器测试、终端单测在“只有真实 Desktop 输入”的机器上直接失败。Web 常驻 profile 操作无法在本机验证。
  - npm 前缀/require 分支发现 CLI 但不比较 `testedVersion`；`DSH_CLI` 任意路径也不校验。只有 `_npx` 缓存分支检查精确版本。这会加载不兼容 CLI 或用错入口导出 `runCli`。
  - `src/terminal.js` 非 Electron 分支以 `findCli()` 结果作为 `createRequire` 基址解析 `node-pty/@xterm`；即使 CLI 解析成功，npm 版 CLI 是否随包提供这些模块【需验证】。
- **复现/验证**：
  1. 在 `D:\dsh-icode` 执行 `node --input-type=module -e "import {findCli} from './scripts/dsh.js'; try{console.log(findCli())}catch(e){console.log(e.message)}"` → 输出 §0 所引错误。
  2. `where.exe dsh` → 仅 `dsh.cmd`；检查 `npm root -g` 下无 `@deepseek-ai`。
  3. 在仅安装 Desktop 的干净环境运行 `npm start -- --help` 或 `node --test tests/launcher.test.js tests/terminal.test.js`（本次未运行以避免写入；按源码预期在 `findCli()` 处失败）。
- **建议**：支持从 `DSH_DESKTOP_EXE`/`findDesktop().cli` 调用 bundled CLI 的正规入口（`dsh web`/`dsh plugin` 由该 CLI 定义），或在文档与启动器中明确 Web 形态必须另装 npm `@deepseek-ai/dsh`；解析后用真实 `runCli` 导出或版本/能力探测；区分“发现 CLI 版本”与“插件兼容版本”；给出可操作错误（缺 npm CLI vs 版本不匹配）。

#### P0-03 直接 require DSH Client primitives，违反公开插件指引且无导出探测（建议测试 ID：`COMPAT-CLIENT-PRIMITIVES-01`）

- **位置**：`package.json:16-20`；`src/client.js:6,9-18,162-269,288-296,320-322,359`；`src/aside-ui.js:14-128`；`src/trajectory-ui.js:150-172`。
- **依据**：DSH 技能 `references/practices.md`（UI 小节）：“Do not `require('@deepseek-ai/dsh-client-ui-primitives')` or load any other Harness Client package as a module; `dsh.client.inject` entries only order activation and stay allowed... A throwing component blanks your slot entry (console: `slot entry crashed in '<slot>'`). Write your own controls instead...” 内置 `dsh-client-ui-primitives/README.md:36`：“still exports values that other bundles require, a historical exception that will be reduced over time”。历史升级项 `v0.2.2-rc.2/shared-search-filter` 已删除过该包导出。
- **影响**：`src/client.js:9` 只有在 `isIcode` 时才 require primitives 并把 `ui` 传给面板/Aside/Trace 菜单；若升级删改 `Button/Tooltip/Menu/UserMessageBubble/writeClipboard` 或任一 `Icon*` 导出，iCode iframe 内大量 slot 渲染/按钮会直接抛错；`dsh.client.inject` 仅排序，不能当作运行时依赖可用的保证。外层目前不执行该 require，所以“外层 slot active”实测不能覆盖此风险。
- **复现/验证**：
  1. 读 `practices.md` 与 `dsh-client-ui-primitives/README.md:36` 对照 `src/client.js:9`。
  2. 在测试用 DSH profile 中把 `dsh-client-ui-primitives` 更新为模拟版本或移除一个被用导出，打开 iCode iframe 并检查 console 是否出现 `slot entry crashed`/组件白屏（【需验证】，需独立测试环境）。
  3. 对目标 DSH 版本运行 `node` 脚本读取 primitives 的客户端导出清单并与 iCode 引用集合求差；建议入 CI。
- **建议**：按 DSH 指引在插件内自建控件/图标（或只保留一个 `ui` 适配器并对每个导出做存在性检查与降级文本/备用 SVG）；若短期保留，必须把 DSH 精确版本加入白名单、在启动时探测导出缺失并禁用受影响 iCode 功能而非崩 slot。

#### P0-04 深度耦合 DSH 私有全局、内部服务对象并对宿主运行时做猴补丁（建议测试 ID：`COMPAT-DSH-INTERNALS-01`）

- **位置**（按升级最易断裂排序）：
  1. `src/boot.js:329-351` 猴补丁 `shortcuts.registry.dispatch/invoke`，`src/boot.js:83-96,346` 读 `shortcuts.config.getSnapshot()`；
  2. `src/client.js:423-435` `sessions.retainAgentScope`/`binding().session.projections.clear()/resync()`；`src/client.js:409-420` 替换 `uiWorkspace.forkSession`、订阅 `layout.panelInfo`；`src/panel.js:258-259`、`src/composer.js:8-9` 使用 `binding().ctx` 与 `conversation.input.for`；`src/views.js:137` `searchStream`；
  3. `src/client.js:469-492` `slots.entriesOfSlot/entries` 并写 `options.label`；
  4. `src/boot.js:37-53,80-99,158-223` 读写 `__DSH_TRANSPORT__`、`__DSH_FILE_UPLOAD__`、`__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`dshDesktop`、`dshIcode`，改写 `fetch`/`HTMLAnchorElement.prototype.click`/`localStorage`；
  5. `src/panel.js:31,170-190,234-237,411,554-585` 和 `src/client.js:76-84` 通过 DOM 选择器/内部 CSS 变量与 `layout.panelInfo`、`sidebarRight`、`theme/locale` 等交互。
- **依据**：以上多数成员不在 0.3.0-rc.1 Inspector 的 8 个 Client 服务或其公开方法中；Client 事件目录只有 4 个，`command/executed` 与 `api-session/*` 不在其中。DSH 升级指南显示这些邻域在 `v0.2.2-alpha.2`（context-menu-target、css-anchored-menus）、`v0.2.2-rc.2`（client-module-metadata、session-status-package）、`v0.2.2-rc.3`（session-retain-conversation-facet、session-panel-entries、client-hmr-plugin-events-stream）、`v0.2.3-alpha.2`（hoc-slot-children-outlet、list-item-roots、theme-standard-prop、react-19-client-runtime）、`v0.2.3-alpha.4`（session-panel-activities-api）均发生过变更；iCode 已针对这些旧变动适配，但 0.4+ 的下一次同类重构没有任何版本护栏。
- **影响**：任一内部字段/方法改名、对象冻结、调用顺序变化、React 19 后元素根节点变化、原生事件载荷变化，都可能在 iCode iframe 内抛 TypeError、快捷键失效、会话切换/重放/历史重置失效、下载/附件失败、白屏；部分路径被 `try/catch`/可选注入吞掉后表现为“功能静默消失”，难以诊断。
- **复现/验证**：
  1. 以 `cordis_inspect` 对照 §1.4 的 Client 服务/事件目录与上述方法清单（【实测】多数未列）。
  2. 对每个目标 DSH 版本读取 `docs/upgrade-guide/v<T>/` 涉及上述包的 guide，逐条做源码核对（upgrading.md 流程）。
  3. 在真实 Desktop 与 Web 打开 iCode，触发：启动恢复、快捷键 Ctrl+O/Ctrl+N/Ctrl+Comma/F 键、会话切换、fork/rollback（触发 `icode/history-reset`）、导出 ZIP/Markdown、附件上传、主题/语言切换、侧栏 Start/文件预览；记录 `pageerror`、console `slot entry crashed`、RPC 错误。0.4.0-rc 上需重跑（【需验证】）。
- **建议**：把私有适配集中在带 `dshVersion` 分支的兼容层，所有私有成员访问前置能力探测并带 try/catch 降级（例如快捷键补丁失败只丢 Desktop 快捷键转发；fork 包装缺失不阻断原生 fork）；优先用公开 `ctx.shortcuts.register/registerFixed`、slot 注册替代猴补丁；不能消除的内部依赖必须接受精确版本白名单 + 每次升级回归。

#### P0-05 验收证据不可在真实基线/CI 重跑，桩测试与文档版本造成“假绿”（建议测试 ID：`COMPAT-EVIDENCE-CI-01`）

- **位置**：`tests/client.test.js:9-32,34-66`（手写 `apply({on,effect,webServer})` 假 ctx，`new Script` 仅语法）；`tests/tools.test.js:7-26`（假 registry，只断言 `agent===undefined`）；`tests/launcher.test.js:11-55`（调用 `findCli()`、写 `root/.local/dsh-icode.yml`；只伪造 Desktop 路径串不启动真应用）；`tests/terminal.test.js:8-10`（`findCli()`）；`tests/web.js:16,29,33-39,70`（Playwright、npm DSH CLI、本地回环模型、Chrome/iCode）；`tests/desktop.js:16-22`（`assert.equal(process.platform,'win32')`、Playwright `_electron`、真实注册表/默认协议）；`.github/` 缺失；`docs/COVERAGE.md:87`（69 项）vs `docs/ACCEPTANCE.md:9`（71 项）；`tests/` 共 71 个 `test()` 定义（本次静态计数）。
- **影响**：单元测试即使在真实 DSH 契约已漂移时也可通过（它们测的是手写形状/语法，不是 DSH 真实激活）；`npm test` 中 `launcher.test.js`/`terminal.test.js` 在本机因 `findCli` 失败，上游记录的环境不存在于本机；所有浏览器/桌面证据依赖手工安装的 0.4.0-rc.x npm CLI、Playwright、Chrome、iCode CLI；无 CI 工作流，无法防止回归或证明不同 OS/DSH 版本。文档计数不一致进一步削弱可审计性。
- **复现/验证**：
  1. 静态：`Select-String -Path tests\*.test.js -Pattern '^\s*test\('` 计数 71；读 `docs/COVERAGE.md:87` 69。
  2. 本机 `node --test tests/launcher.test.js tests/terminal.test.js` 预期在 `findCli()` 失败（本次未运行）。
  3. `Test-Path .github` → `False`；检查 `package.json:34` 的 `npm test` 只匹配 `tests/*.test.js`，不含 `web*.js`、`desktop.js`、`tui.js`、`run-web.js`。
  4. 查 `tests/client.test.js:10-18` 可见 `apply` 收到的 `ctx` 不含真实 `tools/attachments/clientModules/connection`，无法发现 Host 契约变化；`tests/client.test.js:17` 的 `webServer` 是空 stub。
- **建议**：建立按 DSH 安装形态分层的合同测试（纯契约/真实 Host 激活/真实 Web E2E/真实 Desktop/打包复验），每层在 CI runner 上使用真实安装并输出 DSH 版本、Node、OS、DSH_HOME/profile 隔离证据；桩测试保留但标注不构成兼容证明；修正文档计数与基线版本；CI 至少覆盖 Windows Desktop 0.4.0-rc.2（上游基线）与真实当前 Desktop 0.3.0-rc.1，并明确标记 0.4.0-rc.1 Web 的独立 runner。

### 3.2 P1：应关闭或明确降级前后的重要缺口

#### P1-01 5 个 Host 服务全是硬 `inject`，无非破坏性降级（建议测试 ID：`COMPAT-HOST-INJECT-01`）

- **位置**：`src/index.js:9-10,103-150,167-200`；`src/client.js:298-304`（顶层 `inject:['slots','remote']`）。
- **影响**：任选 profile/升级后若 `attachments`、`clientModules`、`tools` 之一缺席或改名，整个 Host 行不激活 → 所有 iCode 入口消失，连不需要工具的 UI 也不可用。`clientModules` 用于 stub 的 `pluginEvents/follow`，`tools/attachments` 用于桥接；它们本可作为可选能力。客户端则相反，很多功能用 `ctx.inject` 是可选的，但缺失时无 UI 提示，用户只看到按钮不见。
- **复现/验证**：在隔离 profile 的 patch 中禁用附件或工具相关行，观察插件是否整行 inactive/`slash` 是否消失；读取 `cordis_inspect` Host Service 列表验证 0.3.0-rc.1 存在全部 5 个（【实测】存在）；构造最小自定义 profile 复测（【需验证】）。
- **建议**：Host `inject` 只保留 UI 传输所必需（`webServer`、`connection` 等）；`tools`/`attachments` 通过内部 `ctx.inject` 或 try 获取，桥接关闭时仍提供切换与 iCode 原生功能；`clientModules` 不可用时 stub 返回最小合法 baseline 或禁用对应 DSH 子功能。对每个可选客户端扩展点列出“缺失时的可见降级”并在 UI 诊断面板提示。

#### P1-02 DSH 工具桥接的过滤、审批与权限边界未验证（建议测试 ID：`COMPAT-TOOLS-BRIDGE-01`）

- **位置**：`src/tools.js:5,8-36`；`backend/tools_bridge.py:50-54,57-80,83-134`；`src/worker.js:100-117`；`tests/tools.test.js:7-53`；`docs/DETAIL.md`“DSH 插件工具”与“数据位置与边界”。
- **影响**：
  - 默认允许规则只是“不匹配一串前缀”的静态正则。DSH 或第三方插件新增的工具若依赖 Agent 上下文但名称无这些前缀，会出现在 `/tools` 并被允许选择；调用可能失败或产生越权副作用（如写文件、访问其他会话）。反之第三方工具如果名字落入被排除前缀会被误杀。`allow/deny` 是手工覆盖，不改变自动分类的脆弱性。
  - `ctx.tools.execute` 以无 `agent` 的独立调用执行。DSH 文档确认 `agent` 可缺省，但未说明依赖 Agent 的 `tools/pre-execute` 返回 `ask`、全局 `guard`、hook 观察在无 Agent 时如何工作；当前测试只用手造假 registry，既未接触真实 `ctx.tools`，也未测试审批/hook/guard，更没有验证 `ctx.tools.getAll()` 同名多条定义。真实 iCode 审批后调用是否仍会触发 DSH 侧二次审批、挂起、被 guard 拒绝，还是绕过 DSH 策略，均【需验证】。
  - iCode 文件沙箱不约束 DSH 插件工具或手动终端（`docs/DETAIL.md` 已声明）；DSH 工具可能以 DSH Host 进程权限读到 iCode 沙箱外路径。用户可能在 iCode 界面看到“手动审批/沙箱”而误以为统一防护。
  - `catalog()` 直接遍历 `getAll()`，重复同名项没有 `get(name)` 去重/冲突处理；`public_name` 只处理 iCode 侧命名冲突。
- **复现/验证**：
  1. 在真实 Desktop/Web 的 iCode `/tools` 列清单，对比 Host `ctx.tools.getAll()` 原始条目（构造一个无 Agent 状态的测试工具插件并尝试调用，记录 DSH pre-execute/guard/approval 日志）。
  2. 在隔离 profile 启用真实 DSH 审批策略为“每次询问”，从 iCode 调用会要求 approval 的工具，观察是否出现 DSH 审批入口、是否挂起、是否被允许执行一次；切换 iCode 拒绝时确认 Host 工具未执行。
  3. 在 iCode 中把 `DSH_ICODE_PYTHON` 指向无沙箱环境并尝试让 DSH 工具读写工作区外文件，核对权限与提示。
- **建议**：用工具定义元数据或运行时探测代替名称正则（如按 scope/Agent 依赖分类，或只允许显式 `allow` 的独立工具白名单，默认空/保守）；统一策略：要么在 iCode 展示 DSH 的审批/guard 结果，要么明确禁止会调用 ask/依赖 agent 的工具并给出原因；文档和 UI 明确沙箱边界；为每个桥接工具结果/错误/附件类型加真实 Host 合同测试。

#### P1-03 iCode iframe 对 DSH RPC 的硬编码白名单和假流会让 DSH 外壳功能失配或静默错路（建议测试 ID：`COMPAT-TRANSPORT-ALLOWLIST-01`）

- **位置**：`src/boot.js:179-222`（共享集合 7 项、`settings/mutate` 特例、其余全部转 `/icode/rpc`）；`src/index.js:82-93`（7 个 stream stub）；`src/boot.js:118-146`（导出路由伪装）；`src/composer.js:38-64`。
- **影响**：iCode iframe 里是完整的 DSH 前端外壳，DSH 组件会调用大量 RPC。未入白名单的请求被送到 iCode worker，可能返回 generic error 或落入不相关 iCode RPC；新 DSH 功能（插件管理操作、额外设置页、账号/连接器等）在 iCode 标签默认不可用或显示错误，而且错误未必显式。`remoteAccess/follow` 恒报 `owner:true`、`account/watch` 恒 signed-out、`cuaAccess/sessionApps` 恒空，若 DSH 前端校验更多字段/在流上做操作，可能崩溃或显示矛盾状态。原生 DSH 的登录/账号/自动化/CUA 只能在 DSH 原标签用是文档边界，但“DSH 外壳在 iCode 标签内到底哪些功能可用”没有逐 RPC 清单。
- **复现/验证**：在 iCode 标签打开 DSH 设置各分组、Plugins 页面操作、Connectors/MCP、终端新建/重连、文件选择器、导出，记录 Network/RPC method 与结果；把 `boot.js:181-185` 白名单与 `src/index.js:82-90` stub 对照实际请求名，输出未覆盖清单（【需验证】需真实 UI 操作）。升级到新 DSH 后重跑同一操作集。
- **建议**：把“共享 RPC 清单 + stub 帧 schema”做成版本化契约并用真实 DSH 前端做契约测试（至少覆盖被渲染外壳会调用的 endpoint）；未覆盖请求返回清晰可诊断错误并在 iCode UI 标明“请在 DSH 标签使用”；不要用近似占位数据满足有副作用/有状态校验的流，能禁用对应 DSH 入口更好。

#### P1-04 终端依赖 DSH 打包内部模块，Web 形态与升级均脆弱（建议测试 ID：`COMPAT-TERMINAL-DEPS-01`）

- **位置**：`src/terminal.js:3-8,72-77`；`src/index.js:94-95,182-184`；`src/client.js:160-166,384`。
- **影响**：创建终端时才 `require('node-pty')`、`@xterm/headless`、`@xterm/addon-serialize`。Desktop 0.3.0-rc.1 实测可从 `dsh-desktop-host/lib/index.js` 基址解析（位于 asar 内）；但这是 DSH 自己的依赖布局，不是插件公开契约。npm DSH CLI 的依赖集是否总是包含它们【需验证】；非 Electron 分支还依赖已失败的 `findCli()`。若缺失，iCode 标签的 `!` 终端、右侧“新建终端”直接报错，且没有启动时探测/入口隐藏；node-pty ABI 需匹配 Host 的 Node/Electron ABI（`src/terminal.js:72-73` 注释也承认）。DSH 升级 Node/Electron 或拆包即可能断。
- **复现/验证**：本机已实测 Desktop Host 与内置 CLI 锚点解析到三模块（见 §1.4）；在 npm Web 0.4.0-rc.1 CLI 安装下执行同样的 `require.resolve` 并创建 PTY；卸载/替换一个模块模拟缺失，确认 UI 报错与是否有降级提示。
- **建议**：启动时尝试解析并探测所需导出/ABI，失败时禁用 iCode 自有终端入口并说明“DSH 终端依赖不可用，请使用 DSH 原标签终端”；评估在插件 `optionalDependencies` 自带兼容版本或只复用 DSH 公开终端服务（协议对接而非自带 PTY）。把终端合同分别加入 Desktop/Web 安装形态测试。

#### P1-05 Desktop 升级/卸载的 profile 语义与残留未在本机验证（建议测试 ID：`COMPAT-PROFILE-OPS-01`）

- **位置**：`scripts/desktop.js:49-64,66-70,85-114`；`scripts/dsh.js:37-46`；`start-desktop.cmd:1-37`；`tests/desktop.js:53-65`；DSH 升级项 `v0.2.1-alpha.2/plugin-install-over-installed`（HMR 下安装已安装包会 `already-installed`，升级要先移除）与 `v0.2.1-alpha.1/plugin-option-placement`（`dsh plugin` 只在转发 pnpm 参数前读 `--profile` 并打印自己的 help）。
- **影响**：
  - 升级场景：旧链接指向旧目录时 `linkedHere(profile)` 为 false，脚本直接执行 `manager add root`，注释断言“Adding a new local version updates existing package link”。若目标 DSH 的 `plugin add` 对已安装包名报错，升级会失败；脚本仅在退出码非 0 或 `isInstalled!==add` 时给笼统错误“Desktop 插件操作未完成。请从应用菜单或托盘完全退出...”，未区分 already-installed/路径问题。需在隔离 profile（非真实用户）验证 0.3.0-rc.1 与 0.4.0-rc.2。
  - 卸载：`manage(...false)` 只确认 bundle 列表不含 `dsh-icode`；不检查 `node_modules\dsh-icode` junction 是否被 DSH 移除、`pnpm-lock`/patch 是否残留、旧目标目录是否仍被引用。真实 `remove` 后的残留状态【需验证】；应用运行中执行可能先成功写 profile 但 UI 未重载，脚本仍打印“已移除”。
  - `profileFile` 只认 `DSH_HOME` 与 `profiles/desktop|web`，无 DSH_PROFILE/自定义 profile。
- **复现/验证**：用独立 `DSH_HOME` + 独立 Electron `--user-data-dir`（仿 `tests/desktop.js`）准备已安装旧目录的 profile，应用完全退出后运行 `node scripts/desktop.js install` 指向新目录，检查 exit code、profile `package.json`、junction 目标、lock/patch；再运行 `remove`，检查四类残留。本机真实 profile 不用于此试验（【需验证】）。
- **建议**：升级前显式 `plugin remove dsh-icode`（或探测已安装后走官方升级命令）再 `add`，并把 DSH CLI 输出保留/映射成明确错误；卸载后校验 bundle、目录链接、lock/patch 残留并在报告中列出保留的 iCode 历史；支持 `DSH_PROFILE` 或明确只支持 desktop/web。

#### P1-06 多客户端/多窗口并发与共享 iCode 状态缺少跨 Host 约束（建议测试 ID：`COMPAT-MULTICLIENT-01`）

- **位置**：`src/worker.js:39-60,105-117,143-162`（每 Host 进程一个惰性子进程，`pending/streams/calls` 内存表）；`src/index.js:108,144-150`（每插件实例随机 `instanceId`，WS 仅内存）；`src/terminal.js:27,66-68`（终端组按进程内存）；`src/boot.js:27-29,147-157`（偏好按 Desktop raw localStorage / Web sessionStorage）；`src/index.js:82-90`（`deviceHub/presence` 返回本实例 hostId）；`docs/DETAIL.md`“两个客户端共用 iCode 存档…先保存草稿并用终端交接释放写锁”。
- **影响**：Desktop 与 Web 可同时打开同一用户的 iCode 历史/草稿/终端；它们各自是独立 Host 进程，插件内存状态（运行中集合、`api.pending`、`flows`、终端 PTY、websocket 流）互不可见。iCode 原生写锁/终端交接只覆盖 iCode 会话层；对“同一 iCode 会话在两端同时编辑/发送”、草稿合并、`view.json` 置顶/归档/反馈并发写、双 Host 对同一 `dsh-icode/uploads` 的清理，插件层没有额外协调（【需验证】）。浏览器多标签在同一个 Host 共享一个 worker，谁先调用谁生效；WS 断线仅关闭该浏览器流，不停止 worker 内 iCode 操作（这是设计选择：写操作不因 HTTP 中断而取消）。
- **复现/验证**：独立测试目录同时启动 Desktop 与 Web（或同一 DSH Web 两个浏览器上下文），对同一 iCode 会话并发发送/切换/终端操作，检查 `session/prompt` 的 `inUse` 拒绝、`view.json` 最后写胜者、终端列表和队列是否串话；当前上游只声称单个 Desktop 内双后端与单 Web 场景，未覆盖双 Host（【需验证】）。
- **建议**：明确支持边界“同一会话同一时间仅一个 iCode 客户端写入；另一客户端应看到只读/占用提示并走终端交接”；为并发写加服务端锁与跨进程状态文件或版本校验；把多客户端并发测试列入合同。

#### P1-07 macOS/Linux 与 Windows 的启动、路径、权限均未验证（建议测试 ID：`COMPAT-PLATFORM-MACOS-01` / `COMPAT-PLATFORM-LINUX-01`）

- **位置**：`scripts/desktop.js:9-36,42-43,54-60`（mac：`/Applications/<app>.app/Contents/MacOS/<app>`、Resources `../Resources`；linux 三个固定路径；非 win 直接 execFile `cli` 作命令）；`start-desktop.cmd`、`start.cmd`（纯 Windows 批处理，无 `.sh`/`*.command` 或跨平台入口）；`src/worker.js:23-34`（非 Win `uv` 根路径取 `~/.local/share/uv/tools`、`bin/python`）；`src/terminal.js:11-22`（非 Win 取 `$SHELL` 与 `/bin/sh` 等）；`scripts/package.py:44-46`（`ZipInfo` 未设置 Unix 权限位）；`tests/desktop.js:16`（只允许 win32）；`docs/ACCEPTANCE.md:24`、`docs/COVERAGE.md:110` 声明未验收 macOS/Linux；`tests/launcher.test.js:32-45` 只是伪造路径字符串的单元测试，不证明真实 mac/linux 应用存在或可执行。
- **影响**：macOS/Linux 上无可用的一键启动器；Desktop 安装位置、`resources/runtime/cli/bin` 布局、`dsh` 可执行权限、系统 Node/uv 路径、窗口标题栏/快捷键桥、PTY shell 与权限模型都可能不同；ZIP 在 POSIX 解压可能丢失可执行位（`node scripts/...` 仍可用，但 `dsh` 无 x 位与否未验证）。上游仅 Windows 实测，合同不得写 mac/linux 支持。
- **复现/验证**：在 macOS（Intel/arm64）与 Linux 真实安装 Desktop/Web/iCode 后运行 §5 的合同测试；至少验证 `findDesktop()` 返回路径存在且 `cli` 可执行、`start-desktop` 能 add/remove、iCode Python `bin/python`、终端、`npm ci`、`npm run package` ZIP 解压权限；当前【需验证】。
- **建议**：把支持矩阵拆为 Windows supported、macOS/Linux experimental/unverified；提供 POSIX 启动脚本或明确只用 `npm run ...`；`findDesktop` 与 CLI 解析加候选/探测；CI matrix 增 macOS/Linux（至少宿主启动、静态合同、打包解压权限），未通过前发布说明明示不支持的平台。

#### P1-08 `engines.node` 门槛与用户实际 Node/npm 行为脱节，无运行时拦截（建议测试 ID：`COMPAT-NODE-GATE-01`）

- **位置**：`package.json:36`；`package-lock.json:16-18`；`README.md:49,146`；`start.cmd:1-19`；`start-desktop.cmd:1-37`；`scripts/dsh.js:6`；`docs/ACCEPTANCE.md:3`；DSH 升级项 `v0.2.3-alpha.1/node-24-22-3`（Node 24.22.3+ 或 26.13.1+）。
- **影响**：`^24.22.3 || >=26.13.1` 排除 Node 24.12.0、Node 22/25 等；本机系统 Node 24.12.0 不满足，但 `start.cmd` 仅 `npm ci`（默认只警告 EBADENGINE 不阻断）后直接 `node scripts/start.js`，没有 `process.version` 检查；源码用 `import.meta.main` 等现代特性，可能“碰巧能跑”但不在支持范围。上游验证的 Node 26.13.1 本机没有；Desktop 自带 24.22.3 恰在范围内。README 没有给出 Node 26 的安装/验证路径；npm 包管理对 `bundleDependencies`/private 的 `npm ci` 行为未在 Node 26 验证。
- **复现/验证**：`node --version` → v24.12.0；读 `engines.node`；`npm ci` 观察 EBADENGINE（本次未在仓库运行以免改写 node_modules 状态）；`start.cmd` 源码无 version 判断。71 个单测是否能在 24.12.0 上全绿【需验证】。
- **建议**：在 `start.cmd`/`start-desktop.cmd`/`scripts/start.js`/`scripts/desktop.js` 入口检查 Node 版本并给出明确诊断/退出码；文档列出各安装形态所需 Node/npm 与验证范围；CI 在 Node 24.22.3 与 26.13.1 双矩阵跑 `npm ci && npm test && npm run package`（再在 Desktop 内置 Electron-as-Node 下跑桌面），并记录结果。

### 3.3 P2：改进项、健壮性与文档一致性

#### P2-01 未导出 `Config`，工具允许/排除设置无 schema 校验与 DSH 配置页（建议测试 ID：`COMPAT-CONFIG-SCHEMA-01`）

- **位置**：`src/index.js:103-104`；`src/tools.js:8-14`；`README.md:118-129`；`cordis.patch.yml:1-3`。
- **影响**：`Config.listConfigs` 实测 `status:"absent"`；`tools.enabled/allow/deny` 只能通过 YAML 覆盖行手写。类型错误（如 `allow` 写成字符串）会得到字符集合或被忽略，无 DSH 配置界面和 schema 诊断；`tools.allow` 未设置时默认正则过滤，显式 `allow` 完全绕过默认过滤，可能把依赖 Agent 的工具列给 iCode。
- **复现/验证**：调用 `cordis_inspect` `Config.listConfigs {entry:"include:dsh-icode"}` 得 `status:"absent"`；在隔离 profile 覆盖 `config.tools.allow:"foo"` 观察行为；读取 README 示例。
- **建议**：增加 `export const Config`（Schemastery/Cordis），声明 `tools.enabled/allow/deny` 及未来可调项并做默认；在 UI `/tools` 显示来源/生效范围；测试合法/非法配置。

#### P2-02 主题与字号令牌依赖大量未列出的 `--dsw-*`/`--dsh-*` 变量，仅靠 fallback（建议测试 ID：`COMPAT-THEME-TOKENS-01`）

- **位置**：`src/panel.css:4-5,51,65-87,154,182-189,208`；`src/settings.css:3-62`；`src/sidebar.css:8-17,32-62`；`src/style.css:15-24`；对照 §1.4 `Theme.listTokens` 的 14 个令牌；`src/client.js:24-46`。
- **影响**：大量令牌（如 `--dsw-alias-label-link`、`--dsw-alias-border-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-bg-module-platform`、`--dsw-radius-panel/sm/md/xl`、`--dsw-elevation-*`、`--dsw-specific-input-major`、`--dsw-alias-interactive-bg-hover(-danger)`、`--dsw-alias-button-info-fill/hover`、`--dsw-alias-settings-card-*`、`--dsw-font-family`、`--dsw-mask-blur`）不在 `Theme.listTokens` 清单；内部 `--dsh-content-font-size/delta`、`--dsh-frame-overlay-top`、`--dsh-composer-model-*` 用于字号/布局/入口显示。令牌改名或默认值改变会造成外观漂移、字号不跟随、对比度问题，通常不阻断功能（文档称改名只降级外观）。
- **复现/验证**：对照 `Theme.listTokens` 与实际 CSS；在真实 DSH 中切换浅/深/跟随系统、调整对话字号与内容字号、窄屏/手机宽度截图对比 iCode 弹窗、设置、Aside、伙伴与导航；升级后复测（【需验证】完整视觉矩阵）。
- **建议**：优先只引用公开清单内令牌并用自身前缀变量定义衍生值；对非公开 `--dsh-*` 变量做可选读取+合理 fallback；加入视觉回归（浅/深、字号两档、390/320/1380 宽度）截图或样式合同测试。

#### P2-03 界面文案与 locale 资源几乎全中文，英文 DSH locale 下体验不一致（建议测试 ID：`COMPAT-I18N-01`）

- **位置**：`locale/en.json:1-7`（只有 `meta.title/description`，无 `detail`）；`locale/zh.json:1-8`（有 `detail:"docs/DETAIL.md"`）；`src/panel.js:6-16` 及全 `src/*.js` 大量硬编码中文（静态检索含中文行约 1107 处）；`docs/DETAIL.md`、`docs/COVERAGE.md:109-113` 声明面板主要使用中文、iCode 终端 locale 独立；`src/client.js:24-46,303-304` 仅同步 DSH 显示偏好。
- **影响**：DSH Web/Desktop 切 English 后，DSH 外壳英文而 iCode 切换按钮标题/“更多”/设置/报错/工具栏仍中文；Plugin Manager 的英文详情页因 `en.json` 无 `detail` 回退到中文 `README.md`；可见 UI 文本未走 DSH Client locale 服务（`practices.md` 要求）。不影响功能但影响英文生态的兼容性与可用性；本地化测试缺失。
- **复现/验证**：将 DSH Web locale 切 `en`，打开 iCode 标签，逐页检查标题/按钮/错误/对话框；查 Plugin Manager 英文详情页。对照 `locale/en.json` 与 `README.md`（中文）。
- **建议**：为所有 iCode 硬编码 UI 文案建立中英字典并接 `ctx.locale`（或插件自有 locale 切换），`en.json` 增 `meta.detail` 指向英文详情文档或保留清楚回退说明；在测试矩阵加入中/英与 DSH 外壳切换。

#### P2-04 打包校验遗漏非列明资源、归档成员/可复现性/哈希未实跑（建议测试 ID：`COMPAT-PACK-ARTIFACT-01`）

- **位置**：`scripts/package.py:22-52`；`package.json:33,37-39`；`.gitignore`；`dist/`、`.local/` 未出现在工作区。
- **影响/疑点**：
  - `required` 显式集合只列 `src/index.js`、`src/client.js`、`backend/main.py`、两个 `.cmd`、`node_modules/ws/package.json`、`tests/fixtures/echo/package.json`、`tests/run-web.js`、`docs/DETAIL.md`、`docs/COVERAGE.md`，再按 `backend/*.py`、`scripts/*`、`tests/**/*`、`src/*`、`docs/*` 补齐。注意 **`docs/*` 是单层 `Path.glob`**，不含 `docs/compat/*.md`；`locale/*.json`、`icon.svg`、`cordis.patch.yml`、`README.md` 不在 `required` 里（依赖 npm 自动包含/人工发现）。若未来 `files` 漏项，脚本未必报错；新增 `src` 文件若没加入 `src/index.js:12-14` 手工清单也不会被检查。
  - TGZ 从 `npm pack` 得到后逐成员校验；ZIP 由 TGZ 成员重写并手工加入 `package-lock.json`（`package.py:41-46`）。因此 ZIP 与 TGZ 不是同一成员集合的必然复制；TGZ 是否原生含 lock、两者 mtime/压缩顺序/条目权限、重复执行哈希是否稳定【需验证】。`ZipInfo` 默认时间与无 Unix 权限位，跨平台 ZIP 解压权限未验证（与 P1-07 关联）。
  - `.sha256` 由脚本对最终两个文件计算；本次未运行 `npm run package`，`dist/` 不存在，故 **ZIP/TGZ/哈希产物当前未在本机复验**。仓库测试中没有 `package.py` 的测试（`ops_grep tests` 仅命中无关 `.zip` 下载断言）。
  - `package.py` 依赖 `npm run package` 注入的 `npm_node_execpath`/`npm_execpath` 环境变量，直接 `python scripts/package.py` 会 KeyError（`package.py:22`）；README 只列 `npm run package`，未说明。
- **复现/验证**：在隔离副本/临时输出目录运行 `npm run package`（会写 `dist/`，本次未做）；`tar -tzf dist/dsh-icode-0.3.0.tgz` 与 `unzip -l dist/dsh-icode-0.3.0.zip` 对比成员；`sha256sum -c dist/...sha256`；重复两次比对哈希；检查 ZIP 解压后文件权限与完整性；核对 `locale/icon/cordis/README/docs/compat` 均在包内。
- **建议**：扩展 `required` 覆盖 `locale/*.json`、`icon.svg`、`cordis.patch.yml`、`README.md`、`docs/**/*.md`（含 `compat`）、`scripts`/`src` 全量；ZIP/TGZ 明确约定差异并文档化；在 CI 跑打包+成员清单+哈希校验+解压启动 smoke，加一个 `tests/package.test.js` 或独立脚本；考虑确定性归档。

#### P2-05 路径与安装目录语义漂移：profile 硬编码、默认工作目录随形态变化（建议测试 ID：`COMPAT-PROFILE-PATH-01`）

- **位置**：`scripts/dsh.js:37-46`（只取 `DSH_HOME`，默认 `~/.dsh`，profile 固定 `web`/`desktop`）；`src/worker.js:11-19`（Electron 固定 `%USERPROFILE%\Documents\iCode` 并 `mkdirSync`；非 Electron `process.cwd()`）；`src/index.js:127-133` Desktop `<base href="./">` 依赖根路径；`scripts/start.js:16-24` 写 `<root>/.local/dsh-icode.yml`；`scripts/desktop.js:99-101` 仅禁止插件目录位于 Desktop 安装目录内。
- **影响**：若用户用 `DSH_PROFILE`/自定义 `--profile`、把 `DSH_HOME` 设为相对路径或新默认目录，启动脚本仍操作 `profiles/web|desktop`；非 Electron Web 从不同 cwd 启动时 iCode 新会话默认工作目录为启动目录，而 Desktop 永远 `Documents\iCode`，两形态默认值不同且会在磁盘静默创建目录。插件目录若放在只读/同步盘/带空格或特殊字符路径，DSH 本地链接、批处理、打包路径未全面覆盖（`scripts/desktop.js` 已对 root 与 Desktop 目录分离和 cmd 变量引用做了防护，是好的基础）。
- **复现/验证**：在独立 `DSH_HOME` 下用 `DSH_PROFILE`/自定义 profile 运行脚本观察目标；分别从 `D:\dsh-icode` 与其他 cwd 启动 Web 新建 iCode 会话核对 cwd；在含空格/`&`/`!`/中文路径与只读目录尝试安装（隔离环境，【需验证】）。
- **建议**：`profileFile` 支持 `DSH_PROFILE` 但区分目标 profile 参数；文档明确 Web 默认 cwd 规则并建议 `DSH_ICODE_WORKDIR`；不要隐式创建默认目录或在 UI 首次打开时提示；为路径字符/权限/只读目录添加矩阵测试。

#### P2-06 重启恢复、偏好存储与草稿隔离只对单一窗口/Desktop 有声明，持久化边界未验（建议测试 ID：`COMPAT-RESTORE-PREF-01`）

- **位置**：`src/boot.js:4-9,27-29,147-157,262-327,353-361`；`src/client.js:271-283,348-349,415-422`；`docs/DETAIL.md`（首次打开是 DSH，后续恢复上次后端；切换保留草稿）；`tests/desktop.js` 上游声明仅覆盖单 Desktop 重启；`src/index.js:82-90`。
- **影响**：
  - Desktop 外层与 iframe 共享原始 `localStorage` 的未加前缀键 `dsh-icode.active`（`raw` 在覆盖前捕获）；Web 用 `sessionStorage`。多 Desktop 窗口/多 Web 标签切换会共享或分叉恢复偏好；刷新/重启时只有历史进入 iCode 但偏好丢失时会回 DSH，符合设计但可能令用户以为崩溃。
  - 仅 `localStorage` 被 `dsh-icode:` 前缀包装；DSH 若把草稿/界面状态移到 `sessionStorage`、`IndexedDB`、cookie 或其他全局，就会与外层 DSH 串用；iCode iframe 刷新/重建会丢未持久化草稿（外层 `DETAIL.md` 只说明“另存草稿/刷新后某些侧草稿清空”，主输入草稿持久化【需验证】）。
  - 初始化失败初次回退到 DSH 且把偏好置 dsh（`boot.js:282-289`）是良好降级；但进入 iCode 后若 Python 子进程崩溃/退出，`worker.ensure` 只把挂起请求 reject 并 `logger.warn`，iCode iframe 不会自动回 DSH（`worker.js:61-76`）；用户可能停留在错误壳中。
- **复现/验证**：独立测试 profile 下多次重启 Desktop、开两窗口分别设不同后端后退出重启观察恢复；刷新 iCode 发送前主草稿与侧边“顺便问”草稿；杀掉 worker 子进程后观察 UI 错误与返回 DSH 方式；把 DSH 测试版 UI 状态改用 sessionStorage 做隔离探针（【需验证】）。
- **建议**：偏好存储按窗口或明确“最后写入者胜”并文档化；统一持久化/隔离策略，至少检查 sessionStorage/IndexedDB；worker 崩溃后在 UI 提供“返回 DSH/重试”并自动恢复外层可操作；用独立 profile 的恢复/崩溃测试纳入合同。

#### P2-07 错误提示层级有限：关键失败被静默/仅日志，用户无法判断 DSH 能力降级（建议测试 ID：`COMPAT-ERROR-DIAG-01`）

- **位置**：`src/worker.js:71,77-80,90,113`（失败只 `logger.warn`，stderr 仅在 `DSH_ICODE_DEBUG=1` 截 500 字符）；`src/client.js:131`（Activity catch 静默）、`src/sidebar.js:30`（catch 注释）；`src/boot.js:237-244`（统一超时/连接失败中文提示，不区分 DSH 服务问题 vs iCode 问题）；`src/boot.js:302-309`（仅 iframe load 检测 `dshIcode.isIcode` 缺失时移除并提示）；`src/terminal.js:74-77`（require 缺失直接抛）；`src/files.js:34,94`（服务缺失中文提示，无恢复入口）；`docs/DETAIL.md` 排查段只给通用操作。
- **影响**：DSH 升级后某个可选服务（shortcuts/configForms/sidebarRight/commandUi 等）缺失时，iCode UI 没有自检清单；部分面板读取失败被吞掉，用户只看到空白/旧数据；Worker 子进程退出原因只写日志且默认不显示 stderr，终端/附件依赖缺失无启动时汇总诊断。对兼容性排查和外部支持成本高。
- **复现/验证**：在隔离环境故意设置 `DSH_ICODE_PYTHON` 指向错误解释器、删除/禁用 `workspaceFiles`、模拟 primitives 导出缺失、让 worker 崩溃，记录 UI 提示与 DevTools/DSH 日志可见性；当前 `/diagnostics` 仅 iCode 自己的模块日志，非 DSH 集成自检（【需验证】）。
- **建议**：启动时做能力自检（DSH 版本、必需/可选服务、primitives 导出、终端模块、CLI/Python），把结果放进“iCode 设置/诊断”并默认显示可操作的中文/英文摘要；关键失败不要静默 catch，至少上报到可见状态条；提供“安全模式：仅保留切换与 iCode 原生对话，禁用依赖 DSH 的工具/终端/快捷键”。

---

## 4. 兼容性边界与支持/降级建议（供合同直接采用）

### 4.1 建议的支持矩阵（当前证据状态）

| 安装形态 / 平台 | DSH 版本 | 运行时 | 当前可写的状态 | 合同措辞与关闭条件 |
| --- | --- | --- | --- | --- |
| Windows x64 Desktop，已安装 0.3.0-rc.1（本机真实） | 0.3.0-rc.1 | Electron 44.11.5 / Node 24.22.3 | **实测仅外层加载**：profile linked、Host 必需服务在 Inspector 目录存在、Client `dsh-icode-switch` active；iCode iframe 内全流程 **未验证** | 标“实验性可加载，未验收”；需在隔离 DSH_HOME/用户数据用真实 Desktop 重跑上游桌面场景（安装/卸载/切换/审批/恢复/终端/文件/主题）后才能升级状态 |
| Windows x64 Desktop，上游声明基线 | 0.4.0-rc.2 | Node 24.22.3（内置）/ 上游另记 Node 26.13.1 | **【上游声明】已验收；本机无此版本 → 需验证** | 可标“上游声明支持（待本 fork 复验）”；获取真实签名安装包与独立环境重跑后转“支持” |
| Windows x64 Web（npm 安装 `@deepseek-ai/dsh`） | 0.4.0-rc.1 | 需 Node ^24.22.3 或 >=26.13.1（上游记 26.13.1） | **【上游声明】已验收；本机缺 npm CLI → 需验证** | 仅在 CI runner 安装匹配的 npm CLI + Chrome/Playwright/iCode 并跑 `test:web`/`test:browser` 后声明支持 |
| Windows x64 Web（仅 Desktop bundled CLI 0.3.0-rc.1） | 0.3.0-rc.1 | Desktop exe / Node 24.22.3 | **实测 `findCli()` 失败 → 不支持** | 先修 P0-02；在支持 bundled CLI 入口并重跑前，文档应提示 Web 需 npm DSH |
| macOS / Linux（Desktop 或 Web） | 任意 | 未验证 | **不支持 / 未验证** | 需 POSIX 启动方式、真实安装验证与 CI；在此之前发布说明明示仅 Windows |
| DSH TUI、远程访客/非 owner | 任意 | — | **设计上不适用**（`isOwner` gating，boot 只在 owner 文档；TUI 不加载浏览器插件） | 合同写“仅本机 owner 的 Desktop/Web”；远程访客不提供 iCode 视图 |
| 自定义/minimal profile（缺 attachments/tools/clientModules 等） | 任意 | — | **未验证 / 不支持** | 先做 P1-01 可选能力拆分与降级；否则合同要求 5 个 Host 服务全部存在且 0.3.0-rc.1+ 的客户端扩展点可用 |

### 4.2 对 DSH 升级的支持与降级建议

1. **先声明支持范围**：`engines.dsh` 写成实际验收过的精确范围（在获得 0.3.0-rc.1 与 0.4.0-rc.x 真实结果前不要写宽泛 `>=0.3`）。DSH 会在不匹配时以 `incompatible-version` 拒绝 Host bundle；这正是需要的“升级时明确失败”。
2. **升级门禁（每次 DSH 变更）**：
   - 读运行版本（`Runtime.getVersion`）与安装包 `@deepseek-ai/dsh` 版本，必须一致锚定；读取 `docs/upgrade-guide/v<T>/` 对 iCode 用到的包/服务/事件/槽位/存储逐项核对（升级指南按相邻版本顺序读）。
   - 运行“能力探测合同”：Host 五个服务、`tools` 方法、`attachments` 方法、`webServer` 路由/readResource、`clientModules.graphFor`、`webserver/index-inject` 的 `IndexInjection` 类型；Client `slots` 注册 API、`remote.$on` 事件、`shortcuts` 内部对象、`configForms`、`commandUi`、`contextMenus`、`sidebarRight(Tabs)`、`sessionPanelActivities`、`conversation.input`、`sessions.binding().session` 内部；`primitives/client` 导出集合；`node-pty`/xterm 解析与 ABI；`workspaceFiles` 返回形状。任何缺失都要走降级。
   - 在真实 Desktop 与真实 Web 运行端到端冒烟（切换、两后端并发、草稿隔离、DSH 工具审批、附件、导出、终端、主题/语言、重启恢复），并把版本/OS/Node/输出存档。
3. **分级降级策略（建议合同条款）**：
   - **版本不匹配/必备 Host 能力缺失**：不激活 iCode 切换或只显示不可用诊断；DSH 原标签必须保持 100% 可用（当前无 `engines.dsh` 时无法保证）。
   - **可选 Host 能力缺失**（`tools`、`attachments`）：保留 iCode 原生对话/设置/工作流；关闭 `/tools` 与 DSH 工具桥并在 UI 显示；不得整行不激活。
   - **可选 Client 扩展点缺失**：逐项关闭对应 UI（快捷键转发、DSH 偏好同步、iCode 工作流/插件导航、侧栏 Start 的顺便问/文件变更、模型菜单动作、撤回按钮、上下文菜单、命令装饰等），其余功能正常；当前 `ctx.inject` 部分已如此，但要补可见诊断。
   - **primitives/loader 不兼容**：改用内置控件/图标或版本适配层；slot 组件不能抛错白屏。
   - **终端依赖缺失**：仅关闭 iCode 自有终端入口并说明，保留 DSH 原终端；不阻断其他功能。
   - **CLI/Python/iCode 缺失**：Web 端明确提示需 npm DSH；Desktop 初次切 iCode 失败回退 DSH（已有）；运行中 worker 崩退提供返回 DSH/重试。
4. **回归节奏**：每次 DSH 升级先跑合同；未通过即把该 DSH 版本标“未支持”，不要沿用旧“验收通过”文本。发布说明记录“已验证 DSH/Node/iCode/OS 组合”，不承诺未测版本。

### 4.3 对安装形态、profile 隔离与跨平台的建议

- **Desktop（Windows，当前唯一可声明形态）**：保持“本地目录链接安装、应用完全退出后升级、保留插件目录、卸载保留 iCode 历史”的语义；升级先按 P1-05 验证 `add` 替换语义并最好显式 remove→add；卸载验收需检查 bundle、junction、lock、patch 与日志/缓存（`__pycache__` 属运行态、非业务残留，但应知道其存在）。Desktop 与 Web profile 天然分离（实测 desktop junction 只在 desktop bundle；web profile 不含 dsh-icode），合同要求不得互相写入；同一用户 iCode 历史/上传缓存按设计共享，必须写清跨客户端写锁与交接限制。
- **Web 有两种发行来源，要分开支持**：
  1. npm `@deepseek-ai/dsh` CLI：需真实安装并验证 `dsh web`/`dsh plugin --profile web add/remove` 语义；`findCli()` 必须在发现后做版本/能力校验；迁移/升级时检查局部 link 与 `.local` overlay。
  2. Desktop 内置命令运行时：当前 `findCli()` 不识别，不能声称支持；若产品要支持“无 npm 的 Web”，必须显式调用 bundled CLI 的 `dsh web`/`dsh plugin` 入口并在真实 0.3.0-rc.1 复验。
- **macOS/Linux**：当前列“未验证/不支持”；补齐 POSIX 启动器或文档化 `npm run ...`、真实 Desktop 路径发现、`bin/python`/shell/权限验证、ZIP 解压权限、CI 矩阵后再纳入支持。

### 4.4 对生态共享边界的建议表述

合同/README 应明确：**唯一跨后端共享执行面是符合过滤规则的 DSH 根 `ctx.tools` 工具**；DSH 原标签负责 DSH Agent、账号、自动化、Teams、计划任务、CUA、DSH MCP/技能/DSH 钩子/DSH 沙箱；iCode 标签负责本机 iCode 的模型、Agent、工具、审批、沙箱、MCP、技能、Hook、插件、工作流、RSI。二者不互相导入配置/工具；会话/草稿/工具授权按当前后端分开（同一 iframe 双 realm）。任何“iCode 可使用 DSH 插件工具”均须附带：DSH 工具可能是第三方代码、以 Host 进程权限执行、iCode 沙箱/手动终端不约束它，用户需核对工作目录与绝对路径；依赖 DSH Agent 状态或审批的工具默认不保证可用，需通过 P1-02 的真实合同验证。

---

## 5. 建议的合同测试 ID 与验证矩阵

下表测试 ID 可直接作为后续兼容性合同/CI 作业名；`COMPAT-*` 为跨版本合同，均应输出 DSH 版本、安装形态、Node、OS、profile 隔离证据。

| 测试 ID | 目的 | 首要对应缺口 | 最小通过条件 |
| --- | --- | --- | --- |
| `COMPAT-DSH-VERSION-01` | 版本基线、`engines.dsh`、拒绝/降级 | P0-01 | 声明范围外被 DSH `incompatible-version` 拒绝或优雅降级；范围内真实安装运行冒烟；文档/脚本/实际版本一致 |
| `COMPAT-DSH-CLI-01` | npm/ bundled/ `DSH_CLI` 解析、Web add/remove/start | P0-02 | 各可用安装形态解析到正确 `runCli`；错误版本/缺失给可操作提示；Web 路径在真实安装上可执行 |
| `COMPAT-CLIENT-PRIMITIVES-01` | loader、导出集合、slot 崩溃 | P0-03 | 目标 DSH 上 iCode iframe 无 `slot entry crashed`；缺导出时降级而非白屏；导出快照差异报告为空 |
| `COMPAT-DSH-INTERNALS-01` | 私有服务/全局/DOM 适配 | P0-04 | 逐版本真实行为冒烟通过；任一私有成员缺失时对应功能有可见降级；升级指南逐项核对记录 |
| `COMPAT-EVIDENCE-CI-01` | 真实 vs 桩、CI、文档计数 | P0-05 | CI 日志含真实 DSH 版本与安装形态；桩测试标注单元；文档计数一致；未验收组合不标支持 |
| `COMPAT-HOST-INJECT-01` | 必需/可选 Host 服务拆分 | P1-01 | 缺 `tools`/`attachments` 仍有原生 iCode 对话；缺 `clientModules` 不整行丢失；自定义 profile 有诊断 |
| `COMPAT-TOOLS-BRIDGE-01` | 真实工具过滤、审批、hooks/guards、附件回传、命名 | P1-02 | 真实测试工具在 iCode 中可批准执行一次；拒绝不执行；DSH 策略/hook 观察结果被记录；无 Agent 工具被明确禁用；默认不可泄漏状态工具 |
| `COMPAT-TRANSPORT-ALLOWLIST-01` | iframe RPC 白名单/stub 帧 | P1-03 | 已测试 DSH 外壳操作集全部有预期结果或明确“请在 DSH 标签使用”；无意外转 iCode 的 DSH 请求 |
| `COMPAT-TERMINAL-DEPS-01` | node-pty/xterm 解析、ABI、降级 | P1-04 | Desktop 与目标 Web CLI 可创建 PTY 并读回显；缺依赖时入口隐藏/提示；DSH 原终端不受影响 |
| `COMPAT-PROFILE-OPS-01` | Desktop/Web add/upgrade/remove、隔离与残留 | P1-05 | 独立 DSH_HOME 与 userData：旧→新目录升级成功；bundle/junction/lock/patch 核对；web profile 不被 desktop 操作写入；卸载无错误 link 残留 |
| `COMPAT-MULTICLIENT-01` | 同会话多 Host/多标签并发 | P1-06 | 并发发送/切换/终端有确定锁或拒绝提示；无数据损坏；文档写清限制 |
| `COMPAT-PLATFORM-MACOS-01` / `COMPAT-PLATFORM-LINUX-01` | 非 Windows 启动/路径/权限/打包 | P1-07 | 在真实平台完成安装、启动、remove 与 smoke；否则合同保持“不支持/实验性” |
| `COMPAT-NODE-GATE-01` | `engines.node` 与运行时拦截 | P1-08 | 24.22.3 与 26.13.1 支持；24.12/22 明确拒绝或文档/代码一致给出诊断；CI 记录 |
| `COMPAT-CONFIG-SCHEMA-01` | `Config` schema 与配置 UI | P2-01 | `Config.listConfigs` 有 schema；合法/非法 `tools.*` 被验证；iCode `/tools` 显示生效值 |
| `COMPAT-THEME-TOKENS-01` | 主题令牌/字号/布局 | P2-02 | 公开令牌无缺失影响；浅/深、字号、窄屏视觉回归通过 |
| `COMPAT-I18N-01` | 中/英 locale 与插件详情 | P2-03 | DSH 切 English 后 iCode 界面/错误/详情页可理解且完整；中文不回归 |
| `COMPAT-PACK-ARTIFACT-01` | ZIP/TGZ/哈希/成员/权限/解压启动 | P2-04 | 两次打包哈希一致或差异已记录；成员含全部运行/显示资源；ZIP 解压后可按 README 启动；有自动测试 |
| `COMPAT-PROFILE-PATH-01` | `DSH_HOME`/profile/cwd/路径字符/权限 | P2-05 | `DSH_PROFILE` 或明确限制；特殊字符/只读路径有可操作报错；Web/Desktop 默认工作目录行为一致或有文档 |
| `COMPAT-RESTORE-PREF-01` | 重启恢复、多窗口偏好、草稿持久化、worker 崩退 | P2-06 | 独立 profile 下恢复符合文档；刷新/崩溃后草稿与返回 DSH 的路径可预测且有测试 |
| `COMPAT-ERROR-DIAG-01` | 能力自检、可见降级、错误分层 | P2-07 | 缺依赖/服务/模块/worker 场景在 UI 与日志均有可操作诊断；无静默关键失败 |

建议测试分层：

1. **L0 静态合同（每 OS/Node，快）**：manifest、`engines.dsh`、patch、exports/files、CSS 公开令牌集合、locale 键完整性、无禁用模块 `require`、`package.py` 成员校验。
2. **L1 单元桩（快，只证明内部逻辑）**：现有 71 项 `node --test`；不得作为 DSH 兼容通过证据；修正 `findCli` 依赖或让依赖它的用例可跳过并报告原因。
3. **L2 真实 Host 合同（每目标 DSH 版本）**：在独立 `DSH_HOME`/profile、临时 Electron userData 下用真实 DSH 安装激活插件；Inspector/HTTP/slot 探测；工具审批、附件、终端、文件、主题能力探测。
4. **L3 真实 Web E2E**：npm CLI 0.4.0-rc.1 + Chrome/Playwright + 真实 iCode + 本地回环模型；`npm run test:web`/`test:browser` 全部 23 组；另跑当前 0.3.0-rc.1 可支持的 Web 形态（修复 P0-02 后）。
5. **L4 真实 Desktop E2E**：Windows x64、真实签名应用与内置 Node、隔离 userData/DSH_HOME；安装/升级/卸载、双后端、审批、恢复、窗口/快捷键、终端、主题/语言、跨 profile 隔离。
6. **L5 产物复验**：`npm run package` → ZIP/TGZ 成员、哈希、解压后按 README 启动/加载；在 Windows 与目标 POSIX 平台至少做成员与启动 smoke。

## 6. 复核命令（只读，不写 profile）

以下命令只读；本审计实际使用的核心探针如下（Windows PowerShell；泛化路径以环境变量表示）：

```powershell
# 运行版本与当前插件 profile（通过只读 Inspector）
# cordis_inspect: host Runtime.getVersion / Config.listConfigs name=dsh-icode
# cordis_inspect: client Slots.listSubTree root=sidebar.session.action

# 安装与版本
Get-Content "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\versions.json" -Raw
where.exe dsh
node --version
python --version

# 内置 Electron/Node 版本（只读；ELECTRON_RUN_AS_NODE=1）
$env:ELECTRON_RUN_AS_NODE='1'
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe" -e "console.log(process.versions.node, process.versions.electron)"

# CLI 探测（当前应抛出缺失错误）
cd D:\dsh-icode
node --input-type=module -e "import {findCli} from './scripts/dsh.js'; try{console.log(findCli())}catch(e){console.log(e.message)}"

# 安装副本与工作区一致性（只读哈希；忽略 __pycache__）
$a='D:\dsh-icode'; $b="$env:USERPROFILE\.dsh-plugins\dsh-icode"
# 对比 package.json / cordis.patch.yml / src / backend/*.py / scripts / locale

# 实际工作区状态（审计只应新增本文档）
git status --porcelain
```

在 `app.asar` 内读取 DSH 文档/类型需用安装自带的 Electron 以 `ELECTRON_RUN_AS_NODE=1` 作为 Node 运行（普通系统 Node 不识别 asar）；本审计据此读取了 `@deepseek-ai/dsh` 的 `docs/upgrade-guide/README.md`、`dsh-host-webserver/src/injections.ts`、`dsh-client-modules`、`dsh-client-ui-primitives`、`dsh-tools`、`dsh-client-shortcuts` 等 README/类型以及 `dsh-client-ui-primitives` 的 `package.json`。

## 7. 审计局限与未确认事项

- 只读检查，未修改用户真实 profile/应用安装；未执行会写 `dist/`、`.local/`、截图的测试或打包命令；因此 ZIP/TGZ/哈希的实物存在性、哈希可复现性、完整浏览器/Desktop 端到端行为均为 **【需验证】**。
- 未对真实 iCode 0.43.0 做全量原生能力回归（本任务聚焦 DSH 生态耦合）；`pythonPath()` 可解析到 `icode-tui` Python 3.14.9 且 `icode --version` 为 0.43.0 属只读事实；模型/付费/远端 MCP/RSI 等上游声明仍未逐一复测。
- 本机没有 0.4.0-rc.1 / 0.4.0-rc.2 的 DSH 安装（PATH、npm 全局、npx 缓存、profile 均未发现），因此其插件/客户端契约、升级指南、真实组件行为无法从本机查证；文中凡依赖上游 0.4 验收的内容都只是“上游声明”而非本分叉实测。
- `cordis_inspect` 只能说明运行中 Host/Client 的注册与目录状态；本次只确认外层 `dsh-icode-switch` slot active，**未确认** iCode iframe 内部 DSH 外壳的组件渲染、快捷键/主题/语言同步或 DSH 工具审批实态。
- 真实 profile 中并存约 268 个第三方插件/依赖目录，可能与 iCode 的全局 DOM/事件/localStorage 修改互相影响；本次仅盘点名称，未做两两冲突实验（【需验证】）。
- 本机 `findCli()` 失败使 `npm test` 中依赖 CLI 的用例与全部 Web E2E 不能按上游方式执行；该结论来自直接函数探测与源码路径，未运行完整测试套件以避免写入仓库/用户环境。

以上缺口清单、测试 ID 与支持矩阵可直接作为后续“DSH 生态兼容性合同”的输入；修改完成前，任何发布说明不得把 0.3.0-rc.1 本机或 0.4.0-rc 上游声明写成已由本 fork 验证的支持组合。
