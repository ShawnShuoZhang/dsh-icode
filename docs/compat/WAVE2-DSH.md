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
