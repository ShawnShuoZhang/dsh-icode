# iCode 全能力覆盖与真实缺口审计（t2）

- 审计对象：`D:\dsh-icode`，业务代码基线 `c1e56ad9e8a425064f017028a08cf1bb07862b06`（其后仅新增 `docs/compat/` 文档，`backend/`、`src/`、`tests/` 与审计副本逐文件比对只有 `.pyc` 差异）。
- 审计日期：2026-12-31（Asia/Shanghai）。任务：`t2`，执行成员 `icode-specialist`。
- 方法：通读 `README.md`、`docs/COVERAGE.md`、`docs/ENTRY-AUDIT.md`、`docs/DETAIL.md`、`docs/ACCEPTANCE.md`；逐文件阅读 `backend/*.py`（28 个文件）与 `src/*.js` 关键路径；把文档声明当作待验证假设，不当作事实；在隔离临时副本中执行 `npm test` 与 `npm run test:tui` 的真实等价命令；对失败原因用已安装的 iCode 0.43.0 做只读反射（签名/dataclass 字段/模块位置）和两个后台探针（`probe-subagent`）。
- 范围限制：本报告只新增 `docs/compat/icode-gap-analysis.md`；未修改业务代码、测试、配置、依赖或团队状态。浏览器组（`npm run test:browser`）与 `npm run test:desktop` **未在本机执行**，原因见 §1、§2.3；它们的所有“通过”在本文中只记为“文档声称 / 需验证”。
- 证据等级记号：**A** = 本次实测（命令、探针或真实基线）；**B** = 对真实安装的只读反射（签名、字段、模块路径）；**C** = 源码静态推断（未运行复现，需验证）；**D** = 仅文档声称或只有不可在本机运行的测试。

---

## 0. 给兼容性合同抽取用的摘要

### 0.1 一句话结论

实现面很宽（28 条主命令、5 个别名、22 条扩展命令以及大部分后端能力都有真实代码与回环测试），**但当前仓库不能宣称兼容本机真实安装的 iCode 0.43.0**：隔离基线上 `npm test` 为 **71 项 / 58 通过 / 13 失败 / 0 跳过**，其中 10 项是产品与 0.43.0 的真实接口漂移（6 项为两个 P0 阻断根因）加 4 项测试夹具仍写死 0.42.0 已移除的子 Agent 工具名，另有 3 项是验收环境缺少文档要求的 DSH Web 0.4.0-rc.1。TUI 原生对照 `npm run test:tui` 在 0.43.0 上 **通过**。Web/Desktop 两个前端层在本机无法按文档版本复测。

### 0.2 优先缺口 Top 12（按优先级；合同可直接抽取）

| ID | 级别 | 缺口 | 核心证据（等级） | 建议验收场景 / 测试 ID |
| --- | --- | --- | --- | --- |
| BLOCK-ENV-01 | P0（验收阻断，非代码缺陷） | 文档验收版本与本机真实安装全面错位：文档要求 iCode 0.42.0 / DSH Desktop 0.4.0-rc.2 / DSH Web 0.4.0-rc.1 / Node 26.13.1；本机是 iCode 0.43.0 / Desktop 0.3.0-rc.1 / 无 DSH Web 安装 / Node 24.12.0 | A+B+C，§1 | `IC-ENV-MATRIX-01`：兼容矩阵每一格写明实测版本；未在真实版本运行的层只能标“未验证”；文档不得再写 0.42.0 的通过结论为当前安装结论 |
| GAP-P0-01 | P0 | iCode 0.43.0 把 diff/回滚私有助手从 TUI 模块移到 `chrys.service.mutations.*`，插件仍导入旧路径：`/diff` 整条链路、`/rollback` 文件预览/恢复、`/fork` 指定较早轮次裁剪、工作流运行回滚/文件差异全部报 ImportError | A+B：`native:70`、`native:43`、`workflow:168` 实测失败；`sessions.py:77-78,182-184,373-385`；0.43 新位置签名兼容（B） | `IC-DIFF-ROLLBACK-043`：在 0.43 上 `/diff` 按轮次列出文件并选行引用；消息撤回/`/rollback` 预览、恢复所选文件、另存副本；`/fork atSeq` 指定较早轮次只裁剪新分支；工作流 run 恢复文件；拒绝过期/缺备份路径（§5 GAP-P0-01 给出完整步骤） |
| GAP-P0-02 | P0 | `SetApprovalMode(..., persist=False)` 在 0.43 已是非法关键字；宿主已启动后切换审批模式（`/approval manual/auto/bypass`、`/permission icode-auto/icode-bypass` 确认、DSH 底部权限选择、恢复会话后的切换）全部抛 `TypeError` | A+B：`native:147`、`ownership:61`、`review:63`；`sessions.py:231-241,584-585`；`main.py:360-370`；0.43 签名为 `reserve_write`、无 `persist` | `IC-APPROVAL-MODE-043`：已有一轮对话且 host 存活的会话，依次切 manual→auto→bypass→manual，每次读回 `permission` 投影与 `host.engine.approval_mode`；自动审核仍可转人工、超时仍拒绝；明确“仅本会话”与“写默认”的语义并验证不误写 iCode 默认配置 |
| GAP-P1-03 | P1（发布门禁与覆盖失真） | 测试夹具把 0.42 的 `explore_agent` / `general_agent` 当作可直接调用的工具名；0.43 已统一为 `sub_agent(action=...)`。4 项测试因此在 0.43 失败；但探针证明插件对 0.43 新工具的事件投影与嵌套 DSH 工具桥接实际可用 | A：`activity:119`、`activity:142`、`ownership:104`、`workflow:209` 失败；`tests/fixture-model.js:32-37`、`tests/activity.test.js:123-131,151-160`、`tests/ownership.test.js:115-121`、`tests/workflow.test.js:216-235`；探针 A：`sub_agent(action=start,profile=general_agent,prompt=tool-test child)` 后子请求工具含 `dsh_test_echo`、出现 `approval/request.toolName=dsh_test_echo`、`monitor.events` 含 `origin=sub_agent, agent_name=General Agent, tool_name=general_agent` | `IC-SUBAGENT-043`：夹具改为 0.43 `sub_agent`；验证子 Agent 事件 `InvocationStarted/ToolCallStart` origin=sub_agent、子失败暂停/重试/中止、嵌套 DSH 工具仅在勾选时可选且经 iCode 审批、release 后失效；断言不得只照抄旧工具名 |
| GAP-P1-04 | P1 | 并发死锁：`session/fork` 在持 `chat.lock` 时调用 `app.refresh()` 申请全局 `creation` 锁；`workspace/*` 编辑先持 `creation` 锁再逐个 `await chat.lock.acquire()`。两者并发互相等待，无超时 | C：`backend/main.py:94,401-403,489-490`、`backend/sessions.py:372-375`、`backend/workspaces.py:274-281` | `IC-CONC-FORK-WS`：先发 fork（含 atSeq 与当前轮两种）同时发 `workspace/updateEnvironment`、`workspace/rename` 或 `workspace/delete`；5 秒内两者都返回且数据一致；补反向顺序；不得出现永久 pending |
| GAP-P1-05 | P1 | 原生键位编辑器状态 1.8 秒空闲即被后端关闭；下一次 Vim/Emacs 按键得到“键位状态已过期”，前端捕获后强制退回 standard、清空待处理按键并丢失本次输入；16 个缓冲上限还会跨会话淘汰最旧编辑器 | C：`backend/draft_keys.py:132-144,139-140`、`src/editor-keys.js:76-97` | `IC-EDITOR-IDLE-STATE`：Vim 普通模式停 2.5 秒后按 `x` 仍删字符且保持 Vim；插入模式停 2.5 秒后继续输入不丢字；两个会话交替编辑互不淘汰；IDLE 过期应透明重建状态或明确提示而非丢键 |
| GAP-P1-06 | P1 | Web 入口在真实安装上不可运行：`findCli()` 只接受 `@deepseek-ai/dsh@0.4.0-rc.1` 的模块解析、全局目录或精确版本 npx 缓存，本机没有该包，只有 Desktop 0.3.0-rc.1 自带 CLI；`npm start`、`test:browser`、终端 PTY（Web）等依赖它 | A：`tests/launcher.test.js:11,28`、`tests/terminal.test.js:7` 均以同一错误失败；`scripts/dsh.js:8,13-34`、`scripts/start.js:28-39`、`src/terminal.js:74`、`README.md:38,49`、`docs/ACCEPTANCE.md:3,7` | `IC-LAUNCH-REAL-INSTALL`：在仅安装 Desktop 与 iCode 的真实机或已装 0.4.0-rc.1 的隔离机上 `npm start -- --port 0` 输出可打开的所有者地址；`start.cmd`/`--install-web`/`test:browser` 不依赖隐藏的 npx 缓存；版本不匹配时给出可操作诊断而非泛化失败 |
| GAP-P1-07 | P1（环境/发布门禁） | 系统 Node 24.12.0 不满足 `package.json` engines `^24.22.3 \|\| >=26.13.1`；Desktop 自带 Node 24.22.3 达标但本次未通过桌面入口运行测试。没有证据表明 58 项通过依赖新 API，也没有在受支持 Node 上重跑的证据 | A+C：`package.json:36`；§1、§2 | `IC-ENGINE-NODE`：在 Node 24.22.3 与 26.13.1 各跑 `npm test`、`test:tui`、browser 至少主流程；记录 engines 不满足时的安装/启动行为（当前未强制） |
| GAP-P1-08 | P1 | 兼容层深度依赖 iCode 私有/内部模块：后端有 **186 条** `from chrys... import` 语句，直接使用 `ChrysSessionHost`/engine 私有成员、Textual 内部编辑器、TUI 对话框助手、CLI 私有函数与 dataclass 字段；无启动期版本门禁或能力探测，漂移只在用户触发功能时以原始 Python 异常暴露 | B：静态逐个导入检查，0.43 上 5 条属性缺失（`engine.py:13` 的 `session_host` 为包属性延迟加载误报，实际可用；其余 4 条在 `sessions.py:77,182-184`）；A：另有两处测试未覆盖到的函数签名变化（`SetApprovalMode`）；重点位置 `backend/main.py:2-40`、`backend/engine.py:8-15,35-44,75-76,315-316`、`backend/flows.py:10-29`、`backend/draft_keys.py:6-10`、`backend/configuration.py:12-25`、`backend/resources.py:9-20,53-64`、`backend/themes.py:4-10`、`backend/reports.py:106-135,183-266`、`backend/tools_bridge.py:13-47` | `IC-PRIVATE-API-CONTRACT`：为 0.43.0（并允许将来 N+1）建立导入/签名/字段契约冒烟；`backend/info` 暴露兼容状态；启动或首用时发现漂移给可操作提示；每项私有调用至少有 1 个真实版本测试 |
| GAP-P1-09 | P1 | 长时管理命令的取消/超时语义不闭合：前端对非 `long` RPC 45 秒、`long` 120 秒自动 abort，仅停止等待、原生操作继续；后端 `manage/run` 前台路径与 `admin()` 无超时，只有显式 `background:true` 才有 job 句柄可 poll/cancel。超过 120 秒的插件/RSI 操作会变成浏览器不可追踪、不可取消的写入 | C：`src/boot.js:227-240`、`src/worker.js:139-145`、`backend/management.py:43-66,233-245`、`backend/main.py:510-522`；`docs/DETAIL.md:166` 仅提示“可能仍会完成” | `IC-MANAGE-LONGTASK`：模拟 admin 子进程睡眠 >120 秒：前台调用应在超时前返回 `{job}` 或可查询状态；取消必须终止子进程且不留下写入；超时后 UI 可 poll/cancel 而非无句柄；覆盖 `manage/plugin` 确认、`rsi optimize`、`config/checkConnection` |
| GAP-P1-10 | P1 | 审批/提问存在两条答复路径且校验不一致：DSH 原生瀑布卡片经 `$events/result → Chat.answer` 直接组装 `AskUserAnswer`，不调用 iCode `validate_ask_user_answers`，会接受未知选项、单选多值、未答项；`session/respond` 路径则调用校验 | C：`backend/engine.py:471-490,500-527`、`backend/interactions.py:167-172`；真实 0.43 路径 `approval/request` 由 `ask` 发出（探针 A），说明该路径可达 | `IC-ANSWER-VALIDATE`：经 `$events/result` 提交单选两值、伪造选项标签、缺答、空白自定义；应与 `session/respond` 同规则拒绝或规范化，且 `pending` 不丢失；合法单选/多选/自定义仍通过 |

> 说明：GAP-P1-03 不是“产品桥接失效”的证据。探针证明用 0.43 新工具名时事件与嵌套审批正常；它是**测试与文档仍以 0.42 工具契约为准**造成的假红与覆盖缺口。其余 P0/P1 是真实阻断或源码可证的缺陷。

### 0.3 覆盖较薄弱的路径（按风险排序）

1. **Web 与 Desktop 前端层（client.js/boot.js/composer.js/views.js/panel.js 等约 5k 行）**：唯一证据是文档声称在 0.4.0-rc.1/rc.2 + Chrome 158 跑过 23 组浏览器测试和真实 Desktop 测试；本机缺 DSH Web 0.4.0-rc.1，Desktop 实测版本 0.3.0-rc.1 与文档不符，**零组本次复现**。这是最大覆盖空洞。
2. **真实终端与系统集成**：PTY 测试依赖 DSH Web（本机因 `findCli` 失败未跑）；`openFolder`/`openTerminal` 只检查传给本机 API 的参数并在系统调用前拦截（`docs/ENTRY-AUDIT.md:37`、`docs/ACCEPTANCE.md:81` 自认未实际弹出窗口）；无 macOS/Linux 桌面验收（`docs/ACCEPTANCE.md:24`）。
3. **文件差异与回滚数据正确性**：0.43 下 P0 阻断；即使修复，外部改动/移动依赖/备份缺失/二进制/超大文件仅在 0.42 文档有部分验证，0.43 上为零。
4. **审批模式、自动审核竞态与超时**：活动宿主切换 0.43 全断；仅“新会话未启动宿主前切 auto”“自动通过”“人工超时”3 项通过；“judging 时人工拒绝早于自动通过”的用例因 `persist` 在到达该竞态前失败。
5. **工作流深层路径**：9 项中 7 通过、1 P0 导入失败、1 夹具漂移。第三方 Python 定义预览执行、包成员检查、七阶段校验、问题/重试、历史/回滚仅部分实测；真实第三方/付费 RSI/远程 MCP 从未验证（文档自认）。
6. **并发与长任务**：无 fork×工作区、超时后孤儿写入、后台管理任务重启丢失、worker 崩溃时工具桥挂起的测试。
7. **编辑器键位状态机**：后端单测通过，但 1.8 秒空闲/缓冲淘汰/输入法组合字符未覆盖；浏览器编辑器测试本机未跑。
8. **可访问性、窄屏、中文特殊字符**：320/390 等宽度只有浏览器文档结论；后端 UTF-8 边界（归档 64 KiB、搜索）通过，但引用截断的半字符丢弃、emoji/组合字符键位、Windows 保留文件名缺测试。
9. **原生 TUI 逐项对照**：`test:tui` 在本机 0.43 通过，但只核对可见标签、聊天/工作流、七侧栏、六设置分组、快捷键与中断继续，不等于每个参数/设置项/主题组合。

---

## 1. 本机真实环境（只读核查，A/B）

| 组件 | 真实安装与版本 | 来源/证据 | 文档声称 | 判定 |
| --- | --- | --- | --- | --- |
| iCode 核心 / TUI | `iCode-TUI 0.43.0`，`chrys.__version__ == "0.43.0"` | uv tool 环境 `%APPDATA%\uv\tools\icode-tui`（`uv-receipt.toml`：requirement `icode-tui`，入口 `icode.exe`）；`Lib/site-packages/icode_tui-0.43.0.dist-info/METADATA`；`chrys` 包实际导入版本 | `README.md:49`、`COVERAGE.md:3`、`ACCEPTANCE.md:3`、`ENTRY-AUDIT.md:3`：iCode **0.42.0** | **错位**：真实版本高一个小版本；多个内部模块重命名/签名变更已实证。文档结论只适用于 0.42.0 |
| iCode 运行 Python | CPython **3.14.9**（uv 管理，`cpython-3.14.9-windows-x86_64-none`），`icode-tui` 要求 `Requires-Python >=3.14` | `pyvenv.cfg`；METADATA；`python.exe -I` 导入得到 0.43.0 | 文档未给 Python 版本 | 后端与夹具测试使用该 3.14.9，成功导入并跑完 71 项 |
| 系统 Python | **3.12.2** | `where.exe python` → `C:\Users\Shawn\AppData\Local\Programs\Python\Python312\python.exe` | — | 只能运行打包脚本等纯标准库脚本，不能导入 `chrys`（Requires-Python>=3.14）；`DSH_ICODE_PYTHON` 不应指向它 |
| DSH Desktop | 可执行文件 `D:\Users\Shawn\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe`；asar `package.json`：`@deepseek-ai/dsh-desktop 0.3.0-rc.1`；内置 `@deepseek-ai/dsh(-base/-web-app/-desktop-host/-client-ui-primitives/-client-ui-sidebar)` 均 **0.3.0-rc.1**；`runtime/versions.json`：node 24.22.3 / pnpm 11.28.5 | 解析 `resources/app.asar` 头部读取真实 manifest（B）；进程为运行中的 Desktop；环境变量 `DSH_PROFILE=desktop` | `README.md:49`、`ACCEPTANCE.md:3,13`：Desktop **0.4.0-rc.2**、内置 Node 24.22.3、pnpm 11.28.5 | **错位**：实际 0.3.0-rc.1。插件客户端使用 0.4 的 remote/slots/commandUi/sidebarRightTabs 等宿主 API（`src/client.js:299-500`），是否在 0.3.0-rc.1 可加载**需验证**；本次未启动或操作真实桌面应用 |
| DSH Web | **未找到 0.4.0-rc.1 或任何可用的 `@deepseek-ai/dsh` npm/CLI 安装**：`scripts/dsh.js` 的 `findCli()` 实测抛 `未找到 DSH…或安装 @deepseek-ai/dsh@0.4.0-rc.1`；全局 npm 只有 `@playwright/cli`；npx 缓存是 MCP/Playwright 包；web profile 的 bundles 无 dsh-icode | A：`node -e import('./scripts/dsh.js').then(m=>m.findCli())`；`%APPDATA%\npm`、`%LOCALAPPDATA%\npm-cache\_npx`、`~/.dsh/profiles/web` 枚举 | `README.md:38,49`、`ACCEPTANCE.md:3,7`：DSH Web 0.4.0-rc.1 已验收 | **缺失**：Web 启动、23 组浏览器测试、终端测试的 3 个失败均由此解释（环境问题） |
| 系统 Node / npm | **v24.12.0**（`D:\Program Files\nodejs\node.exe`，V8 13.6）/ npm 11.6.2 | `node --version` | `README.md:49`、`ACCEPTANCE.md:3`：Node **26.13.1** | **不满足** `package.json:36` engines `^24.22.3 \|\| >=26.13.1`。属于环境不符，不等同产品缺陷；未在受支持 Node 上复测 |
| Git / Chrome / Playwright | Git 2.45.1.windows.1 可用；Chrome/Playwright 浏览器组未启动 | `git --version` | Chrome 158.0.8127.108 | 浏览器未跑；**需验证** |
| 工作区依赖 | `node_modules/ws` 存在（8.23.4，bundled）；`package-lock.json` lockfileVersion 3 | 目录检查 | `README`：ZIP 含依赖，源码 `npm ci` | 测试可用；`dist/` 不存在，ZIP 打包未在本次审计 |

**环境结论**：本机不是文档所称的验收环境。它是一个“真实但更新的 iCode 0.43.0 + 更旧的 Desktop 0.3.0-rc.1 + 缺失的 DSH Web + 低于 engines 的系统 Node”的组合。正是这个组合暴露了 iCode 版本漂移；Web/Desktop 层由于宿主版本不匹配不能被判定通过。

---

## 2. 本机隔离基线测试（A）

### 2.1 执行方式与结果

- 把仓库（不含 `.git`、`.agent-teams`）复制到系统临时目录 `…\Temp\icode-audit-1979\repo`；在副本中执行与 `package.json:34` 等价的 `node --test --test-concurrency=3 tests/*.test.js`（系统 Node 24.12.0）。所有夹具/会话/配置写入临时目录；未触碰工作区业务文件或真实 iCode 配置。
- `npm test` 等价结果（Node test runner 汇总）：**tests 71，pass 58，fail 13，cancelled 0，skipped 0，duration_ms 665922.78**（约 11 分钟，3 并发、与其他进程共享机器）。13 项失败意味着门禁失败。
- `npm run test:tui` 等价 `node tests/tui.js`（使用已安装 0.43.0 的 3.14.9 解释器与真实 Textual 无窗口应用）：**exit 0**，输出四段：28 物种原生待机/眨眼/抚摸帧逐字节一致；真实聊天、审批选择器、输入区、模型、Agent、工具、撤回与功能键；工作区/对话目录/任务/上下文/钩子/调试/伙伴侧栏页；工作流、斜杠列表、六个设置分组、队列、中断与继续。结论：**原生 iCode TUI 在 0.43.0 可用，对照夹具通过**；这不代表插件投影通过。

### 2.2 13 项失败逐条归因

| # | 测试（文件:行） | 本机错误 | 归因 | 级别与影响 |
| --- | --- | --- | --- | --- |
| 1 | `tests/activity.test.js:119` 实时待办/原生子 Agent/休眠中断 | `assert.ok(...InvocationStarted origin==='sub_agent' tool_name==='explore_agent')` 失败 | 夹具在父轮直接让模型调 `explore_agent`；0.43 主模型工具表已无该工具，只有统一 `sub_agent`，请求被 iCode 以工具错误拒绝。探针证明 `sub_agent(action='start',profile='general_agent',…)` 时 `InvocationStarted origin=sub_agent / tool_name=general_agent` 被 `Activity.observe` 正确投影 | **夹具漂移（GAP-P1-03）**，非产品事件投影失效；“live to-do”“skip sleep”部分在该用例内未完整走完 |
| 2 | `tests/activity.test.js:142` 429 跳过/子调用失败暂停与恢复 | `Timed out waiting for child pause` | 同一用例后半改调 `explore_agent`；前半 `skipRetry` 已通过。0.43 统一工具后子调用暂停/恢复事件是否等价**需重写夹具后验证** | 夹具漂移；`child pause` 在 0.43 上未证实 |
| 3 | `tests/launcher.test.js:11` 启动器解析 DSH Web/临时 overlay | `未找到 DSH…@0.4.0-rc.1`（`scripts/dsh.js:34`） | 环境无该包（§1） | 环境阻断；Web 启动器未实测 |
| 4 | `tests/launcher.test.js:28` Desktop 只用内置 CLI/尊重 DSH_HOME | 同上 | 环境 | 环境阻断 |
| 5 | `tests/native.test.js:43` 原生恢复目录另存原文件不改工作区 | `cannot import name '_entries_for_target' from 'chrys.app.tui.screens.diff.rollback_modal'` | **产品 P0**（GAP-P0-01） | `/rollback` 文件预览/另存/恢复不可用 |
| 6 | `tests/native.test.js:70` 原生 fork、确认回滚、分支独立、重试守卫、clear | `cannot import name 'load_diff_entries_by_period' from 'chrys.app.tui.screens.diff'` | **产品 P0**（GAP-P0-01） | `/diff` 与依赖它的回滚/裁剪/测试链不可用 |
| 7 | `tests/native.test.js:147` 工作区根、切换 Agent、审批模式、重载、移动会话 | `SetApprovalMode.__init__() got an unexpected keyword argument 'persist'` | **产品 P0**（GAP-P0-02） | 宿主存活时切换审批模式失败；这条用例其余断言（工作区根/Agent/重载/移动）未全部完成，不能记通过 |
| 8 | `tests/ownership.test.js:61` 两个独立 host 释放/续用同一原生会话 | 同上 `persist` | **产品 P0**（GAP-P0-02） | 交接/续用流程中模式切换失败 |
| 9 | `tests/ownership.test.js:104` DSH 工具按会话选择、嵌套共享释放失效 | `Timed out waiting for sub-agent approval` | 夹具第 117 行调已移除的 `general_agent` 工具名；探针确认 0.43 用 `sub_agent` 时子请求工具表含 `dsh_test_echo`、出现 `approval/request`（hits 仍 0 待批准） | **夹具漂移（GAP-P1-03）**；嵌套桥接在 0.43 上获正向探针证据，完整“批准→执行→release 失效”断言仍需迁移测试 |
| 10 | `tests/review.test.js:63` judging 时人工先拒绝 | 同上 `persist`（该测试先完成一轮使 host 存活，再切 auto） | **产品 P0**（GAP-P0-02） | 自动审核竞态用例被前置阻断，0.43 上未验证 |
| 11 | `tests/terminal.test.js:7` 真实工作区 PTY | 设夹具前 `findCli()` 失败 `未找到 DSH…` | 环境（Web CLI 缺失，`src/terminal.js:74` 亦依赖 findCli） | Web 终端在本机未验证 |
| 12 | `tests/workflow.test.js:168` 原生 Agent 工作流审批、写文件、导出轨迹、按 run 恢复文件 | `cannot import name 'load_diff_entries_by_period' from 'chrys.app.tui.screens.diff'` | **产品 P0**（GAP-P0-01） | 工作流差异/回滚/恢复链不可用 |
| 13 | `tests/workflow.test.js:209` 工作流 Agent 审核与嵌套子 Agent DSH 工具 | 第 235 行 `pending?.tool` 实际 `undefined`，期望 `dsh_test_echo` | 夹具第 216 行仍用 `general_agent`；探针 A 用 `sub_agent` 后子 Agent 审批工具名正确 | **夹具漂移（GAP-P1-03）**；工作流嵌套共享需迁移测试复验 |

**归因合计**：P0 产品接口漂移 3 项（#5、#6、#12 同一根因；#7、#8、#10 同一根因）；夹具/测试契约漂移 4 项；环境 3 项。`npm test` 的 Node 24.12.0 并非这些失败的原因：失败堆栈是明确的 Python 导入/签名/断言，且纯 Node 测试（`client`、`tools`）与 58 项集成用例在 24.12 上通过。

### 2.3 只读反射与探针证据（B/A，不写工作区）

- 导入面静态核对：解析 `backend/*.py` 的 186 条 `from chrys... import ...`，对已安装 0.43.0 逐名检查。仅 `chrys.app.tui.screens.diff.load_diff_entries_by_period` 与 `chrys.app.tui.screens.diff.rollback_modal.{_entries_for_target,filter_and_dedupe_entries,plan_for_target}` 缺失；`engine.py:13` 的 `from chrys.orchestration import session_host` 属子模块延迟属性，实际引擎测试通过。**名字存在不代表签名稳定**：`SetApprovalMode` 名字存在但签名已变，只有运行测试能抓出。
- 0.43.0 新位置与签名（B，全部与旧调用方式兼容）：`chrys.service.mutations.diff.load_diff_entries_by_period(state_store, session_id, cwd, *, mutations_data=None, include_content=True)`；`chrys.service.mutations.rollback_entries._entries_for_target(tracker, target_turn, cwd, *, plan=None)`；`chrys.service.mutations.rollback_entries.filter_and_dedupe_entries(entries)`（`diff_entries` 亦导出）；`chrys.service.mutations.rollback_preview.plan_for_target(tracker, target_turn)`。
- 0.43.0 `SetApprovalMode` 字段 `event_id, timestamp, session_id, mode, reserve_write, result`；无 `persist`。官方 TUI 通过 `reserve_write` 回调与 `ApprovalModes.set_mode(mode, save_default=...)` 控制是否写默认（`chrys/sdk.py`、`chrys/app/tui/screens/main/screen.py`）。插件旧代码的 `persist=False` 意图是仅改本会话；新 API 下应不传 `reserve_write` 或使用等价会话级路径，并单独测试默认写入语义。
- 0.43.0 子 Agent：`sub_agents/dispatch.py` 的 `SubAgentInput {action: start|cancel|list, profile, prompt, run_id}`，主模型工具表只暴露 `sub_agent`；profile 别名仍是 `explore_agent`/`general_agent`（内置 Code.yaml）。`InvocationStarted` 字段含 `origin/tool_name/agent_name/parent_call_id/opening_prompt/asynchronous/follow_up_of`；实际探针：
  - 父轮 `sub_agent(action="start", profile="general_agent", prompt="tool-test child")`；
  - 调用记录 3 次模型请求：主请求含 `sub_agent` 与 `dsh_test_echo`；子请求（model `ic-test`，带 `<system-reminder>` 与 `<available_skills>`）工具列表含 `dsh_test_echo`，未含 `sub_agent/ask_user/todo_write` 等继承排除项；
  - 帧流出现 `approval/request {toolName:'dsh_test_echo'}`、`icode/pending=1`、`icode/notification approval_required`；
  - `monitor.events` 序列 22–26 包括 `InvocationToolCallStart(turn, tool_name=sub_agent?)`、`InvocationStarted(origin=sub_agent, invocation=b401…, parent=d4d1…, agent_name=General Agent, tool_name=general_agent, text=tool-test child)`、`InvocationProgress`、子 `InvocationToolCallStart(origin=sub_agent, tool_name=dsh_test_echo?)`；`hits=0`（等待审批，符合预期），`paused={}`。
  - 结论：活动宿主的事件投影（`Activity.observe`）与 `register_child_provider` 在 0.43 统一工具下工作；测试只需改用新调用形态并补完整批准/释放断言。**`activity:142` 的子失败暂停/恢复尚未探针验证 → 需验证。**
- `AgentRuntimeDetails.model`（0.43）声明为“非敏感”：仅 `profile_id,name,provider,api_style,model_id,max_context_tokens,base_url,stream,vision,selection_source`，且 `backend/reports.py:337` 还移除 `base_url`；未发现 `runtime` 泄漏 `api_key`/headers（B）。证据强度高于文档。
- 0.43 持久化设置字段实测 **85**（`specs_by_field(Settings)` 且 `persist`）；主斜杠注册实测 **28** 个名称与 0.42 一致，别名仍含 `config/agent` 等。
- `buddy` 相关私有函数（`_recent_conversation(None)` 返回空串、`_HISTORY_MESSAGES`、动画常量等）在 0.43 仍存在，28 物种/XP/角色/回退 4 项实测通过。

### 2.4 未执行项（需验证，不是通过）

- `npm run test:browser`（23 组）：未执行。原因：`tests/web.js:21-25` 通过 `findCli()` 启动真实 DSH Web 并需 Chrome/Playwright；本机无 DSH 0.4.0-rc.1，且会与用户/其他成员正在运行的服务争用。文档中的 23 组结果（`docs/COVERAGE.md:92-105`、`docs/ACCEPTANCE.md:26-70`）本次全部记为 **D**。
- `npm run test:desktop`：未执行，以免启动/退出真实 Desktop、改动其用户数据或干扰当前会话；且实际安装版本是 0.3.0-rc.1，不是文档 0.4.0-rc.2。`tests/desktop.js` 使用独立 Electron 用户数据目录的设计只能从代码/D 得知，本次未复现。
- 外部模型、远程 MCP、付费 RSI、第三方真实插件：未连；文档已将其列为边界（`docs/COVERAGE.md:113`）。

---

## 3. 能力覆盖矩阵（每个被审能力：实现位置 + 测试证据 + 结论）

结论图例：✅ 本机 A 实测通过；⚠️ 部分通过/有前置阻断；❌ 本机实测失败；D = 仅文档声称或依赖未运行测试，需验证。

| # | 能力域 | iCode 原生基准（0.43 实际情况见 §2.3） | dsh 实现位置 | 测试证据与本次结论 |
| --- | --- | --- | --- | --- |
| 1 | 一级入口/双后端切换（DSH↔iCode、状态隔离、失败回退） | 独立 TUI；插件用 `ChrysSessionHost` | `src/boot.js:262-327`（iframe、inert、失败回 DSH）、`src/client.js:271-283,298-501`（Tabs/DB 按钮、slots）、`src/index.js:116-199`（owner 校验、rpc、ws）、`scripts/start.js`、`scripts/desktop.js` | `client.test.js` 2 项 ✅（静态解析/owner 注入）；`launcher.test.js` 2 项 ❌ 环境；Desktop/Web 切换、恢复上次后端、并发蓝点 = D（`web.js`、`tests/desktop.js` 未跑）。**结论 ⚠️：后端传输有实测，桌面/浏览器入口未复现且真实 Desktop 版本不符** |
| 2 | 主命令/别名/扩展命令/斜杠目录、`/man`、提示快捷方式/技能/插件命令动态清单 | `MainSlashCommandRegistry` 28 条 + 别名；prompt shortcuts/skills/plugins | `backend/commands.py:14-70,80-95,98-125,128-133,136-165,168-230,233-250`；前端 `src/panel.js:487-535`、`src/client.js:449-464` | `activity.test.js:285-303` ✅：`/man` 28 条、body 非空、全部别名与 22 扩展在 `commands/list`、21 个面板入口可达、原生 registry 匹配；`configuration.test.js:159-193` ✅ 快捷提示/技能；浏览器 55 名逐一执行（`web-commands.js`）= D。**结论 ✅ 注册层完整；执行语义见具体行** |
| 3 | 会话生命周期：新建/清除/退出/恢复/重命名/归档/删除/列表（`/new` `/clear` `/exit` `/resume` `/sessions` `/rename`） | 原生 state store 会话历史；`update_session_titles`、删除 | `backend/commands.py:181-200,205-207`；`backend/sessions.py:339-352,509-530,568-572`；`backend/main.py:243-265,326-335,487-488`；`backend/handoff.py:71-90,93-104`；UI `src/views.js`、`src/panel.js`、`src/pages` | `refinements.test.js:169-200` ✅：id/resume/轮数/大小、自定义标题→清空恢复自动、基本 fork、`identity` 拒绝未确认 openFolder/openTerminal、release 后重开；`activity:285` ✅ `/resume` `/copy all` `/new` `/rename`；`/exit` 仅面板契约（网易文档 D）；`/clear` 的后端 `remove+create` 无单元直接断言，仅浏览器 D。**结论：恢复/标题实测通过；清除/退出/归档 UI 需浏览器复测** |
| 4 | 分支 `/fork`（当前轮/指定较早轮次/留在原会话或新终端） | `SessionFork`；指定早轮次依赖回滚快照只裁剪新分支 | `backend/sessions.py:354-386`（373 发布 fork；378-385 子分支回滚裁剪）；`backend/commands.py:184-186`；UI `src/panel.js:241-254,493-497` | `refinements:169` ✅ 当前轮 fork；`native:70` ❌ `load_diff_entries_by_period` 阻断整条用例；`web-commands.js` `/fork`→复制→切换 = D。**结论 ❌ 指定较早轮次裁剪依赖 GAP-P0-01；当前轮基本路径实测可用** |
| 5 | 回滚 `/rollback`、消息撤回、反向差异、恢复文件/另存副本/排除项、过期确认 | tracker/coordinator、`RollbackModal` 预览与执行、恢复目录 | `backend/sessions.py:144-199,388-483`（preview token、expected 修订、单次消费、`rebuild_view`）；`src/client.js:291-297`；UI 面板/side | `native:43` ❌、`native:70` ❌ 同一 P0；`web-extended.js:185-197`、`web-support.js` 反向差异/评论/取消= D；其他 0.42 文档结论（`ACCEPTANCE.md:65`）未复现。**结论 ❌ P0 阻断；数据安全设计（token 单次、不信任客户端路径、iCode 复核）静态存在但 0.43 未走到执行** |
| 6 | 顺便问 `/btw`（独立保存、复制/引用/追问/取消/历史/侧栏并存） | `side_questions`、`SideQuestion*` 事件、历史持久化 | `backend/activity.py:333-372`；`backend/engine.py` 侧问事件；`backend/main.py:420,465-467`；UI `src/panel.js:410-420`、`src/aside-ui.js`、`src/reports-ui.js` | `activity.test.js:15-63` ✅：并行侧问、追问、撤回、停止/重试、历史/队列/中断、重放；`web-icons.js`/`web-side.js` 复制/引用/追问/草稿保留 = D。**结论 ✅ 后端；UI 交互仅文档** |
| 7 | 上下文/压缩/用量（上下文压力、Token 投影、`/usage` 日周时模型来源、压缩历史 `/fold history`） | `UsageUpdate`、`SessionRuntimeMetadata`、`load_usage_report`、压缩 folds | `backend/engine.py:405-410`；`backend/journal.py:330-340`；`backend/reports.py:18-39`；`backend/search.py:47-80`；`backend/main.py:286-287,480-482` | `activity:285` ✅ usage 总计/缓存/按小时/日期边界；`search.test.js:55-84` ✅ 实际压缩后按需展开原始消息且不重发旧消息；`native:24` ✅ 重放恢复用量/待办；`web-tabs.js`/`web-reports.js` UI = D。**结论 ✅ 后端实测；`days` 不受 start/end 过滤是否被前端正确截取**需验证**；0.43 新增字段/指标未穷举** |
| 8 | 轨迹/分析/导出（`/trajectory` `/export` `/logs`、session.json 分页、ZIP/Markdown） | `TrajectoryAnalyzer`、Perfetto/CSV、`session.json` | `backend/reports.py:42-103,347-395`；`backend/archive_view.py:1-73`；`backend/main.py:306-307,320-321,483-486`；`src/index.js:151-166`；`src/trajectory-ui.js` | `refinements:24-54` ✅ 关键路径对齐原生、64KiB UTF-8 边界、存档显式绑定/版本变化/跨会话拒绝；`refinements:36` ✅ desktop 启动参数/UTF8 搜索；`activity:285` ✅ json/perfetto/csv/findings-csv/turns；`reports.py:96` 仍为 0.43 可用（通过）。**结论 ✅ 后端导出/存档；Web 五种下载菜单、DSH 轨迹入口、可访问性仅 D** |
| 9 | 模型与 Agent 配置（`/models` `/agents` `/reload`、角色模型、发现/测试/复制/删除、ACP 排除） | model/agent registry、serializer、parser、probe/discover | `backend/configuration.py:150-207,210-343,346-368,371-437,431-436,439-490,493-564`；`backend/main.py:134-160,344-370`；`src/config-ui.js` | `configuration.test.js:22-58,59-85` 等 8 项 ✅ 全部通过（模型发现/编辑/陈旧拒绝/无凭据回环、Agent 克隆/自定义工具/私有 MCP/激活/reload/删除、真实 stdio MCP、导入器、设置、技能/快捷/Hook、插件、admin/RSI）；`activity:285` ✅ `/reload` 投影。**结论 ✅ 后端实测强；Web 表单/DOM 细节 = D** |
| 10 | 工具桥（DSH 全局工具 → iCode，按会话主/子/工作流授权、文本/图片/文件/错误） | 原生 FunctionTool + `dsh_` 名前缀 + `requires_approval` | `src/tools.js:3-66`（默认排除正则、allow/deny、投影）；`backend/tools_bridge.py:15-47,50-54,57-134`；`backend/sessions.py:205-229`；`backend/engine.py:350-359,367`；`backend/flows.py:340-348,476-478` | `tools.test.js:28-67` 4 项 ✅（仅独立工具声明/仅模型可见文本、deny/allow/disabled/unload/abort、失败传播、工作区根）；`workflow.test.js:190-208` ✅ 工作流节点 DSH 工具按次开启+审批；`ownership:104` ❌ 夹具漂移；探针 A 证实 0.43 子 Agent 可见 `dsh_test_echo` 并触发审批。**结论 ✅ 顶层/工作流后端实测；嵌套在 0.43 正向探针但释放失效断言待迁移测试；默认正则按名称猜测是风险** |
| 11 | 审批与沙箱（`/approval` `/permission` `/sandbox` `/grants`，自动审核、人工超时、judging 竞态、可复用授权、文件写入预览） | `ApprovalMode`、`ApprovalRequest/Reviewed/Cancelled`、guard、approvals CLI | `backend/interactions.py:11-96,99-172`；`backend/engine.py:424-527`；`backend/sessions.py:231-241`；`backend/management.py:24-66,73-159`；`backend/main.py:310-317,360-370,435-438` | 实测通过：`activity:263` ✅ 文件审批预览/会话范围/陈旧答复；`review:20,40,81` ✅ 显式默认确认/自动通过/人工超时；`ownership:35` ✅ Windows 沙箱拒绝与告警降级；`config` admin ✅ approvals 存储；**实测失败**：`native:147`、`ownership:61`、`review:63`（GAP-P0-02）；`$events/result` 校验不一致（C）。**结论 ❌ 宿主切换审批模式 P0；其余已测通过** |
| 12 | 工作区（`/workspace` `/chdir`、附加目录、MRU、注册表、保留文件） | `WorkspaceRegistry`、snapshot roots、MRU | `backend/workspaces.py:13-65,70-150,152-308`；`backend/sessions.py:301-337`；`backend/main.py:399-403,426-430`；`backend/support.py`；`src/views.js:39+` | `native:127` ✅ 最近目录种子/排序/共享/禁用设置；`native:147` ❌ 在审批模式断言处失败（工作区部分未完整核对）；`web-navigation.js`/`web-handoff.js` chdir切换/命名工作区/附加目录 = D。**结论 ⚠️ MRU 实测；工作区编辑/切换/移动 0.43 上被 P0 截断，需复测；`identity()` 规范化风险见 P2** |
| 13 | 附件与视觉（上传 16MiB、图片校验/压缩、纯文本模型选择、`@file`、回放、引用会话/插件） | attachment blocks、`replace_image_mentions_with_paths`、`format_file_mention` | `backend/media.py:11-160`；`backend/engine.py:175-196,363-375`；`backend/references.py:1-101`；`src/boot.js:158-178`（16MiB 上传桥）；`src/composer.js`；`src/files.js` | `native:29-42` ✅ 图片选择检查不消耗；`native:200-223`（测试行 200 起）✅ 视觉准入/文件回执/跨重启图片字节；`activity:64-87` ✅ 工具图片送入视觉模型并回放；`activity:236-262` ✅ 跨聊天引用+评分版本+不重复引用；`configuration:159` ✅ 技能/`@`?（部分）；UI 图片回退/顺序/复制引用 = D。**结论 ✅ 附件/视觉/引用后端实测强；上传桥 UI 与刷新后 receipt 丢失边缘需验证** |
| 14 | 工作流 `/workflow`（发现、包检查、七阶段校验与报告、目录选择、预览单次令牌、运行、问题、审批、重试、取消、历史、模型切换、回滚、导出、DSH 工具授权） | `workflow_catalog`、validator、`ChrysSessionHost` workflow API、预检执行 | `backend/flows.py:36-204,207-383,386-597`；`backend/tools_bridge.py:19-47`；`backend/reports.py:90-103`；`src/workflow-ui.js` | 实测通过 7 项：`workflow:42,62,86,107,125,190,242` ✅（校验 7 阶段/诊断、全局目录独立固定/拒绝本地不同定义、包成员范围/不导入额外文件、预览跟随模型/配置变化/即时取消宿主可用、信任/陈旧/问题/重放/模型切换/取消/历史删除、DSH 工具按 run 审批作用域、交互重试/内置图/输出）；失败 2：`workflow:168` ❌ P0、`workflow:209` ❌ 夹具。**结论 ⚠️ 大部分实测通过；文件恢复/差异被 P0 阻断，嵌套需迁移测试，真实第三方未验证** |
| 15 | 终端交接与工作区 PTY（`/sessions`→终端交接、`!`、`openTerminal`） | `ActiveSessionGuard`、TakeoverOwner、query_owner、launch_new_chrys_window | `backend/handoff.py:13-68,71-105`；`backend/activity.py:269-279,374-416`；`src/terminal.js:24-174`；`src/index.js:94-98,182-190`；`src/files.js` | `ownership.test.js:9-60` ✅ 空闲/确认/未变 owner/新 offer；`ownership:93` ✅ 断开的 HTTP 等待者不撤销写入；`refinements:169` ✅ 桌面动作参数与未确认拒绝；`terminal.test.js` ❌ 环境未跑；真实 TUI 交接/新终端/文件管理器= D（文档自认拦截）。**结论 ⚠️ 协作所有权后端实测；真实系统动作与 Web PTY 未验证** |
| 16 | 后台任务、待办、钩子、睡眠、子 Agent（`/tasks` `/inject` `/steer` `/retry`、`/hooks`、`/shortcuts`、`/skills`） | BackgroundTasks、TodoList、HookManager、SleepSkip、sub_agent | `backend/activity.py:16-34,41-88,91-145,169-331,374-448`；`backend/engine.py:157-340`；`backend/resources.py:96-200`；`backend/interactions.py`；`src/reports-ui.js` | 实测通过：`activity:15` ✅ 队列/steer/中断/重试指南/重放、`activity:88` ✅ 真实阻塞 hook 走审批通道、`activity:166` ✅ 真实 shell 转后台/输出/杀掉后会话可用、`activity:211` ✅ 已读/重建基线、`activity:263` ✅ hook 外审批；`search:85` ✅ 停止后保留可编辑队列并只排空一次；`refinements:38` ✅ 早到 sleep skip 只命中目标；`search:55` 压缩；`refinements:20-38` desktop/migration/sleep 的 Python 检查 ✅。失败：`activity:119`（子 Agent 夹具；其 todo 与 sleep 部分未完整走完）、`activity:142`（子 Agent 暂停夹具）。**结论 ⚠️ 后台/钩子/队列实测强；子 Agent 在 0.43 的完整状态机待迁移测试** |
| 17 | 伙伴 `/buddy`（28 物种、孵化、等级/属性/XP、抚摸上限/补计、静音、角色模型、回退、浮动动画） | `features.buddy.*`、pixel sprites、toast 常量 | `backend/reports.py:106-329`；`src/buddy.js`；`src/client.js:198-235`；`src/reports-ui.js`；`src/panel.js:502-505` | `activity:285-335` ✅ hatch/属性/persona/rarity/icon/animation 时钟/name/pet/mute/XP；`refinements:86` ✅ 28 物种逐项对原生提示/模型/回复；`:97` ✅ 抚摸上限与下轮补计；`:122` ✅ 角色模型/会话隔离/去重/本地回退；`test:tui` ✅ 28 物种帧逐字节；`web-reports.js` 动画帧/拖动/减少动态效果/静音同步 = D。**结论 ✅ 后端与原生对齐实测；浏览器动画/拖动/布局 D** |
| 18 | 编辑器键位与草稿（`Ctrl+O` `/editor`、标准/Emacs/Vim、F3、`@` 引用标记、预览、保存） | Textual `MessageEditor`、keymaps、`MESSAGE_EDITOR_MAX_CHARACTERS` | `backend/draft_keys.py:1-153`；`src/editor-keys.js`；`src/composer.js:68-`；`src/files.js:51-86`；`backend/main.py:292-296` | `refinements:40-85` ✅ 原生编辑器缓冲隔离、Vim 运算符、引用标记、选区、Emacs、不同会话状态隔离；`tests/web-editor.js` 三模式/剪切/粘贴/撤销/中文/表情/:wq = D；**静态缺陷 GAP-P1-05**。**结论 ⚠️ 后端键位实测；空闲过期丢键是真实缺陷，浏览器 IME/组合字符未复测** |
| 19 | 任务文件与编码（≤1MiB、UTF-8/UTF-16 检测、二进制拒绝） | `EncodingDetector` | `backend/support.py:16-36`；`src/editor-keys.js` 导入入口；UI `src/panel.js` | `support.test.js:7-23` ✅ 原生编码检测、不写文件不启动聊天；`ACCEPTANCE.md:9` 的 UTF-16 浏览器导入 = D。**结论 ✅ 后端实测** |
| 20 | 设置、主题与语言（`/settings` `/theme` `/language`、83→85 项、来源/重置、即时项热更新、终端主题、CSS 校验、安全字段保留） | `Settings/specs/persist`、`UserThemeStore`、theme loader、`set_approval_mode` | `backend/configuration.py:29-140,493-564`；`backend/themes.py:1-67`；`backend/resources.py`；`src/settings-ui.js`、`src/config-ui.js`、`src/theme-ui.js` | `configuration:140-158` ✅ 设置≥83（0.43 实测 85）动态、标签/搜索/风险、陈旧拒绝、校验失败不写、移除还原；`support:24-58` ✅ 主题目录/CSS 校验/内置保护/自定义编辑；`support:59-88` ✅ 打开宿主上即时设置生效、私有通知字段；`support:89-98` ✅ 禁用历史；**实测失败** `review:63`/`native:147` 的审批模式热更新（GAP-P0-02）。**结论 ⚠️ 设置/主题后端实测强；审批模式切换 P0；Web 设置布局/深浅色/手机 = D** |
| 21 | 插件/MCP/技能/快捷提示/RSI/管理命令（`/plugins` `/mcp` `/skills` `/shortcuts` `/rsi` `/reload`；`/logs` `/diagnostics` `/guide` `/help` `/man`） | 原生 plugin manager、MCP adapter/导入器、skills loader、hooks、RSI CLI、prompt history、guides、log handler | `backend/management.py:24-251`；`backend/configuration.py:371-490`；`backend/resources.py`；`backend/support.py:39-68,139-161`；`backend/commands.py` | `configuration:86-111` ✅ 真实 stdio MCP 启动/调用/回传/reload；`:112-139` ✅ 导入禁用/保护/重检；`:159-193` ✅ 技能/快捷/Hook 校验；`:194-218` ✅ 真实本地插件安装/权限计划/激活/托管快捷/卸载；`:219-234` ✅ admin/sandbox/approvals/RSI 生命周期；`support:59` ✅ 指南、日志过滤、提示历史；`support:99-130` ✅ 迁移预览/跳过活动/复制已释放/不覆盖/陈旧拒绝；`activity:285` ✅ help/man/runtime。**结论 ✅ 后端实测为全表最强区域；真实第三方/付费优化/远程 MCP 仍 D** |
| 22 | 通知/诊断/日志隐私 | `notifications_*`、EventBus 告警、日志 handler | `backend/main.py:179-186`；`backend/support.py:139-161`；`backend/configuration.py:29-63;424-427`；`backend/management.py:34-40` | `support:59-88` ✅ 通知字段过滤仅在有 sound/popup 时广播、日志敏感过滤；`configuration:22-58` ✅ 不回传凭据；`web-support.js` 通知/调试弹窗筛选/暂停= D；真实系统弹窗/声音=文档自认未验证。**结论 ⚠️ 后端隐私/发射实测；系统级通知 D** |
| 23 | 可访问性、窄屏、多语言与特殊字符 | 中文/英文界面、终端键位 | `src/panel.css`、`src/settings.css`、`src/sidebar.css`、`src/style.css`、`src/panel.js:548-583`、`src/client.js:271-283`、`src/boot.js:294-326`、`backend/archive_view.py`、`backend/search.py:83-93`、`backend/references.py:78-85` | 后端 UTF-8 边界/中文路径/搜索：`refinements:24`、`refinements:36`、`support:99`（中文路径迁移）✅；浏览器 320/390、主题对比、图标实际绘制、IME 仅 D（`web-layout/web-reports/web-icons`）；未发现 axe/键盘陷阱/焦点还原自动测试。**结论 ⚠️ 后端字符处理有证据；前端可访问性与窄屏零本次复现；`aria-label` 混用英文（P2）** |
| 24 | 并发、错误路径、超时、降级、升级韧性 | iCode 单进程引擎锁与事件总线 | `src/worker.js:1-163`；`backend/main.py:510-550`；`backend/engine.py:274-340`；`backend/sessions.py:231-241,354-386`；`backend/management.py:43-66,233-251`；`backend/workspaces.py:274-308`；`src/boot.js:227-245` | 实测通过：`ownership:93` ✅ 断开等待者不丢失已被接受的写入并回收 pending 槽；`activity:15/166` ✅ 停止/中断/后台 kill 后可继续；`activity:211` ✅ 重连基线。**未覆盖且源码显示风险**：GAP-P1-04 死锁、GAP-P1-05 编辑器过期、GAP-P1-09 长任务超时/句柄、worker 崩溃时 `ToolBridge` pending future 无即时失败通知（`backend/tools_bridge.py:62-72` 等 300s）、`view.json` JSON 损坏启动即崩（`workspaces.py:53-56` 无容错）。**结论 ⚠️ 有若干真实并发/韧性缺口（P1/P2）** |
| 25 | 数据归属、迁移与跨客户端共享 | `JsonFileStateStore`、`WorkspaceRegistry`、`session_migration`、ActiveSessionGuard | `backend/workspaces.py:45-68`（`view.json`）、`backend/media.py:21-57`（uploads）、`backend/migration.py:1-114`、`backend/handoff.py`、`backend/main.py:92-132` | `support:99` ✅ 原生迁移预览/复制；`refinements:21` ✅ 仅重试 Windows 临时改名失败；`activity:236` ✅ 跨聊天引用+评分+重启；`ownership:9` ✅ 协作锁；`ownership:61` ❌ P0 审批。**结论 ⚠️ 所有权/迁移实测；并发交接续写全流程被 P0 截断** |
| 26 | 桌面/Web 外观、主题图标、设置弹窗几何、菜单、焦点、快捷键 | 原生 TUI 主题/键位 | `src/client.js`、`src/boot.js:63-116,329-352`、`src/panel.js:548-583`、`src/settings-ui.js`、`src/theme-ui.js`、`src/panel.css` 等 | 仅文档 D：`COVERAGE.md:92-105` 的 23 组；`ACCEPTANCE.md:26-70` 的布局/图标/主题/手机/拖动/动画；本次无一项复现。**结论 D：需在真实 0.4.0-rc.1/rc.2 重跑，不得作为已验证事实** |

---

## 4. 28 条主命令逐条核对（无遗漏）

实现总入口：`backend/commands.py:14-43`（`BUILTINS` 28 条）、`:168-230`（`execute` 解析/直通/面板分派）、`:233-250`（`command_rpc` 成功/失败包装）；前端分派 `src/panel.js:487-535`、`src/panel.js:394-469`、`src/client.js:449-464`。实测 A 指本次 0.43.0 隔离运行；D 指只依赖未运行的浏览器/桌面测试或文档。

| 命令 | 实现位置（含后端实际行为） | 测试证据 | 0.43.0 本机结论 |
| --- | --- | --- | --- |
| `/new` | `commands.py:181-183` → `app.create`（同工作区、沿用 preset） | `activity:285`（`cmd('/new').open != id`）A | ✅ |
| `/clear` | `commands.py:230` 返回 `panel:'clear'`；UI 确认后 `sessions.py:568-572` remove+create | 面板契约在 `activity:285` A；实际清除= D（`web-navigation`/`web-extended`） | ⚠️ 后端 remove 由 `/delete` 共享但 `/clear` 端到端未实测 |
| `/exit` | `commands.py:230` → `panel:'exit'`；`src/panel.js:501` `close(); api.activate('dsh')` | `activity:285` A 面板；`web-commands.js` 真切换= D | ⚠️ 面板实测，切回 DSH/进程保留 D |
| `/resume` | `commands.py:187-200` 刷新后按精确/唯一前缀找会话；`activate` 打开 | `activity:285` A（`/resume`→原会话） | ✅ 后端；前缀歧义单测未见（逻辑明确） |
| `/fork` | `commands.py:184-186`→`session/fork`→`sessions.py:354-386` | `refinements:169` A 当前轮；`native:70` ❌ P0；UI 选择留在/切换/复制/新终端 = D | ⚠️ 当前轮可用；指定较早轮次 ❌ |
| `/btw` | `commands.py:171-178,230` 面板/参数；`panel.js:410-420` → `session/side`→`activity.py:333-372`；`aside-ui.js` | `activity:15` A 后端全流程；`activity:285` A 面板；UI 追问/引用/复制 = D | ✅ 后端 |
| `/rename` | `commands.py:205-207` 直接 rename；无参数面板；`sessions.py:339-352` | `activity:285` A（`/rename trial` 不触发模型）；`refinements:169` A 清空恢复自动 | ✅ |
| `/sessions` | `commands.py:187-200`（带参数=恢复匹配，不带=面板）；`main.py:326-335` `/chats` 元数据；`views.js` 列表 | `activity:285` A 面板；`refinements:169` A `icode/chats` 轮数/大小/模型/ID；`web-navigation.js` 搜索全文/操作 = D | ✅ 后端；UI D |
| `/theme` | `commands.py:230`→面板；`themes.py:16-67`（catalog/open/validate/save/delete、保护内置） | `activity:285` A 面板；`activity:285` 注册表；`support:24-58` A 主题全生命周期 | ✅ 后端 |
| `/language` | `commands.py:230`→面板；`main.py:190-191` profile 更新；设置 `ui.locale` 走配置持久化 | `activity:285` A 面板；`configuration` A 设置持久化；真实 DSH+iCode 语言切换效果 = D | ⚠️ 入口/持久化有证据，视觉语言切换 D |
| `/workspace` | `commands.py:230`→面板；`workspaces.py:152-308` 全部命令；`main.py:401-403` | `native:127` A MRU；`native:147` ❌ 中途拦截；`web-navigation/handoff` = D | ⚠️ MRU 通过；其它待 P0 修复后复测 |
| `/chdir` | `commands.py:230`→面板；`commands.py:171` 别名 `cd` 入面板；`sessions.py:301-337` move | 面板与注册 A；`native:147` ❌ 含移动断言未跑完；`web-navigation` = D | ⚠️ 未在 0.43 证实 |
| `/copy` | `commands.py:201-202`→`sessions.py:125-141` copy_text；无剪贴板回退文本框 | `activity:285` A `/copy all` 含 TEST-917；`web-commands` 裸 `/copy` 剪贴板回退 = D | ✅ 后端 |
| `/fold` | `commands.py:230` 返回 panel fold/args；前端 `panel.js:506-527` 展开 DSH 分组；`/fold history`→上下文压缩弹窗；`search.py:61-80` | `activity:285` A 面板；`search:55-84` A 折叠历史读取；UI 折叠动画/DOM = D | ✅ 后端；前端 D |
| `/diff` | `commands.py:230`→面板；`sessions.py:75-122` `as_diff`/`diff_quote`；`sessions.py:557-563`；`src/reports-ui`/side | `native:70` ❌ `load_diff_entries_by_period`；`web-extended` 差异评论/并排 = D | ❌ P0；`/diff` 后端当前必崩 |
| `/rollback` | `commands.py:230`→面板；`sessions.py:388-483` plan/rollback；`sessions.py:564-567` | `native:43` ❌、`native:70` ❌；`activity:285` 仅 A 面板；`web-extended` 取消后评论保留 = D | ❌ P0；面板可达但预览/执行不可用 |
| `/approval` | `commands.py:230`→面板；`sessions.py:231-241,584-585`；`main.py:365-370` 接受 `icode-manual/icode-auto/icode-bypass/auto/bypass` | `activity:285` A 仅面板；`review:40` A 新会话未启 host 前切 auto；`native:147`/`ownership:61`/`review:63` ❌ 宿主存活时切换 | ❌ P0；无宿主路径可用，有宿主不可用 |
| `/models` | `commands.py:224-226` 若 args 是模型 ID 直接选；否则面板；`configuration.py` 全套；`main.py:449-451` selectModel | `activity:285` A 面板；`configuration:22-85` A 编辑/删除/发现；`web-extended/blank` = D | ✅ 后端；浏览器表单 D |
| `/buddy` | `commands.py:230`→面板；`panel.js:502-505` pet 走 `api.buddyFloat.pet`；`reports.py:183-329` | `activity:285-335` A；`refinements:86,97,122` A；`test:tui` A | ✅ 后端/原生；浏览器动画 D |
| `/agents` | `commands.py:227-229` 若 args 是本地 Agent 直接切；否则面板；`sessions.py:274-287`；`configuration.py`；别名 `config`/`agent` | `activity:285` A 面板；`configuration:59-85` A Agent 克隆/激活/删除；`native:127` A 切换 Agent（在 147 失败前? 未完整确认）；`refinements:169` 等 | ✅ 配置后端；UI D |
| `/reload` | `commands.py:215-217`→`sessions.py:289-299` reload catalogs+宿主 SettingsReload | `activity:285` A（替换后 `/reload` 成功）；`activity:285` 后 usage 继续；`web-extended:447,483` = D | ✅ 后端 |
| `/runtime` | `commands.py:230`→面板；`main.py:322-325` `reports.runtime`；别名 `details` | `activity:285` A `icode/runtime.builtin_tools` 非空、面板；`web-tabs` 运行环境弹窗 = D | ✅ 后端（非敏感字段经反射确认） |
| `/usage` | `commands.py:230`→面板；`main.py:286-287`；`reports.py:18-39` | `activity:285` A 汇总/缓存/小时/日期边界/错误；`web-reports` 周合计/趋势 = D | ✅ 后端 |
| `/settings` | `commands.py:230`→面板；`configuration.py:98-140,534-544`；热更新 `apply_live` | `activity:285` A 面板；`configuration:140-158` A 动态≥83/保存/拒错/移除；`support:59-88` A 即时生效；`review:63` ❌ 审批模式热更新 | ⚠️ 除审批模式外实测通过 |
| `/plugins` | `commands.py:230`→面板；`management.py:162-218` preview/confirm/admin | `activity:285` A 面板；`configuration:194-218` A 真实插件全生命周期 | ✅ 后端 |
| `/workflow` | `commands.py:230`→面板；`main.py:269-270`→`flows.command` | `activity:285` A 面板；`workflow` 7 项 A 通过，2 项失败见 §2.2 | ⚠️ 大部分；文件恢复 ❌ P0 |
| `/help` | `commands.py:230`→面板；`support-ui`/`src/support-ui.js` 本机指南/操作指南 | `activity:285` A 面板；内容/浏览器入口 D（`web-support`） | ⚠️ 面板实测；内容呈现 D |
| `/man` | `commands.py:230`→面板；`commands.py:98-125` 原生 `MainSlashCommandRegistry.man_page` 渲染 | `activity:285` A：28 条、body 非空、别名存在；`activity:285` 与注册表对照；`/man` 面板 | ✅ 后端（0.43 通过） |

**别名（5）**：`commands.py:68` `quit→exit`、`cd→chdir`、`config→agents`、`agent→agents`、`details→runtime`；`catalog` 在 `:91` 同时列出别名作为可输入命令。实测 `activity:285` 断言 `commands` 中每条 `aliases` 均在 `commands/list`；TUI 参考通过 `/man` 27?；浏览器逐条独立验收仅 D（`web-commands.js` 的 target 映射包含 cd/config/agent/details/quit）。结论：注册 A 通过，浏览器逐条 D。

**扩展命令（22）** `backend/commands.py:44-67`，全部实测在 `commands/list` 且 `/man` extra 一致（`activity:285`）：

| 命令 | 实现位置 / 测试证据（A 或 D） |
| --- | --- |
| `/retry` | `commands.py:218-220`→`sessions.py:586-597`；`activity:15` A 重试说明生效；`activity:285` A 面板；`web-commands` 中断后 `/retry`=D |
| `/inject` `/steer` | `commands.py:221-223`→`activity.py:313-331`；`activity:15` A 并行调整/中断；`search:85` 排队/恢复 A；面板 `views.js:554+` A 仅契约 |
| `/tasks` | 面板→`activity.py:436-448` monitor；`activity:15/166` A 任务/队列/sleep/后台；UI 运行状态/待办 D |
| `/tools` | 面板；`sessions.py:209-229`；`tools.test` A；`ownership:104` 嵌套夹具失败、探针 A 正向；UI D |
| `/permission` | `commands.py:208-214`；manual 直接 `set_mode`（有宿主即 P0），auto/bypass 打开 `approval` 面板确认；`review:40` A 仅无宿主 auto；`web-commands` assert mode 未变 D |
| `/trajectory` `/export` `/logs` | `commands.py:203-204,230`；`reports.py:90-103,347-395`；`refinements:24`、`activity:285` A 导出；web 下载 D |
| `/history` `/editor` | `reports`/`support.py:122-136`，`draft_keys.py`；`support:59,89` A 历史开关；`refinements:40` A 键位；`web-editor` D |
| `/diagram` | `support.py:76-119`；`activity:285` 面板 A；离线 Mermaid 子集渲染没有独立 Node 单测，浏览器 `/diagram` 路径 D；**需验证** |
| `/guide` `/diagnostics` | `support.py:39-68,139-161`；`support:59` A 指南/日志过滤；UI 对话框 D |
| `/migrate` | `main.py:308-309`→`migration.py`；`support:99`、`refinements:21` A |
| `/skills` `/shortcuts` `/hooks` | `resources.py`、`commands.py:136-165`；`configuration:159`、`activity:88` A；UI 管理面板 D |
| `/mcp` | `configuration.py:439-490`；`configuration:86-139` A 真实 stdio/导入 |
| `/sandbox` `/grants` | `management.py:73-121`；`ownership:35`、`configuration:219` A |
| `/rsi` | `management.py:122-152`；`configuration:219` A 隔离/模拟生命周期，真实付费优化未验证 D |
| 输入框/侧栏操作 | `backend/media.py/references.py/tools/feedback.py`；`src/composer.js`；`tests` 后端 A：附件/视觉/引用/评分/工具；`web-extended/icons/layout` UI D |
| 快捷键 | `src/panel.js:548-583`、`src/boot.js:63-96`、`src/client.js:301-302`；原生 TUI 功能键由 `test:tui` A 通过（F1/F2/F4/F6/F8/F9/F10/F12）；插件内 F1… 表达式仅在浏览器 D；F3 编辑器 A? `refinements:40` 后端键位通过，浏览器 F3 D |

---

## 5. 缺口详述（P0/P1 均有验收场景；P2 为打磨）

### GAP-P0-01（P0）iCode 0.43.0 diff/回滚私有模块迁移导致 `/diff` `/rollback` `/fork atSeq` 与工作流恢复不可用

- **证据（A+B）**：`backend/sessions.py:77-78` 在 `as_diff` 内 `from chrys.app.tui.screens.diff import load_diff_entries_by_period`，0.43.0 的 `chrys.app.tui.screens.diff` 已不含该名（真实报错 `cannot import name 'load_diff_entries_by_period'`）；`backend/sessions.py:182-184` 从 `rollback_modal` 导入 `_entries_for_target, filter_and_dedupe_entries, plan_for_target`，0.43.0 `rollback_modal` 不再导出（真实报错 `_entries_for_target`）。旧 `filter_and_dedupe_entries` 仍在 `screens.diff` 顶层可导入，故只有前两个触发点先崩。实测 `tests/native.test.js:70`、`tests/native.test.js:43`、`tests/workflow.test.js:168` 失败。波及调用点：`sessions.py:557-563`（`session/diff`）、`sessions.py:431-432` 仅 git branch 不涉；`sessions.py:381-382`（fork 裁剪调用子 `rollback_plan`/`rollback`→`project_rollback`）；`sessions.py:564-567`→`rollback_plan`/`rollback`；`flows.py:514-516` 工作流 `diff`；`flows.py:581-596` 工作流 `rollback`（返回 iCode 结果，但 emit 前需 `as_diff` 的入口与文件恢复验证只覆盖了部分）。
- **影响场景**：任何 iCode 0.43.0 用户点 `/diff`、右栏「文件变更」、选行引用、消息撤回按钮、`/rollback`、工作流历史回滚/文件修复、指定旧轮次的 `/fork` 都会得到底层 Python 原始 ImportError（`main.py:519-522` 截断 1000 字返回浏览器）；不是降级而是功能全断。现有文档却把这些列为 0.42.0 已验收（`COVERAGE.md:45-46,56`、`ACCEPTANCE.md:63,65-66`）。
- **修复方向（B）**：把导入改为 0.43.0 真实位置并保持旧版本兼容（优先按实际安装版本选择，或 try/except ImportError 回退）：
  - `load_diff_entries_by_period` → `chrys.service.mutations.diff.load_diff_entries_by_period`（签名 `(state_store, session_id, cwd, *, mutations_data=None, include_content=True)`，与 `sessions.py:78` 调用完全一致）；
  - `_entries_for_target` → `chrys.service.mutations.rollback_entries._entries_for_target`（签名一致，`(tracker,target,cwd,plan=None)`）；`filter_and_dedupe_entries` → `chrys.service.mutations.diff_entries.filter_and_dedupe_entries` 或 `chrys.service.mutations.rollback_entries`（若导出）并保留 `screens.diff` 回退；`plan_for_target` → `chrys.service.mutations.rollback_preview.plan_for_target`（签名一致）。
  - 同样复核 `sessions.py:99-101` `hunks_between/build_diff_quote/quote_scope/DiffRow/RowKind` 在 0.43 的位置与行为（本次只验证导入到函数失败点之前；这些名字是否仍在 `widgets.diff_view.*` **需验证**，修复首个导入后测试会走到它们）。
- **复现/验证建议**：在 0.43.0 临时环境运行 `node --test tests/native.test.js`（3 个中 2 个失败）与 `node --test tests/workflow.test.js`（1 个失败）；修复后重跑全部 71 项，并加 `IC-DIFF-ROLLBACK-043`。
- **建议测试 ID 与验收场景**：`IC-DIFF-ROLLBACK-043`
  1. 在临时 git 工作区让模型用 `write_file`/`edit_file` 产生真实多轮改动；`session/diff {period}` 返回文件列表与 unified patch，`quote {file,line}` 返回正确行文本；`period` 越界/篡改 file id 返回“已变化/请选择行”而非 Python 异常。
  2. 对产生写入的轮次取 `rollbackPlan`：返回反向差异、`paths/copies/recovery/excluded/warnings`；未确认/`token` 过期/选择不在预览/备份缺失/跨预览范围提交全部拒绝；`confirm:true, revert:true, paths:[…]` 恢复所选字节并保留未选；`saveCopies:true` 只在恢复目录生成完整字节备份且工作区不变；`revert:false` 仅回退对话。
  3. 多轮会话 `/fork atSeq` 指向较早 turn/end：新分支只保留目标轮之前内容，原会话/工作树字节不变；无快照位置拒绝；fork 失败清理子会话。
  4. 工作流 run 后 `workflow/rollback` 恢复文件，并以 `workflow/diff` 验证同样结果；对旧/新位置解析做双版本断言。

### GAP-P0-02（P0）活动宿主切换审批模式在 iCode 0.43.0 抛出 TypeError

- **证据（A+B）**：`backend/sessions.py:231-241` `set_mode()` 在 `self.host` 存在时发布 `ev.SetApprovalMode(session_id=…, mode=mode, persist=False)`（`:235-236`）。0.43.0 实测 dataclass 签名为 `(event_id,timestamp, session_id=None, mode='', reserve_write=None)`，构造 `persist=False` 即 `TypeError: SetApprovalMode.__init__() got an unexpected keyword argument 'persist'`。所有 `session/approval`（`sessions.py:584-585`）与 `permissionPresets/set`（`main.py:365-370`）走这条；`commands.py:208-214` `/permission` manual 直通，auto/bypass 走面板确认后也到这条。真实失败用例：`tests/native.test.js:147`、`tests/ownership.test.js:61`、`tests/review.test.js:63`。0.43 官方语义：是否保存默认由 `ApprovalModes.set_mode(mode, save_default=…)` 决定是否传 `reserve_write` 回调（`chrys/sdk.py`、TUI screen）。`ApprovalModeUpdated` 仍含 `mode/revision/prejudge_warning`（B）。
- **影响场景**：任何已发送过消息（host 已懒启动并保留）或恢复的会话，用户用 `/approval`、`/permission` 选择确认、DSH 底部权限选择器切 manual→auto→bypass，或接受自动审核/跳过审批，都失败并保持原模式；自动审核的工作流/人机竞态验收无法进行。安全影响：用户以为切到自动/跳过但实际没变（或反之），属兼容性+审批语义阻断。
- **修复方向**：构造 `SetApprovalMode` 时不再传 `persist`；按版本探测或捕获签名差异；若需持久默认，按 0.43 `reserve_write` + 设置持久化回执，与 `confirmedApprovalMode`/`new_chat_mode` 的“只影响新 Web 会话”契约对齐；保持 `ApprovalModeUpdated` 后的 `sync_choices(mode=changed.mode)` 与 `prejudge_warning` 日志。
- **复现/验证**：临时副本 `node --test tests/review.test.js tests/native.test.js tests/ownership.test.js`；或探针先发一轮再 `session/approval {mode:'auto'}` 观察 TypeError。
- **建议测试 ID 与验收场景**：`IC-APPROVAL-MODE-043`
  1. 新会话先完成一轮 → host 存活；`session/approval` manual→auto→bypass→manual 四次都成功，`monitor.mode`、`session/projections.permissions.currentValue`、`host.engine.approval_mode.value` 同步；非法值/不存在值拒绝。
  2. DSH 权限预设 `permissionPresets/set` 的五种输入映射正确；不产生重复投影/光标回退。
  3. 在 auto 下：自动批准被 iCode 自动执行一次且不再显示人工卡片；judging 卡出现时人工拒绝早到（`review.test.js:63` 场景）最终不执行、不出现自动通过后既成事实；auto 人工超时拒绝同样验证。
  4. 在 bypass 下：真实写文件不弹审批并生效；默认模式持久化不因“仅本会话切换”被意外改写（读回 iCode 默认配置）。

### GAP-P1-03（P1）子 Agent 测试夹具与文档契约落后于 0.43 统一 `sub_agent`

- **证据（A）**：`tests/fixture-model.js:32-37` 通用 action 直接按 `a.name` 产 tool_call；`tests/activity.test.js:123-125` 用 `explore_agent(prompt=…)`；`:151` 用 `explore_agent`；`tests/ownership.test.js:115-118` 用 `general_agent(prompt=…)`；`tests/workflow.test.js:216` 用 `general_agent`。0.43.0 主模型工具表实测已无 `explore_agent/general_agent`，只暴露 `sub_agent`；错误调用导致四项失败（§2.2 #1 #2 #9 #13）。`probe-subagent2` 真实 0.43 调用 `sub_agent(action="start", profile="general_agent", prompt="tool-test child")` 后：子请求工具包含 `dsh_test_echo`；`approval/request` 的 `toolName=dsh_test_echo`；`monitor` 事件 `origin=sub_agent, tool_name=general_agent, agent_name=General Agent`；`pending` 卡出现。说明后端事件投影与嵌套工具注入对此形态可用；文档 `README.md:66`、`COVERAGE.md:39,66`、`ACCEPTANCE.md:57,67-68` 的 0.42 结论不能视为 0.43 已验证。
- **影响场景**：维护者/发布者看到 10 项产品相关红；其中 4 项并非真实产品回归，但会掩盖 6 项真实 P0；同时“原生子 Agent 调用树/暂停重试/嵌套 DSH 工具释放失效”在 0.43 的验收实际上是空白。
- **修复方向**：夹具支持 0.43 形态（例如对特定 trigger 产出 `{name:'sub_agent', args:{action:'start', profile:'explore_agent', prompt:...}}`），保留旧形态兼容测试以验证回放；检查 `Activity.observe` 对 `InvocationStarted/InvocationPaused/RetryAttempt` 在异步子 Agent 的字段差异（0.43 `InvocationStarted` 有 `asynchronous/follow_up_of`；异步 start 立即返回 `run_id`，后续 follow-up 由 run_id）；新增对异步完成、`/tasks` 子调用树、子暂停重试/中止的断言。
- **建议测试 ID 与验收场景**：`IC-SUBAGENT-043`
  1. 父模型调 `sub_agent(action=start, profile=explore_agent, prompt=child-task-only)`；`monitor.events` 出现 `InvocationStarted {origin:'sub_agent', tool_name:'explore_agent', parent:<turn invocation>}` 与子 `InvocationToolCallStart`；`/tasks` 快照 nodes/child 树包含子调用；最终回答送入父上下文。
  2. 子调用返回 400/429 时 `paused[childInvocation]` 出现并含原因；`retryAgent`/`abortAgent` 后 `paused` 清空，事件为 `InvocationResumed`/`InvocationAborted`；父轮最终 fail 或恢复后新问题正常。
  3. `tools save {main:['test_echo'],children:['test_echo']}`：子请求工具表含 `dsh_test_echo`、不含未勾选 `other`；未批准前 `hits==0`，`approval/request.toolName=dsh_test_echo`，批准后 `hits==1`；`release` 后同一会话子请求不再含；新会话按自己的策略。
  4. 工作流 `dshTools:true,dshChildren:true` 嵌套子 Agent 走 iCode 审批、一次执行、run 结束仍只执行一次；无 opt-in 时不出现 DSH 工具。

### GAP-P1-04（P1）`/fork` 与工作区编辑的锁顺序反转（C，静态可证，需并发复现）

- **代码路径**：通用 `session/*` 在 `backend/main.py:489-490` 持 `chat.lock` 调 `session_action`；`fork` 在 `backend/sessions.py:373-375` 发布 `SessionFork` 后 `await self.app.refresh()`（`main.py:92-132` `refresh` 首行 `async with self.creation`）；`target==0` 时 `sessions.py:371-372` 调 `app.create` 也在 `main.py:243-244` 取 `creation`。另一侧 `workspace/*` 在 `main.py:401-403` 先持 `creation`，再 `spaces.edit`（`workspaces.py:274-281`）对每个受影响会话 `await chat.lock.acquire()`（无 timeout）。两把都是非重入 `asyncio.Lock`。
- **影响场景**：用户在一个工作区里用 `/fork`（尤其有较多历史/裁剪时 `refresh` 稍慢），同一时刻在另一个窗口重命名/改目录/删该工作区；或任一客户端脚本并发调用两个 RPC：fork 等 creation，编辑等 chat.lock，双向永久等待；两者请求都不返回，HTTP 45s 超时只停止等待，后端任务仍卡住并持锁；后续对该会话/该工作区所有需要锁的操作被阻塞。属于数据可用性/并发 P1，可能升级为 P0 若常见。
- **复现/验证建议**：临时副本 worker 上先 `prompt` 完成两轮使 fork 有内容；Promise.all 并发 `session/fork`（含 atSeq）与 `workspace/rename`；断言 5s 内均 resolve；再以 `workspace/updateEnvironment`/`delete` 重测。也可加 20 次循环压力；检查 `chat.lock.locked()`/`creation.locked()` 与后端存活。修复方向：refresh 改为在释放 chat.lock 后或改无锁快照；workspace 编辑先收集/释放 creation 或用可重入协调/超时；fork 不嵌套持锁调用全局锁。
- **建议测试 ID**：`IC-CONC-FORK-WS`。

### GAP-P1-05（P1）原生键位编辑器 1.8 秒空闲丢状态并强制退回标准模式

- **证据（C）**：`backend/draft_keys.py:140` 无缓冲时抛“键位状态已过期”；`:144` 每次请求后 `call_later(1800, self.close, key)` 关闭编辑器、取消 timer、`on_unmount()`；`:132-134` 全局最多 16 个缓冲，满了关最旧（可能属于另一会话/窗口）；`:123-150` 只有带 token 的请求续用。前端 `src/editor-keys.js:78` 正常发 keys 带 token；`:90-97` 任何错误（含过期）→ `release(state.token)`、`apply({mode:'standard'})`、`pending.length=0`、`error(err)`，用户这一次按键被丢弃并离开 Vim/Emacs。
- **影响场景**：`Ctrl+O` 进入编辑器选 Vim，`Esc` 到普通模式后思考/等待超过 1.8 秒再按 `x`/` dd`/`i`：得到错误提示并强制标准模式，按键丢失；Emacs 同样。多开窗口/会话时第 17 个编辑器会淘汰别人状态。这违反 README “初始模式沿用 iCode 键位、临时切换只对当前页面生效”（`README.md:68,90`）。现有测试 `refinements:40-85` 只快速连续命令，没有空闲/淘汰场景；浏览器 `web-editor.js` 未跑，也没有停顿断言。
- **修复方向**：延长/取消纯空闲过期，或过期后由后端按当前草稿自动重建同模式编辑器并重放该批按键；按会话隔离容量或淘汰时保留可恢复快照；前端在过期时透明重试一次而非强制 standard。
- **建议测试 ID 与验收场景**：`IC-EDITOR-IDLE-STATE`
  1. `icode/editor` 初始 token Vim 插入/普通模式，`sleep > 2s` 后同一 token 发送 `x`：返回删字符、`mode='vim'`、`acceptsText=false`、cursor 更新，草稿未退出 Vim。
  2. 插入模式停顿后发文本批：文本追加到原草稿；`:wq` 只更新草稿不发模型。
  3. 17 个编辑器并存（两会话/多标签）：任一被淘汰者的下一次按键仍可恢复，不静默影响其他会话草稿。
  4. 浏览器 E2E：Vim 下停顿 2.5s 再键盘输入，textarea 值与状态提示无报错、无模式回退。

### GAP-P1-06（P1，环境/发布入口）文档要求的 DSH Web 无法在本机定位；`findCli` 精确锁定版本

- **证据（A）**：`scripts/dsh.js:8` `testedVersion='0.4.0-rc.1'`；`:13-34` 依次 require.resolve、APPDATA npm、node 前缀、`npx` 缓存中版本字符串精确相等；实测返回 `未找到 DSH…0.4.0-rc.1`。`tests/launcher.test.js:11,28`、`tests/terminal.test.js:7` 立即失败；`scripts/start.js:28-39` Web 启动同一路径；`src/terminal.js:74` Web PTY `createRequire(findCli())` 同路径。真实 Desktop 0.3.0-rc.1 自带 CLI 位于 `resources/runtime/cli/bin/dsh.cmd`，但 `findCli()` 不识别。`README.md:38,49` 与 `ACCEPTANCE.md:3,7` 的“DSH Web 0.4.0-rc.1 / 23 组通过”无法在本机成立。
- **影响场景**：本机按 README 运行 `npm start`/`start.cmd`/`npm run test:browser`/`npm run test:web` 全部失败（即使 iCode 0.43 与 Desktop 可用）；Web 终端无法启动。是环境缺失与启动器版本策略叠加；不能把它当产品兼容通过，也不能把 0.3.0-rc.1 桌面当作 0.4.0-rc.2 验证。
- **建议测试 ID 与验收场景**：`IC-LAUNCH-REAL-INSTALL`：在干净机分别安装 (a) 文档版本 DSH CLI，(b) 仅 Desktop 0.4.x，(c) 仅 Desktop 0.3.0-rc.1；`npm start -- --port 0` 能打印所有者 URL 并可打开；Desktop 首次初始化→install→start→remove 幂等且不建 web profile；版本不匹配时提示缺哪个版本/如何设置 `DSH_CLI`；或将最低/精确支持版本与兼容层写入合同。完成后重跑 browser 23 组。

### GAP-P1-07（P1，环境门禁）Node engines 不满足且受支持版本未验证

- **证据（A+C）**：实测 `node --version v24.12.0`，`package.json:36` 要求 `^24.22.3 || >=26.13.1`；Desktop 自带 `runtime/versions.json` node 24.22.3 满足，但本次用系统 24.12.0 跑 `npm test`。58 通过（含纯 Node 与大量 Python 集成）说明 24.12 对这些路径无阻断；列出失败堆栈均与 Node 版本无关。`npm 11.6.2` 对 engines 仅警告/未强制。无证据表明产品依赖 24.22+ 新语法；也未在 26.13.1 或 Desktop 内置 Node 上验证 `import.meta.main`、`Promise.withResolvers`、`AbortSignal.any/timeout`、Readable/stream API 或 ws 8.23.4 行为。
- **建议测试 ID**：`IC-ENGINE-NODE`：24.22.3 与 26.13.1 各跑 `npm test`、`npm run test:tui`；记录 `npm ci` 在 engines 不满足时的行为；若产品最低实际是 24.12，应把 engines 与文档对齐而不是让验收环境默默不合规。

### GAP-P1-08（P1）186 条私有导入、无版本门禁/能力探测；“升级后建议重跑”不足以防用户踩雷

- **证据（B+C）**：§3 所列模块；静态扫描 186 条 `from chrys...`；0.43 变更已经造成两个 P0。更多仅代码支持的深层耦合：`engine.py:35-44` 临时替换 `session_host.assemble_agent_engine` 注入 `record_hook_runs=True`（注释明说为 0.42）；`:75-83` 从 TUI `widgets.chat.replay` 取 `HistoryReplayPlanner`；`:315-318` 从 `chrys.app.features.buddy.actions` 取 `record_turn`；`flows.py:10-29` 导入 `ChrysSessionHost`/`workflow_catalog` helpers，`:157-164,581-596` 直接读 `host._load_registries_if_needed/_agent_registry/_model_registry/engine.prepare()` 等私有成员；`tools_bridge.py:19-47` 永久 monkey-patch 两个模块的 `create_runtime`；`configuration.py:15-25` 依赖 `VALID_*`/`_` 常量和 serializer；`reports.py:106-135,183-268` 依赖 buddy 私有函数/常量并用白名单异常降级（`:156-164` 可降级动画，`:142` 仅捕获 ImportError 的 pet XP 可能漏其他异常）；`resources.py:19` `_collect_skill_paths`；`management.py:27-30` CLI 私有 `_enable_sandbox`；`handoff.py:6-10` 内部锁 API；`src/terminal.js:74-77` 通过 `findCli()`/Electron argv 解析 `node-pty`/xterm。`backend/info` 只报 `version/models/sandbox/tools`，不报 API 契约健康度；启动时这些动态导入多数未发生，问题延迟到用户操作。
- **建议测试 ID**：`IC-PRIVATE-API-CONTRACT`：对支持的每个 iCode 版本跑“导入 + 关键构造/字段 + 核心路径”三层冒烟；`backend/info` 返回每项探针 `{name, ok, expectedVersion}`；首用错误映射为“当前 iCode x 不支持，需升级插件/切换版本”的中文诊断而非 Python 异常原文；CI 在版本升级前预跑。
- **验收场景**：模拟缺失模块/属性、签名改变（如再改 `ApprovalRequest` 字段）、返回类型改 dataclass；插件应明确报不兼容且不执行半途写入；已知 0.43 上全部探针为 green（修复 P0 后）。

### GAP-P1-09（P1）长任务超时只是“停止等待”，原生写入无 job 句柄

- **证据（C）**：`src/boot.js:231-240` 给每次 `request` 设 `AbortSignal.timeout(long?120000:45000)`，超时提示“操作可能仍在执行，请刷新状态后再试”；`src/worker.js:139-145` 前端 abort 只删 `pending` 并 reject，已写入 Python 的调用继续执行；`backend/main.py:510-522` dispatch 任务在后台继续，完成后 `send(reply)` 因 Node pending 已不在而被忽略。`backend/management.py:43-66` `admin()` `await proc.communicate` 无超时（取消时 finally terminate），`:233-245` 只有 `req.background` 才创建 `self.jobs`；非后台 `manage/run` 可运行任意 plugin/rsi CLI，`tests/configuration.test.js:219` 的 admin 用例耗时 91 秒接近 120 秒。`config/discoverModels` 的网络探测服务端也无总超时（依赖 iCode 的连接超时），客户端 120 秒后放弃。
- **影响场景**：真实 `rsi optimize/eval` 或插件安装/导出耗时超过 120 秒：浏览器收到“超时，请刷新”，但没有 jobId、确认句柄或取消按钮；原进程继续写候选配置/安装插件；用户重复点击可能叠加两个写入；关闭插件/worker 后 `self.jobs` 只在内存丢失句柄（`management.py:175-179`），python 被 kill 时其 CLI 孙进程是否随 Windows 作业树结束**需验证**。
- **建议测试 ID**：`IC-MANAGE-LONGTASK`：桩子进程 sleep 130s → `manage/run` 前台/后台语义；HTTP 取消后 poll 应见 job 或明确“该操作不可后台”；cancel 后进程退出（检查 pid）且无文件变更；断开重连后 jobs 可列/可取消或服务重启时明确清理；`discoverModels` 总超时上限验证。
- **修复方向**：所有可能超过阈值的 `manage/run` 默认后台 job 并返回 job id；`admin()` 加可配置总超时并输出有限 stderr；把 job 状态落盘/可重连，或插件卸载时显式等待/终止；前端对超时显示 job 句柄与取消。

### GAP-P1-10（P1）DSH 原生提问答复路径绕过 iCode 校验

- **证据（C+A 可达性）**：`backend/engine.py:500-521` `answer()` 只在 `outcome.kind=='result'` 时继续；对 `QuestionToUser` 直接 `by_id={a['id']:a for a in answers}`，`selected=tuple(item.get("selected",()))`、`custom=(item.get("custom") or "").strip()`，`AskUserAnswer(values=selected or ((custom,) if custom else ()), note=custom if selected else "")`、`cancelled=not any(a.answered…)`；没有 `validate_ask_user_answers`，也不检查选项标签属于 `event.questions[i].options`、单选唯一性、allow_custom、必答。`backend/interactions.py:167-172` 的 `question_answers` 则调用原生 `validate_ask_user_answers` 且要求全部 answered，供 `session/respond` 与工作流 `Live.answer` 使用。`engine.ask` 为 `QuestionToUser` 发出 `user-questions/request` 瀑布帧（`:442-445,447-456`），探针/浏览器走 DSH 原生卡片即 `$events/result` 到此路径；`main.py:404-411` 只校验 `$events` clientId 存在，不校验具体窗口/请求归属。
- **影响场景**：恶意或缺陷客户端（同源 owner 窗口）可提交不存在的标签、多选单选多值、伪造自定义当已选；iCode 可能接受并据此执行后续工具/工作流动作，和“response 路径拒绝”的行为不一致，也破坏“原生审批/提问规则”。同一 `$events/result` 可回答其他会话的 pending，若多窗口身份不同无法区分（虽同为本机 owner）。
- **建议测试 ID**：`IC-ANSWER-VALIDATE`：合法单选（标签→`values`）、多选、自定义；非法单选多值、未知选项、缺答、空自定义、多余 `id`、`kind!='result'`；两条路径（`$events/result` 与 `session/respond`）结果必须一致拒绝或规范化；跨会话 pending key 拒绝；拒绝后 `icode/pending` 与 `requests` 状态正确、不能重复回答。

### P2 打磨项（含建议验证，不全部要求立即阻断）

- **GAP-P2-11 文档数字/版本与实现脱节**：`docs/COVERAGE.md:87` 写 `npm test` 69 项，`docs/ACCEPTANCE.md:7` 写 71 项，实测 71；`README.md:104`、`COVERAGE.md:54,96`、`ACCEPTANCE.md:74` 写 83 个可持久化字段，0.43 实测 85（代码动态生成所以测试 `>=83` 通过，是文档过期）；四个文档多处以 0.42.0/0.4.0-rc.* 为“适用版本”，应新增明确“已验证版本矩阵/当前真实版本”章节（BLOCK-ENV-01 的文档面）。`ENTRY-AUDIT.md` 的 `screens/dialogs/background_task.py` 等路径在 0.43 仍存在（已核）。建议 `IC-DOCS-COUNTS`。
- **GAP-P2-12 工作区路径身份不做 realpath**：`backend/workspaces.py:13-14` `identity=abspath+normcase`，不解析 junction/符号链接/8.3 短路径；`find()` `:107-110` 与 `refresh()` `:87-98` 可能把同一目录经链接/短路径注册成重复条目或保留孤立目录组；`WorkspaceRegistry` 原生返回的 primary_cwd 可能是真实路径。影响 Windows 常用 junction、`SUBST`、短路径。建议 `IC-WORKSPACE-IDENTITY`：声称同一目录的链接/别名在主工作区切换与 attach folders 后不产生重复；“类似但不同目标”的 junction 不应误合并。需验证（C）。
- **GAP-P2-13 `view.json` 损坏无恢复**：`backend/workspaces.py:45-56` 只捕获 `FileNotFoundError`；`json.loads` 语法错误、字段类型错误直接让 `Backend.load` 失败（worker 退出），用户丢失插件可用性；`state` 子键 `archived/pinned/sessionOrder/feedback/toolFilters` 类型错也会在后续崩溃。建议 `IC-VIEWSTORE-RECOVERY`：截断/写坏/旧 schema `view.json` 时启动告警、备份坏文件并继续只读/重置视图数据；数据仍以 iCode 原生历史为准。
- **GAP-P2-14 UTF-8 截断与特殊字符边界**：`backend/references.py:78-85` 引用会话按字节 `body[-remaining:]` 后 `.decode(errors="ignore")`，从头部截断可能静默丢掉首字符的部分字节（合计预算，无省略号）；`backend/media.py:14-18` 只对附件文件名处理 Windows 保留设备名，`backend/resources.py:47-56` 的技能/快捷资源名正则不处理 `con`/`nul`/`com1`/尾点尾空格等，Windows 写路径可能失败或指向设备；`backend/draft_keys.py:86` 要求 `len(char)==1`，组合 emoji（VS16/ZWJ/肤色）char 长度 >1 会报“无效的编辑按键”（IME 多 code point 输出同理，需前端拆分策略验证）；`backend/journal.py:378-381` 重放只处理 text 与 ReplayToolCall，其他内容块不投影（助手图片等块在重放是否丢失需验证）。建议 `IC-UNICODE-EDGE`：中文/4 字节 emoji 在 64KiB 引用预算两端、搜索摘录高亮 UTF-16 索引、附件名 `CON.png`/`aux.txt`/`名称. `、组合字符 Vim 输入；预期不抛未捕获错误、不丢可见字符或给出可理解提示。
- **GAP-P2-15 发布/工作流小边缘**：`backend/commands.py:98` `manuals()` `lru_cache(maxsize=1)` + `BUILTINS[item.name]`，若未来 iCode 新增第 29 条主命令将 KeyError 使 `/man` 500（0.43 仍 28 条通过）；`flows.py:523-528` 工作流 rename 不允许空标题恢复自动，而 Chat rename 允许（行为不一致）；`flows.py:577-585`/`:587` 使用 `app.models[req['model']]` 下标，非法模型 ID 返回原始 KeyError 字符串而非中文校验；`flows.py:449-451` timeout 接受 bool（True→1.0）与 `float('inf')` 拒绝但错误泛化，可为 `IC-WORKFLOW-EDGE` 边界验证。P2。
- **GAP-P2-16 可访问性/本地化细节**：`src/client.js:274-280` 后端切换组 `aria-label:'Agent backend'` 英文，中文界面混用；`src/boot.js:295` iframe title `'iCode'` 无“iCode 后端视图”描述；Tabs 用 `aria-pressed` 按钮组而非 tablist/tabs，若 DSH 宿主只按 role 导航可能不可预期；`setMode` 错误/`main.py:508` 未支持 RPC 统一中文，但底层 ImportError 透传英文 Python 文本；无 axe/焦点环/高对比度自动断言。浏览器测试文档有 `web-layout` 检查 390×844 等，本次 D；建议 `IC-A11Y-SMOKE`（键盘仅用 Tab/Enter/Esc 完成切后端、开面板、关弹窗、恢复焦点；读屏名称中文；320×568 与 390×844 无水平溢出；非仅视觉截图）。P2。
- **GAP-P2-17 测试假绿/离线可复现性**：`tests/configuration.test.js:143` 仅 `>=83` 不锁版本字段集合，0.43 实际 85 仍通过；`tests/web-commands.js:53-62` 仅断言每个命令打开面板且不调用模型，不核对参数分支结果（文档 `COVERAGE.md:109` 自认）；`tests/tools.test.js:5-26` 用自造注册表而非真实 DSH 全局注册表证明过滤规则；`tests/client.test.js` 只解析注入的 `<script>` 文本可执行，不验证真实 DSH 客户端模块装载生命周期（实际 Desktop 0.3 宿主未验证）；`tests/bit` 多处 Python `pythonChecks` 直接运行 `tests/fixtures/*.py` 验证静态/模拟结构（真正 iCode 行为由其余集成用例覆盖）。文档 23 组浏览器/桌面结果不在仓库产物内（`dist/` 不存在），纯离线不能重现。建议 `IC-TEST-HERMETIC`：固定并随仓/CI 提供合规 DSH Web+Chrome；或用官方 CLI 包目录锁定版本；断言真实版本号；对每条命令加参数/执行结果断言，区分“入口到达”与“行为正确”。
- **GAP-P2-18 Web 终端与系统动作风险**：`src/terminal.js:74` 依赖 `findCli()`（Web 环境缺失时必崩）；`localShells` 依 PATH 命中 `pwsh.exe/powershell.exe/cmd.exe`，WindowsApps 别名可能 `existsSync` 为真但实际不可启动**需验证**；`closeAll` 只在 `/clear` `/delete`（`src/index.js:187-190`）调用，`release`/后端切换不结束用户 PTY（设计为保持任务运行，需确认是否期望）；交接 `request_release` 只在 5 秒内轮询释放（`handoff.py:64-68`），真实对端关闭较慢会报失败但实际已释放，刷新即 free，UI 需提示。建议 `IC-TERMINAL-REAL`：真实 DSH Web+Windows 创建/输入中文/缩放/多写者只读/退出码/保留 scrollback/关闭/会话删除清理；并验证真实 TUI 交接与 `launch_new_chrys_window`。P2/需验证。
- **GAP-P2-19 内存与崩溃路径**：`src/worker.js:71-96` 子进程退出时 abort 执行中的工具并清 pending；Python 侧 `ToolBridge.call`（`backend/tools_bridge.py:62-72`）仍在等 tool-result，直到 300s 超时，期间 iCode 回合挂起；通常旧 Python 随后退出、影响有限但重启失败/只退出而不关闭 stdin 的场景**需验证**。`backend/engine.py:159` `self.seen` requestId 集合、`media.staged` receipt、`management.jobs` 完成项均仅进程内且部分无上限/无清理；长期宿主多轮后内存增长。建议 `IC-WORKER-CRASH-RECOVERY`：worker 中途崩溃/重启，前端 stream 结束、工具调用失败不悬挂，重连后会话可用；内存压力扫描。P2。
- **GAP-P2-20 “继续生成”空闲乐观显示**：`backend/journal.py:101-108` `continuation` 当 `self.host` 不存在时用 `bool(self.native_id)` 判定可重试；恢复/释放后的会话若最后一个 error/aborted 实际不可重试，按钮仍显示，点击 `sessions.py:586-597` 才报“当前没有可重试”；属 UX 误导与一次错误往返。建议 `IC-CONTINUATION-AFFORDANCE`。P2。
- **GAP-P2-21 工作区编辑/释放的审批模式副作用**：`backend/workspaces.py:285-286` 对受影响空闲宿主 `chat.release()`，而 `sessions.py:492-507` `release` 最后 `sync_choices(mode="manual")`；因此同一工作区中仅重命名工作区、改附加目录，也会把用户先前选择的 auto/bypass 会话模式静默重置为 manual；`chat.release` 同时清 `child_tools/asides/injections/paused`（有 require_releasable 保证空闲/无待答，基本安全）。是否产品有意（安全默认）需在合同里明示；若不是，应只在目录授权实际变化时释放并保留/恢复已确认模式。建议 `IC-WORKSPACE-RELEASE-MODE`。P2/需产品确认。

---

## 6. 文档声明 ↔ 代码/实测核对（防止把声明当已验证事实）

| 文档声明（位置） | 代码/实测事实 | 结论 |
| --- | --- | --- |
| 适用 iCode 0.42.0、Desktop 0.4.0-rc.2、Web 0.4.0-rc.1、Node 26.13.1（`README.md:49`、`COVERAGE.md:3`、`ACCEPTANCE.md:3`、`ENTRY-AUDIT.md:3`） | 真实安装 iCode 0.43.0、Desktop 0.3.0-rc.1、无 DSH Web、Node 24.12.0（§1） | 只能作为历史记录；不能作为当前安装的兼容声明（BLOCK-ENV-01） |
| `npm test` 69 项（`COVERAGE.md:87`） vs 71 项（`ACCEPTANCE.md:7`） | 实测 `tests 71`（§2.1） | `ACCEPTANCE` 数字对；`COVERAGE` 过期 P2-11 |
| 83 个可持久化字段（`README.md:104`、`COVERAGE.md:54,96`、`ACCEPTANCE.md:74`） | 0.43 实测 85；代码动态取 `specs_by_field`；测试断言 `>=83` | 0.42 数字或旧记录；实现自适应，文档过期 P2-11 |
| 28 主命令/5 别名/22 扩展均可从输入框访问（`COVERAGE.md:60,79`、`ENTRY-AUDIT.md:3`） | `commands.py` 常量齐；`activity:285` 在 0.43 上注册/manual 28 条与扩展键一致；浏览器 55 名逐条 = D | 注册层真；执行层被 P0-01/02 破坏；“均可访问”不等于可用 |
| `/diff` `/rollback` `/fork` 已验收（`COVERAGE.md:35,45-46`、`ACCEPTANCE.md:65-66`） | 0.43 实测 3 个用例 ImportError（§2.2） | 失效，须更新为 0.43 验收 |
| `/approval` 支持手动/自动/跳过（`COVERAGE.md:47`） | 0.43 活动宿主 `TypeError`；仅无宿主 auto 可走 | 部分失效，P0-02 |
| 原生子 Agent 使用 DSH 工具、待办/真实钩子/后台任务（`COVERAGE.md:101`、`ACCEPTANCE.md:57`） | 钩子/后台/待办后端多数 A 通过；子 Agent 四项因 0.42 工具名失败；探针正向 | 子 Agent 声明按 0.42 成立；0.43 需迁移后重新记录 |
| TUI 对照：聊天/工作流/侧栏七页/六设置/F 键/中断继续（`ACCEPTANCE.md:51`、`COVERAGE.md:88`） | `node tests/tui.js` 在真实 0.43.0 exit 0（§2.1） | ✅ 本机实测支持该范围（0.42/0.43 均通过） |
| 23 组浏览器 + 真实 Desktop 验收细节（`COVERAGE.md:92-105`、`ACCEPTANCE.md:15-70`） | 本机无 DSH Web 0.4.0-rc.1；Desktop 实际 0.3.0-rc.1；未跑任何组（§2.4） | D 需验证；不能引用为当前仓库在本机的通过结果 |
| Windows iCode 0.42.0 无原生文件沙箱；强制启用拒启/允许降级告警（`COVERAGE.md:112`、`ACCEPTANCE.md:83`） | `ownership:144` Windows 沙箱拒绝与显式告警降级 **A 通过**（0.43.0）；emit 逻辑 `main.py:179-186`、worker exit 78 文案 `src/worker.js:74-76` | 该行为在 0.43 仍成立（测试通过）；内核隔离其他系统未验证（文档已声明） |
| 外部模型/远程 MCP/第三方插件/付费 RSI 未验证（`COVERAGE.md:113`） | 未连任何外部；配置/stdio/插件仅本地回环 | 文档诚实边界，保留为“需验证” |
| `/settings` 即时项更新活跃宿主（`COVERAGE.md:54`） | `configuration.py:498-514`；`support:59` 普通设置即时生效 A；审批模式也属 LIVE/即时但走 `SetApprovalMode` 失败 | 普通设置通过；审批模式例外 P0-02 |
| `F12` 查看 session.json 确认后只读（`README.md:106`） | `reports.py:91-93`→`archive_view.py:25-73`；`refinements:24` A 版本/拒绝/边界；浏览器入口 D | 后端通过；UI D |

---

## 7. 建议的合同化测试 ID 与优先实施顺序

1. **先修两个 P0（必须先于任何“0.43 兼容”声明）**：`GAP-P0-01`（模块路径兼容层 + 复核 `widgets.diff_view.*` 子助手）→ 跑 `IC-DIFF-ROLLBACK-043` 与 `native.test.js`/`workflow.test.js`；`GAP-P0-02`（SetApprovalMode 构造/持久语义）→ 跑 `IC-APPROVAL-MODE-043` 与 `review.test.js`。目标：本机 `npm test` 若只修这两项，应从 58/71 升至 64/71；剩余 4 项夹具+3 环境。
2. **迁移子 Agent 夹具与断言**：`IC-SUBAGENT-043`；目标 68/71（除 3 环境）并确保新断言真正覆盖 0.43 异步 `sub_agent` 事件。
3. **闭合环境门禁**：`IC-ENV-MATRIX-01`、`IC-LAUNCH-REAL-INSTALL`、`IC-ENGINE-NODE`；决定并文档化支持版本（建议至少 iCode 0.43.0、Desktop 0.4.0-rc.2/实际安装、Web 0.4.0-rc.1、Node 24.22.3+ 或 26.13.1+）；浏览器/桌面在合规环境重跑并保存结果产物。
4. **并发/编辑器/长任务/校验**：`IC-CONC-FORK-WS`、`IC-EDITOR-IDLE-STATE`、`IC-MANAGE-LONGTASK`、`IC-ANSWER-VALIDATE`。
5. **韧性与打磨**：`IC-PRIVATE-API-CONTRACT`、`IC-VIEWSTORE-RECOVERY`、`IC-WORKSPACE-IDENTITY`、`IC-UNICODE-EDGE`、`IC-A11Y-SMOKE`、`IC-TEST-HERMETIC`、`IC-DOCS-COUNTS`。

**覆盖较薄弱的路径（合同必须显式列“未验证/需验证”而非默认为通过）**：Web/Desktop UI 全层（本次零组）＞真实终端/系统弹窗/新终端/文件管理器（仅参数拦截或未跑）＞回滚/差异文件数据正确性（0.43 全断）＞活动宿主审批语义与自动审核竞态（0.43 全断）＞工作流文件修复/嵌套子 Agent 0.43 验收（1 红 1 夹具）＞并发长任务/崩溃恢复＞编辑器空闲/IME＞可访问性窄屏中文特殊字符前端＞真实第三方/外部模型/远程 MCP/付费 RSI（文档已声明未验证）。

---

## 8. 复现权限、隔离与未改动声明

- 本次仅执行的写入：复制仓库到系统临时目录（`icode-audit-…\repo`）、在该副本创建只用于探针的 `tests/probe-subagent.mjs`（随后随临时目录清理或保留在临时区，不在仓库）、写入本报告 `docs/compat/icode-gap-analysis.md`。
- 工作区 `backend/__pycache__` 的出现来自其他测试/进程在同一工作树的 Python 导入（gitignore），不是本次有意改动；本次所有 `npm test`/探针使用副本运行。真实 iCode 安装仅只读导入/反射；未启动真实 Desktop UI、未改任何 iCode 配置、模型或 MCP 凭据；报告不含任何密钥/Token/配置内容。
- 复现命令（建议在临时副本，避免 `.local` 截图/服务端口污染工作区）：
  - `node --version && npm --version`
  - `node --test --test-concurrency=3 tests/*.test.js`（本机 71/58/13）
  - `node tests/tui.js`（本机 exit 0）
  - `node -e "import('./scripts/dsh.js').then(m=>m.findCli())"`（本机报缺 DSH 0.4.0-rc.1）
  - `node tests/probe-subagent.mjs`（临时探针，0.43 `sub_agent` 形态）
  - 合规环境再跑 `npm run test:browser`、`npm run test:desktop`（本次未执行，需验证）。
- 结论可复核锚点：业务代码 `c1e56ad9…`；文档声明行号见 §6；iCode 0.43.0 安装来源 `%APPDATA%\uv\tools\icode-tui`（uv receipt + METADATA 0.43.0）；DSH Desktop asar manifest 0.3.0-rc.1；临时测试输出汇总 `tests 71 / pass 58 / fail 13 / skipped 0 / duration_ms 665922.78` 与 TUI 四行 `TUI reference complete`。
