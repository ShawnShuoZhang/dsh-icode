# DSH 最新版基线增量复核（DSH 0.4.0-rc.2 + iCode 0.43.0）

复核日期：2026-12-31（Asia/Shanghai）。本文只新增于此路径，不修改合同、t3 旧审计、业务代码、测试、配置、真实 profile 或应用安装，不输出任何凭据。

**口径：本文是 t3《DSH 生态集成与兼容风险审计》的增量更正。旧文基于升级前的 DSH 0.3.0-rc.1；最新版事实与旧文冲突时，以本文为准。** 旧文保留作历史证据，不复写。

证据等级：

- **【实测】**：本次对运行中 DSH、安装包、真实 profile、工作区源码/已安装副本及 0.4.0-rc.2 打包产物的只读检查或静态计算（含用安装自带 Electron-as-Node 读取 `app.asar`）。
- **【实测·并行记录】**：同一工作区并行 CI 任务已执行并记录在 `docs/compat/CI.md` 的真实运行结果；本次只读取该记录，没有重跑会写 `dist/`、截图或用户 profile 的重测试。
- **【上游声明】**：上游 README/ACCEPTANCE 等旧参考验收，未在本机复现。
- **【需验证】**：需真实 UI 操作、真实 Desktop/Web 端到端、另一平台或未安装版本才能确认；不得写成已通过。

## 0. 结论摘要与对 t3 的更正

| # | t3 旧表述（0.3.0-rc.1 时） | 最新版事实（本文口径） | 影响 |
| --- | --- | --- | --- |
| 1 | 运行的是 0.3.0-rc.1，不是文档声明的 0.4.0-rc | **运行 DSH 实测为 `0.4.0-rc.2`**：`cordis_inspect` Host `Runtime.getVersion` 与 `app.asar\dsh\package.json` 的 `@deepseek-ai/dsh-desktop-runtime@0.4.0-rc.2`、内置 `@deepseek-ai/dsh@0.4.0-rc.2` 三方一致【实测】 | 旧文“本机没有 0.4.0-rc 安装/无法查证 0.4 契约”已过时；Desktop 实际版本现在与上游参考验收的 Desktop 基线 0.4.0-rc.2 对齐 |
| 2 | `engines.dsh` 缺失、版本漂移 | **仍成立**：`package.json` 哈希与安装副本一致，仍无 `engines.dsh`；脚本 `testedVersion` 仍为 `0.4.0-rc.1`，落后运行中的 `0.4.0-rc.2`；`findCli()` 错误仍要求 `@deepseek-ai/dsh@0.4.0-rc.1`【实测】 | 版本基线从“运行版比文档旧”改为“Desktop 运行版与文档一致，但插件仍无版本护栏、脚本常量旧一档” |
| 3 | iCode 实际 0.43.0 与文档 0.42.0 漂移 | **仍成立**：`icode --version=0.43.0`、uv 分发包 `iCode-TUI=0.43.0`、Python 3.14.9；`README.md:49`、`docs/ACCEPTANCE.md:3`、`docs/COVERAGE.md:3` 仍写 iCode 0.42.0【实测】 | 最新原生基线是 iCode 0.43.0；并行 CI 实测记录显示 13/71 项 `npm test` 失败，其中 6 项是 iCode 0.43.0 的 Python API 不兼容、4 项行为断言/超时 |
| 4 | Desktop 已加载 0.3.0 副本外层入口，全流程未验证 | **仍成立**：真实 DSH 0.4.0-rc.2 的 Client `sidebar.session.action` 占用项 `dsh-icode-switch` 仍 `active:true`（registrant 由 `Nv` 变为 `Av`）；Host `Config` 的 `include:dsh-icode` 可解析到同一 Juction 路径，`status` 仍 `absent`（无 Config schema）；已安装副本仍是 0.3.0 且业务源码与工作区一致【实测】 | 只能声明“外加载荷已激活 + 静态契约存在”；不能声明 iCode iframe 全流程或最新组合已验收 |
| 5 | 5 P0 / 8 P1 / 7 P2 全开放 | **原 20 项无一完整关闭**：5 P0 中 P0-05 因并行 CI 底座落地而**部分改善**，其余 4 项仍成立（P0-01 基线更正、P0-02 常量更旧）；8 P1 无关闭，P1-02 证据强化、P1-08 获 CI 离线侧部分缓解；7 P2 无关闭，P2-04 打包实物证据补齐；**新增**最新组合原生验收为红的 P0 级缺口与 1 个 P2 级 DOM 选择器漂移【实测】 | 兼容性合同应同时引用本文 §4 状态与 t3 原始条目，不能把旧审计当作当前版本通过证据 |
| 6 | 无 CI、验收不可复现 | **部分改善但仍不能关闭 P0-05**：同一工作区并行 CI 任务产出已落地并随后提交、推送为 commit **`7b856a9`**（`git log`/`git ls-remote origin refs/heads/main` 实测；文件 `.github/workflows/ci.yml`、`scripts/ci/verify.mjs`、`tests/ci/verify.test.js`、`docs/compat/CI.md`）。离线套件可复现、打包两次摘要一致、官方 Node 24.22.3/26.13.1 临时二进制离线全绿；但 `docs/compat/CI.md:85,196-205` 记录其本地 `--suite full` 退出 1（`npm test` 58/71，13 失败；browser/desktop SKIP 缺 Playwright/DSH CLI），且 CI 文档写作时远端 Actions 尚未触发；本次无认证查询 GitHub Actions API 得 403 rate limit，推送后远端实际状态【需验证】【实测+并行记录】 | “无 CI”已不是字面事实；但 native 仍红、远端结果未确认、既有 `npm test` 的纯离线可过仍只有 6 项桩/纯 Node 测试；详见 §4.1 P0-05 |
| 7 | ZIP/TGZ/哈希未在本机复验 | **部分更正**：并行 CI 任务已生成 `dist/dsh-icode-0.3.0.{zip,tgz,sha256}`；本次只读核对 `sha256` 清单两行与实际 ZIP/TGZ 摘要完全一致（完整值见 §1.4）；该产物生成于本文写入之前，加入本文后需重建；`scripts/package.py` 校验名单缺口未改【实测+并行记录】 | 产物存在性与摘要本次独立复核；归档可重复性来自并行 CI 记录；`package.py` 自身 required 集合仍需扩展 |
| 8 | 无 0.4 契约可查 | **已可查**：内置 `@deepseek-ai/dsh@0.4.0-rc.2/docs/upgrade-guide` 现有 30 个版本目录（旧 0.3.0-rc.1 为 22 个），新增 `v0.3.0-rc.1..rc.4`、`v0.4.0-alpha.1..alpha.3`、`v0.4.0-rc.2`；并新增 tool-catalog、tool-execution-pipeline、capability-seams、agent-lifecycle 等文档【实测】 | 0.4 的公开契约与升级差异可直接引用安装包文档；仍不声称是归档标准正式发布版 |

**新增/重新定性要点：**

- **新增 P0（组合门禁）**：最新版组合（DSH 0.4.0-rc.2 + iCode 0.43.0）并非“已验收”：并行 CI 的真实 `npm test` 为 58 通过 / 13 失败；失败集中在 iCode 0.43.0 原生 API/行为（6+4 项）与缺兼容 npm DSH CLI/PTY（3 项）。详见 §4.4 `GAP-LATEST-01`。
- **P0-03 的当前状态**：DSH 0.4.0-rc.2 仍以 `exports.<name>=` 导出 iCode 使用的 **37/37** 个 primitives 符号；当前升级没有令其缺失，但 `practices.md:36` 仍明确禁止直接 `require`，且 primitives README 仍称这是“会逐步减少”的历史例外。结论：**仍成立（P0 级升级风险，无当前实测断裂）**。
- **P0-04 的当前状态**：iCode 依赖的私有钩子多数仍在 0.4.0-rc.2 的打包产物中存在（见 §2/§3），外层 slot 正常；但发现至少一处内部 DOM 标记已消失：`data-windows-menu` / `windows-menu` 在全部可扫描的 `@deepseek-ai` 包及 Electron `lib/`、`renderer/`、frontend dist 中均未检出，而 `src/style.css:19` 仍依赖它 → 新增 P2 级漂移 `GAP-DOM-01`。这印证内部依赖会在常规 DSH 升级中实际漂移。
- **P1-02 证据强化**：以 Inspector `Tool.listTools` 当前暴露的 87 个工具名对 `src/tools.js:5` 默认正则做静态分类，仅 14 个被排除、**73 个会通过**；其中 `agent_teams_claim_task`、`agent_teams_update_task`、`agent_teams_send_message`、`agent_teams_status` 因正则是单数 `agent_team` 且要求后接 `_`/结尾，**完全漏网**；`session_search`/`session_event_*`、`terminal_*`、`list_agents`、`wait_agent`、`list_subagent_models`、`cua_run_code`、`ops_*`、`remote_ssh_*`、`skill`、`bash`/`pwsh`/`write`/`edit`/`apply_patch` 等也未排除。并行 CI 记录还显示真实 iCode 0.43.0 上 DSH 工具共享相关测试超时/断言失败（`docs/compat/CI.md:177-180`）。结论：**仍成立 P1，且应优先修复**。
- **多项 0.4 变更已被 iCode 现有源码静态适配**（非缺口，仍需运行验证）：`workspaceFiles` 的 `WorkspaceFileScope.roots`/`WorkspaceLocation`、`sessions.searchStream`、workspace 环境/`updateEnvironment`/`checkResources`、`commandUi` 服务迁移到 `dsh-client-commands`；见 §2.2 对照表。

## 1. 最新版只读实测基线

### 1.1 运行版本、安装目录与内置运行时

| 项目 | t3 时（0.3.0-rc.1） | 本次实测（0.4.0-rc.2） | 证据 |
| --- | --- | --- | --- |
| `Runtime.getVersion` | `0.3.0-rc.1` | **`0.4.0-rc.2`** | `cordis_inspect` Host Runtime（只读） |
| 安装包清单 | `@deepseek-ai/dsh-desktop-runtime@0.3.0-rc.1`、`@deepseek-ai/dsh@0.3.0-rc.1` | **均为 `0.4.0-rc.2`**；Desktop runtime 依赖数 392；随包 `@deepseek-ai/*` 目录数由 392 变 **394** | `ELECTRON_RUN_AS_NODE=1` 读 `app.asar\dsh\package.json`、`node_modules\@deepseek-ai` |
| 安装目录 | `%LOCALAPPDATA%\Programs\DeepSeek Harness`；`resources\app.asar` 243,496,048 字节 | 同目录；`resources\app.asar` 变为 **248,415,934 字节**；`resources\app.asar.unpacked`、`runtime` 仍在；`version` 文件仍为 `44.11.5`（Electron 版本，不是 DSH 版本） | 安装目录只读 |
| Electron / 内置 Node / Chromium | Electron 44.11.5；Node v24.22.3；Chrome 152.0.7977.169；V8 15.2.124.45-electron.0 | **均未变化**：Electron `44.11.5`、Node `v24.22.3`、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0` | Desktop exe 以 `ELECTRON_RUN_AS_NODE=1` 读 `process.versions` |
| 自带运行时清单 | `node 24.22.3`、`pnpm 11.28.5` | 仍为 `node 24.22.3`、`pnpm 11.28.5`；`runtime\bin\node(.cmd)`、`runtime\cli\bin\dsh.cmd` 仍在 | `resources\runtime\versions.json`、目录 |
| 安装自带包 | 无完整 docs，升级指南至 `v0.3.0-alpha.1` | `@deepseek-ai/dsh@0.4.0-rc.2` 带 `docs/`：`agent-lifecycle`、`api-gateway`、`architecture`、`capability-seams`、`config-catalog`、`cordis-*`、`tool-catalog`、`tool-execution-pipeline`、`upgrade-guide`、`user` 等；升级指南 30 个版本目录（含 `v0.4.0-rc.2`） | asar 只读列目录/标题 |
| 本机其他 DSH 安装 | 无 npm 全局、无 `_npx` DSH，仅 PATH 上 Desktop `dsh.cmd` | **未变化**：`where.exe dsh` 仍只有 `...\resources\runtime\cli\bin\dsh.cmd`；npm 全局 `@deepseek-ai` 不存在；`%LOCALAPPDATA%\npm-cache\_npx` 无 `@deepseek-ai/dsh`；profile `node_modules\@deepseek-ai` 仍只有 `cosmokit@1.10.1`、`schemastery@3.20.1`、`dsh-notion@0.3.0-rc.1` | 只读目录/命令探测；未安装 npm Web CLI |
| 系统 Node / Python / uv | Node v24.12.0；Python 3.12.2；uv 在 PATH | **未变化**：Node v24.12.0（低于 `engines.node`）、Python 3.12.2、uv 仍为 `...\Python312\Scripts\uv.exe` | `node --version`、`python --version`、`Get-Command` |
| 真实 iCode | `icode --version` 0.43.0；`pythonPath()` → uv `icode-tui` Scripts\python.exe（3.14.9） | **实测确认**：`icode 0.43.0`；`iCode-TUI=0.43.0`；`pythonPath()` 仍解析同一 `icode-tui` 环境，解释器 Python 3.14.9；`docs/ACCEPTANCE.md:3`、`README.md:49`、`docs/COVERAGE.md:3` 仍写 0.42.0 | `icode --version`、`importlib.metadata`、`pythonPath()`、importlib `--version` |

### 1.2 DSH_HOME、profiles 与插件加载状态

- **【实测】** `DSH_HOME=%USERPROFILE%\.dsh`、`DSH_PROFILE=desktop`、`DSH_PROFILE_DIR=%USERPROFILE%\.dsh\profiles\desktop`、`DSH_INSTALL_DIR` 仍为 `app.asar\dsh\node_modules\@deepseek-ai\dsh`，`DSH_NODE_EXECUTABLE` 仍为同安装 exe；当前会话 `DSH_WEB_URL=http://127.0.0.1:10333`（t3 为 2878，应用已重启为新进程）。
- **【实测】** `%USERPROFILE%\.dsh\profiles` 仍为 `desktop`、`web` 两目录。升级后 `desktop\package.json` 的第三方依赖版本有更新（如 `dshmarket 1.89.3`、`dsh-better-sidebar 0.37.0`、`dsh-ops 0.5.13`、`dsh-pet 0.4.15`、`@noob-stupid/dsh-plugin-console 0.5.139`、`dsh-context 0.103.0`、`dsh-cost-meter 1.9.126`、`dsh-workspace-mover 2.4.5`、`dsh-gitbash-shell 0.63.1` 等）；依赖列表仍含 **`"dsh-icode": "link:C:/Users/.../.dsh-plugins/dsh-icode"`**，bundles 仍含 `dsh-icode`。`@deepseek-ai/dsh-cua-bundle`/`dsh-experimental-ralph-bundle` 等旧 bundle 项已不在当前列表（与 0.4 的 CUA 内置化、Ralph 移除一致）。
- **【实测】** `desktop\node_modules\dsh-icode` 仍是 **Junction** → `%USERPROFILE%\.dsh-plugins\dsh-icode`；安装副本 `package.json` 仍为 `name=dsh-icode`、`version=0.3.0`、`engines={"node":"^24.22.3 || >=26.13.1"}`、**无 `engines.dsh`**、`dependencies={"ws":"8.23.4"}`、无 `dist`/`.local`、`backend\__pycache__` 20 个 `cpython-314.pyc`，安装时间仍为 2026-12-31 19:28:25。
- **【实测】** 工作区 `D:\dsh-icode` 与安装副本逐文件哈希：`package.json`、`cordis.patch.yml`、`README.md`、`icon.svg`、`locale/`、`src/`、`backend/`、`scripts/` 业务源码及既有脚本共 **63 个文件一致**；唯一差异是工作区新增的 `scripts/ci/verify.mjs`（并行 CI 任务文件，不在安装副本）。因此真实运行 DSH 0.4.0-rc.2 加载的仍是未含新 CI 文件与未打补丁的 0.3.0 安装副本；并行 CI 任务的 `.github/`、`docs/compat/CI.md`、`scripts/ci/`、`tests/ci/` 在复核前段为未跟踪、后段已提交到 `7b856a9` 并推送（见 §1.4），均**没有**进入 19:28 的已安装副本，也未经本任务修改。
- **【实测】** `cordis_inspect` Host `Config.listConfigs {name:"dsh-icode"}` 返回一条 `include:dsh-icode`（`patchId/name=dsh-icode`，`status:"absent"`）；按 `entry:"include:dsh-icode"` 查询得到 `packageDir:"%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-icode"`。**仍无 Config schema**（见 P2-01）。
- **【实测】** `cordis_inspect` Client `Slots.listSubTree {root:"sidebar.session.action"}` 返回占用项 `{registrant:"Av", id:"dsh-icode-switch", order:-100, active:true}`。外层客户端在 0.4.0-rc.2 仍成功加载；由于外层 `isIcode=false`，`src/client.js:9` 的 primitives `require` 与外层无关的 iframe 注册仍未被这一步验证。
- **【实测】** `web\package.json` 与 t3 相同（`dsh-better-sidebar ^0.28.0`、`dsh-cost-meter ^1.9.26`、`dsh-plugin github:...`、`dshmarket ^1.69.0`；bundles 为 base/web-app/dshmarket/dsh-plugin/dsh-cost-meter），**不含 `dsh-icode`**，`web\node_modules\dsh-icode` 不存在。Web 常驻安装/卸载仍未被本次授权操作。

### 1.3 CLI、依赖解析与工具链

- **【实测】** PATH 的 `dsh.cmd` 仍设 `ELECTRON_RUN_AS_NODE=1` 并用 Desktop exe `--expose-internals` 运行 `app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js`；`findDesktop()` 仍返回本机 exe 与该 `dsh.cmd`。它现在指向的是 **0.4.0-rc.2** 内置 CLI 包。
- **【实测】** `scripts/dsh.js:6` 的 `testedVersion` 仍为 `0.4.0-rc.1`；`findCli()` 实测仍抛出：
  > `未找到 DSH。请设置 DSH_CLI 为 dsh/lib/bin.js 的路径，或安装 @deepseek-ai/dsh@0.4.0-rc.1`

  这意味着：即使 PATH 上的真实 bundled CLI 已是 0.4.0-rc.2，`findCli()` 既不识别它，其缓存分支即便碰到 0.4.0-rc.2 也会因常量仍为 rc.1 而拒绝；`npm start`、`start.cmd`、`install:web`、`remove:web` 与依赖它的 launcher/terminal 测试在本机仍不可用。按 `src/terminal.js:6,74`，非 Electron 的 Web 终端仍依赖该失败入口；Desktop Electron 分支则从 `process.argv[1]` 解析内置 PTY 模块。
- **【实测】** `app.asar\dsh\node_modules` 中仍存在 `node-pty` 与 `@xterm` 目录（Desktop 自带）；0.4.0-rc.2 的 `dsh-desktop-host/lib/index.js` 与 `dsh/lib/bin.js` 锚点理论仍可解析（t3 已实测同布局可解析），但本次未执行真实终端创建，Web npm CLI 锚点仍【需验证】。
- **【实测】** `pythonPath()` → `%APPDATA%\uv\tools\icode-tui\Scripts\python.exe`；`Python 3.14.9`；`icode --version=0.43.0`，`iCode-TUI=0.43.0`。worker 侧代码未变（`src/worker.js:21-35,48-59`）。
- **【实测·并行记录】** `docs/compat/CI.md:115-118` 记录同一工作区：uv `icode-tui v0.43.0`；`PLAYWRIGHT_MODULE` 未设置，`playwright` 从仓库不可解析；仓库依赖仅 `ws`；`npm ci --ignore-scripts --no-audit --no-fund` 退出 0、added 1 package 并有 `EBADENGINE` 警告。其三项 CLI/PTY 失败与应用错误文案 `0.4.0-rc.1` 与运行 `0.4.0-rc.2` 的不一致也已在 `CI.md:150-158` 记录。

### 1.4 并行工作区的 CI/打包状态（只读证据，不是本任务写入）

- **【实测·时点变化】** 复核前段读取 `git status --porcelain` 时为 `?? .github/`、`?? docs/compat/CI.md`、`?? scripts/ci/`、`?? tests/ci/`，HEAD=`8c8fd4b`。复核后段并行任务已提交 **`7b856a9 ci: 建立离线验证与受控原生验收底座`**，`git ls-remote origin refs/heads/main` 返回同一 SHA；此时 `git status --porcelain` 只剩本任务的 `?? docs/compat/dsh-latest-baseline-delta.md`，业务代码与 package 清单未变。并行 CI 文件仍不在已安装副本中；本任务未触碰、未提交、未推送任何内容。合同引用时以仓库实际 HEAD 为准。
- **【实测】** `.github/workflows/ci.yml`：`offline` job 矩阵 `{ubuntu-latest, windows-latest} × {24.22.3, 26.13.1}`，`npm ci --ignore-scripts --no-audit --no-fund` 后运行 `node scripts/ci/verify.mjs --suite offline --require-supported-node`；`native-windows` job 只在 `workflow_dispatch && inputs.native==true` 时于自托管 `self-hosted/windows/icode-native` runner 运行 `--suite full`。权限 `contents: read`、`persist-credentials:false`、无 secrets 引用（读 YAML 与 `CI.md:196-205`）。
- **【实测】** `dist/` 当前存在三个文件：`dsh-icode-0.3.0.zip`（4,691,171 字节）、`dsh-icode-0.3.0.tgz`（4,630,293 字节）、`dsh-icode-0.3.0.sha256`（172 字节），时间 `2026-12-31 20:54:21`；清单两行与本次独立计算的实际摘要完全一致：
  - `f4294952704b1bef6cd22340d55bf99155c04d5ac8673f7c6d7b6bd7884487b4  dsh-icode-0.3.0.zip`
  - `2c4de69db5d214739ad532813f65a2ebf661c637cd272fdd15d31dd729d7a8ed  dsh-icode-0.3.0.tgz`
  这两个产物在本文新增之前生成，**不含本文**；后续重建摘要会变化。工作区无 `.local/`。
- **【实测·并行记录】** `docs/compat/CI.md:68-70,85,93-106,120-182,196-205` 记录：`--suite offline` 9 项（node-policy、static-manifest、static-js、static-python、tests-core 6/6、tests-ci 9/9、package-build、package-artifacts、package-reproducible）在本机 Node 24.12.0 下为 8 通过+1 WARN、退出 0；同一离线套件在临时官方 Node v24.22.3 与 v26.13.1 二进制下严格模式全绿；CI 文档写作时远端 Actions job **未推送、未触发，不能声称通过**。`--suite full` 在 Node 24.12.0 本机退出 **1**：`npm-test` 71 项中 pass 58 / fail 13 / skip 0（约 5 分 43 秒；首轮约 12 分 5 秒同名失败），`entry-tui PASS`（真实 TUI 约 36.1 秒），`entry-browser SKIP`（缺 Playwright 与可解析 DSH CLI），`entry-desktop SKIP`（缺 Playwright）；总 `passed 9, failed 1, warnings 1, skipped/blocked 2`。复核后段 commit `7b856a9` 已推送到 `origin/main`；按 push/PR 触发配置可能已排队或运行，但本次无认证 GitHub Actions API 查询返回 403 rate limit，**推送后的远端 job 状态与结果【需验证】**，不能把本地离线绿或“未查询到”当作远端通过。

## 2. DSH 0.4.0-rc.2 契约刷新（对照 t3 旧观测）

### 2.1 Host / Client / Theme / 事件实测差异

| 面 | 0.3.0-rc.1（t3 观测） | 0.4.0-rc.2（本次观测） | 对 iCode 的含义 |
| --- | --- | --- | --- |
| Host 认证服务（5 个 `inject`） | `webServer/connection/tools/clientModules/attachments` 均存在 | **5 个仍全部存在**；逐个查询 Inspector：`connection` 方法含 `rpc/fetch/browserPeer/allowsRemoteAuthorities/createSharedFetchHandler/admit/createPeer/authentication`；`tools` 含 `register/include/restrict/get/getAll/setRoot/setHosts/execute/guard/checkGuards`；`attachments` 含 `readImage/imageHostPath/fileHostPath/readFileStream/...`；`webServer` 含 `register/registerUpgrade/registerFallback/readResource/tapIndex/applyIndexTaps/collectIndexInjections/renderIndex/getOrigin`；`clientModules` 含 `graph/graphFor/clientPath/fetchBundle/artifactBaseline/rebuilt/onRebuilt/onGraphChanged`【实测】 | Host 行所需服务未见缺失；仍无降级拆分（P1-01） |
| `tools` | `get(name,scope?)`、`getAll(scope?)`、`execute(ToolBatchInput)`、`guard` | 同签名；新增 `getRegistration(name,scope?)`；`getAll/get/getRegistration` 明确可抛 `ToolRegistryUnavailableError` / `ToolCompositionError`（同一 deciding scope 多个同名定义）；`execute` 文档确认 standalone 调用可无 `agent`（`ToolBatchInput.agent?`），有 `log` 才写根事件；`ToolFailure={message, info?}`；`ToolResult.content` 仍为 text/image/file 等内容块【实测 Inspector+README】 | `DshTools` 只读 `name/description/parameters`，`error.message` 仍兼容；但 `getAll()` 现在可能抛冲突错误（iCode 未捕获），离线仍只有假 registry 测试（P1-02） |
| `attachments` | image/file refs、`StoredImageAttachment` | 方法同前；`ImageAttachmentRef` 增加可选 `coordinateSpace`、`originalDimensions`，`FileAttachmentRef` 同前；`readImage` 返回 `{ref,data}`；`readFileStream` 仍返回字节块【实测】 | iCode 读取的 `ref.bytes/name/mediaType、image.ref、data` 仍在；静态兼容，真实大图/文件回传未跑 |
| `webServer` | 同名方法、`register`/`registerUpgrade`/`readResource`；`IndexInjection` 在 `src/injections.ts` | 方法集相同；`WebRoute/WebResourceRoute/WebUpgradeRoute` 定义不变（`auth` 默认 required）；`IndexInjection` 类型由 `src/types.ts` 共享，仍含 `script{placement,text}`、`style{text}`、`script-src`、`script-preload{src}`、`global`、`html`；`webserver/index-inject` 事件签名仍 `(table: IndexInjection[], peer: PeerScope): void`；`readResource` 仍只由 resource 应答、检查无 cookie/Host/Origin 由调用者负责【实测 Inspector+README】 | iCode 的 `/dsh-icode-view`、`/icode/rpc`、`/icode/session.export`、`registerUpgrade('/icode/api/remote.mux')` 形状仍匹配；`/dsh-icode-view` 用 `readResource('http://localhost/',peer)` 依赖 fallback 由 resource 应答——仍需 iframe 实测（P0-04/P1-03） |
| `clientModules` | `graphFor(principal)`、`graph` | 同签名；`graphFor` 返回 `WebBootGraph`（`WebBootEntry` 含 `id/url/rev/inject?/immediately?/external?/config?/isolation?`）【实测】 | iCode 对 `pluginEvents/follow` 的 stub `{type:'baseline',graph:ctx.clientModules.graphFor(peer.principal)}` 参数仍有效；帧 schema 未测试 |
| Client 顶层服务目录 | `layout,locale,sessions,slots,theme,timer,uiWorkspace,workspaces` | 仍 8 个，但 `timer` 键变为 **`std:timer`**；`layout` 增可选 `instant?` 参数；`sessions.searchStream(request,signal)` 仍列，`sessions.fork` 不再接受 `origin`；`uiWorkspace` 仍含 `forkSession/openWorkspace/openSession/startSession/pickDirectory/...`；`workspaces` 同前【实测】 | iCode 未注入 `timer`、未用 `sessions.fork` 的 DSH 侧（它的 fork 是 iCode RPC）；`views.js:137` 已用 `searchStream`；`client.js` 仍用 `uiWorkspace.forkSession` 方法存在 |
| Client 事件目录 | 仅 4 项（`connection/reset,locale/change,slots/changed,theme/change`） | **仍仅 4 项**；但 `command/executed` 仍由 `dsh-client-ui-commands/lib/client.js` 的 `notifyExecuted` 发出，`api-session/status|added|removed` 仍在 `dsh-api-session-controller`/`dsh-api-remotes` 事件表中【实测 bundle 字符串】 | `src/client.js:312-314,460-464` 的 `ctx.remote.$on`/`ctx.on` 仍不在公开事件目录，属内部通道；端点名未消失是正面证据，payload 行为仍需验证 |
| Theme 令牌 | 14 个 `--dsw-alias-*`/`--dsw-specific-sidebar-fill` | **仍为同样 14 个**（bg-base/layer-1/layer-2/overlay、border-l1/l2、brand-primary、label-primary/secondary、state-error/idle/success/warn、specific-sidebar-fill）【实测】 | iCode 依赖的其余 `--dsw-*`/`--dsh-*` 不在公开目录，P2-02 仍成立；在 0.4 打包 JS 中 `--dsw-alias-label-link`、`--dsw-alias-border-secondary`、`--dsw-alias-bg-surface` 未检出，iCode 走 fallback |
| primitives `/client` 导出 | 历史例外仍被 iCode 直接 require | 用 `exports.<name>=` 静态核对：`Button`、`Menu`、`Tooltip`、`UserMessageBubble`、`writeClipboard` 及 iCode 使用的全部图标共 **37/37 仍导出**；`dsh.client` 仍 `{platform:'web',inject:[],immediately:true}`；最新 `practices.md:36` 仍明文禁止；README:36 仍称 historical exception【实测】 | P0-03 仍成立但当前无缺失；不能据此放宽规则，只是本次升级未触发 |
| 模块加载器格式 | iCode 手写 `window.__ModuleLoader__.load({id:'dsh-icode',factory(require){...}})` | 0.4.0-rc.2 自带 primitives `lib/client.js` 仍以 `window.__ModuleLoader__.load({id:\`@deepseek-ai/dsh-client-ui-primitives\`,chunk:...,factory:...})` 形式发布；外层 iCode slot active【实测】 | 手写格式在 0.4.0-rc.2 仍被接受；非公开格式的长期风险不变 |
| 私有 DOM/CSS 标记 | 见 t3 §2.3 | 在 `@deepseek-ai` 全部可扫描 JS/CSS/JSON（跳过 2 个 >6MB 的 pdf/lighthouse 及 >4MB 的 3 个文件）及 Electron `lib/`、`renderer/`、frontend dist 中：`data-dockkit-tab`、`data-dockkit-strip-tabs`、`data-windows-titlebar`、`--dsh-windows-titlebar-height`、`data-fullscreen`、`data-platform`、`data-sidebar-collapsed`、`data-sidebar-opener`、`data-sidebar-right-guide-entry`、`data-shortcut-modal`、`data-composer-input`、`data-sidebar-browser-frame`、`--dsh-content-font-size`、`--dsh-content-font-delta`、`--dsh-frame-overlay-top`、`--dsh-composer-model-icon-display`、`--dsh-composer-model-text-display` **仍找到**；**`data-windows-menu` / `windows-menu` 未找到**；`--di-caption-start` 是 iCode 自写属性，DSH 不提供【实测 bundle 搜索】 | 多数内部分析仍“凑巧存在”；`src/style.css:19` 的 `[data-windows-menu]` 规则在 0.4.0-rc.2 产物中已无目标 → 新增 `GAP-DOM-01`（P2） |
| `configForms` / 设置命名空间 | `forms.describe().ensure({refresh:true})`、`developerTools.enabled.getSnapshot()`、`forms.get('ui-chat')`、`settings/mutate` 的 `ui-theme`/`locale` | `dsh-client-ui-settings/lib/client.js` 仍提供 `configForms` 服务：`describe(){return this.mirror}`、`get(entryId)`、`developerTools`、`getSnapshot`；`SettingsDescribeMirror.ensure(options)` 在 `options?.refresh` 时 `load()`；`performanceUsage` 与 `ui-chat` 仍在 `dsh-client-ui-chat`；`ui-theme`、`locale` 仍为命名空间字面量；`settings/mutate`/`settings/describe` 仍在 Remote 表【实测 bundle】 | 外层 `followDisplay` 的 API 形状静态仍兼容；主题/语言实际同步仍需运行验证（P2-02/P2-03） |
| `commandUi` / `sessionPanelActivities` / `sidebarRightTabs` / `sidebarRight` / `contextMenus` | 由 `dsh-client-ui-commands`、`dsh-client-ui-session-panel`、`dsh-client-ui-sidebar-right`、`dsh-client-ui-context-menu` 提供 | 0.4.0-rc.2 中 `commandUi` 服务类定义迁到 **`@deepseek-ai/dsh-client-commands/lib/client.js`**（`constructor(ctx){super(ctx,\`commandUi\`)}`，方法 `register`、`decorate`、`install`）；`dsh-client-ui-commands` 里仍有 `command/executed` 发出。`sessionPanelActivities` 仍在 `dsh-client-ui-session-panel/lib/client.js`；`sidebarRightTabs/sidebarRight` 仍在 `dsh-client-ui-sidebar-right/lib/client.js`；`contextMenus` 仍多包使用。`remote:workspaceFiles` 在 `dsh-api-workspace-files/lib/client.js`【实测 bundle】 | iCode 的 `ctx.inject(['commandUi'])` 在标准 Desktop 组合仍应由新提供者满足（provider 换包是 0.4 变化，需真实 UI 验证）；P1-01/P0-04 的可选注入风险不变 |

### 2.2 0.3.0-rc.1 → 0.4.0-rc.2 升级指南与 iCode 暴露面

按 `upgrading.md`：旧起点 `0.3.0-rc.1`、目标 `0.4.0-rc.2`，需检查的相邻版本目录是 `v0.3.0-rc.1`、`v0.3.0-rc.2`、`v0.3.0-rc.3`、`v0.3.0-rc.4`、`v0.4.0-alpha.1`、`v0.4.0-alpha.2`、`v0.4.0-alpha.3`（共 58 项）；`v0.4.0-rc.2/` 按指南是“离开 rc.2 到下一版”的变更，**不适用于当前 rc.2 目标，作为下一版观察项**。以下列出与 iCode 共享面相关的条目；其余属于 DSH Agent/compaction/CUA/pi-ai/Forge/SSH/SDK/office 等 iCode 未直接消费的子系统。

| 升级项（安装包 `docs/upgrade-guide/…/guide.md`） | 变化摘要 | iCode 暴露面与 0.4.0-rc.2 复核 |
| --- | --- | --- |
| `v0.3.0-rc.1/cua-bundle-retired` | CUA 从可选 bundle 变内置 profile 设置 | Desktop profile bundle 列表变化；iCode `src/index.js:84` 的 `cuaAccess/sessionApps` stub 端点名仍在 bundle；帧行为【需验证】 |
| `v0.3.0-rc.2/session-fork-origin-removed` / `session-fork-stored-cut` / `session-persistence-fork-continuation` | DSH `session.fork` 不接受 `origin`、只切存储事件、持久化 create 取 `continuation` | iCode `uiWorkspace.forkSession` 仍存在（Inspector 签名只保留 `allowMigration/atSeq`）；iCode 自己的 fork RPC 是 Python 原生分支，不调用 DSH `SessionPersistence`；iCode 包装 `forkSession` 仅在成功返回后弹目的地选择（`src/client.js:409-417`）——真实 fork 弹窗与分支成功【需验证】 |
| `v0.3.0-rc.3/exec-host-policy-rename` / `exec-host-allowed-hosts` | `tool-exec-host`→`exec-host-policy`；Session 仅可达为其添加的执行主机 | DSH 工具名称/主机限制变化；iCode 静态工具过滤不感知，`DshTools` 直接桥接 root 工具（P1-02）；远程/SSH 工具在默认正则下会通过【实测工具名】 |
| `v0.3.0-rc.3/session-history-events` | 移除已弃用 `session/page`，历史改用 `session/events` | iCode `backend/main.py`/journal 自己实现 DSH 形状的 `session/events` 与 `session/follow`，源码无 `session/page`；0.4 前端只发 `session/events`，静态看无旧端点调用；实际 iframe 历史加载【需验证】 |
| `v0.3.0-rc.3/workflow-ralph-removal` | DSH 删除 workflow/Ralph 工具、引擎与 Ralph bundle | DSH profile bundles 已无 Ralph；iCode 的 `/workflow` 是 iCode 原生 Python 工作流（`backend/flows.py`），与 DSH workflow 工具无关；iCode `src/tools.js:5` 默认正则不列这两个已删除名，不再有实际影响 |
| `v0.3.0-rc.4` 其余（agent-factory-start、agent/request-finish、compaction-*、credentials-required-at-startup、cua-*、forge-worktree-split、session-directory-readers、session-persistence-deletion-members、ssh-connect-timeout、subagent-results、tool-registry-selector） | DSH Agent/存储/压缩/凭据/dsh插件内部重构；客户端移除 `/client/directories` 入口；自定义 preset 须直挂 root 工具 registry | iCode 不监听 `agent/request-error`，不调用 `/client/directories`（源码无），不使用 DSH Agent factory/compaction/subagent 结果；DSH 工具全部来自当前 root registry，iCode 通过 `ctx.tools` 服务读取，不依赖 `dsh-agent-tool-presentation`；共享面仅受工具名/策略变化影响 → P1-02；其余无关或 item 属 DSH 标签 |
| `v0.4.0-alpha.1/cordis-associate-colon` | 关联服务键由 `.` 改 `:`，旧点号仅临时兼容 | iCode 注入 `remote:workspaceFiles`（已是冒号键，`src/client.js:342`）；源码未用 `remote.`、`connection.authentication`、`uiSession.sessionStatus` 作为键；`dsh-api-workspace-files/client.js` 实测含 `remote:workspaceFiles` → 静态已兼容；点号兼容层后续移除不影响 iCode 当前键 |
| `v0.4.0-alpha.1/workspace-client-environments` 与 `workspace-environment` / `workspace-identity-by-id` | `workspace/follow` 的 baseline/increment 增加 `defaultEnvironmentId`、`environments`、`environment/environmentRemoved`；新增 `workspace/updateEnvironment`、`workspace/checkResources`；Workspace UI 用 Edit workspace/folder flow，`Workspace.path` 等移除；schedule/webhook 以 workspaceId 命名 | **iCode 后端已具备新形状**（静态核对）：`backend/workspaces.py:119` 返回 `defaultEnvironmentId:"env-"+uid`；`:123-128` `environment()` 返回 `environmentId/resources/createdAt/updatedAt`；`:130-135` baseline 含 `environments`；`:186-187` 支持 `checkResources`；`:188-190,251-305` 支持 `updateEnvironment/addFolder/removeFolder/delete` 并返回 `{environment,workspace}`；`backend/main.py:208-209` 对 `workspace/follow` 发 baseline；`:401-403` 将 `workspace/*` 转 `spaces.command`。iCode 客户端 `src/views.js:268,294` 用 `uiWorkspace.openWorkspace`，`src/client.js:418-422` 用 `panelInfo`/`selection`，均仍存在（Inspector/编译产物） → **静态已适配**；真实 iframe 工作区/编辑/添加目录/关注流【需验证】 |
| `v0.4.0-alpha.1/cordis-event-options` | `ctx.on/once` 不再接受 boolean prepend 简写 | iCode 所有 `ctx.on(...)` 调用均为事件+回调两参（`src/index.js:116,201`；`src/client.js:460`），无布尔第三参 → 静态无影响 |
| `v0.4.0-alpha.2/explicit-hostid-workspace-files` | 六个 `workspaceFiles` RPC 改 `(sessionId, WorkspaceLocation{path,hostId?}, ...)`；`WorkspaceFileScope.roots` 绑定替代 `workspaceRoot`；要求绝对路径；远程主机传 hostId | **iCode 已静态适配**：`src/files.js:11-30` 返回 `{scope:{sessionId, roots:[{host:{kind:'local'},rootDir}]}, location:{path}}`，与 `WorkspaceFileScope {sessionId, roots: readonly {host,rootDir}[]}` 一致；`:32-47` 调用 `files.list/search/read/stat/readBytes/changes(scope,location,...)` 与 Inspector 0.4 的 Host 方法顺序/类型一致；DSH wire 实测仍用 `workspaceFileScopeId`（`dsh-api-remotes/lib/client.js`、`dsh-api-workspace-files/lib/typert.host.js`）与 `src/files.js:12` 匹配。`files.readBytes` 只传 `{range}` 而不传 `baseFile`，但 `fileScope` 已把相对路径转绝对 `location.path`，符合新契约。`location.hostId` 任何真值被 iCode 以“仅支持本机 iCode 工作区”拒绝，是 **有意 local-only**：远程执行主机工作区不可用（边界，不是回归）；本地 DSH 前端是否对 local 省略 hostId 需真实 iframe 文件面板确认（【需验证】） |
| `v0.4.0-alpha.2/session-search-remote-stream` | 移除一元 `session/search`，改流式 `session/searchStream`（`matches` 批 + `done{hasMore,available,complete}`） | **iCode 已适配**：`src/views.js:135-149` 调用 `service('sessions').searchStream(options,cancel)` 并以 `frame.type==='matches'` 消费 `items`，`done` 读 `complete/hasMore`；`options={query,archived:scope.value,seen,expanded,continuation}`。`backend/main.py:221-222` 在 `$events`/stream open 中处理 `session/searchStream`；`backend/search.py:144-149` 发 `matches`/`done{hasMore,available:true,complete}` → 静态已适配；真实搜索/分页/取消【需验证】 |
| `v0.4.0-alpha.2/cordis-std-timer` | `timer` 服务键变 `std:timer`，注入 `timer` 的插件不再激活 | iCode 源码没有任何 `inject` 含 `timer`（`src/index.js:10`、`src/client.js:298-304,301-465` 的注入列表无 timer）；无影响 |
| `v0.4.0-alpha.2/client-commands` / `input-trigger` | 自定义 Web 组合需在 `ui-commands` 前加载 `client-commands` 定义；输入触发服务 | iCode 不是自定义 Web 组合，标准 Desktop 组合提供 `commandUi`（迁移到 `dsh-client-commands`）且 `decorate` 仍在；iCode `src/client.js:449-459` 的 `ctx.inject(['commandUi'])` 与 `.decorate` 名义不变 → 静态兼容；真实斜杠命令装饰【需验证】 |
| `v0.4.0-alpha.2/transcript-width-variables` | Chat 消息列内不再继承 `--dsh-chat-content-width`、`--dsh-composer-card-max-width` | iCode `src/` 全量检索未使用这两个变量（只用 `--dsh-content-font-*`、`--dsh-frame-overlay-top`、`--dsh-composer-model-*`）；它在 iFrame 自有 DSH 外壳里的 slot（`conversation.chat.user-actions` 撤回按钮、input overlay 伙伴等）样式也不读取这两个宽度变量 → 静态无直接影响；真实消息列宽度/窄屏布局仍需视觉回归【需验证】 |
| `v0.4.0-alpha.2` 其余（agent-loop-create、conversation-scroll-marks、cua-helper-build、forge-service-domains、ptc-*、subagent-fork-step、team-menu-default、workspace-session-stop-session-ids） | DSH Agent/PTC/Forge/Team/滚动标记/会话停止列表 | iCode 不调用 `ctx.agentLoop.create`/Forge/PTC；DSH 工具桥接可能经 `tools` 返回停止等上下文但不直接调这些 API；`workspace/session-stop` 是 DSH 外壳停止会话事件，iCode iframe 转 RPC 后端可能收不到新列表形状 → 若 DSH UI 在 iCode iframe 触发停止/归档，后端没有对应处理则按未知请求错误；属 P1-03 白名单待验证面，未见 iCode 源码专门适配【需验证】 |
| `v0.4.0-alpha.3/llm-type-map-declarations` | LLM 映射声明移到 `@deepseek-ai/dsh-llm/types` | iCode 不接 LLM 类型声明；无关 |
| `v0.4.0-rc.2/new-text-file-permissions`（下一版观察） | POSIX 写/apply_patch 新文本文件请求 0644 | 不属于当前 rc.2 目标；对 Windows 当前基线无直接影响；若 DSH 的 `write/apply_patch` 工具被桥接到 iCode（默认正则未排除），DSH 自身行为改变可能影响 iCode 工具结果权限，随 P1-02 一起验证 |

> 结论：在 0.4.0-rc.2 下，**没有发现 iCode 针对上述 0.4 新契约的“已证实断裂”**；`workspaceFiles`、`searchStream`、workspace 环境、`commandUi` 迁移、冒号键都已由源码静态对上。但其中多项是 iCode 后端对 DSH 前端 RPC 形状的“仿制实现”，且本次未操作真实 iframe UI，故统一记【需验证】而不是通过。

## 3. t3 39 项集成面在 0.4.0-rc.2 下逐项复核

状态图例：**A**=公开/内部形状仍在，静态兼容；**B**=仍存在但需真实运行验证（内部/自建协议）；**C**=风险仍成立且证据有变化；**D**=已静态适配 0.4 变化；**E**=在 0.4 产物中未检出/已漂移。证据均为本次【实测】只读检查（Inspector、源码、源码哈希、asar 内 bundle 字符串/导出），特别注明者除外。

| # | t3 集成面（缩写） | 0.4.0-rc.2 复核状态 | 最新证据/变化 |
| --- | --- | --- | --- |
| 1 | 包身份 `dsh-icode@0.3.0 private ESM` | A | 安装副本与工作区 `package.json` 哈希同为 `9a3d0f1c…`；profile junction 指向同副本 |
| 2 | `exports` 与 locale/icon/detail | A（P2-03 仍在） | 导出键未变；`en.json`/`zh.json` 未变（`en` 无 detail）；`dsh-client-ui-primitives` 等无影响 |
| 3 | `dsh.bundle.patch`→`cordis.patch.yml` | A | Config 的 `include:dsh-icode` 仍合成，`packageDir` 可解析；行 `status:"absent"` 仍指无 Config schema |
| 4 | `dsh.client` platform/immediately/inject | A | 0.4.0-rc.2 `dsh-client-ui-primitives` 仍 `{platform:"web",inject:[],immediately:true}`；`dsh-client-ui-sidebar` 仍声明 `platform:"web"` 并含多 inject；iCode 的 inject 项仍存在 |
| 5 | 手写 `window.__ModuleLoader__.load` 工厂 | B | 0.4 自带 primitives `lib/client.js` 仍使用同一 `__ModuleLoader__.load({id,chunk,factory})` 形式；外层 slot 实测 active；iframe 内工厂未实测 |
| 6 | `engines.node`、ws 依赖 | A（边界仍 P1-08） | `engines.node ^24.22.3 || >=26.13.1` 未变；内置 Node v24.22.3 满足；系统 Node v24.12.0 不满足；并行 CI 在临时 Node 24.22.3/26.13.1 离线全绿，已装 Node 26/24.22.3 系统环境仍无 |
| 7 | **缺** `engines.dsh`、peer、版本能力声明 | C（P0 仍成立，事实更正） | 仍缺；运行 0.4.0-rc.2 与上游 Desktop 验收目标一致；`scripts/dsh.js:6` 仍 0.4.0-rc.1；DSH `dsh-version.md` 仍明确无声明任意版本可加载 |
| 8 | `files`/pack 校验 | A（P2-04 部分改善） | `files` 未变；并行 CI 构建 `dist` 实际摘要与清单一致（§1.4）；workspace 新增 CI 文件由 `scripts`/`tests`/`docs` 通配自然进包；`package.py:35-40` 的 `required` 仍不含 locale/icon/README/cordis 与 `docs/compat/*` |
| 9 | 无 `Config` 导出 | C（P2-01 仍成立） | `Config.listConfigs` 对 iCode 仍 `status:"absent"`；`packageDir` 仅按 entry 查询返回 |
| 10 | Host `inject` 5 个硬依赖 | A + C（P1-01 仍成立） | 5 个服务在 0.4 Inspector 全部存在；仍无“缺 tools/attachments 但保留 UI”的拆分 |
| 11 | `ctx.tools.getAll/get/execute` | A + C（P1-02 仍成立，证据更新） | 旧方法仍在且语义有细化（`getAll` 冲突抛错、`ToolFailure={message,info?}`、standalone `agent` 仍可缺省）；未做真实工具调用；过滤证据见 §4.2 |
| 12 | 静态正则工具过滤 | C（P1-02 强化） | `src/tools.js:5` 未变；以 Inspector `Tool.listTools` 87 个可见名静态比对：14 排除、73 通过；`agent_teams_*` 全部漏网，`session_search*`/`terminal_*`/`list_agents`/`wait_agent`/`list_subagent_models`/`cua_run_code`/`ops_*`/`remote_ssh_*`/`skill`/`bash`/`pwsh`/`write`/`edit`/`apply_patch` 等通过；真实 `ctx.tools.getAll()` 无作用域集合可能略少，但复数前缀漏洞由源码正则直接证明 |
| 13 | `ctx.attachments` 回传 | A/B | Inspector 方法/字段仍覆盖 iCode 用法；`ImageAttachmentRef` 增可选字段不改旧字段；真实图片/文件回传、offload 未跑 |
| 14 | `ctx.webServer` 路由 + `readResource('http://localhost/')` | A/B | 方法签名、`WebResourceRoute`、`IndexInjection` 仍同；外层 index 注入实测使 slot 出现；iframe 文档 `/dsh-icode-view` 未实测 |
| 15 | `registerUpgrade('/icode/api/remote.mux')` 私有 WS 协议 | A/B | `registerUpgrade(route)` 仍在、`WebUpgradeRoute` 含 `handler(req,socket,head,peer?)`；iCode 协议及 7 类流未运行 |
| 16 | `/icode/rpc` 私有协议、24MiB、owner、multipart 二进制 | A/B | 0.4 `webServer` referencedTypes 仍有 `ServerResponse{type,rpcId,result:ConnectionRpcResult}` 与 `ConnectionRpcAttachment{path,bytes}`；iCode 自己的 multipart 编码仍是私有实现，未跑真实文件二进制读取 |
| 17 | `/icode/session.export` 与 `sessionId` 正则 | A/B | `src/index.js:151-166` 未变；DSH `api/session.export`、`session.export` 仍在 `dsh-session-log-export` bundle；真实 ZIP 下载未跑 |
| 18 | `webserver/index-inject` 仅 owner 注入所有 CSS/JS | A（外层实测，iframe 待验） | 事件签名、`IndexInjection` 类型均同；`src/index.js:116-123` 未变；实测外层 Client slot 被加载说明注入链在工作；iframe 首次加载未实测 |
| 19 | 7 个壳层流 stub（remoteAccess/cua/analytics/pluginEvents/deviceHub/account/connectorAccounts） | B/C | 7 个端点名均在 0.4 打包 JS 中找到（如 `client-ui-settings-account` 等）；假 baseline 帧 shape 未与新 DSH 前端逐字段核对；`pluginEvents/follow` 依赖的 `clientModules.graphFor` 仍在 |
| 20 | `ctx.get('workspaceFiles')` 与 `files.*` | **D**（静态已适配，运行待验） | 0.4 alpha.2 改签名/scope；iCode `src/files.js:11-47,88-104` 恰好匹配新 `WorkspaceFileScope.roots`/`WorkspaceLocation` 与 wire `workspaceFileScopeId`；local-only 拒绝 hostId；未实际读文件/搜索/监视 |
| 21 | 终端 `node-pty`/`@xterm` 从 Host/CLI 锚点解析 | A + C（P1-04 仍成立） | `app.asar\dsh\node_modules\node-pty`、`@xterm` 目录存在；Desktop 从 `process.argv[1]` 分支仍适用；Web 非 Electron 仍被 `findCli()` 阻塞；未创建真实 PTY |
| 22 | 自建终端协议 `terminal/*`、`handBack:'unavailable'` | A/B | `src/terminal.js` 未变；终端协议不是 DSH 服务目录成员，未实测；DSH 自带终端控制器仍独立 |
| 23 | Python worker 独立子进程、环境清理、路径规则 | A | `src/worker.js` 未变；`pythonPath()` 仍找到真实 iCode 0.43.0 的 Python 3.14.9；`workingDirectory` 仍 Electron 强制 Documents\iCode、非 Electron cwd；真实 worker 启动在本任务未执行（并行 full 有 58 项真实 iCode 用例通过说明可启动，但 13 项失败见 §4.4） |
| 24 | DSH↔iCode 工具回环、`dsh_` 命名、300s | C（P1-02 强化） | `tools.js`/`tools_bridge.py`/`worker.js` 未变；0.4 `/tools` 87 名与过滤结果见 #12；并行 CI 记录真实 iCode 0.43 工具共享测试 2 项失败/超时（`CI.md:179-180`）；真实审批/hook/guard 仍未测 |
| 25 | 客户端直接 `require('@deepseek-ai/dsh-client-ui-primitives/client')` | C（P0-03 仍成立，当前无缺失） | 0.4 `exports.*=` 完整覆盖 iCode 引用 37/37 符号；最新 `practices.md:36` 仍禁止、primitives README:36 仍历史例外；外层未执行该 require，iframe 未实测 |
| 26 | 可选 `ctx.inject([...])` 服务点 | A + C（P1-01 仍成立） | Inspector Client 顶层仍只 8 服务且 timer→`std:timer`；`commandUi` 定义搬到 `dsh-client-commands`，`configForms`/`sessionPanelActivities`/`contextMenus`/`sidebarRightTabs/sidebarRight` 仍在对应 bundle；`remote:workspaceFiles` 仍为冒号键；缺失仍是静默不启用 |
| 27 | ~15 类 `ctx.slots.inject/register`，targets session/sessionHeader | A/B | `dsh-client-ui-slots` Slots API/Inspector 仍 `register/registerFactory/inject`；外层 `sidebar.session.action` 实测注册；其余 slot 名称多为 0.4 既有包（conversation/input/model/contextMenu/sidebarRight 等）仍在；`workspace.rename→workspace.edit` 只影响 workspace target，iCode 注册的是 session/sessionHeader，未用 workspace target；真实渲染未逐项验证 |
| 28 | `ctx.slots.entriesOfSlot/entries` 读/改 slot 内部 | C（P0-04 仍成立） | 0.4 `dsh-client-ui-slots/lib/client.js` 仍含 `entriesOfSlot`、`entries`；`session-panel` 自己也在用 `entriesOfSlot`；但 Slots Inspector 仍只列公开 3 方法；`options.label` 改写未实测 |
| 29 | 猴补丁 `uiWorkspace.forkSession`、`layout.panelInfo`、`uiWorkspace.selection` | C（P0-04 仍成立） | Inspector `uiWorkspace` 仍含 `forkSession`；0.4 `dsh-client-ui-workspace/lib/client.js` 仍有 `selection=(createSnapshotStore)({}, {persist:{name:\`dsh.sessions.current\`}})`；`dsh-client-ui-layout/lib/client.js` 仍有 `panelInfo:{activePanelId:null}` 与 `selectPanel` action；未实测包装后的 fork UI |
| 30 | `sessions.retainAgentScope`、`binding().session.projections.clear()/resync()`、`searchStream` | D + C（搜索已适配；内部投影仍 P0-04） | Inspector `sessions` 已列 `searchStream(request,signal)` 且无 `search`；iCode `views.js:137` 已用 `searchStream`；0.4 `dsh-api-session-controller` bundle 仍含 `retainAgentScope`、`resync`、`projections`；`binding().ctx`/`conversation.input.for` 仍为内部，未实测 |
| 31 | `shortcuts.registry.dispatch/invoke` 猴补丁、`config.getSnapshot()` | C（P0-04 仍成立） | 0.4 `dsh-client-shortcuts/lib/client.js` 仍含 `registry`、`dispatch`、`invoke`、`getSnapshot`、`dshDesktop`、`data-sidebar-browser-frame`；`dsh-client-ui-sidebar-browser/lib/client.js` 仍含 `dshDesktop`、`protocolVersion`；未实测 Desktop 键路 |
| 32 | 私有全局 `__DSH_TRANSPORT__/__DSH_FILE_UPLOAD__/__DSH_DIRECTORY_PICKER__/__DSH_HOST_PATHS__/dshDesktop/dshIcode/__ModuleLoader__` | C/ A（名称仍存在，P0-04 仍成立） | 0.4 全包搜索：`__DSH_TRANSPORT__` 在 `dsh-api-gateway`、`dsh-client-connection`、`dsh-client-ui-settings-account`、`dsh-deepseek-chat-import` 等；`__DSH_FILE_UPLOAD__` 在 `dsh-client-file-upload`；`__DSH_DIRECTORY_PICKER__` 在 `dsh-client-ui-directory-picker-native`、`dsh-host-directory-picker-auto`；`__DSH_HOST_PATHS__` 在 `dsh-client-ui-conversation`；`dshDesktop` 在 shortcuts、sidebar-browser、chat、file-actions、file-drag、settings 等；`__ModuleLoader__` 仍在 primitives/其他 client bundle；`__DSH_BOOT__` 在 client-modules；`dshIcode` 且 `window.dshIcode` 由 iCode boot 写 → 名称全存续，形状/不变量未实测 |
| 33 | 改写 `window.fetch`/`HTMLAnchorElement.prototype.click`/`localStorage`，导出路由伪装 | A/B（P0-04 仍成立） | 0.4 `dsh-session-log-export` 仍含 `session.export`、`session.markdown`、`api/session.export`、`api/session.markdown`；`dsh-client-connection` 仍读 `__DSH_TRANSPORT__`；`dsh-client-file-upload` 仍读 `__DSH_FILE_UPLOAD__`；`dsh-client-ui-workspace` 仍持久化 `dsh.sessions.current`；iCode 的全局替换未实测下载/上传/存储隔离 |
| 34 | iframe 传输白名单（shared 7 项 + 特例 `session/prompt`、`commands/execute`、`pluginManager/listBundles`、settings `ui-theme`/`locale`；其余一律 iCode RPC） | C（P1-03 仍成立，端点名全存续） | 0.4 bundle 中 `session/prompt`、`commands/execute`、`pluginManager/listBundles`、`settings/mutate`、`settings/describe`、`pluginInventory/list`、`web/listProviders`、`directoryPicker/pick|list|createDirectory`、`remoteConnection/status` 对应服务/字符串均存在；新增 `workspace/updateEnvironment`、`workspace/checkResources` 已被 iCode 后端处理；但 0.4 新 UI 的其他 RPC（如 workspace 编辑目录流程、停止会话列表等）未逐项跑 iframe；反向白名单风险仍在 |
| 35 | Desktop 专用适配（dshDesktop protocolVersion/keyboard/shortcuts、data-sidebar-browser-frame、标题栏/全屏/侧栏属性） | A + E（一处 CSS 选择器漂移） | `dsh-client-shortcuts`/`dsh-client-ui-sidebar-browser` 仍含 `dshDesktop`/`protocolVersion`；`data-windows-titlebar`/`--dsh-windows-titlebar-height`/`data-fullscreen`/`data-sidebar-collapsed` 仍在 bundle；`shortcuts` 含 `data-sidebar-browser-frame`；但 iCode `src/style.css:19` 的 `data-windows-menu` 在 0.4 全部可扫描产物中不存在（新增 GAP-DOM-01）；Desktop 快捷键/标题栏重排未实测 |
| 36 | DOM/CSS 选择器与内部变量 | C + E（P2-02 仍成立，新增 GAP-DOM-01） | `data-dockkit-tab/strip-tabs` 在 dockkit/sidebar-right；`.xterm`（xterm 自带 DOM 类）未变；`data-sidebar-opener` 在 ui-sidebar；`data-sidebar-right-guide-entry` 在 sidebar-right；`data-shortcut-modal` 在 settings/shortcuts/sidebar/primitives；`data-composer-input` 在 conversation/agent-preset/reference；`--dsh-content-font-size/delta`、`--dsh-frame-overlay-top`、`--dsh-composer-model-icon/text-display` 仍存在；`--dsw-alias-label-link`、`--dsw-alias-border-secondary` 等不在 14 公开令牌且 0.4 打包 JS 未检出；`data-windows-menu` 无目标 |
| 37 | 宿主语言/主题/设置桥：`configForms`、theme/locale、`command/executed`、`api-session/*`、`sidebarRight`、`sessions` | A/B（P1-01/P2-02/03 仍） | `configForms.describe().ensure({refresh:true})`、`developerTools`、`getSnapshot` 仍存在；`ui-chat`/`performanceUsage` 仍存在；`theme`/`locale` 服务目录同；`command/executed` 仍发出；`api-session/status|added|removed`、`sidebarRight` 仍存在；`settings/mutate` 对 `ui-theme`/`locale` 放行仍命名空间相同；真实主题/字号/语言同步及事件 payload 行为未实测 |
| 38 | iCode 自建面板/弹窗混用 primitives 与原生 DOM | A（P0-03 风险仍） | 37/37 primitives 引用仍导出；`panel.js` 等源码未变；`practices.md` 仍要求 React slot/主题令牌；真实渲染与视觉回归未做（P2-02） |
| 39 | 双后端隔离：iframe 独立 realm、localStorage 前缀、`root.inert`、keydown capture、只共享 busy 布尔 | A/B（P2-06 仍） | `dsh-client-ui-workspace` 仍用 `dsh.sessions.current`；`src/boot.js:147-157` 包装仍只在 localStorage；`dsh-client-connection` 仍读 `__DSH_TRANSPORT__`；无新 DSH 迁移到 sessionStorage/IndexedDB 的证据，但跨客户端/刷新草稿持久化仍未实际演练；本地原生存储样式隔离非安全边界 |

## 4. t3 缺口逐项复核（5 P0 / 8 P1 / 7 P2 + 新增）

### 4.1 P0 级（原 5 项）

| ID | 0.4.0-rc.2 状态 | 复核证据（等级） | 影响 / 建议测试 |
| --- | --- | --- | --- |
| P0-01 版本基线/`engines.dsh` | **仍成立 P0；事实更正** | `cordis_inspect` 版本 `0.4.0-rc.2`【实测】；安装清单 `@deepseek-ai/dsh-desktop-runtime@0.4.0-rc.2`、内置 `@deepseek-ai/dsh@0.4.0-rc.2`【实测】；`package.json` 仍无 `engines.dsh`/无 peer【实测】；`scripts/dsh.js:6` `testedVersion='0.4.0-rc.1'`【实测】；`README.md:49`/`docs/ACCEPTANCE.md:3` Desktop 0.4.0-rc.2 现与运行对齐，但仍声明 Web 0.4.0-rc.1/Node 26.13.1/iCode 0.42.0；`dsh-version.md:1-11` 仍规定无声明任意版本加载【实测】；并行 CI `CI.md:150-158` 记录错误文案 0.4.0-rc.1 与运行 0.4.0-rc.2 不一致【实测·并行记录】 | 仍缺升级护栏与能力探测；对 0.4.0-rc.2 只因上游正好按此目标开发而静态兼容，不能保证 0.4.0-rc.1/未来版本。保留 `COMPAT-DSH-VERSION-01`；建议 `engines.dsh` 先限定在实测过的 `0.4.0-rc.2`（或重新验收后的精确范围）并同步 `testedVersion`/文档；补运行时探测与拒绝/降级。 |
| P0-02 bundled CLI 不识别 | **仍成立 P0；常量更旧** | `findCli()` 实测错误仍要求 `@deepseek-ai/dsh@0.4.0-rc.1`；PATH 唯一 `dsh.cmd` 指向 bundled 0.4.0-rc.2；npm 全局/npx 无 DSH【实测】；`CI.md:85,116,150-158` 实测 launcher 2 项+terminal 1 项因 `findCli()` 失败，`entry-browser SKIP` 缺可解析 DSH CLI/Playwright【实测·并行记录】 | Web 启动/安装/移除与 Web 终端/浏览器验收在本机仍不可用；即使安装 npm 0.4.0-rc.2，npx 缓存要求 exact `0.4.0-rc.1` 仍会拒绝，npm 前缀分支还不校验版本。保留 `COMPAT-DSH-CLI-01`；修 CLI 解析需覆盖当前 rc.2（或按实际支持矩阵多版本探测）并拒绝不兼容版本而非硬编码过期常量。 |
| P0-03 直接 require primitives | **仍成立 P0（风险）；当前无缺失** | `dsh-client-ui-primitives/lib/client.js` 1,728,907 字节；iCode `ui` 引用 37 个符号全部以 `exports.<name>=` 导出（`Button/Menu/Tooltip/UserMessageBubble/writeClipboard` + 图标）【实测】；最新安装 `dsh-agent-preset/skills/dsh-doc/references/practices.md:36` 原文仍禁止 `require('@deepseek-ai/dsh-client-ui-primitives')`/任何 Harness Client 包；`dsh-client-ui-primitives/README.md:36` 仍写 “historical exception that will be reduced over time”【实测】；外层 slot active 只验证不执行该 require 的路径【实测】 | 本次升级没有删导出（不是当前功能回归），但设计违规与未来断裂风险不变；iframe 内使用 primitives 的真实组件尚未执行验证。保留 `COMPAT-CLIENT-PRIMITIVES-01`；长期应按最新指引自建控件或适配层探测导出，短期若保留须把测试版本锁定为 0.4.0-rc.2 并在升级前跑导出清单合同。 |
| P0-04 私有全局/服务/猴补丁 | **仍成立 P0（风险）；发现一处实际漂移** | 0.4 编译产物仍含 shortcuts `registry/dispatch/invoke/getSnapshot`、slots `entriesOfSlot/entries`、sessions `retainAgentScope/resync/projections`、layout `panelInfo`、workspace `selection`、uiWorkspace `forkSession`（Inspector）、`__DSH_TRANSPORT__/__DSH_FILE_UPLOAD__/__DSH_DIRECTORY_PICKER__/__DSH_HOST_PATHS__/dshDesktop/protocolVersion/__ModuleLoader__` 等名称【实测 bundle】；但 `data-windows-menu`/`windows-menu` 在全部可扫描 DSH 包与 app lib/renderer/frontend 明确未检出，iCode `src/style.css:19` 仍引用【实测】；最新 practices.md 仍禁止读其他插件 DOM/append 第二应用等 | 现在无外层 slot 崩溃证据；但内部选择器在本次 0.3→0.4 就出现一次失效，验证了“无版本护栏的私有适配会随升级退化”。保留 `COMPAT-DSH-INTERNALS-01`；新增 `COMPAT-DOM-MARKERS-01`；把私有适配做成版本分支/探测+视觉回归；`data-windows-menu` 规则修正或删除依赖并实测 Windows 标题栏菜单布局。 |
| P0-05 证据/CI/假绿 | **部分改善 P0，仍开放** | 并行 CI 文件 `.github/workflows/ci.yml`、`scripts/ci/verify.mjs`、`tests/ci/verify.test.js`、`docs/compat/CI.md` 已由 commit `7b856a9` 提交并推送到 `origin/main`（复核后段 `git log`/`git ls-remote` 实测）【实测】；`CI.md:68-70,91-106` 记录离线 9 项可复现通过（含两次打包摘要一致、Node 24.22.3/26.13.1 官方临时二进制严格离线全绿），并明确“离线通过不代表原生集成”【实测·并行记录】；但 `CI.md:85,120-140,160-182` 记录 `--suite full` 退出 1、真实 `npm test` 58/71 通过 13 失败、`entry-browser/desktop SKIP`、TUI PASS【实测·并行记录】；CI 文档时点远端 Actions 未触发，本次无认证 API 403 rate limit，推送后远端运行结果未确认【需验证】；仓库既有 `docs/COVERAGE.md:87` 仍写 69 项 vs 实测 71 项、`README/ACCEPTANCE/COVERAGE` 仍写 iCode 0.42.0 旧基线【实测文本】；本次未运行这些测试 | 不能说“仍完全无 CI”，也不能说“已 CI 通过”：CI 已提交推送、本地离线绿；但真实基线门禁红、远端结果未确认、原 71 项中纯离线仅 client/tools 6 项桩/纯 Node。保留 `COMPAT-EVIDENCE-CI-01`；后续确认远端离线矩阵实际结果、在专用 runner 补 Playwright/兼容 npm CLI 后跑 full、修复/跟踪 13 项失败（见 GAP-LATEST-01），同时更新旧文档版本/计数。 |

### 4.2 P1 级（原 8 项）

| ID | 0.4.0-rc.2 状态 | 复核证据（等级） | 影响 / 建议测试 |
| --- | --- | --- | --- |
| P1-01 Host 5 服务硬 inject、可选功能静默缺失 | **仍成立 P1** | Inspector 0.4 五个服务全存在（§2.1）【实测】；iCode 源码未拆（§3 #10/#26）；Client 仍只 8 顶层服务，`timer→std:timer` 与 `commandUi` 定义迁移说明可选服务/键会变，依赖 `ctx.inject` 的 iCode 功能缺失时无 UI 诊断【实测+需验证】 | 自定义/minimal profile 或升级后任一依赖改名会整行不激活/按钮消失。保留 `COMPAT-HOST-INJECT-01`；按必需传输 vs 可选工具/附件/终端拆分，缺能力时保留原生对话并显示诊断。 |
| P1-02 工具过滤、审批/guard/hook、沙箱边界 | **仍成立 P1；证据强化，建议优先修** | `src/tools.js:5` 未变；Inspector `Tool.listTools` 87 名静态比对：14 排除、73 通过；`agent_teams_*`（复数 `s` 不匹配单数 `agent_team(?:_|$)`）全漏网，`session_search*`/`terminal_*`/`list_agents`/`wait_agent`/`list_subagent_models`/`cua_run_code`/`ops_*`/`remote_ssh_*`/`skill`/`bash`/`pwsh`/`write`/`edit`/`apply_patch`/render_ui/validate_dsh_ui 等通过【实测静态，实际根集合略异】；0.4 `tools` 仍允许 standalone 无 agent，但 `getAll()` 冲突抛错、`ToolFailure` 改 `{message,info?}`、审批/guards 语义更细化【实测 Inspector/README】；并行 CI 记录 `activity`/`ownership`/`workflow` 中 DSH 工具共享用例失败/超时（`CI.md:177-180`），真实 iCode 0.43.0 上共享尚不通过【实测·并行记录】；当前 `tests/tools.test.js` 仍假 registry（`tests/tools.test.js:7-26`）【静态】 | 若用户启用 /tools 默认允许，iCode 会向模型暴露依赖 DSH Agent/权限上下文的内置及第三方工具，执行失败、结果不一致或越权副作用；已实测真实 iCode 0.43 相关用例不绿。保留 `COMPAT-TOOLS-BRIDGE-01`；立即把过滤改为显式/保守白名单或基于元数据的独立工具分类，修 `agent_teams` 等前缀错误；用真实 profile 验证 DSH pre-execute/guard/ask 在无 Agent 调用的行为并补真实审批/拒绝/超时/文件图片回传测试。 |
| P1-03 iframe RPC 白名单/假流 | **仍成立 P1；端点名全存续，新 0.4 方法部分适配** | 0.4 打包 JS 中找到全部 iCode allowlist 端点与 7 个流名（§2.1/#19/#34）【实测】；0.4 `workspace/updateEnvironment|checkResources` 已由 `backend/workspaces.py:186-190,258-264,305,main.py:401-403` 处理，`workspace/follow` 发新 environments baseline【实测源码】；`session/searchStream` 已适配【实测源码】；未操作 iframe UI 遍历 DSH 外壳功能；0.4 新增/变化如 workspace edit/folder flow、`workspace/session-stop` 列表等未在 iCode 后端看到专门处理【需验证】 | 风险仍在但本次升级的已识别新 RPC 多数有对应实现；未知/未来请求仍默认落到 iCode worker，可能静默报错或错误 DSH 功能。保留 `COMPAT-TRANSPORT-ALLOWLIST-01`；用真实 iCode iframe 跑 DSH 外壳操作清单并记录未覆盖 RPC，补灵动诊断/禁用入口。 |
| P1-04 终端依赖 | **仍成立 P1** | asar 内置 `node-pty`/`@xterm` 目录存在【实测】；`findCli()` 仍失败使 Web 非 Electron 分支不可用；并行 CI `terminal.test.js` 因 findCli 失败、full 缺 Playwright【实测·并行记录】；未创建真实 PTY【需验证】 | Desktop 内置依赖仍在（正面）；Web 终端/升级拆包/ABI 风险未消。保留 `COMPAT-TERMINAL-DEPS-01`；启动时探测模块/ABI，失败禁入口不报错崩溃；修 CLI 后验证 Web 终端。 |
| P1-05 Desktop 升级/卸载 profile 语义残留 | **仍成立 P1（部分正面证据）** | 真实 profile 刚经历应用升级 0.3.0-rc.1→0.4.0-rc.2，`desktop\package.json` 仍含 `dsh-icode` link、junction 仍指向安装副本；无 `dist/.local`；web profile 仍无 dsh-icode【实测】；`scripts/desktop.js` 未变；并行 CI `entry-desktop SKIP` 缺 Playwright，未测试 add/upgrade/remove 操作【实测·并行记录】 | 应用升级本身保留插件链接是正面事实；但 `scripts/desktop.js:96-112` 以 `add` 更新旧目录的 already-installed 行为、remove 后 junction/lock/patch 残留仍未验证。保留 `COMPAT-PROFILE-OPS-01`；在隔离 DSH_HOME/userData 跑旧目录→新目录升级与 remove 残留清单。 |
| P1-06 多客户端/多窗口并发 | **仍成立 P1，未验证** | 源码 `worker.js` 单 Host 子进程/内存表未变；`index.js` 每实例随机 id；并行 CI 只记录单 native/TUI/已有 full 失败，未见双 Host 并发验收；t3 仍无相关实测【需验证】 | 非验证项；保留 `COMPAT-MULTICLIENT-01`；需并发双 Host/多标签测试与合同声明“单写者/交接”。 |
| P1-07 跨平台 | **仍成立 P1（CI 仅离线 Linux runner 配置）** | 产品仍无 POSIX 启动器；`tests/desktop.js:16` Windows only；`.github/workflows/ci.yml` 虽列 `ubuntu-latest`，只在离线跑静态/打包/纯 Node harness，未安装/启动真实 DSH Desktop/Web/iCode；远端未触发；macOS 未列入任何 job；`docs/ACCEPTANCE.md:24` 仍声明未验收 macOS/Linux【实测】 | Linux 的离线静态/打包可在远端工作流验证（尚未跑）；产品功能与现代 DSH 的 macOS/Linux 原生支持仍未验证。保留 `COMPAT-PLATFORM-MACOS-01`/`COMPAT-PLATFORM-LINUX-01`；不得将 Ubuntu 离线 job 当作 Linux 原生通过。 |
| P1-08 Node 门槛脱节 | **仍成立 P1；CI 侧部分缓解** | 本机 Node 仍 v24.12.0 低于 engines；产品脚本仍无运行时拦截；`CI.md:87-106` 记录 CI 矩阵固定 24.22.3/26.13.1、官方临时二进制离线严格全绿，24.12.0 严格模式退出 1、非严格 WARN 离线通过但非受支持；`npm ci` EBADENGINE 警告非零阻断；远端未跑；真实 `npm test` 在 24.12.0 上 13 失败主要非 Node 语法错误而是 CLI/iCode 0.43 API/行为【实测·并行记录】 | 受支持 Node 的离线正确性已有新证据（并行）；产品入口仍可直接在未支持 Node 执行；真实 DSH 0.4.0-rc.2 + Node 26.13.1 的 Web/Desktop 原生运行仍未验证。保留 `COMPAT-NODE-GATE-01`；在产品启动器加显式 Node 检查；CI 远端实际跑并考虑 native runner 版本记录。 |

### 4.3 P2 级（原 7 项）

| ID | 0.4.0-rc.2 状态 | 复核证据（等级） | 影响 / 建议测试 |
| --- | --- | --- | --- |
| P2-01 无 Config schema | **仍成立 P2** | `Config.listConfigs` 仍 `status:"absent"`（按 entry 才有 `packageDir`）；`src/index.js:103-104` 无 `export const Config`【实测】；`README.md:118-129` 示例仍手写 overlay | 配置页/校验缺失同前；保留 `COMPAT-CONFIG-SCHEMA-01`。 |
| P2-02 未公开主题令牌/内部 CSS 变量 | **仍成立 P2；新增一处确认漂移** | Theme.listTokens 仍 14 个【实测】；0.4 bundle 中 `--dsw-alias-interactive-bg-hover`、`--dsw-alias-button-info-fill`、`--dsw-alias-appearance-selected-fill`、`--dsw-alias-label-tertiary`、`--dsw-alias-label-error`（在 DSH 自身样式出现）等存在，但 `--dsw-alias-label-link`、`--dsw-alias-border-secondary`、`--dsw-alias-bg-surface` 未检出；iCode 靠 fallback (`light-dark(...)`, Canvas 等) 可继续显示但外观可能偏；`data-windows-menu` 另见 GAP-DOM-01【实测静态；视觉未验证】 | 保留 `COMPAT-THEME-TOKENS-01` + `COMPAT-DOM-MARKERS-01`；浅/深、字号、窄屏对比与 Windows 标题栏布局实测。 |
| P2-03 中文硬编码/i18n | **仍成立 P2** | `locale/en.json` 仍只有 `meta.title/description`，无 `detail`；`zh.json` 仍 `detail:"docs/DETAIL.md"`；`README.md` 仍中文；`src/*.js` 中文硬编码未变【实测】 | 保留 `COMPAT-I18N-01`；英文 DSH locale 下 iCode UI/详情不一致。 |
| P2-04 打包校验遗漏/产物 | **部分改善 P2；校验缺口未改** | 并行 CI 已生成 `dist` 三个文件；本次独立核对 `.sha256` 两行与实际 zip/tgz 摘要一致（§1.4）【实测】；`CI.md:68-70,206-210` 记录 package-build PASS、两次 package 摘要清单逐字节相同、package-artifacts 检查核心成员含新 CI 文件【实测·并行记录】；但 `scripts/package.py:35-40` 的 `required` 集合仍未含 `locale/*.json`、`icon.svg`、`cordis.patch.yml`、`README.md`，`("docs","*")` 仅单层不含 `docs/compat/*`；verify 自己的核心清单是外部校验器（`scripts/ci/verify.mjs`，已随 7b856a9 提交）而非 `package.py` 内置；dist 早于本文，需重建；未在本次重跑打包 | 产物存在性/摘要/可重复性有并行证据；`package.py` 自身校验仍可能漏资源。保留 `COMPAT-PACK-ARTIFACT-01`；扩展 package.py required 到 locale/icon/README/cordis 与 docs 递归；把 verify 产物测试纳入提交后的 CI；本文新增后重建 dist。 |
| P2-05 路径/目录语义漂移 | **仍成立 P2** | `scripts/dsh.js:37-46` 仍只认 DSH_HOME/profiles web|desktop；`src/worker.js:11-19` 仍 Electron Documents\iCode、非 Electron cwd；`start.js` `.local` overlay 未变；无新修复【实测源码】 | 保留 `COMPAT-PROFILE-PATH-01`；`DSH_PROFILE`/自定义 profile、特殊路径/权限、Web cwd 未验证。 |
| P2-06 重启恢复/偏好/草稿隔离 | **仍成立 P2，未验证** | `boot.js`/`client.js` 相关源码未变；并行 CI `entry-desktop SKIP` 未重启真实 Desktop；`entry-tui PASS` 只验证原生 TUI；无多窗口/草稿刷新/worker 崩退实测【实测+并行记录】 | 保留 `COMPAT-RESTORE-PREF-01`；需隔离 profile 的重启/草稿/多窗口/worker 崩溃行为验证。 |
| P2-07 错误诊断/静默降级 | **仍成立 P2** | `worker.js:71,77-80,90,113`、`client.js:131`、`sidebar.js:30`、`boot.js:237-244,302-309`、`terminal.js:74-77`、`files.js:34,94` 未变；并行 CI 的 verify 只提供测试侧诊断，不改变产品 UI 能力自检；`commandUi` 迁移、`std:timer` 等键变化说明需要在产品侧看缺失诊断【实测源码+并行记录】 | 保留 `COMPAT-ERROR-DIAG-01`；加启动能力自检面板/安全模式/明确错误分层。 |

### 4.4 新增缺口

#### GAP-LATEST-01（P0，组合门禁）— 最新版 DSH 0.4.0-rc.2 + iCode 0.43.0 的真实原生验收仍为红；不能把最新组合写成已兼容

- **证据等级**：【实测·并行记录】`docs/compat/CI.md:85,120-140,160-182`（同工作区并行 CI 任务实际运行并保留日志；本次未重跑）。辅以本次【实测】`iCode-TUI=0.43.0`/`icode 0.43.0`、DSH 0.4.0-rc.2 运行、插件外层 active。
- **位置/证据**：`docs/compat/CI.md:85`：`--suite full` 退出 1；`npm test` 71 项 pass 58 / fail 13 / skipped 0；`entry-tui PASS`；`entry-browser SKIP`（缺 Playwright、可解析 DSH CLI）；`entry-desktop SKIP`（缺 Playwright）；Summary `passed 9, failed 1, warnings 1, skipped/blocked 2`。
  - **A 组 3 项（缺 CLI/PTY 环境）**：`tests/launcher.test.js:11,28`、`tests/terminal.test.js:7` 在 `findCli()` 失败 → 对应 P0-02。
  - **B 组 6 项（iCode 0.43.0 Python API/签名不兼容）**：`tests/native.test.js:43` `cannot import name '_entries_for_target' from 'chrys.app.tui.screens.diff.rollback_modal'`；`tests/native.test.js:70`、`tests/workflow.test.js:168` `cannot import name 'load_diff_entries_by_period' from 'chrys.app.tui.screens.diff'`；`tests/native.test.js:147`、`tests/ownership.test.js:61`、`tests/review.test.js:63` `SetApprovalMode.__init__() got an unexpected keyword argument 'persist'`（`CI.md:160-171`）。
  - **C 组 4 项（真实 iCode 0.43.0 行为断言/等待超时）**：`tests/activity.test.js:119` 原生 subagent `explore_agent` 事件未出现；`tests/activity.test.js:142` 子调用暂停等待超时（约 41.6s）；`tests/ownership.test.js:104` 子 Agent 审批等待超时；`tests/workflow.test.js:209` 工作流嵌套子 Agent 的 opt-in DSH 工具断言 `undefined` 而期望 `dsh_test_echo`（`CI.md:173-182`）。
- **影响**：DSH 0.4.0-rc.2 是本机唯一实际运行版本，iCode 0.43.0 是当前最新真实安装；虽然插件外层 slot 在 0.4.0-rc.2 已激活，且 58 项真实原生用例通过，但 13 项失败意味着 **不能声明“以当前最新版 DSH + iCode 为基准的全能力已通过”**。其中 B/C 组主要属 iCode 原生版本适配（与独立 iCode gap 任务交叉），A 组属本审计 P0-02；C 组的工具共享 2 项同时验证 P1-02 的风险。
- **复现/验证步骤**：在受支持 Node（24.22.3 或 26.13.1）隔离环境安装本机 iCode 0.43.0 依赖后，运行并行 CI 任务的 `node scripts/ci/verify.mjs --suite full`（会跑真实 `npm test`/TUI/可选浏览器/桌面；本任务未重跑，是否写入见其文档）；或逐项运行上述测试文件并记录版本/堆栈。不要用离线 PASS 覆盖。
- **建议**：合同增加测试 ID `COMPAT-LATEST-COMBO-01`（最新组合原生门禁）；在 B/C 组失败被真实修复且复验通过前，支持矩阵只写“DSH 0.4.0-rc.2 外层可加载；最新组合原生验收红（58/71）”。把 13 项失败分配至对应实现任务：A 组随 P0-02 修 CLI；B/C 组由原生 iCode 兼容任务修，修后重跑并更新本文/合同。

#### GAP-DOM-01（P2，新增内部标记漂移）— `data-windows-menu` 在 DSH 0.4.0-rc.2 产物中消失，iCode Windows 布局 CSS 仍引用

- **证据等级**：【实测】静态产物搜索 + 源码对照；真实 Windows 标题栏菜单布局影响【需验证】。
- **位置**：`src/style.css:19` `html[data-di-desktop-active] [data-windows-menu] {left:var(--di-caption-start,48px)}`；`src/boot.js:106-116` 仍写 `--di-caption-start` 并观察 `data-fullscreen`/`data-sidebar-collapsed`；`src/style.css:24` 用 `--dsh-windows-titlebar-height`。
- **证据**：用 Electron-as-Node 扫描 `app.asar/dsh/node_modules/@deepseek-ai` 全部 1524 个 ≤4MB 的 JS（跳过 3 个 >4MB）未发现 `data-windows-menu` 或子串 `windows-menu`；对 `app.asar/lib`（3 个 JS）、`renderer`（4 个 JS）、`dsh-web-frontend/dist/assets/index-B4LutSwI.js` 同样未发现；而 `data-windows-titlebar`、`--dsh-windows-titlebar-height`、`data-sidebar-collapsed` 等其余属性仍在 `dsh-client-ui-layout`/`dsh-client-ui-dockkit`/settings 等 bundle 中找到。`--di-caption-start` 由 iCode 自设，DSH 无需提供。全局搜索的是打包字面量；动态拼接属性名极端情况未排除，故真实 UI 仍需验证。
- **影响**：iCode 桌面激活时把 DSH 原生 Windows 菜单起点从侧栏让出的 CSS 规则失去匹配对象；可能出现菜单与 iCode 标题栏/侧栏按钮重叠或间距沿用旧值，属视觉/可达性问题；其余 Desktop 标题栏/全屏/侧栏同步属性仍存在，不推断大范围失效。
- **复现/验证**：在隔离的真实 Windows Desktop 0.4.0-rc.2 上切换 iCode、展开/收起侧栏、进入/退出全屏，检查 `html[data-di-desktop-active]` 时 DSH 菜单元素实际属性名与 boundingRect 是否与 `--di-caption-start` 一致；检查全屏下 notice 是否仍按 `--dsh-windows-titlebar-height` 偏移；对照旧 0.3 截图/布局。
- **建议**：在 `src/style.css:19` 改/删对 `data-windows-menu` 的依赖，定位 DSH 0.4.0-rc.2 当前菜单容器/锚点（或改用主题令牌/布局槽）；把 `COMPAT-DOM-MARKERS-01` 加入视觉合同（扫描 iCode 使用的内部属性/变量在当前 DSH 产物的存在性 + 真实截图/矩形断言）；P0-04 的版本适配清单同时记录此项。

## 5. 最新版兼容性边界与支持矩阵（替代 t3 §4.1）

| 安装形态 / 版本组合 | 最新实测/记录 | 合同应写状态 | 关闭条件 |
| --- | --- | --- | --- |
| Windows x64 Desktop，DSH **0.4.0-rc.2** + iCode 0.43.0（本机真实，最新） | 运行版本三方一致；内置 Node 24.22.3/Electron 44.11.5 满足插件 engines.node；profile junction 保留；Host 必需 5 服务存在；外层 `dsh-icode-switch` active；静态 0.4 契约多数匹配；**`npm test` 58/71 通过、13 失败；浏览器/桌面 SKIP**（并行记录） | **实验性/未验收**：“最新版桌面已安装并加载外层插件；组合原生门禁红（GAP-LATEST-01）；全能力不支持声明” | 修复 A/B/C 13 项并真实重跑 `--suite full` 全绿；在有 Playwright/兼容 CLI 的 runner 跑 browser/desktop；GAP-DOM-01 视觉实测；P0-01/02 关闭后重新验收 |
| Windows x64 Desktop，DSH 0.4.0-rc.2 + iCode 0.42.0（上游文档参考组合） | 仅【上游声明】`README.md:49`、`docs/ACCEPTANCE.md:3`；本机实际安装 iCode 0.43.0 而非 0.42.0 | **上游声明（待本 fork 在精确组合复验）** | 在隔离环境安装 iCode 0.42.0 + DSH 0.4.0-rc.2 重跑上游桌面场景；或决定以 0.43.0 为唯一最新目标后改文档 |
| Windows x64 Web，npm `@deepseek-ai/dsh@0.4.0-rc.1`（文档参考） | 本机无 npm DSH CLI/无 Playwright；`findCli()` 失败；并行 full `entry-browser SKIP`；`docs/ACCEPTANCE.md:3` 记 Web 0.4.0-rc.1、Node 26.13.1 为上游声明 | **不支持/需验证（本机无此形态运行证据）** | 安装 npm DSH 兼容 CLI（或实现 bundled CLI 入口支持）+ Playwright/Chromium；修 P0-02；在 Node 24.22.3/26.13.1 跑 23 组 browser 与 full |
| Windows x64 Web，仅 Desktop bundled CLI **0.4.0-rc.2** | `findCli()` 仍只认 `@deepseek-ai/dsh/lib/bin.js` 且期望 `0.4.0-rc.1`；bundled `dsh.cmd` 不被解析 | **当前不支持** | 修 P0-02，支持 bundled CLI 正式入口/版本探测并真实跑 Web 安装/启动/终端 |
| Windows x64 Desktop/Web + Node 24.12.0（系统默认，低于 engines） | 本机实际；并行记录离线非严格 WARN 通过、严格 FAIL；真实 `npm test` 13 失败非 Node 语法原因；`npm ci` EBADENGINE 警告 | **不受支持运行时**（只可作诊断运行） | 不降低 engines；文档/产品入口明确拒绝或警告；以官方 24.22.3/26.13.1 运行验证 |
| macOS / Linux（Desktop/Web 原生） | `.github/workflows/ci.yml` 仅 `ubuntu-latest` 离线 job（未远端执行）；macOS 无 job；产品无 POSIX 启动器，Windows-only Desktop 测试；无真实 mac/Linux DSH/iCode 证据 | **不支持 / 未验证**（Linux 仅离线静态+打包候选，远端未跑） | 需真实 mac/Linux 安装与合同、POSIX 启动入口、权限/PTY/ZIP 验证；远端离线通过也只能写入“离线验证” |
| DSH TUI / 远程访客 / 非 owner | 设计不加载浏览器插件；并行 `entry-tui PASS` 是原生 iCode TUI 参考，不是 DSH TUI 集成 | **不适用/超出范围** | — |
| 自定义/最小 profile（缺任一 Host 硬依赖或可选客户端服务） | 0.4 仍需 5 Host 服务；`timer→std:timer`、`commandUi` 提供者迁移证明能力面会变；无自定义 profile 实测 | **不支持/未验证** | P1-01 拆分降级后按 profile 合同测试 |

**升级/降级建议（在 t3 §4.2 基础上更新）：**

1. 立即将 `engines.dsh` 的下界/范围改为实际验收通过的精确版本；在 GAP-LATEST-01 关闭前只能考虑窄范围（如仅 `0.4.0-rc.2`）并明确“外层加载/实验性”，不要声明全能力支持。`scripts/dsh.js` 常量同步；任何 DSH/ iCode patch 升级都重开复核。
2. 升级门禁必须用**真实最新运行时**跑：版本三方一致 → 能力探测（5 Host 服务 + 0.4 新 `workspaceFiles`/`searchStream`/workspace env/`commandUi` 等）→ 真实 `npm test`/full 原生门禁 → 浏览器/桌面 E2E → 视觉选择器/令牌扫描 → 打包重建校验。本文 §2.1–§3 即本次 0.4.0-rc.2 的基线快照。
3. 降级分级仍按 t3 §4.2：版本/必备服务缺失→不激活或安全模式；`tools`/`attachments` 缺失→保留 iCode 原生对话关闭桥接；可选客户端服务缺失→逐项关闭且显示诊断；primitives 导出缺失→禁用受影响 iCode 页面而非白屏；终端模块缺失→隐藏 iCode 终端入口；CLI/Python/iCode 缺失→明确提示/回退 DSH。产品侧尚缺可见自检，见 P2-07。
4. 对 DSH 前端仿制 RPC（workspace/session/search/files 等）维护一张“0.4 已适配清单 + 真实 iframe 验证矩阵”；新出现的 0.4 API（workspace/updateEnvironment、checkResources、searchStream、updateEnvironment、commandUi provider 迁移）均已静态落位，但下一版 `v0.4.0-rc.2` 指南已在安装包中，升级时需从 rc.2→下一版继续按指南检查。

## 6. 更新后的合同测试 ID 索引

| 测试 ID | 本次最新版下的状态/用途 |
| --- | --- |
| `COMPAT-DSH-VERSION-01` | P0-01；实际 0.4.0-rc.2 vs `testedVersion 0.4.0-rc.1`；补 engines.dsh/探测。 |
| `COMPAT-DSH-CLI-01` | P0-02；本机 `findCli()` 仍失败；CI 记录 3 项 CLI/PTY 失败、browser SKIP。 |
| `COMPAT-CLIENT-PRIMITIVES-01` | P0-03；0.4 导出 37/37 存在，仍禁直接 require；升级前跑导出快照。 |
| `COMPAT-DSH-INTERNALS-01` | P0-04；私有钩子多数在但 `data-windows-menu` 已漂移；建议版本适配+探测。 |
| `COMPAT-EVIDENCE-CI-01` | P0-05；并行 CI 已提交/推送 `7b856a9`，本地离线绿但 full 红；推送后远端 Actions 结果未确认（本次 API 403 rate limit），需查远端/修 13 项并更新旧文档。 |
| `COMPAT-HOST-INJECT-01` | P1-01；5 服务在 0.4 齐备但仍硬依赖，无降级。 |
| `COMPAT-TOOLS-BRIDGE-01` | P1-02；87 名静态：14 排除/73 通过、`agent_teams_*` 漏网；iCode 0.43 工具共享用例失败/超时；优先。 |
| `COMPAT-TRANSPORT-ALLOWLIST-01` | P1-03；0.4 端点名全存续、新 workspace/search 方法已静态适配，实际 iframe 外壳操作待验证。 |
| `COMPAT-TERMINAL-DEPS-01` | P1-04；asar 内 node-pty/xterm 在，Web 仍被 findCli 阻断，未建真实 PTY。 |
| `COMPAT-PROFILE-OPS-01` | P1-05；真实应用升级保留 junction 正面证据；add/remove/残留操作未验证。 |
| `COMPAT-MULTICLIENT-01` | P1-06；未验证。 |
| `COMPAT-PLATFORM-MACOS-01` / `COMPAT-PLATFORM-LINUX-01` | P1-07；无原生 mac/Linux 证据；Ubuntu 仅离线 job 配置且未远端跑。 |
| `COMPAT-NODE-GATE-01` | P1-08；本机 Node 24.12.0 仍不支持；并行离线在官方 24.22.3/26.13.1 全绿、远端未跑、产品门禁仍缺。 |
| `COMPAT-CONFIG-SCHEMA-01` | P2-01；仍无 Config。 |
| `COMPAT-THEME-TOKENS-01` | P2-02；公开令牌仍 14，若干 iCode 变量不在 0.4 打包 JS；fallback 视觉待验。 |
| `COMPAT-I18N-01` | P2-03；locale/中文硬编码未变。 |
| `COMPAT-PACK-ARTIFACT-01` | P2-04；并行构建 `dist` 与摘要本次核对一致，package.py `required` 缺口仍在；本文新增后需重建。 |
| `COMPAT-PROFILE-PATH-01` | P2-05；路径/默认 cwd 规则未改。 |
| `COMPAT-RESTORE-PREF-01` | P2-06；恢复/偏好/草稿/崩退未验证。 |
| `COMPAT-ERROR-DIAG-01` | P2-07；产品能力自检/错误分层未改。 |
| **`COMPAT-DOM-MARKERS-01`（新增）** | GAP-DOM-01；当前 DSH 产物中扫描 iCode 引用的内部 DOM 属性/CSS 变量存在性并做 Windows/多主题视觉/矩形断言。 |
| **`COMPAT-LATEST-COMBO-01`（新增）** | GAP-LATEST-01；最新真实 iCode 0.43.0 + DSH 0.4.0-rc.2 的 `--suite full`/真实 `npm test`/TUI/浏览器/Desktop 门禁；当前 58/71、full 退出 1、browser/desktop SKIP；离线 PASS 不得替代。 |

## 7. 只读复核命令（本次实际使用或合同可重跑）

```powershell
# 运行版本（只读 Inspector）
# cordis_inspect host Runtime.getVersion -> 0.4.0-rc.2
# cordis_inspect host Config.listConfigs {name:"dsh-icode"} / {entry:"include:dsh-icode"} -> packageDir
# cordis_inspect client Slots.listSubTree {root:"sidebar.session.action"} -> dsh-icode-switch active:true

# 安装清单与内置运行时
$env:ELECTRON_RUN_AS_NODE='1'
$exe="$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe"
$asar="$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\app.asar"
& $exe -e "const fs=require('fs'),path=require('path');console.log(JSON.stringify(process.versions));const rd=path.join(process.argv[1],'dsh');console.log(JSON.parse(fs.readFileSync(path.join(rd,'package.json'),'utf8')).version);console.log(JSON.parse(fs.readFileSync(path.join(rd,'node_modules/@deepseek-ai/dsh/package.json'),'utf8')).version);console.log(fs.readdirSync(path.join(rd,'node_modules/@deepseek-ai')).length);" $asar
# 期望：electron 44.11.5 / node 24.22.3；desktop-runtime 0.4.0-rc.2；dsh 0.4.0-rc.2；394

# CLI/工具链/iCode
cd D:\dsh-icode
node --version                 # v24.12.0（低于 engines）
python --version               # 3.12.2
& "$env:USERPROFILE\.local\bin\icode.exe" --version   # 0.43.0
node --input-type=module -e "import {findCli,testedVersion} from './scripts/dsh.js'; console.log('testedVersion',testedVersion); try{console.log(findCli())}catch(e){console.log('findCli ERROR',e.message)}; import {findDesktop} from './scripts/desktop.js'; try{console.log(findDesktop())}catch(e){console.log(e.message)}; import {pythonPath} from './src/worker.js'; try{console.log(pythonPath())}catch(e){console.log(e.message)}"
# 期望：testedVersion 0.4.0-rc.1；findCli ERROR 要求 @deepseek-ai/dsh@0.4.0-rc.1；findDesktop 返回 exe + dsh.cmd；pythonPath 返回 uv icode-tui Python

# 安装副本/工作区与并行产物只读核对
git status --porcelain
# 期望（复核后段）：仅 ?? docs/compat/dsh-latest-baseline-delta.md；并行 CI 已提交为 7b856a9。后续以实际 HEAD/status 为准
Get-ChildItem dist -File | Select-Object Name,Length
Get-Content dist\dsh-icode-0.3.0.sha256 -Raw
Get-FileHash dist\dsh-icode-0.3.0.zip -Algorithm SHA256
Get-FileHash dist\dsh-icode-0.3.0.tgz -Algorithm SHA256
# 第 1 节列出的实际摘要与 .sha256 两行一致；重建后以新值为准
```

在 `app.asar` 内读升级指南/包文档/编译 bundle 时使用安装自带 Electron 以 `ELECTRON_RUN_AS_NODE=1` 作为 Node 运行；普通系统 Node 不识别 asar。所有者路径统一以 `%LOCALAPPDATA%`/`%APPDATA%`/`%USERPROFILE%` 表示，未输出任何凭据。

## 8. 本次复核局限与仍需验证

- 本文仅做只读检查 + 新增此文件；未修改源码/测试/配置/旧文档/合同/真实 profile/应用安装，未提交或推送任何内容；未运行 `npm test`、`--suite full`、`node scripts/ci/verify.mjs`、浏览器/桌面/TUI 或 `npm run package`，避免写入 `dist/`、`.local/`、截图或用户环境。`dist` 与 CI 结果均由并行任务产生，本文只读核对/引用；其真实运行完整日志以 `docs/compat/CI.md` 与工作区为准，若并行任务后续更新，相关行号/摘要可能变化。
- **仍需真实运行验证**：iCode iframe 内完整 DSH 外壳 UI（首次加载、注册、DSH 工具栏、主题/语言/字号同步、workspace Edit/Folder flow、文件面板与 `workspaceFiles` 新契约、搜索/分页、导出 ZIP/Markdown、附件/图片上传、快捷键 Ctrl+O/N/Comma、fork 弹窗、历史重置投影、工具 `/tools` 审批/拒绝/hook/guard 实态、终端 PTY、多客户端并发、重启恢复与草稿）。本次只能用 Inspector/静态源码/编译产物证明接口名与部分形状存在，不能证明用户看到的运行结果。
- **仍需真实环境验证**：DSH Web 形态（npm DSH CLI 或 bundled CLI 正式入口）完全未在本机运行；npm 版 0.4.0-rc.1/rc.2 的 `node-pty/@xterm` 是否随包、`findCli` 修复后的 Web 终端/浏览器 23 组、Node 26.13.1 实际 DSH 运行、macOS/Linux 原生、Desktop 卸载残留与升级 add 语义、真实 iCode 0.43.0 修复后的 13 项失败。
- **证据限制**：0.4.0-rc.2 的 bundle 字符串搜索基于打包后 JS/CSS/JSON 字面量，跳过少数超大文件（2 个 >6MB 的 documentpreview pdf 语言包与 lighthouse worker、3 个 >4MB 文件）；`data-windows-menu` 等“未找到”是强静态证据但不是真实 DOM 观测；若属性名由动态拼接产生，需以真实 Windows UI 检查为准。`Tool.listTools` 对当前 Agent 暴露的 87 名不等同于 iCode 插件作用域 `ctx.tools.getAll()` 的精确集合；`agent_teams_*` 前缀漏洞由正则本身直接成立，其余通过项需 `/tools` 实测确认实际作用域清单。
- 未泄露任何凭据；文中工作区/安装路径均以环境变量形式或公开仓库相对路径描述。

**合同引用建议**：把本文 §0/§1/§4.4/§5 作为最新基线主引用；旧 t3 的 P0–P2 编号继续保留，状态以本文 §4 为准；新增 `GAP-LATEST-01`、`GAP-DOM-01` 及测试 ID `COMPAT-LATEST-COMBO-01`、`COMPAT-DOM-MARKERS-01` 纳入路线图与门禁。在最新真实 iCode 0.43.0 的 13 项失败修复、真实 iframe/E2E 补齐、CI 文件提交并跑远端与 native runner 之前，任何“当前最新版全能力已兼容/已验收”的表述都不成立。
