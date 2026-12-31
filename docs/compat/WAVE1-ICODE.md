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

---

## 6. t18 repair-round-2（关闭 t8 独立验证 findings；2026-12-31）

本轮仅修复 t8 `docs/compat/VERIFICATION-WAVE1.md` 暴露的实现/测试缺口，不改合同/矩阵/审计/路线/README/CHANGELOG/.github。受支持 Node 验证使用仓库外官方 `node-v24.22.3-win-x64`（v24.22.3 / npm 11.19.1），`PLAYWRIGHT_MODULE` 指向安装目录 `playwright-core@1.66.1`，`CHROME_PATH` 指向本机 Chrome；真实 DSH CLI/Desktop 0.4.0-rc.2 与 iCode 0.43.0。

### 6.1 本轮改动文件（全部 in-scope）

- **`src/client.js`**：顶层用 IIFE 探测 `window.__ModuleLoader__.load`，缺失/非函数时 `console.warn` + `window.dshIcode.reportCapability('moduleLoader',…)`，不抛错；`apply(ctx)` 预检 `ctx.remote.$on` 的形状并统一经 `onRemote()` 订阅（9 处调用），畸形 remote 仅诊断降级；`sessionPanelActivities.register`、`contextMenus.register`（含单 target 注册异常捕获）、`sidebarRightTabs.register`、`commandUi.decorate` 均先判函数并在注册/调用异常时报告可定位 feature 与降级说明；`bind.select` 对 `sessions.refresh()`、`uiWorkspace.openSession()` 形状缺失/抛错均诊断降级且不再 reject 选择 Promise；保留完整形状行为零诊断基线。
- **`src/panel.js`**：`mount` 主面板切换、`close` 恢复 DSH 面板、`toggle`/`Ctrl+G` 全部经形状检查的局部 `layout` 可选调用（不再静态直接解引用 `services.layout.panelInfo.getSnapshot()` / `services.layout.selectPanel(...)`）；读取/调用异常转为 `api.panel.error` 可读诊断；`close` 先 `dispose` 后安全返回。
- **`backend/sessions.py`**：`as_diff` 校验 `/diff` 的 `period`：非整数/负数/超过 `data.total_periods` 明确 `ValueError`（含有效范围），不再以空列表假成功；`period=0` 仍为全部、合法轮次不变。
- **`src/boot.js`**：Desktop 外壳 `syncCaption` 除保留 `--di-caption-start` 外，将 iCode 文档侧栏的 `[data-sidebar-collapsed=true]` 镜像为外层 `shell[data-windows-sidebar-collapsed]`（DSH 0.4 preload 原生 caption 菜单 host 实际读取该属性设置 `--dsh-windows-menu-start: 84px`）；切回 DSH（`icode:hide`）恢复外层侧栏原始状态与原有 `--di-caption-start` 值。
- **`src/terminal.js`**：`terminalAnchors()` 的 bundled 形态锚点改为由 CLI 路径向上 4 级定位 `resources/app.asar/dsh/node_modules`（跨平台不再仅 Windows）；新增 `extractBundledTerminalModules(resources)`：纯 Node 无法穿越 Electron asar 目录时，按 asar header 白名单重建 `dsh/node_modules/{node-pty,@xterm/headless,@xterm/addon-serialize}`（native `.node`/conpty 文件取 `app.asar.unpacked`，其余按 offset/size 取 asar 并校验越界）到 `os.tmpdir()/dsh-icode-terminal-deps/<sha256(asar path+size+mtime+ABI+platform+arch)>`，`.complete` 标记幂等合并并发发布；`resolveTerminalModules` 先直接锚点，失败再接受 bundled 解包缓存锚点，仍失败给出原可读诊断。不降低 PTY 验收、不把降级当通过。
- **`tests/configuration.test.js`**：`settings persistence…` 内嵌 `EXACT_043_SETTING_KEYS`（85 个精确点分键），断言 `before.fields.length===85` 且键排序集合完全相等，不再使用 `>=83`。
- **`tests/web-layout.js`**：浏览器设置面板字段数改为精确 85 且 DOM 字段集合与 `config/settings` 返回逐项相等。
- **`tests/desktop.js`**：DSH-owned 按钮（打开右侧边栏/收起右侧边栏/新标签页）按真实 locale 接受中英可访问名（fresh isolated profile 的 DSH chrome 默认英文；插件自有中文 UI 不动）；增加仅 `DSH_ICODE_DEBUG_DESKTOP=1` 生效的按钮/DOM/错误/screenshot 诊断输出；其余断言未降低。**未修改 `tests/compat/wave1-*.test.js`**。
- **`docs/compat/WAVE1-ICODE.md`**：仅追加本节。

### 6.2 t8 findings → 修复/证据

| Finding | 状态 | 修复与真实证据 |
| --- | --- | --- |
| **F-01 / F-02（P0-04、P1-01、DSH-INT-05/10/26/28..33）** | **已关闭（代码+独立测试）** | 上列 client/panel 守卫；`node --test --test-reporter=spec tests/compat/wave1-client-guards.test.js`：**10/10 pass**（基线 1 + P0-03 1 + 守卫正例 1 + missing commandUi/contextMenus/sidebarRightTabs、malformed remote、select missing sessions.refresh/openSession、malformed loader 7 个原失败全绿）；`wave1-platform.test.js` **8/8 pass**（panel 静态审计 + 85字段锁）。真实 Web 23/23、真实 Desktop 全场景继续通过。 |
| **F-03（P0 IC-CMD-15 / diff period）** | **已关闭（真实 iCode）** | `as_diff` 显式范围校验；`wave1-icode-native.test.js` **5/5 pass**（原 `QA IC-CMD-15` `Missing expected rejection` 转为拒绝；其余 diff/quote、rollback、saveCopies、fork atSeq、审批模式/自动审核、backend/info 探针全过）。 |
| **F-04（P0 真实 Desktop E2E）** | **已关闭（受支持 Node 真实 Desktop）** | 隔离真机 DOM debug 显示 fresh profile 的 DSH chrome 为英文（按钮 aria "Open right sidebar"/"Collapse right sidebar"/"New tab"），并确认原生 caption menu host `[data-windows-menu]` 仅在根 `data-windows-sidebar-collapsed` 时移至 84px。修复 boot 镜像/恢复外层属性 + Desktop 测试 DSH-owned 按钮中英可访问名；受支持 Node v24.22.3 单独 `tests/desktop.js` exit0，并在完整 `verify --suite full --require-supported-node` 中 `entry-desktop PASS`（84,918ms）：first-run/重复安装、DSH+iCode 独立模型/工具/流/工作区、native buddy XP/回应、全屏、Ctrl+O 草稿、caption 收放 Native menu clearance/恢复、并发审批、刷新拒绝、Start 页 iCode-only 引导、文件预览、内嵌浏览器 loopback、Desktop-bundled PTY、本地文件选择/ZIP 导出、重启恢复/Ctrl+N/Ctrl+O、缺 Python 回退、卸载/原 Desktop 恢复、errors [] 全通过。 |
| **F-05（P0 真实 PTY/terminal.test.js）** | **已关闭（纯 Node 与受支持 Node 真 PTY）** | terminal.js asar 解包缓存锚点；系统 Node v24.12.0 与受支持 Node v24.22.3 下 `tests/terminal.test.js` 均真实通过（提示符/缩放/命令 11173/回显/ack/重连 screen 保留/rename/close/watch 清空）。完整受支持 Node `npm run test` 结果 **78/78 pass, 0 fail**。 |
| **F-06（P1 IC-CAP-20/IC-CMD-24）** | **已关闭（精确锁）** | configuration.test.js 锁 85 精确键集合并通过真实运行（3.2s targeted）；`wave1-platform` 静态断言通过；web-layout 浏览器组在完整 full 中 PASS。 |
| **F-07（P0-05 证据链/文档旧口径）** | **未关闭（非本轮可改范围）** | 远端 GitHub Actions 四 offline job/自托管 native runner 及 README/COVERAGE/ACCEPTANCE/ENTRY-AUDIT 旧计数属 t15/发布与 t8 证据链；本轮仅如实提供本地受支持 Node full 日志，不冒充远端。 |
| **F-08（P1-02 真实工具元数据/审批 guard/hook）** | **仍为证据缺口（未新增完整实测）** | 真实 Web `tools` 组与真实 Desktop `dsh_test_echo` 审批/拒绝/嵌套通过，但尚未用真实 `Tool.listTools` 87 工具元数据对照默认暴露面或 real each-ask/guard/hook 日志逐项验证；留 t19/t10，不以夹具/单元替代声明完成。 |
| **F-09（P1-03 私有传输白名单/7 stub 逐字段）** | **仍为证据缺口** | 真实 Web 23/23 与 Desktop 全场景通过；未新增逐个外壳 RPC method/7 stub 帧的穷尽遍历日志；留 t19/t10。 |
| **F-10（旧/未来版本真实加载及残余 Desktop-dependent）** | **部分关闭；残余如实保留** | 真实 Desktop 0.4.0-rc.2 全场景通过，关闭本轮 F-04 导致的 Desktop-dependent 阻断；真实 0.42.0/未来版整进程加载与逐导出删除真实 iframe 仍属未来兼容边界/t19。 |

### 6.3 本轮最终验证（真实命令/版本/退出码）

- **`node scripts/ci/verify.mjs --suite wave1`（系统 Node v24.12.0 诊断）**：**exit 0**；`passed 11, failed 0, warnings 1 (node-policy Node 24.12 显式 WARN), skipped/blocked 0`；offline 8/8 PASS（static-js 74、static-python 33、package 213 ZIP/212 tgz、tests-core 11、tests-ci 9）；`wave1-client-guards` 10/10、`wave1-platform-contracts` 8/8、`wave1-icode-native` 5/5。
- **受支持 Node v24.22.3 / npm 11.19.1：`node scripts/ci/verify.mjs --suite full --require-supported-node`**（`PLAYWRIGHT_MODULE=C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core`、`CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe`、无诊断 override）：**exit 0**；`passed 13, failed 0, warnings 0, skipped/blocked 0`，Result PASS。明细：offline 9项（node-policy PASS 受支持；static-js 74/static-python33/package 213 ZIP 212 tgz 两构建摘要一致/tests-core11/tests-ci9）→ **npm-test PASS 206,852ms：`tests 78, pass 78, fail 0, skipped 0`**（即 `npm run test` 相同 package script；78=原71+t6/t7新增及夹具子项；terminal 真 PTY 转绿）→ **entry-tui PASS 10,651ms** → **entry-browser PASS 536,293ms：Browser suites passed 23/23** → **entry-desktop PASS 84,918ms：真实 Windows Desktop 0.4.0-rc.2 acceptance exited 0**。无 SKIP。
- **npm 11.19.1 `npm test` 简写**：t8 首次 full 失败原因是临时官方 npm 11.19.1 内置缺少 `./commands/test` 模块（外部 npm 命令解析问题，不是 package script）；`scripts/ci/verify.mjs` 已由 t8 改为调用等价 `npm run test`（同一 `"test": "node --test --test-concurrency=3 tests/*.test.js"` script）。本轮受支持 Node full 第一次/本次运行均通过 `npm-test`，无简写错误；不修改临时 npm 安装。
- **必需离线（默认系统 Node v24.12.0，最终工作树+本报告写定后）**：`npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline` → 退出 0，passed 8/failed 0/warnings 1（node-policy 显式 WARN，不声明支持），skipped 0；`tests-core` 11/11、`tests-ci` 9/9、`static-js` 74、`static-python` 33、`package-build` 213 ZIP entries、`package-artifacts` 212 tgz members、两次构建 sha256 清单一致（文档追加不新增文件）。离线通过不外推为原生通过，原生证据以上面受支持 Node full 为准。
- **本轮未修改且未冒充**：`contract.md`、`matrix.json`、`roadmap.md`、`docs/compat/icode-gap-analysis.md`、`dsh-ecosystem-gap-analysis.md`、`README.md`、`CHANGELOG.md`、`.github/`、`dist/`。工作区仅保留本修复轮 `backend/sessions.py`、`src/{boot,client,panel,terminal}.js`、`tests/{configuration,desktop,web-layout}.js`、`docs/compat/WAVE1-ICODE.md` 改动；未提交/未推送，未发布。

## 7. t20 repair-round-3（t19 Round2 残余证据缺口补证；2027-01-01）

t19 Round2（提交 `629599f`，见 [VERIFICATION-WAVE1-ROUND2.md](VERIFICATION-WAVE1-ROUND2.md)，本轮未改写）独立复验的结论是：**F-01..F-06 已证实关闭、无 P0 产品失败**，但 F-07/F-08/F-09/F-10 残余证据缺口使 Wave 1 仍未达到完整 verified 门禁。本轮只处理 t19 残余证据缺口。**实测过程中发现一项 t19 尚未测到的真实 P1 默认暴露泄漏：真实 DSH 0.4.0-rc.2 把共享 Team 任务板的 `team_task_*` 标为 `host:'independent'`，旧默认策略因此把它们暴露给 iCode `/tools` 与模型。** 本轮修复该默认策略并加回归与真实探针；F-08 的其他真实审批 guard/hook、附件回传等仍如实未关闭。

### 7.1 本轮改动（全部在 t20 in-scope；未提交/未推送）

| 文件 | 改动 |
| --- | --- |
| `src/tools.js` | **修复真实 P1 默认泄漏**：显式 `config.tools.allow` 路径保持原语义（仅显式授权可放开非 independent 工具，用户也可显式授权 `team_task_*`）；`config.tools.deny` 仍优先。无 `allow` 的默认路径由“仅 `host==='independent'`”改为“`host==='independent'` **且** 不属于已知 DSH 共享/会话状态族”；状态 `summary` 明示 `team_task_*` 默认隐藏与显式授权规则。 |
| `tests/tools.test.js` | 默认测试注册表补入真实形状的 `team_task_create/list/get/update`（`host:'independent'`）与 `agent_teams_*`（independent）；新增 1 项回归：默认 `/tools` 仅 `demo/spare`、`execute('team_task_create')` 拒绝、显式 allow 可放开且 deny 仍胜出、即使元数据为 independent 的 session/agent_teams/terminal/ops/mcp/schedule/subagent/goal/present/read_image 等也默认隐藏。测试总数 6→7。 |
| `src/files.js` | 仅把既有私有 `fileReferences` 改为 `export` 供独立边界测试调用；无行为变化。 |
| `tests/compat/wave1-evidence.test.js`（新增） | 10 项独立残余证据测试（见 7.3）；执行真实 `src/index.js` Host apply、`src/files.js`、`src/boot.js`、`src/client.js`，针对对抗形状/故障注入断言边界、拒绝、诊断与恢复。 |
| `tests/compat/probe-real-default-tools.mjs`（新增，手动真机探针） | 用真实 bundled DSH + Chrome + iCode 启动 fixture，仅移除 fixture 的 `dsh-icode` 显式 allow 配置行，断言真实默认 `session/tools` 清单为空、bridge 为 `independent-metadata` 且无告警、`icode/runtime.dsh_tools` 为空、iCode 模型调用不含任何 `dsh_*`（尤其 `dsh_team_task_*`）；失败退出非 0。不在 `npm test` / full 自动项内。 |
| `tests/fixtures/echo/index.js`（test-only fixture） | 可选证据钩子 `DSH_ICODE_TOOL_SURVEY=<path>`：在测试工具真实 `execute` 时用 `ctx.tools.getAll()` 记录真实 registry 元数据（name/host/schema keys）；未设环境变量时零行为变化。失败写 `<path>.error` 供诊断。 |
| `scripts/ci/verify.mjs` | `WAVE1_CHECK_IDS` 增加 `wave1-evidence`，`runWave1` 追加运行 `tests/compat/wave1-evidence.test.js`；其余 check 不变。 |
| `docs/compat/WAVE1-ICODE.md` | 仅追加本节 §7；§1–§6 保持历史记录。 |

**未改动**：`tests/compat/wave1-client-guards.test.js`、`tests/compat/wave1-platform.test.js`、`tests/compat/wave1-icode-native.test.js`（QA 独立测试断言原样）；`docs/compat/contract.md`、`matrix.json`、`roadmap.md`、`icode-gap-analysis.md`、`dsh-ecosystem-gap-analysis.md`、`README.md`、`CHANGELOG.md`、`.github/`、`dist/`。`docs/compat/WAVE1-DSH.md` 同为 out-of-scope 未改，其 t6 关于默认策略的旧表述（仅 independent 即默认暴露）已被真实证据证明不充分，需由该文档 owner 更新为“independent 元数据 + 已知共享/会话状态族排除”，不能把旧句子当现行事实。

### 7.2 F-08 真实发现：DSH 元数据把共享状态工具标为 independent

1. **真实 Host 可见面基线**：在真实 DSH 0.4.0-rc.2 Host 用 `cordis_inspect` 的 `Tool.listTools` 实测返回 **87 个可见工具**（`load_workspace_dependencies, render_ui, validate_dsh_ui, write_visual_file, session_*, terminal_*, user_terminal_*, agent_teams_*, enter/exit_worktree, mcp/listMCP, remote_ssh_*, mover_*, sidebar_open, mcp__notion__load_tools, team_task_*, job_*, plugin_manager, skill, cordis_inspect, present, pwsh, write, edit, apply_patch, list_agents/wait_agent/list_subagent_models/subagent_fork, read_image, ask_user_question, goal_*, schedule_*, web_search/web_fetch, bash, ops_*, cua_run_code`）。`Tool.listTools` schema 不含 `host` 分类字段。
2. **真实 registry 元数据**：在受支持 Node v24.22.3、真实 bundled DSH 0.4.0-rc.2 + Chrome 的 `tests/web.js` 正常运行中设 `DSH_ICODE_TOOL_SURVEY`，fixture 测试工具真实 `execute` 时 `ctx.tools.getAll()` 实测：**count 6；`test_media`/`test_echo`（fixture 注册）`host:null`；`team_task_create`/`team_task_list`/`team_task_get`/`team_task_update`（DSH 内置 Team 任务板）`host:'independent'`**，定义 keys 含 `host`。插件 `apply` 时 registry 尚未加载，`getAll` 抛 `ToolRegistryUnavailableError`，故探针放在真实工具执行时并带 `.error` 落盘；在未设该 env 的正常运行时无影响。
3. **修复前真实默认探针（泄漏证据）**：`tests/fixture.js` 通常设置 `dsh-icode` `tools.allow:[test_echo,test_media]`，会掩盖默认路径；移除该整段配置后启动真实 Web 并打开 iCode：`session/tools` 默认 items 为 **4 个 `dsh_team_task_create/list/get/update`**，bridge `{mode:'independent-metadata',allow:null}`；`icode/runtime.dsh_tools` 同样含 4 个；iCode 模型调用 tools 含 `dsh_team_task_*`。这些工具读写共享 Team 任务板状态（`team_task_update` 为共享 CAS 写），旧 `allowed()` 仅凭 `definition.host==='independent'` 默认暴露，违反 `contract.md` **IC-CAP-10 / IC-EXT-05 / DSH-INT-12**“状态型工具默认 0 泄漏、仅显式白名单/安全元数据分类”的要求。合同示例名单未逐字列出 `team_task_*`，但“状态工具/等”是包含关系；这不是可忽略的示例差异。
4. **修复口径**：名称从不用于“授予”安全；默认需同时满足 `host==='independent'` 与不在已知共享/会话状态族。排除族以真实 87 工具可见面为据：前缀 `agent_teams_ team_task_ session_ terminal_ user_terminal_ remote_ssh_ mover_ subagent_ job_ ops_ schedule_ mcp__ skill_`，以及精确名（如 `enter_worktree/exit_worktree/list_agents/wait_agent/list_subagent_models/subagent_fork/read_image/ask_user_question/get_goal/create_goal/update_goal/web_search/web_fetch/bash/pwsh/write/edit/apply_patch/skill/present/plugin_manager/cordis_inspect/sidebar_open/mcp resource/cua_run_code/render_ui/validate_dsh_ui/write_visual_file`）。未知的通用/第三方 independent 工具（单测 `demo/spare`）仍可按元数据默认可用；显式 allow 可授权列表内工具（如 `team_task_create`），deny 恒优先，enabled=false/unload/abort 语义不变。
5. **修复后真实结果（可复现探针）**：`node tests/compat/probe-real-default-tools.mjs`（受支持 Node v24.22.3，真实 DSH 0.4.0-rc.2/真实 iCode 0.43.0，无 unsupported override）退出 0：`REAL_DEFAULT_TOOLS_OK {"node":"24.22.3","items":[],"mode":"independent-metadata","allow":null,"runtimeDshTools":[],"modelDshTools":[]}`。同轮 `node tests/web.js` 走显式 allow 路径仍退出 0（`iCode can see: dsh_test_media, dsh_test_echo`、`Browser OK ...`），说明加强默认策略未破坏显式授权与既有真实浏览器流程。`tests/tools.test.js` 7/7 pass。
6. **仍存边界**：真实 fixture registry `getAll` 只有 6 项，未能取得真实完整 profile 对 87 个工具逐项的 `host` 元数据，也未在真实 DSH 中逐一显式 allow 全部 87 项；因此“87 个可见名全部不在 iCode 默认清单”的完备映射尚未实测，当前实证为真实 full 可见面 87 名基线 + fixture registry 真实元数据六项 + 默认真实 `/tools`/runtime/模型零 DSH 工具。未知第三方若自报 `independent` 但内部有状态，仍可能通过默认元数据路径（名字非已知内置族），这是保守拒绝表无法证明的残余；极端收紧为“无显式 allow 默认零工具”会改变现有元数据独立分类行为，本轮未作该产品决策。真实 each-ask/guard/hook 审批链、真实 ToolFailure、真实 attachments 文本/图片/文件/offload 回传对照（F-08 其他部分）本轮未新增实测，仍为 blocked 证据缺口。**不把 F-08 或 IC-CAP-10/IC-EXT-05/DSH-INT-12 写成已 fully verified。**

### 7.3 R2-02..R2-05 残余证据映射（新增绿测仅覆盖所写边界，不外推）

| t19 残余 | 本轮新增可执行证据 | 明确未覆盖/仍 blocked |
| --- | --- | --- |
| **R2-03 / F-08（工具）** | 真实 `Tool.listTools` 87 名基线、真实 `getAll` 元数据、真实默认泄漏复现→修复→真实探针零泄漏、显式 allow 真机回归、`tests/tools.test.js` 新增回归。 | 87 名逐项 host/逐项 allow 完备映射；真实 each-ask/guard/hook；真实 attachments/ToolFailure/offload；未知第三方 independent 状态工具风险。 |
| **R2-04 / F-09（私有传输边界）** | `wave1-evidence` 用真实 `src/index.js` Host `apply` + 假 ctx/webServer：`DSH-INT-14` `/dsh-icode-view` owner 403、HTML content-type/CSP frame 策略与 resource 行为；`DSH-INT-15` upgrade 路由注册、非 owner socket 在升级前 destroy；`DSH-INT-16` `/icode/rpc` 非 owner 403、GET/非 JSON media 415、畸形 JSON/type/rpcId/method/payload 400、超过 24MiB 拒绝；`DSH-INT-33` `/icode/session.export` 非 owner/错误 method/非法 sessionId/path 参数拒绝且不接受路径。`DSH-INT-20` `fileScope` hostId/相对/工作区外/junction 逃逸拒绝；`fileRpc` 仅转发白名单只读操作、未知/aborted 拒绝；`fileReferences` 根范围+遍历/绝对路径拒绝；`binaryResponse` 保留 Uint8Array multipart 帧；`watchFiles` 帧/正常 end/可读 fail。 | 这些是真实生产模块在隔离 Node harness（假 peer/req/socket/worker）的对抗边界，不是真实浏览器/网络抓包；未做真实 `/icode/api/remote.mux` owner/非 owner WebSocket 与 7 类流逐帧遍历、未做 24MiB 真网边界字节、未做每 RPC method/每外壳 stub 逐字段穷尽遍历；真实 Host 私有协议整体及 DSH-INT-14/15/16/19/34 仍由独立 QA 按完整门禁判定，不能据此标 verified。 |
| **R2-05 / F-08·F-09（file/client 细项）** | 同文件 `DSH-INT-20` 的真实 file helpers 边界（上格）；`DSH-INT-37/27` 用真实 `src/client.js` 在 VM 注入 provider 形状：基线零 issues 且注册轨迹视图；畸形 `configForms` 诊断 `configForms` 不抛；缺 `sidebarRight` 诊断 `client.sidebarRight` 且不半注册右侧 pane slot；`sidebarRightTabs.register`/`contextMenus.register`/`sessionPanelActivities.register` 抛错时诊断且不抛。 | 仅覆盖这些具名形状/服务，未对每个私有全局逐项移除/改形做完整故障矩阵（DSH-INT-32 残余）；未做真实旧/未来版本整进程加载、ECO-01 各数据 hash/协议形状全套；Node 26.13.1 native full 未跑（t19 仅严格 offline 9/9 历史证据，官方临时二进制仍可用，留 t21/后续）。 |
| **R2-02 / F-10（boot/真实内核）** | `DSH-INT-31` 用真实 `src/boot.js` 在 VM 作 Desktop 外层：冻结 registry 或缺 `shortcuts`/dispatch/invoke 形状时 `reportCapability('shortcuts.registry',…)` 可定位诊断且不崩；有效形状下 dispatch/invoke 路由，cleanup 精确恢复原 `dispatch`/`invoke` 函数引用并删除暂存 `shortcutConfig`（新测试断言严格引用相等）。 | 真实安装 Desktop 0.4.0-rc.2 中无法对进程内快捷键 registry 注入冻结/缺形，本轮真实 VM 证明不等同真实 Desktop 故障注入；真实隔离 iframe 删除单个被用导出未做，37/37 实际运行导出快照归档未做；真实 0.42/未来版整进程加载仍未实机。 |
| **R2-01 / F-07（远端/旧口径）** | 无新增；t19 已记录远端 native job skipped（offline 4 jobs 绿 run 52992703056）。 | GitHub Actions/自托管 runner 与 README/COVERAGE/ACCEPTANCE/ENTRY-AUDIT 旧 0.42/69/83 口径属 t15/t8 发布证据链；本轮 in-scope 仅 `docs/compat/WAVE1-ICODE.md`，不能改这些文件，特此移交 owner，不声称已修。 |

补充：`wave1-evidence` 中 `boot.js`/`client.js` 确由测试 `readFileSync` 真实产品文件后在 `node:vm` 执行，不是复制伪实现；但 VM 提供的 window/React/DSH 服务是受控假对象，故只证明该模块在这些形状下的行为，不替代真实 Desktop/iframe。测试源码 10 项均可读，名称以 `R2-0x/DSH-INT-yy` 标注对应追溯。

### 7.4 本轮最终实测结果

- **必需离线（系统默认 Node v24.12.0，仅诊断；npm ci 后）**：`npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline` → **exit 0，passed 8 / failed 0 / warnings 1 / skipped 0**；warning 仅 `node-policy` 对 Node 24.12.0 的显式 WARN（不外推为受支持）；`static-js` **76**、`static-python` **33**、`package-build` **216 ZIP entries**、`package-artifacts` **215 tgz members**、`package-reproducible` 两次 sha256 清单完全一致、`tests-core` **12**（client+tools7+compat）、`tests-ci` **9**。
- **`node scripts/ci/verify.mjs --suite wave1`（系统 Node v24.12.0 诊断）**：**exit 0，passed 12 / failed 0 / warnings 1 (node-policy) / skipped 0**；offline 8/8；`wave1-client-guards` **13/13**（既有 QA 断言未改）；`wave1-platform-contracts` **8/8**；`wave1-icode-native` **5/5**（真实 iCode 0.43，约 27.1s）；本轮新增 `wave1-evidence` **10/10**。
- **独立单测**：`node --test --test-reporter=spec tests/tools.test.js` → **7/7 pass，exit 0**；`tests/compat/wave1-evidence.test.js` 单跑与本轮 wave1 内均 **10/10，exit 0**。
- **受支持 Node v24.22.3 真机探针**（`PATH` 指向官方临时 Node v24.22.3/npm11.19.1；`PLAYWRIGHT_MODULE=C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core` 1.66.1；`CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe`；真实 DSH Desktop/bundled CLI 0.4.0-rc.2；真实 iCode 0.43.0；未设 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE`）：`node tests/compat/probe-real-default-tools.mjs` → **exit 0，`REAL_DEFAULT_TOOLS_OK`**（见 7.2 第 5 点）；`node tests/web.js` → **exit 0**，输出 `iCode can see: dsh_test_media, dsh_test_echo`、`Browser OK: tabs, DSH + iCode chat, tool approval / rejection, reload, native CLI import and continuation`（显式 allow 真机回归通过）。
- **本轮未重跑**：受支持 Node 的 `verify full` 13 项、完整浏览器 23/23、真实 Desktop E2E、Node 26.13.1 native full。t19 在 `8ebc672` 上的 full exit0/13 PASS、浏览器 23/23、Desktop PASS、Node26 严格 offline 9/9 为历史证据；本轮改动按上面针对性真机探针/Web 标准/单测/离线/wave1 复核，**不宣称本轮自己重跑了完整 full**。
- **未提交/未推送**；未引入新依赖或秘密；`.local` 等测试临时产物不保留。工作区 t20 变更路径：`src/tools.js`、`src/files.js`、`tests/tools.test.js`、`tests/fixtures/echo/index.js`、`tests/compat/wave1-evidence.test.js`（新）、`tests/compat/probe-real-default-tools.mjs`（新）、`scripts/ci/verify.mjs`、`docs/compat/WAVE1-ICODE.md`。
