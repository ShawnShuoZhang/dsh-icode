# Wave 1B — iCode 全能力兼容缺口修复实现记录（t7）

日期：2026-12-31。合同基线：**Windows x64 + DSH Desktop 0.4.0-rc.2 + iCode-TUI 0.43.0 + 受支持 Node `^24.22.3 || >=26.13.1`**。

本机环境如实记录：系统 Node **v24.12.0**（低于 engines，仅诊断）；真实安装 iCode **0.43.0**（Python 3.14.9）；真实 DSH 安装为 **0.4.0-rc.2**（含 bundled `dsh.cmd`）。本轮 `npm test` 与离线均用系统 Node 24.12.0 诊断运行；真实浏览器 23 组通过 **bundled DSH Web 0.4.0-rc.2 + 已安装 Chrome + Desktop 安装目录中的 `playwright-core@1.66.1`** 启动，显式设置 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1` 走诊断入口，不据此声称受支持 Node 的 full/native 已验收。真实 Desktop Electron E2E 未执行。

验证口径：【代码/单元】=修改落地且纯 Node 单测/静态检查通过；【专项实测】=本机真实 iCode 0.43.0 / 真实 DSH 0.4.0-rc.2 下针对性通过；【真实浏览器】=`tests/web.js`/`run-web.js` 真实 Chrome + DSH Web 通过；【环境阻塞】=本机不可执行或受系统 Node/Playwright/活动 Desktop 限制，未计为通过。

## 0. 本轮改动文件（均为 t7 in-scope）

- **`backend/compat.py`（新增）**：iCode 私有 API 兼容门禁。无顶层 `chrys` 导入，模块加载失败可读降级；`EXPECTED_VERSION="0.43.0"`、`SUPPORTED_VERSIONS=("0.43.0",)`；`HELPERS` 以 0.43 新位置优先并保留旧 TUI 位置回退（`diff.load_diff_entries_by_period`、`rollback.entries_for_target`、`rollback.filter_and_dedupe_entries`、`rollback.plan_for_target`）；`get_helper()` 返回对象或抛可读 `IncompatibleIcode`；探针覆盖 `backend/*.py` 所有 literal `from chrys…` 导入逐名（基线 186 条/268 名；迁移后 literal 184 条/264 名 + 4 个 helper 槽覆盖原 2 条/4 名）、关键 helper 签名、运行时动态导出、事件字段/构造/枚举、`SetApprovalMode` 无 persist 构造、`ApprovalResponse`/`HookConfirmationResponse` 构造、hook claim 默认、纯调用返回形状；`report_for()`/`evaluate()` 返回 `{name, ok, expectedVersion, installedVersion, supportedVersions, supported, message, summary{total,passed,failed}, checks[{name,ok,expectedVersion,detail?}]}`。
- **`backend/sessions.py`**：`as_diff`、`project_rollback` 改用 `compat.get_helper()`（新路径优先+旧回退，复核 `widgets.diff_view.*` 子助手仍在原位置并通过）；`set_mode()` 按 `inspect.signature(SetApprovalMode)` 只在旧版存在 `persist` 时传该关键字，0.43 不传 `persist` 也不传 `reserve_write`（会话级、不写默认）；`publish()` 对事件 `result` 用 `getattr(result,'error'/`rollback`)` 兼容 `ApprovalModeResult` 无 `error` 字段（原先访问 `result.error` 报 AttributeError）；`fork()` 重构为内部 `async with self.lock`，在释放 `chat.lock` 之后才 `app.refresh()`/`app.create()`，子分支裁剪单独持 `child.lock`；`release()` 同步清理 `pause_ids`。
- **`backend/main.py`**：导入 `compat`；`Backend.__init__` 预计算 `self.compat`；不兼容时 `load()` 跳过原生初始化、`open()` 与除 `backend/info` 外所有 `command()` 拒绝（`IncompatibleIcode`，中文说明原因/受支持版本/DSH 原标签仍可用）不执行半途写入；`backend/info` 返回 `compatibility` 报告（兼容时保留原字段）；`session/fork` 在 RPC 层单独分派给自行持锁的 `chat.fork(req)`，避免外层 `chat.lock` 包住 refresh/create；`permissionPresets/set` 从归一化 `req` 读取 `agentId`（修复嵌套 `{request:{agentId}}` 形态下 `args.get('agentId')` 取不到而报“找不到 iCode 会话”；真实 DSH 顶层 payload 与 worker 嵌套形态均可用）。
- **`src/worker.js`**：新增纯导出 `backendCompatibilityProblem(method, reply)`；`Worker.call` 收到 `backend/info` 且 `compatibility.ok!==true` 时以 `compatibility.message` 拒绝（boot 捕获后回退 DSH 并显示原因）；其他方法仍由后端门禁拒绝。保留 t6 `toolStatus` 逻辑。
- **`backend/activity.py`、`backend/engine.py`**：0.43 子 Agent 每卡片 retry/abort 需要 `pause_event_id`：观察 `InvocationPaused` 时记录 `pause_ids[invocation_id]=event.event_id`，在 `control_action` 按 `inspect.signature` 条件传入 `InvocationRetryRequested/InvocationAbortRequested(pause_event_id=…)`；`InvocationResumed/Aborted/CascadeAborted` 清两者；父轮结束时（`engine.drain`）与 `release()` 清理 `paused/pause_ids`，避免 0.43 异步 abort 不发 `InvocationAborted` 导致暂停卡片永久残留。
- **`backend/workspaces.py`**：`edit()` 不再因短暂 `chat.lock.locked()` 直接抛“请先结束工作区中正在进行的任务”；先拒绝 `running/后台任务`，再在仍持全局 `creation` 锁时以 5 秒超时等待 `chat.lock`，全部取得后**复检** `running/后台任务` + `require_releasable()`；超时给出可读“其他操作尚未结束”。与 `fork()` 释放 `chat.lock` 再取 `creation` 的新顺序配合，无锁顺序反转；`addFolder/removeFolder/updateEnvironment/delete` 共享此路径。
- **`scripts/ci/verify.mjs`**：`CORE_TESTS` 增加 `tests/compat.test.js`（离线纯 Node 11 项：client 4 + tools 6 + compat 1）。
- **测试新增**：`tests/compat.test.js`（纯 Node 握手判定）；`tests/fixtures/compat.py`（Python 夹具：真实 0.43.0 探针全绿；0.42.0/0.44.0/unknown 版本门禁；模拟缺失模块、缺失属性、构造签名变化、返回形状变化均明确不兼容且 `require` 拒绝；不导入/不写入 iCode 数据）。
- **测试更新**：`tests/refinements.test.js` 增 `private iCode API compatibility probes…` 调用 `compat.py`；`tests/fixture-model.js` `tool-test` 分支排除 `Subagent reports.` 报告回显（0.43 异步子 Agent 报告含任务文本，不能误当父级新工具指令）；`tests/activity.test.js`、`tests/ownership.test.js`、`tests/workflow.test.js`、`tests/web-extended.js` 脚本动作迁移为 0.43 `sub_agent(action='start', profile='explore_agent'|'general_agent', prompt=…)`，按异步语义调整断言（暂停原因 0.43 为 `Subagent execution failed.`；abort 无 `InvocationAborted` 但暂停清空且轮次结束；子调用不使用固定 `at(-2)`）；`tests/native.test.js` `fork atSeq` 只裁新分支/原会话与工作树不变/非法位置拒绝；live approval `auto/bypass/manual` 同步 `monitor.mode`、`permissionPresets/set` 五种输入、读回 `approval.default_mode` 前后不变；fork×工作区 `updateEnvironment`/rename 并发两顺序×20、每次 5 秒超时、会话数一致、最终会话可用、`backend/info.compatibility.ok`。
- **测试基础设施（不降低门禁）**：`tests/web.js` 隔离 Web 子进程 env（清除宿主泄漏的 `DSH_PROFILE…DSH_INSTALL_DIR`，设置 `DSH_ICODE_WORKDIR=fx.cwd` 使 bundled Electron-as-Node Web 测试在 fixture 工作区而非用户 `Documents/iCode`）；Windows 清理用 `taskkill /T /F` 终止 node start→cmd→Electron→Python 整棵测试进程树，避免仅 kill Node 留下 Electron 孤儿占用临时目录；`tests/fixture.js` `rmSync` 重试 12×300ms。

未修改（out-of-scope）：`docs/compat/contract.md`、`matrix.json`、`roadmap.md`、`icode-gap-analysis.md`、`dsh-ecosystem-gap-analysis.md`、`README.md`、`CHANGELOG.md`、`.github/` 由本成员；工作区中其他成员既有 docs 变更未被触碰。未发布 Release、未改 git 历史、未写秘密。

## 1. 路线项逐项结果（如实状态）

| 路线/合同项 | 实施状态 | 本轮真实证据 | 仍需验证/剩余 |
| --- | --- | --- | --- |
| **IC-GAP-P0-01** / `IC-DIFF-ROLLBACK-043`（0.43 diff/rollback 私有模块迁移、/diff /rollback /fork atSeq、工作流恢复） | **代码/专项/真实浏览器完成** | `compat.get_helper` 新位置优先+旧回退；`widgets.diff_view.compute/quote/rows` 子助手 0.43 反射存在并纳入探针。`node --test tests/native.test.js` 3 个失败项（:43 另存副本不改工作区、:70 fork/rollback/quote/stale/clear、:147 工作区）全部通过；新增 atSeq 断言通过（原会话/工作树不变、新分支无 `native-edit`、越界拒绝、删除新分支）；`tests/workflow.test.js` :168 原生 Agent 工作流写文件/轨迹导出/按 run 恢复文件通过；全部 71 旧项中该原因 3 失败已消除。真实浏览器 `extended`（/diff /rollback /btw /fork）、`support`（批注/差异）、`review`、`tools` 通过。 | 真实 Desktop Electron 端到端（t8/t9 原生 runner）；第三方工作流/跨平台路径仍按合同边界未验证。 |
| **IC-GAP-P0-02** / `IC-APPROVAL-MODE-043`（SetApprovalMode 签名/审批模式/持久语义） | **代码/专项/真实浏览器完成** | `set_mode` 0.43 构造不再传 persist；修复 `publish` 读取 `ApprovalModeResult.error` 的 AttributeError；`permissionPresets/set` 归一化 req 修复 `agentId` 读取。专项：`review.test.js` show-while-judging 通过（judging 人工早拒不执行）；`native.test.js:160` 活动宿主循环 auto→bypass→manual、`monitor.mode` 同步、五种 `permissionPresets/set` 映射、`approval.default_mode` 前后一致、reload 后 Agent/工作区上下文保持；`ownership.test.js:61` 两独立 host 释放/续用通过。`npm test` 中 review 4 项全过（显式默认确认、自动审核通过、judging 人工早拒、人工超时拒绝）；浏览器 `review`/`support`/`extended`/`standard` 通过。 | 真实 Desktop 端到端；真实默认写入路径（合同仅要求不误写会话级）未启用；其他 provider 自动审核边界按合同未联机。 |
| **IC-GAP-P1-03** / `IC-SUBAGENT-043`（子 Agent 夹具迁移 0.43 统一 sub_agent + 完整状态机） | **代码/专项/真实浏览器完成** | 夹具 5 处动作改为 `sub_agent(action='start',profile=…,prompt=…)`；`fixture-model` 报告回显隔离；0.43 实测信息：主模型工具表仅 `sub_agent`，子请求工具表含 `dsh_test_echo`、不含其他 DSH 工具；`InvocationStarted{origin:'sub_agent',tool_name:'general_agent' 或 'explore_agent',agent_name:'General Agent' 或 'Explore Agent'}`、子 `InvocationToolCallStart dsh_test_echo`、审批 `approval/request.toolName='dsh_test_echo'`、批准 `hits=1`；`activity.test.js` :119（实时待办/原生子 Agent/休眠中断）与 :142（429 skipRetry；子 400 暂停→retryAgent 恢复/abortAgent 终止；暂停清空、父轮结束、新问题 OK）通过；`ownership.test.js:104`（按会话策略、子调用识别、批准一次、release 清除子共享、新会话独立、无工具会话）通过；`workflow.test.js:209`（工作流 auto 评审手动拒绝不执行→批准写入一次；manual 嵌套 sub_agent DSH 工具审批执行一次）通过；浏览器 `tools`（真实子 Agent 调 DSH 插件、run_id receipt、仅勾选工具、关闭共享后无工具）、`activity`、`extended`、`standard` 通过。 | 0.43 异步 `InvocationAborted` 事件缺失属 iCode 原生行为：插件在父轮结束清暂停，浏览器/专项按实际状态验收；若 iCode 后续恢复该事件或改暂停语义需纳探针；真实 Desktop t8。 |
| **IC-GAP-P1-04** / `IC-CONC-FORK-WS`（fork×工作区编辑并发） | **代码/专项完成（并修正审计静态推断）** | **复核澄清**：旧 `workspaces.edit` 先检查 `chat.lock.locked()` 并直接抛错而非等待，故审计 GAP-P1-04 所述“双向永久死锁”在旧代码下不可达——真实表现是 fork 进行中工作区编辑直接失败（本轮未修 workspaces 前的强化测试已复现 `请先结束工作区中正在进行的任务，再修改目录。`）。仍按合同加固：`fork` 内部持锁段结束后释放 `chat.lock` 再 `refresh/create`；`workspaces.edit` 持 creation 后 5 秒超时等待各 `chat.lock`、全部取得后复检 running/后台并 `require_releasable`。强化 `native.test.js:160`：先一轮/多轮使 fork 有内容；20 次循环，偶数次并发 `workspace/updateEnvironment`（add/remove folder/delete 共用 `edit` 路径，交替单/双 root）并交替 fork-atSeq（:70 已覆盖实际裁剪），奇数次并发 `workspace/rename`；两种启动顺序；每次 5 秒 race、会话总数 n+2、roots 与预期一致、workspaceId 更新；结束 `backend/info.compatibility.ok===true`、原会话追加消息仍 `RECALLED-917`。通过 22.1s。 | 直接并发 `workspace/delete` 的事务组合未在压力循环单独跑（与 updateEnvironment 共用 `edit` 锁定/复检路径）；真实多窗口浏览器并发属 t8 真机；rename 仍是单独未持 chat.lock 分支，只验证并存不阻塞。 |
| **IC-GAP-P1-08** / `IC-PRIVATE-API-CONTRACT`（私有导入/签名契约探针与兼容状态） | **代码/单元/专项完成；未来真实安装未验证** | `compat.evaluate()` 在真实 0.43.0 实测：`ok=true`、`installedVersion=0.43.0`、`expectedVersion=0.43.0`、`summary.total=307 passed=307 failed=0`；literal 导入 184 条/264 名全通过 + 4 helper 槽（覆盖基线 186 条/268 名中迁移的 2 条/4 名）、运行时导出、字段/构造/返回形状全通过。`tests/fixtures/compat.py` 通过：真实绿；0.42.0/0.44.0/unknown 版本 `ok=false` 且消息含版本/受支持版本/DSH 原标签仍可用；模拟缺失模块（helper 缺失）、缺失属性（`chrys.kernel.FunctionTool`）、`SetApprovalMode` 构造签名变化、`filter_and_dedupe_entries` 返回类型变化→报告失败且 `require` 拒绝并含失败项名。`tests/compat.test.js` 通过：仅 `backend/info` 判定，其他 method 不误触；`native.test.js:160` 实测 `backend/info.compatibility.ok===true`。后端门禁在 `main.py`：不兼容时 load 跳过、所有变更命令与 open 拒绝，`backend/info` 返回可读报告；Worker 握手抛出中文错误（boot 会回退 DSH）。 | 真实未来/旧版安装进程内整链路未实机跑（版本变化需要另一个 iCode 安装；夹具仅模拟探针/门禁纯函数）；进程顶层 Python import 在极端未来版本可能先崩溃，Node exit 文案仍为通用“后端已退出(code)请检查版本”，不能给出探针详情；真实 DSH iframe 中不兼容消息呈现依赖 boot/Worker，本机未用不兼容实装验证。每项私有调用“至少 1 个真实版本测试”由 71 旧集成项（现 77 通过）+ 探针覆盖，未逐函数穷举调用计数。 |
| **RM-W1-ICODE-E2E**（23 组浏览器 + 真实 Desktop + UI 全能力） | **真实浏览器 23/23 完成；真实 Desktop 未执行（环境保留）** | 使用 bundled DSH Web 0.4.0-rc.2（真实 CLI `dsh.cmd`）、Chrome、Desktop 安装目录 `playwright-core@1.66.1`，系统 Node 24.12 诊断 override + 隔离 DSH_HOME/fixture：第二轮单次 `node tests/run-web.js` **Browser suites passed 23/23，EXIT=0**：standard 30s、installed 35s、missing-icode 8s、extended 28s、admin 45s、blank 16s、media 18s、activity 23s、surfaces 23s、navigation 29s、reports 38s、tools 15s、support 27s、editor 21s、review 19s、queue 23s、commands 28s、handoff 24s、layout 18s、entries 18s、side 22s、icons 20s、tabs 24s。首轮 21/23，失败仅 `activity` 与 `tools`：两者浏览器断言仍假设 0.42 同步子 Agent 在顶层聊天出现 `DSH-demo/TOOL-FINISHED` 独立气泡；按 0.43 异步报告语义改为等待 monitor `running=false`、子调用 `InvocationToolCallResult dsh_test_echo=DSH-demo…`/run_id、tasks `Explore Agent`/已返回/receipt 后，单独重跑两 group 均 exit0，再全量复跑 23/23。 | **真实 Desktop Electron E2E 未执行**：本机当前正运行承载本 Agent 会话的真实 Desktop 实例；`tests/desktop.js` 会另起 Electron/app、检查系统协议与真实窗口，可能影响当前用户会话，且系统 Node 24.12 不受支持；留给 t8 受支持 Node 原生 runner。真实 PTY/系统弹窗/声音/第三方网站嵌入、macOS/Linux 不在本机证据内。 |

## 2. 本轮实际验证结果（命令、版本、退出码、原始口径）

1. **真实专项 iCode（0.43.0，临时隔离 fixture + 回环模型，系统 Node 24.12.0 诊断）**：
   - `node --test --test-concurrency=1 --test-name-pattern="rollback can save|native fork, confirmed" tests/native.test.js` 及不带 pattern 的 targeted 运行：**`rollback can save…`、`native fork, confirmed…` 通过**（9–13s）。
   - `node --test --test-concurrency=1 --test-name-pattern="workspace roots" tests/native.test.js`：最终 **1/1 通过**（22.1s；含 20 次真实并发 updateEnvironment/rename + atSeq fork、live approval/presets/default 保护）。
   - `tests/activity.test.js` 子 Agent 两项：**2/2 通过**（live to-do/subagent/sleep 9.9s；rate-limit/child retry/abort 13.1s）。
   - `tests/ownership.test.js`：迁移后 **`two independent hosts`、`DSH tool selection is per chat` 通过**（24.3s、18.5s；后含真实子 Agent 审批/释放策略）。
   - `tests/review.test.js`：**`show while judging` 通过**（14.0s）；`npm test` 中 review 全套 4 项 pass。
   - `tests/workflow.test.js`：**`workflow agent review decisions…`、`native agent workflow asks for approval…` 通过**（16.4s、14.3s）。
   - `node --test --test-name-pattern="private iCode API" tests/refinements.test.js`：**1/1 通过**（5.3s；`compat.py` checks passed）。
   - `node --test tests/compat.test.js`：**1/1 通过**（86ms）。
   - `node tests/tui.js`：**exit 0**，四段 `TUI reference complete`（28 物种帧、真实聊天/功能键、侧栏七页、工作流/斜杠/六设置/队列/中断继续）。
2. **全量 `npm test`（最终代码，系统 Node 24.12.0）**：见 §2.1 最终摘要；**不是 71/71**：新增的 `compat.test.js` 1 项与 refinements compat 1 项使计数到 78；**唯一失败是 `tests/terminal.test.js` 真实 PTY，环境阻塞**（系统 Node 24.12 不能加载 app.asar 内 `@xterm`/`node-pty` 依赖，t6 终态已报“DSH 终端依赖不可用…请在 DSH 标签使用终端”；不是本轮代码改动造成，也不记为跳过/通过）。旧基线 13 失败中：iCode API/签名相关 6 项（实际归因测试计数；本轮 native/ownership/review/workflow 全绿）、夹具漂移 4 项全绿、launcher 2 项由 t6 已绿；terminal 1 项仍环境失败。
3. **全量浏览器（真实 DSH Web 0.4.0-rc.2 + Chrome；系统 Node 诊断 override）**：`node tests/run-web.js` **23/23 PASS，exit 0**（单次全量，见 §1 RM-W1 表逐组时间）。首轮 21/23 的两项失败及修正已在 §1 如实记录；最终 23/23 是修正测试预期之后的全量结果。
4. **离线验证（交付要求原命令，当前环境 Node v24.12.0）**：`npm ci --ignore-scripts --no-audit --no-fund` exit 0（added 1 package；npm 对 engines 只告警）；`node scripts/ci/verify.mjs --suite offline` **exit 0，passed 8 failed 0 warnings 1 skipped/blocked 0**（node-policy 显式 WARN：Node v24.12.0 不在 engines；不声称受支持）。`tests-core` 11/11、`tests-ci` 9/9、`static-js` 71 文件、`static-python` 33 文件；最终文档在包后重跑计数见 §2.1。未运行受支持 Node 24.22.3/26.13.1 的严格 offline/native full。
5. **未执行/不计通过**：真实 Desktop E2E、受支持 Node 的 `verify full --require-supported-node`、真实 PTY 尾项（见上）、远端 GitHub Actions、macOS/Linux、第三方/外部模型/远程 MCP/付费 RSI、真实系统通知/声音。

### 2.1 最终全量测试与最终离线计数（最终代码实测）

- **最终 `npm test`（workspaces.py 并发串行化后全量）**：`ℹ tests 78 / pass 77 / fail 1 / cancelled 0 / skipped 0 / duration_ms 210777.5894 / EXIT=1`；唯一失败 `tests/terminal.test.js`“real iCode workspace PTY input, output, retention and cleanup”（环境阻塞，见 §2 第 2 点）；其余 77 项通过，含新增 compat 2 项与全部旧 product/回归项。第一次最终代码全量（workspaces 串行化前）为 tests 78 / pass 77 / fail 1 / duration_ms 262388.96；两次唯一失败一致。
- **最终 `verify --suite offline`（含本报告写定后的工作树，系统 Node v24.12.0 诊断）**：`passed 8, failed 0, warnings 1, skipped/blocked 0`，`EXIT=0`；`package-build` 209 ZIP 条目、`package-artifacts` 208 tgz 成员、两次构建 sha256 清单一致；`tests-core` 11/11、`tests-ci` 9/9、`static-js` 71、`static-python` 33。`npm ci --ignore-scripts --no-audit --no-fund` exit 0（added 1 package；EBADENGINE 仅告警 Node v24.12.0）。

## 3. 明示剩余缺口/风险（不得据此宣称 Wave 1 全面全绿）

1. **受支持 Node 原生门禁未在本机完成**：`npm test` 77/78 唯一失败为 terminal PTY（环境阻塞）；`node tests/run-web.js` 23/23 是在系统 Node 24.12.0 显式诊断 override 下以 bundled DSH Web 通过，不能替代受支持 Node 24.22.3/26.13.1 的 `verify full --require-supported-node`。
2. **真实 Desktop Electron E2E 未执行**（当前活动用户 Desktop 会话与系统 Node 限制）；t8/t9 需在受支持 Node 的原生 runner 上跑 `tests/desktop.js` 并把新源码部署到隔离 profile；`RM-W1-ICODE-E2E` 仅浏览器 23/23 已实测，Desktop 部分待补。
3. **真实 PTY/系统动作/通知声音**：terminal.test.js 仍环境失败（未计通过）；iCode 原生 PTY、`launch_new_chrys_window`/`openFolder`/`openTerminal` 真弹窗、系统通知/声音均在合同 t10/t8 边界，本轮未实测。
4. **兼容门禁的模拟边界**：未来/旧版安装整进程通过未实机；顶层 Python import 失败时 Worker 仍是通用退出诊断而非完整探针报告；不支持版本后端内的真实请求拒绝/UI 消息未用另一安装实跑（仅 Python 夹具 + length 纯函数）。
5. **浏览器 harness 观察（不属 t7 修复范围，留 t6/t9 复核）**：浏览器运行日志中 `client.* 可选 DSH Client 能力缺失` 多条 warning 在真实 bundled DSH Web 中出现，但对应功能（右栏文件、命令装饰等）在实际 23 组中可用；疑似 t6 `ctx.get(name)` 预检早于/不同于 `ctx.inject` 服务解析，产生噪声型假降级提示，建议 DSH-specialist 后续核对，不应据此隐藏功能也不应误关能力。
6. **截图/日志/版本归档**：最终浏览器运行输出保存于临时日志（本报告摘要其组名/耗时/exit）；`tests/desktop.js` 截图/`dist` 证据属 t8/release 流程；本报告不包含凭据。

## 4. 复核命令

```powershell
cd D:\dsh-icode
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node --test tests/compat.test.js tests/client.test.js tests/tools.test.js
node --test tests/native.test.js tests/activity.test.js tests/ownership.test.js tests/review.test.js tests/workflow.test.js tests/refinements.test.js
node tests/tui.js
# 真实浏览器（仅本机诊断；Node 24.12 不在 engines，显式 override 不声明支持）
$env:PLAYWRIGHT_MODULE='C:/Users/<user>/.dsh/profiles/desktop/node_modules/playwright-core'
$env:CHROME_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:DSH_ICODE_ALLOW_UNSUPPORTED_NODE='1'
node tests/run-web.js
npm test   # 预计 77/78 pass，唯一 terminal.test.js 为环境阻塞
```

在受支持 Node（24.22.3/26.13.1）且具备可用 Playwright/Electron 的隔离原生环境，由 t8 执行 `node scripts/ci/verify.mjs --suite full --require-supported-node` 并归档真实 Desktop/PTY 日志；本轮不将环境失败、未执行 Desktop 或诊断 override 计作通过。

## 5. 最终补充（最终代码/最终文档重跑实测）

- 最终 `npm test` 已在 §2.1 给出（tests 78 / pass 77 / fail 1 terminal 环境 / 210777.59ms / EXIT=1）。
- 最终 `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline` 在本报告写定后再次执行：**退出 0，passed 8、failed 0、warnings 1**（node-policy Node 24.12 显式 WARN，不声称受支持）、skipped/blocked 0；`tests-core` 11/11、`tests-ci` 9/9；`static-js` 71 文件、`static-python` 33 文件；`package-build` **209 ZIP entries**、`package-artifacts` **208 tgz members**、两次构建 sha256 清单一致。真实浏览器 23/23 全量最终结果见 §1 RM-W1 与 §2 第 3 点。真实 Desktop Electron 与受支持 Node full 仍未执行，保留 §3。
