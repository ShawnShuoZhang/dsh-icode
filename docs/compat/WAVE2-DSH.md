# Wave 2B — DSH 生态残余 P1/P2 与兼容细节（t11）

日期：2027-01-01（Asia/Shanghai）。基线：当前 `HEAD=a5506a4`（Wave 2A iCode 完成后的代码）+ DSH 0.4.0-rc.2 + iCode-TUI 0.43.0 + 支持 Node `^24.22.3 || >=26.13.1`。本轮仅修改 `src/`、`backend/`、`scripts/`、`tests/`、`locale/` 与本文；未改合同/矩阵/路线/旧审计/README/CHANGELOG/.github/dist，不发布 Release、未推送。

本报告只记录本任务实际实现/验证；合同/矩阵状态仍由 t12/t13/t14/t15 独立裁决，不自行把 matrix 改 verified。历史 t39/t40/t10 证据用于识别已完成项，当前工作树新增/更新的 DSH 证据如下。

## 1. DSH-GAP-P2-01 / DSH-INT-09 — Config Standard Schema

- 新增 `src/config-schema.js`：依赖为零的 Standard Schema `Config['~standard'].validate`（Cordis/DSH 0.4.0-rc.2 `resolveConfig` 实测消费 `Config["~standard"].validate`，同步返回 `{value}` 或 `{issues}`）。`src/index.js` 导出 `Config`，`apply` 前再次 `normalizedConfig(rawConfig)`，直接调用/Host 也会拒绝非法配置，不把字符串 allow 当字符集合。
- 声明并校验 `tools.enabled`（bool）、`tools.allow`/`tools.deny`（非空、无重复字符串工具名数组）；不支持的顶层/tools 键、非对象、数字/空项/重复项均给带路径可读问题。合法配置规范化为 `{tools:{...}}`；默认空配置 `{tools:{}}` 仍由 `DshTools` 执行 default-closed（无显式 allow 不暴露任何工具，t39 W1-R-10）。
- 证据：`tests/wave2-dsh.test.js` `W2/P2-01` 覆盖合法/非法类型/重复/未知键/空数组与 `~standard` 同步协议；`tests/tools.test.js` default-closed/显式 allow/deny 既有回归保持。
- 边界：配置页 UI 可视化编辑由 DSH 自己的 Cordis config 机制承担；本插件只提供 schema，不新增 UI。旧 `tools.yml`/DSH 配置补丁显式 allow 规则不变。

## 2. DSH-GAP-P1-07 / BASE-07 — 平台边界受控拒绝

- `scripts/runtime.js` 新增 `platformSupport(platform)` 与 `requireSupportedPlatform(action)`：只有 `win32` 声明支持；`darwin`/`linux` 等明确返回不受支持原因，`scripts/start.js` 与 `scripts/desktop.js` 在发现 CLI/触碰 profile 前拒绝（错误明确“仅 Windows x64 实测，macOS/Linux 不启动、不改 profile；离线静态/打包不构成原生支持证据”）。
- 既有 `scripts/dsh.js`/`desktop.js` 对 Windows 注册表/安装目录/`.cmd` 变量引用处理保持；未新增 macOS/Linux 支持声明。证据：`W2/P1-07` 对 win32/darwin/linux/freebsd 的纯函数断言 + offline 静态/打包（Ubuntu 离线 job 只属离线）。
- 残余：真实 macOS/Linux 原生入口按声明拒绝，不提供原生运行证据；Windows 上一切真机实测见下。

## 3. DSH-GAP-P2-05 / DSH-OPS-05 — profile 名称、特殊路径与默认 cwd

- `scripts/dsh.js` 新增 `resolveProfileName(name)`/`requireLaunchProfile(requested)`：仅接受 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`，拒绝 `..`、路径分隔符、空白/非 ASCII/过长名称；`profileFile(name)` 支持显式自定义名，省略时读 `DSH_PROFILE`（默认 web），不创建目录。`start.js` 仅管理 `web`、Desktop 仅管理 `desktop`；当 `DSH_PROFILE` 与之冲突时在写 profile 前明确拒绝并告知自定义 profile 走 `dsh plugin --profile <name>`；`isInstalled(name)` 经同一验证。
- `src/worker.js` 导出 `workingDirectory()`：`DSH_ICODE_WORKDIR` 必须存在且为目录，否则可读失败且绝不静默 mkdir；Web 未设置时保持 `process.cwd()`；Desktop 未设置时沿用文档化的 `~/Documents/iCode` 默认目录创建（现有 Desktop 首次体验）。Python 子进程 cwd 仅在验证/选择之后设置。
- 证据：`W2/P2-05` 单测覆盖带空格/`&`/`!`/中文 DSH_HOME 的纯路径解析（无磁盘创建）、非法 DSH_PROFILE、启动器冲突拒绝、缺失/文件型/有效 DSH_ICODE_WORKDIR；既有 launcher `桌面 & App !` 路径与真实 Desktop 测试回归。
- 残余：Desktop 默认 `Documents/iCode` 在缺失时仍按既有用户体验创建（不是任意路径静默 mkdir）；`DSH_PROFILE` 自定义 profile 由 DSH CLI 低层命令管理，不由两产品启动器改写。

## 4. DSH-GAP-P2-04 / DSH-OPS-06 / DSH-INT-08 — 打包 required 双重校验

- `scripts/package.py` 抽出 `REQUIRED_RESOURCES`/`required_resources(root)`/`validate_sources(root)`：显式要求 `package.json`、`src/index.js`、`src/client.js`、新 `src/config-schema.js`、`backend/main.py`、启动器、`node_modules/ws/package.json`、测试入口、`locale/en.json|zh.json`、`icon.svg`、`cordis.patch.yml`、`README.md`、`docs/DETAIL.md|COVERAGE.md|ACCEPTANCE.md|ENTRY-AUDIT.md`、`docs/compat/contract.md|matrix.json|roadmap.md`；并自动发现 `backend/*.py`、`scripts/**/*`、`tests/**/*`、`src/**/*`、`docs/**/*`（含全部 compat.md/本文）、`locale/*.json`。打包前若关键源资源缺失立即 `Missing required source resources`，不再只在归档后才间接表现；归档后仍对 unexpected member、缺成员、ZIP 内容/SHA-256/两次可重现校验。
- 证据：`W2/P2-04` 通过真实 Python 加载 `scripts/package.py`，要求集合包含新 schema/worker/locale/icon/契约文档/本文/viewlock，临时空根调用 `validate_sources` 可读失败；必跑 offline 将连续两次真实打包并核对 ZIP/TGZ/SHA-256，最终计数见 §9。
- 残余：最终发布摘要/版本号/CHANGELOG 属 t15；本任务不改 package.json version/lock，只保证当前产物完整且可重现。

## 5. DSH-GAP-P2-02 / P2-03 — 主题回退与英文元数据受控边界

- 主题：静态扫描 `src/*.css` 的 66 处 `--dsw-*`/`--dsh-*` 私有令牌读取；原 `style.css` 唯一无 fallback 的 `--dsh-windows-titlebar-height` 已加 `,0px`，其余已有显式 fallback。`data-windows-menu` 死选择器已不存在。`W2/P2-02` 断言所有私有令牌引用有 fallback 且主题感知 `light-dark()` 仍存在。既有真实 Web `layout/icons/tabs/surfaces` 与真实 Desktop 全场景视觉/响应式回归作为运行时证据。
- i18n：`locale/en.json` 增 `meta.detail=docs/DETAIL.md`、`language=en`、`fallback=zh-Hans`；`locale/zh.json` 增 `language=zh-Hans`。`W2/P2-03` 断言 en/zh title/description/detail/language 完整且 detail 路径存在。`docs/DETAIL.md` 内容仍为中文，iCode 自有面板文案/大量错误文本仍为 zh-Hans；本轮**不声称完整英文 UI**，明确受控回退：英文 DSH 外壳语言设置不被插件改写，插件菜单标题/说明英文元数据可读，详情与 iCode 自有面板按 `zh-Hans` 回退、指南/终端语言仍可独立切换。这是 P2 i18n 的透明残余，需后续专门翻译/或合同接受回退，不伪造英文覆盖。
- 残余视觉：未新增自动截图矩阵；沿用真实 Web layout/Desktop 历史全场景（t40/t10）与当前回归，完整浅/深×字号×320/390/1380 全矩阵未在本任务重拍，不把静态 fallback 当像素对比。

## 6. DSH-GAP-P2-06 / DSH-GAP-P2-07 — 恢复/存储隔离与安全模式/诊断

- **多客户端 view.json 锁**：新增 `backend/viewlock.py`（跨进程 `view.json.lock` 独占创建，含 PID；等待 2s 后 fresh contention 返回可读错误“另一个 iCode 窗口正在更新视图数据…本次未写入…原生会话历史/配置未改变”，仅清理 >15s stale lock）。`backend/workspaces.py::save()` 在既有 owner-only 原子替换外使用该锁，序列化 Web/Desktop 多 Host 的 view 写者；最后获锁写者确定性生效，不产生半写 JSON。原生 iCode 会话历史/配置仍由 iCode 自身锁处理，未改其数据。
- 证据：`W2/P1-06` 真实 Python 子进程验证 fresh lock 拒绝且目标字节不变、stale lock 回收并写入当前 PID、退出释放；既有 `wave2_edges` view.json 恢复/备份测试应保持通过（见 §9）。
- 边界：完整同时启动 Desktop+Web 两真实应用并发压测未在本任务执行；设计为 view-only last-writer-wins + read backup，不提供跨 Host 的合并事务；native 会话并发由 iCode 原生 `inUse`/handoff 管理（真实 ownership/workflow/desktop 交接回归）。文档化多窗口限制。

## 7. DSH-GAP-P2-07 — 安全模式与可见诊断

- `src/index.js` 识别 `DSH_ICODE_SAFE_MODE=1`：强制 DSH 工具桥关闭并在 `tools.status/summary` 写可读安全模式诊断；`Terminals` 构造 `{disabled:true}`，`terminal/*` command/stream 在接触 worker 前返回可读“安全模式已启用…请在 DSH 原标签使用终端，iCode 原生对话与双后端切换仍可用”；owner 注入脚本前置 `window.__DSH_ICODE_SAFE_MODE__=true`，`src/client.js` 记录 `safeMode` 集成诊断并跳过 Desktop `bindShortcuts` 转发。双后端切换、iCode 原生对话、DSH 原标签不依赖这些被关路径，保持可用。
- `/diagnostics` 既有页面继续显示 `window.dshIcode.integration()` 的 DSH 集成自检/降级项、后端启动告警及模块日志；t30/t31/t38/t39 的 `reportCapability` 项汇入其中。
- 证据：`W2/P2-07` 单测覆盖安全模式 Terminal command/stream 在 worker 0 调用前可读拒绝；offline/wave1/既有真实探针验证配置/诊断语法与正常模式不回归。安全模式完整真实浏览器 UI 场景未单列执行，留 QA t12。

## 8. DSH-GAP-P1-05 / P1-06 — 安装/升级/卸载/profile 隔离与多客户端

- 既有真实自动化（t31/t36 已实跑且本轮回归）：`tests/desktop.js` 在隔离 `%TEMP%` DSH_HOME、独立 Electron userData、真实 bundled CLI 上覆盖首次启动创建 profile→`scripts/desktop.js install`→重复安装幂等→ZIP/PTY→重启→`remove`→重复 remove→恢复原 profile→真实 Desktop 重启；并断言 Web profile 未被创建/修改。`tests/launcher.test.js` 覆盖 DSH_HOME 隔离、Web 仅临时 overlay、桌面路径 `桌面 & App !`。`tests/compat/probe-real-engine-gate.mjs` 覆盖真实 loader 旧/未来版本拒绝与当前版安装无污染；`probe-real-native-data-protection.mjs` 覆盖 DSH/iCode 原生数据字节保护。
- 本轮修复/边界：Desktop remove 后错误 link 残留由 `linkedHere`/真实测试约束；当前升级路径仍为脚本 remove 旧链接→add 新目录（DSH CLI 不允许同 name 已装时重复 add）；Deskop 安装完成后未自动删除旧 profile node_modules 链接的残留清单通过 `linkedHere`/重新安装幂等验证。错误映射可操作（“打开一次 Desktop”“未加载当前目录”“未完成请完全退出”）。DSH_PROFILE 冲突拒绝见 §3。
- 多客户端：view 锁见 §6；原生 iCode 通过同一存档目录的 ownership/handoff 测试与真实 Desktop/Web 重启保持原生历史；同时两真实 Host 的完整并发压测未执行，按受控边界披露。

## 9. RM-W2B-BOUNDARY / DSH-ECO-03..06 — 生态共享/独立边界

- 真实证据复用与回归：t32/t38 `probe-real-interactions.mjs` 在真实 opt-in Connector MCP/自定义服务器 UI 观察到 `connectors/watchServers` 被显式 disabled（`gateway/invocation-unavailable`）且无 iCode connectors/mcp fetch；iCode 自己的 MCP/Agent/skills/hooks 由 `tests/configuration.test.js` 真实 stdio MCP、inline skill、hook resource 保存/校验、Agent 克隆测试与原生 `iCode /mcp` 独立配置证明。两者数据文件/服务分离：DSH `mcpManager/connectors`/hooks/skills 不进 iCode `/mcp /hooks /skills`；iCode 自有配置目录不写 DSH profile。
- 模型/账号：真实 Web layout/admin/support 与 t30/t38/t39 探针显示 DSH 原标签模型 `dsh-test`/DSH 设置保持，iCode 模型仅 `ic-test`/`ic-alt`；DSH 账号/连接器/设备/Connector watch 不再返回假 signed-out/空数组（t39 W1-R-12 + t38 改为显式 disabled error/notice 或仅保留真实 remoteAccess/pluginEvents），边界可解释。真实登录态/付费 RSI/远程第三方 MCP 未测，保持外部服务边界。
- RSI/workflow：DSH 0.4 已删除 Ralph/workflow 的旧依赖无残留；iCode 自有 workflow/RSI 测试（`workflow.test.js`、`configuration.test.js`）与 t31 探针证明不调用 DSH workflow；DSH 原 Agent/workflow列表不混入 iCode 配置。DSH 自动化任务/计划任务 RPC 在 iCode 标签显式禁用而非转 worker（t38）。
- 证据入口：本任务新增 `tests/wave2-dsh.test.js` 的 Config/平台/profile/路径/theme/locale/package/viewlock/safe-mode；并重跑所列原生/真实/离线专项（结果见完成报告与下方最终复核）。
- 残余：真实已登录账号/Connector 动态状态、第三方远程 MCP/付费 RSI、完整同时双 Host 压测未执行；按合同外部成本/平台边界披露，不声称已验证。合同/README/UI 文案同步归 t14/t15。

## 10. 本轮变更文件与验证记录

- `src/config-schema.js`（新增 Standard Schema Config）、`src/index.js`（导出 Config/规范化配置/安全模式）、`src/client.js`（安全模式诊断/短路快捷键）、`src/terminal.js`（安全模式 command/stream gate）、`src/worker.js`（工作目录校验/导出）、`src/style.css`（titlebar token fallback）。
- `scripts/runtime.js`（平台门）、`scripts/start.js`/`scripts/desktop.js`（平台与 profile gate）、`scripts/dsh.js`（profile 解析）、`scripts/package.py`（required 源/归档双重校验）。
- `backend/viewlock.py`（新增跨进程锁）、`backend/workspaces.py`（save 使用锁）。
- `locale/en.json`、`locale/zh.json`（元数据/受控回退声明）。
- `tests/wave2-dsh.test.js`（新增 10 项单测/VM）。
- `tests/fixture.js`（隔离测试 env 删除外层 ambient `DSH_PROFILE`，使测试从自身明确 profile 启动）。
- `tests/review-fixes.test.js`（W1-R-07 “outside temp” 改用 OS temp 父目录；原相对路径在 clean worktree 位于 `%TEMP%` 下时不再位于 temp 外，断言随 checkout 位置失败，现位置无关且不放宽安全检查）。
- `docs/compat/WAVE2-DSH.md`（本文）。

### 10.1 本轮实际验证（当前工作树；除注明外为受支持 Node 24.22.3 + 真实 iCode 0.43/真实 DSH 0.4.0-rc.2）

| 命令 | 退出码 | 实测结果 |
| --- | ---: | --- |
| `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline`（系统 Node24.12 诊断 WARN） | **0** | `added 1 package`；passed 8 / failed 0 / warnings 1（node-policy 显式）/ skipped 0；static-js93、static-python40、package-build **259 ZIP / 258 tgz**、package-reproducible 两次 SHA-256 清单一致、tests-core **16/16**（含 review-fixes）、tests-ci9/9。注：测试 spawn Python 时设置 `PYTHONDONTWRITEBYTECODE=1`，避免 `__pycache__` 污染打包。 |
| Node24.22.3 `node --test --test-concurrency=1 tests/wave2-dsh.test.js tests/tools.test.js tests/launcher.test.js tests/review-fixes.test.js tests/compat/wave1-transport-faults.test.js` | **0** | **42/42 pass**，5.76s：新增 Config/平台/profile路径/theme/locale/package/viewlock/safe-mode 10 项 + default-closed tools/launcher/真实 Config 放行不变 + review W1/W2 回归 + transport 安全模式正常模式全部通过。 |
| Node24.22.3 真实 iCode `node --test --test-name-pattern="W2/P2-12|private iCode API|W1-R-05" tests/refinements.test.js` | **0** | **3/3 pass**（12.6s）：private API 真实0.43绿/drift拒绝；diff period严格整数；view.json 备份恢复/归一化/边界在新增跨进程锁后保持全过。 |
| Node24.22.3 真实 DSH Web standard `node tests/web.js` | **0** | 26.3s；`iCode can see` dsh_* fixture 显式 allow 经 Config 校验正常；Workspace file tree/preview、DSH UI 工作区、原 registry、双后端聊天/审批拒绝/reload/CLI 全部通过。证明真实 Cordis 接受导出 `Config['~standard']` 并规范化配置。 |
| Node24.22.3 真实 Windows Desktop `node tests/desktop.js` | **0** | 77.9s；真实 Desktop0.4.0-rc.2 全场景 PASS：first-run profile/可重复安装、native buddy、fullscreen/Ctrl+O、双后端、native审批并发、reload pending/reject/继续、iCode-only Start tabs、preview、侧栏浏览器、Desktop PTY、native picker+ZIP、restart/history、Python fallback/removal/original Desktop restart/**Web profile untouched**。验证 P1-05 安装/重装/移除/恢复/profile隔离、P2-05 与主题/字体真实交互、P2-06 重启恢复/草稿隔离。 |
| Node24.22.3 真实 DSH Web `node tests/run-web.js layout tools support` | **0** | 62.5s，**3/3 PASS**：layout18s（DSH 设置 geometry/theme/font/language/all preferences/drafts/sidebar/backend isolation 与 320/390 响应式）、tools15s（per-chat DSH sharing + real native child agent DSH tool）、support29s（guide localization en/zh/历史/草稿/对比/拖拽/PTY助手/release/reopen）。覆盖真实主题/i18n元数据/默认关闭工具说明与 Config schema 有效路径。 |
| 最终提交 clean detached worktree（仅最终提交+已提交父，排除未提交文件/缓存）`offline` / `wave1` | **0 / 0** | offline：passed 8 / failed 0 / warnings 1（node-policy 显式）/ skipped 0；static-js93、static-python40、**259 ZIP / 258 tgz**、可重复摘要一致、tests-core16/16、tests-ci9/9。wave1：passed 13 / failed 0 / warnings 1 / skipped 0；client-guards13、platform8、icode-native5、evidence10、transport-faults18、离线9项全 PASS。临时 worktree 随后删除。 |

本轮未改合同/矩阵/路线/旧审计/README/CHANGELOG/.github/dist；未发布 Release；未重跑完整 `verify full`/Node26/托管 CI（最终门禁归 t12/t15），历史 t40/t10 全量数据不作为本轮当前代码新证据。最终提交 SHA、变更路径与 clean 快照实测数字见完成报告。

## 11. t42 repair-round-2：对 t12 最终验证 findings 的修复与残余

日期：2027-01-01。输入：captain 推送的 `181ba3b` `docs/compat/VERIFICATION-FINAL.md`。基线为 t11 本地提交 `b196abc` 之后的当前工作树；不改合同/矩阵/路线/旧报告。本节逐 finding 记录实际修复、真实复跑与未由本任务冒充关闭的残余。

### 11.1 F-01 high — `/man workflow`、`/man help` 空正文（已关闭）

- 根因：真实 iCode 0.43 `MainSlashCommandRegistry` 的 `workflow`/`help` 原生 `man_page` 为空，`backend/commands.py::manuals()` 用 `"\n".join(...)` 只产生 `"\n"`；旧 `tests/activity.test.js` `assert.ok(c.body)` 把纯换行当真值。
- 修复 `backend/commands.py`：保留有原生正文的 26 条与 `options_help` 输出不变；仅当组合正文 `strip()` 为空时生成可读本地化 fallback：`/<name> — <本地化描述>`、`用法：<synopsis或/name>`、可选别名、以及“iCode 未提供更详细的命令手册正文；以上说明与用法来自原生命令元数据。”；仍返回 28 行同顺序、不删除任何别名/额外命令。
- 回归 `tests/activity.test.js`：改为 `c.body.trim().length>0`，并额外断言 workflow/help 含定位描述、用法和元数据来源说明；不放宽旧断言，修为非空白强断言。
- 真实复跑（Node24.22.3 + 真实 iCode0.43）：`tests/activity.test.js` **10/10 exit0**（75.9s，含真实 `/man`、别名、运行态、五类轨迹）；QA 独立 `wave2-final-regression.test.js` 的 `FINAL-W2-Manual REPRO IC-CAP-02/IC-CMD-28` **1/1 pass**（真实 28 行全部非空白）；`verify --suite wave1` 由修复前 exit1 恢复为 **exit0 passed14 failed0 warnings1 skipped0**（`wave2-final-regression` **10/10**）。

### 11.2 F-05 medium — 安全模式 bridge 原因被 catalog 清空/误归因（已关闭）

- 根因：`src/index.js` 对 safe mode 以 `{enabled:false}` 构造 `DshTools` 并 `tools.note(...)` 写 `problem`；随后真实 `session/tools` 调 `catalog()` 无条件 `this.problem=''`，且 `status().mode` 仍为配置的 `explicit-allow`、summary 走 `!enabled` 分支谎称 `config.tools.enabled=false`。
- 修复 `src/tools.js` + `src/index.js`：DshTools 构造接受 `safeMode:true` 时强制 `enabled=false`、`mode='safe-mode'`、`problem=SAFE_MODE_GUIDANCE`；`catalog()` 在 safe mode 立即保留/返回 `[]` 不清 problem；`status()` 保留 `problem`、`mode='safe-mode'`、可读 summary“安全模式已启用：DSH 工具桥已关闭（由 DSH_ICODE_SAFE_MODE=1 强制安全模式，非 config 配置）…”；配置的 `allow` 仍如实报告但 `allowed()` 始终 false；index 传 `safeMode:true` 并使用共享常量。安全检查未放宽（真实 catalog items/runtime/model dsh tools 仍全0）。
- 回归 `tests/tools.test.js` 新增真实 catalog 后 status 测试：显式 allow 仍无条目、problem 保留安全原因、mode safe-mode、summary 含 DSH 工具桥已关闭且不含 `config.tools.enabled=false`、warn 可读；`tests/tools.test.js` **9/9 pass**。
- QA 独立真实探针 `node tests/compat/probe-real-safe-mode.mjs`（Node24.22.3+真实 DSH Web/iCode/Chrome）由 exit1 修复为 **exit0**（14.5s）：`REAL_SAFE_MODE_OK` bridgeEnabled=false、bridgeMode=`safe-mode`、bridgeProblem 保留“安全模式已启用…DSH_ICODE_SAFE_MODE=1…非 config.tools.enabled 配置”、bridgeSummary 可读；DSH原Agent/iCode原生对话仍成功、零工具泄漏、终端可读拒绝。

### 11.3 F-03 P1 — DSH-OPS-02 旧已 link 目录升级/移除残留、DSH-OPS-08 真多客户端

- **DSH-OPS-02 真实隔离升级探针 `tests/compat/probe-real-profile-upgrade.mjs`**（Node24.22.3 + 真实 bundled DSH CLI0.4.0-rc.2 + 真实 Desktop 可执行文件；仅 %TEMP% fixture，不碰真实 .dsh/安装）：
  - 真实启动 Desktop 一次在隔离 `userData`/`DSH_HOME` 初始化 profile；用真实 bundled CLI `plugin --profile desktop add <old-plugin-dir>` 将一份旧目录插件副本 link 到 `profiles/desktop`（dependency `link:…/old-plugin-dir`、bundle 含 dsh-icode、junction 指向旧目录）；在隔离 profile 写 `cordis.patch.yml` 标记及原生数据文件哈希。
  - 运行产品 `scripts/desktop.js install` 从当前 checkout 升级：旧 junction 被移除，dependency 变为 `link:D:/dsh-icode` 且解析到当前 checkout，bundle 中 dsh-icode 仅 1 次，profile `pnpm-lock.yaml`/`node_modules/.pnpm/lock.yaml` 无 `old-plugin-dir` 旧引用，用户 patch 标记逐字节保留，原生数据哈希不变。
  - **真实发现并修复残留缺陷**：首次实测 DSH0.4 CLI `plugin remove` 清掉 manifest dependency/bundle/lock 但遗留 `profiles/desktop/node_modules/dsh-icode` 真实 Junction；新加 `scripts/desktop.js::cleanupStaleProfileLink(profile)` 仅在 manifest 已不再声明 dsh-icode 后清理 profile node_modules 中的 symlink/junction，拒绝删除真实目录或源目录。修复后真实 remove：manifest 无 bundle/dependency、旧 junction 不存在、lock 无插件条目、用户 patch 标记与原生数据哈希保持；第二次 remove exit0 且输出“Desktop 未安装 dsh-icode。”幂等；旧/新源目录均保留。探针 `REAL_PROFILE_UPGRADE_OK` **exit0**（约15s）；`tests/wave2-dsh.test.js` 增加 cleanup 不删真实目录单测。
  - **限定边界**：真实 Desktop GUI 完整启动后的升级重载仍由真实 Desktop E2E（t36 `tests/desktop.js`）覆盖；本探针真实验证的是 bundled CLI/profile/junction/残留与产品脚本升级，隔离 userData 不触碰实际安装。
- **DSH-OPS-08 真两 OS 进程多客户端探针 `tests/compat/probe-real-multiclient.mjs`**（Node24.22.3 + 真实 iCode0.43，两个独立 `src/worker.js` Python 进程，同一 fixture 原生数据目录；非单进程 viewlock 单测）：
  - 两个真实不同 PID（如 41000/24840，每次随机）；进程1完成真实热身后请求 `queued-first` held stream，`session/monitor.running=true`；进程2 `backend/refresh` 看到同一 nativeId 的会话（自己的 icode id 别名不同，nativeId 相同），真实 `interactive:true` prompt 返回 **`{accepted:false,inUse:true}`**，并发模型调用数0，无静默入队/丢任务。
  - 进程1释放模型流并完成后显式 `session/release` 返回 `{released:nativeId}`；进程2随后 `interactive:true` 新 prompt 被接受、到达模型1次并正常完成，持久化会话/历史可恢复；`MULTICLIENT_RECONNECT_OK`。
  - 两进程同时真实写 `view.json`（进程1 `workspace/pinSession`、进程2 `workspace/archiveSession`）：两调用各自成功，跨进程锁串行化原子 owner-only 替换，最终 `view.json` 仍是有效 typed JSON；本次最后写者快照包含 pin 完整结果、archive 因旧内存快照 last-writer-wins 被覆盖（`bothPersisted:false`）**明确记录为受控限制**，不谎称合并事务。真实探针 `REAL_MULTICLIENT_OK exit0`（12.6s）。
  - **残余**：未在本任务启动真实 Desktop+Web 两 GUI Host 同会话并发，也未将 Host 插件层终端/队列跨两浏览器上下文端到端（终端状态在各 Host 实例独立；原生 inUse/交接/队列本轮以两 OS backend 真测；host-evidence/ownership/Desktop 真实终端/交接回归保持）。DSH-OPS-08 的完整 GUI 双 Host 证据仍属合同严格残余，不自行 mark pass；需 QA/t14/t15 决定是否接受此两进程核心证据+受控边界。OPS-02 已获真实脚本级升级/残留闭环。

### 11.4 F-06 medium — 非 localStorage 存储隔离（实现并真实跨写验证，功能边界非安全边界）

- `src/boot.js` 在真实 iCode iframe 增加：
  - `sessionStorage`：公开 iCode sessionStorage 全 key 加 `dsh-icode:` 前缀并独立内存降级；Web 偏好仅用原始 sessionStorage 共享设计键 `dsh-icode.active` 给外层 switcher，其它 iCode key 不污染 outer DSH；能力读取失败可读 note 降级。
  - `IndexedDB`：以 Proxy 包真实 IDBFactory（保持 instanceof/方法），`open`/`deleteDatabase` 名加 `dsh-icode:` 前缀，`databases()` 仅返回本前缀并剥离显示；外层原始 DB 与 iCode 同名 DB 为两个独立库。
  - `document.cookie`：iframe 内 getter 只返回 `dsh-icode:` 前缀 cookie 且剥离前缀，setter 将 iCode cookie 名加前缀；外层 DSH cookie 在 iCode 内不可见，外层原生 cookie 未被改写（浏览器 raw cookie jar 仍共享，故是命名空间功能隔离而非安全沙箱）。
  - Service Worker：iframe `navigator.serviceWorker.register` 显式以 `NotSupportedError` 拒绝并给可读“iCode 标签已禁用 Service Worker 注册；请在 DSH 原标签使用，DSH 原注册不受影响”，`getRegistrations()=[]`、`getRegistration=undefined`；外层 DSH ServiceWorkerContainer 保持原生。
  - 暴露 `window.dshIcode.storageIsolation` 仅用于自检：真实 healthy 基线 localStorage/sessionStorage/indexedDB/cookies=`prefixed`、serviceWorker=`registration-disabled`；安装失败才 note 可读，不在正常基线制造虚假降级噪声。
- 真实浏览器探针 `tests/compat/probe-real-storage-isolation.mjs`（Node24.22.3 + 真实 DSH Web/iCode + Chrome）：**exit0**（11.6s）`REAL_STORAGE_ISOLATION_OK`。真实跨写：outer `t42_outer_key` 保持、inner public `t42_inner_key` 读取正常而 outer 原始仅见 `dsh-icode:t42_inner_key`；inner cookie getter 隐藏 outer cookie、设置 inner cookie 后 raw jar 为 `t42_outer_cookie` 与 `dsh-icode:t42_inner_cookie`；outer raw IndexedDB names 含 `t42_outer_db` 与 `dsh-icode:t42_outer_db`，inner 同名 DB upgrade 为独立空 store `inner_scope` 且 proxy `databases()` 只列自身名；inner SW register 实际 `NotSupportedError` 文案可读、outer register 未被 patch；pageErrors0。真实 `tests/web.js` standard 回归 exit0 27.8s（新 sessionStorage/IndexedDB/cookie/SW 包装不破坏双后端/CLI/reload）。
- 说明：隔离均为同源命名空间/功能边界，不是安全隔离（恶意外层同源脚本仍可直接操作原生 API/带前缀数据）；实现未改 DSH 原存储/DB/cookie/SW，且真实跨写对照通过。矩阵 notes 更新归 t14；本报告提供实现与真实证据。

### 11.5 F-02/F-04/F-07 残余（不冒充关闭）

- **F-02 P1/P0 托管门禁**：本任务不改 `.github`、不派发 GitHub hosted run；release-ops 在本最终 commit 推送后以最终 SHA 重派并核对 native completed/success、full13/13 日志；本报告不声称托管通过。
- **F-04 英文全 UI/文档口径**：英文全 UI 本轮未实现（仍为 zh-Hans 大量硬编码；en 元数据+fallback 声明如实保留）。t44 负责用户文档/最终计数与 SHA 同步；合同是否接受英文回退边界由 compat-architect/t14 决定，不默认标 pass。当前实际实现测试计数 npm104（由 t12 full 记录）/离线最终见 completion report，用户 README 仍旧85 属 t44。
- **F-07 证据缺口**：OS 弹窗/TUI 交接实机、`cordis_inspect Config.listConfigs`/真实配置页、完整浅深×字号×宽度视觉矩阵、真实 DSH hooks/skills 与 iCode 双向资源、双窗口恢复/发送前草稿/sessionStorage 迁移探针归后续专门任务；本任务仅补 F-06 存储隔离真实对照，不将这些 blocked 项写成通过。

### 11.6 t42 实际验证命令与结果

| 命令 | 退出码 | 结果 |
| --- | ---: | --- |
| Node24.22.3 `node --test tests/activity.test.js`（真实 iCode0.43） | **0** | 10/10 pass 75.9s；含非空白 `/man` 与 28 条原生命令回归。 |
| Node24.22.3 `node --test --test-name-pattern=FINAL-W2-Manual tests/compat/wave2-final-regression.test.js` | **0** | 1/1 pass；QA 独立非空白检查通过（保留原严格断言未改 QA 文件）。 |
| Node24.22.3 `node tests/compat/probe-real-safe-mode.mjs` | **0** | REAL_SAFE_MODE_OK；bridge mode safe-mode/problem/summary 正确，终端拒绝，工具零泄漏，DSH/iCode 原生聊天可用。 |
| Node24.22.3 `node tests/compat/probe-real-profile-upgrade.mjs`（需 DSH_DESKTOP_EXE/Playwright；隔离 fixture） | **0** | 旧目录 link 安装→真实 `desktop install` 升级当前目录、lock/patch/native 检查→remove 清 junction、残留无、重复 remove 幂等。 |
| Node24.22.3 `node tests/compat/probe-real-multiclient.mjs`（真实两 OS backend PID） | **0** | inUse `{accepted:false,inUse:true}` 拒绝/并发模型0 → session/release → 第二进程接受并模型1次 → view 并行写有效 JSON、最后写者完整、覆盖丢失明确记录。 |
| Node24.22.3 `node tests/compat/probe-real-storage-isolation.mjs`（真实 Chrome/DSH Web/iCode） | **0** | REAL_STORAGE_ISOLATION_OK；sessionStorage/IndexedDB/cookies 真跨写命名空间隔离，SW 注册拒绝，outer DSH 原 API 未改，pageErrors0。 |
| Node24.22.3 `node tests/web.js` standard | **0** | exit0 27.8s；真实 DSH Web 双后端、审批拒绝、reload、CLI 续聊回归。 |
| Node24.22.3 `node --test tests/tools.test.js tests/compat/wave1-transport-faults.test.js` | **0** | tools 9/9（含 safe-mode catalog后status）+ transport 18/18 全过。 |
| `node scripts/ci/verify.mjs --suite wave1`（系统 Node24.12 仅诊断） | **0** | passed 14 failed 0 warnings 1(node-policy显式WARN) skipped0；offline9项全 PASS（static-js98/static-python40/package265 ZIP264 tgz/tests-core17 tests-ci9）；client-guards13、platform8、icode-native5、evidence10、transport18、**wave2-final-regression10/10 修复 QA F-01**。 |
| 最终提交 clean detached worktree（仅最终提交+父181ba3b，排除未提交/缓存）：必跑 `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline`（系统Node24.12诊断） | **0** | passed8 failed0 warnings1(node-policy显式WARN) skipped0；static-js98/static-python40/**265 ZIP/264 tgz**两次SHA-256一致/tests-core17/17/tests-ci9/9。 |
| 同一 clean worktree：Node24.22.3 `node scripts/ci/verify.mjs --suite wave1 --require-supported-node` | **0** | **passed15 failed0 warnings0 skipped/blocked0**；offline9项全PASS（265 ZIP/264 tgz）；client-guards13/platform8/真实icode-native5/evidence10/transport-faults18/**wave2-final-regression10/10**。临时worktree随后删除；本任务不改合同/矩阵、不重派托管；F-02由release-ops最终SHA重派、F-04文档t44、F-07后续专门任务保留残余。 |
