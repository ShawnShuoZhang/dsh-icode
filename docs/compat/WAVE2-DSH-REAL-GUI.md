# WAVE2 DSH 真实双 GUI / 草稿恢复 / OS 动作证据（t47）

日期：2027-01-01（Asia/Shanghai）。基线：本地提交 `632da5181b3cee2191a45eeb93a3e4afbd0827fb`（t42 repair-round-2）。本任务只改 `tests/`、`src/aside-ui.js`、`src/worker.js` 和本文；未改合同/矩阵/路线/README/CHANGELOG/.github/backend，未推送。最终本地提交 SHA、提交后的验证与产物计数见完成报告。t43 仍须独立复验，本文不自行改矩阵状态。

## 1. 结论与建议状态

| ID | t12 最终验证 | t47 新证据 | 建议交给 t43/t14 的判定 | 仍未冒充完成的边界 |
| --- | --- | --- | --- | --- |
| **DSH-OPS-08** | blocked（只有两 Python 进程/锁） | **真实 Desktop Electron + 独立真实 DSH Web/Chrome 同时运行**；同 native 会话 `inUse` 拒绝/可读 UI、终端隔离、切 DSH、真实 Sessions 释放、`连接到 Web`、保留草稿恢复且只发一次、两真实 renderer 并发写 `view.json` | **pass 候选**：GUI 双 Host 的 P1 主路径已真实端到端 | 单一 holder/contender 场景，无 3+ Host 压力；view pin/archive 用真实 renderer 公共 RPC 并发（会话/草稿/终端/释放/重连为真实 UI 操作）；view 是确定性最后写者胜而非合并。 |
| **DSH-OPS-07** | blocked（偏好规则、刷新草稿、worker UI 缺证据） | **Web 两真实独立 tab `icode`/`dsh` 经真实 DSH 进程同端口退出重启各自恢复**；**Web 与 Desktop 真实刷新后主/侧草稿逐字恢复且不自动发送**；主/btw 各恰发一次；**两 GUI 杀真实 worker PID 出现可读错误，外层 DSH 运行与重发恢复** | **pass 候选（带 UX/平台范围注记）**：真实 Web+Desktop 均已实测 | 修了 `/btw` 草稿仅内存 Map 的真实缺陷；worker 恢复是“可读错误+重新发送恢复”，没有新增独立一键重试按钮；Desktop 两同时窗口只按同源 `localStorage` 规则说明，实跑其三连单窗口重启；未测完整 Desktop 退出重开仍保留未发送草稿；sessionStorage 迁移用专用未来键探针（DSH0.4 真实仍用 localStorage）。 |
| **IC-ARCH-07** | blocked（真实 TUI/OS 弹窗未实机） | 真实 Desktop renderer `session/openFolder` 实际打开并关闭 OS 文件管理器窗口；`session/openTerminal` 实际启动原生 iCode TUI 进程和可见 Windows Terminal 窗口；该**真实原生 TUI**广告 owner，`offered → requestRelease(released:true) → connect → here` 实测成功，非 `peer.py` 仿真 | **OS/TUI 残余可转 pass 候选**；整行仍由 t43 合并既有真实 PTY 中文/缩放/退出/清理证据判 | 本机默认文件夹处理器是 **Arke**（`ArkeWindow`），实际弹窗不是经典 Explorer/Cabinet；TUI 可见窗口内键盘交互未脚本化；`openFolder/openTerminal` 通过真实 Desktop iframe 公共 IPC 触发而非鼠标点 `forked` 卡片；未在 openTerminal 之外重复单独调用 `launch_new_chrys_window`；PTY 全矩阵不在此重测。 |

## 2. 环境、隔离与产物

- 受支持运行：Node `v24.22.3`；真实 bundled DSH CLI `0.4.0-rc.2`；真实 iCode `0.43.0` Python；真实 Windows Desktop `DeepSeek Harness.exe`；真实 Chrome + Playwright `_electron`/`chromium`。
- 每个探针使用 `tests/fixture.js` 新建 `%TEMP%/dsh-icode-test-*`，把 `DSH_HOME`、`APPDATA`/`CHRYS_SESSION_ROOT_DIR`、Electron `--user-data-dir`、`LOCALAPPDATA`、工作目录/模型/收据全部指向该临时树；不使用用户现有 `.dsh`/Desktop/Web profile。Electron transient `dsh://` 注册只在测试前无主时由测试移除；不碰其它安装。探针 `finally` 关闭浏览器、Web 进程树、Desktop/Playwright、fixture；OS 探针只关闭本轮新建窗口并按本轮新 PID 结束原生 TUI，实测清理结果见 §5。
- 生成证据在仓库忽略目录 `.local/t47-gui-evidence/`（重跑覆盖/重建；不提交二进制/运行日志）：
  - `multiclient-report.json`、`multiclient-terminals-desktop.png`、`multiclient-terminals-web.png`、`multiclient-refused-web.png`、`multiclient-recovered-web.png`
  - `ops07-web-report.json`、`ops07-web-tab1-icode-before-restart.png`、`ops07-web-tab1-icode-after-restart.png`、`ops07-web-tab2-dsh-before-restart.png`、`ops07-web-tab2-dsh-after-restart.png`、`ops07-web-before-refresh-drafts.png`、`ops07-web-after-refresh-drafts.png`、`ops07-web-worker-crash-state.png`
  - `ops07-desktop-report.json`、`ops07-desktop-pref-icode.png`、`ops07-desktop-restart-restored-icode.png`、`ops07-desktop-before-refresh-drafts.png`、`ops07-desktop-after-refresh-drafts.png`、`ops07-desktop-worker-crash-state.png`
  - `os-actions-report.json`、`os-actions-desktop.png`（OS 弹窗证据为探针保存的原始 `Win32_Process`/`EnumWindows`/桌面窗口清单 JSON 数值，不是用 Electron 截图冒充 OS 窗口截图）。

### 复现命令（本机受支持环境）

```powershell
$nodeDir = "$env:TEMP\t4\node2422\node-v24.22.3-win-x64"
$env:PATH = "$nodeDir;$env:PATH"
$env:PLAYWRIGHT_MODULE = "$env:APPDATA\npm\node_modules\@playwright\cli\node_modules\playwright-core"
$env:CHROME_PATH = "${env:ProgramFiles}\Google\Chrome\Application\chrome.exe"
$env:DSH_DESKTOP_EXE = 'D:\Users\Shawn\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe'
Remove-Item Env:DSH_PROFILE,Env:DSH_ICODE_DEBUG,Env:KEEP_FIXTURE -ErrorAction SilentlyContinue
cd D:\dsh-icode

node tests/compat/probe-real-gui-multiclient.mjs       # DSH-OPS-08，最终实跑 exit 0，118.1s（高负载时可能更久）
node tests/compat/probe-real-gui-ops07-web.mjs         # DSH-OPS-07 Web，最终 exit 0，237.7s（同机并发负载下）
node tests/compat/probe-real-gui-ops07-desktop.mjs     # DSH-OPS-07 Desktop，最终 exit 0，127.0s
node tests/compat/probe-real-gui-os-actions.mjs        # IC-ARCH-07 OS/TUI，最终 exit 0，42.6s
```

探针公共启动/清理在 `tests/compat/real-gui-harness.mjs`。运行前 `git status` 的共享工作树可能含其它 teammate 的未提交文件；最终验证必须从“只含最终提交”的 clean detached worktree 重新执行（报告给出 SHA/退出码/计数）。

## 3. DSH-OPS-08 — 真 Desktop + 真 Web 双 GUI 并发

**复现**：`node tests/compat/probe-real-gui-multiclient.mjs` → **exit 0**，`REAL_GUI_MULTICLIENT_OK`。证据 `multiclient-report.json` 与四张最终状态截图。不是 Python 两进程 probe 的替代，而是真实 Electron Desktop + 独立 Node DSH Web server + 真 Chrome 两个 GUI Host 同时存活。

### 3.1 真实 PID、Host、共享 native 身份

| 项 | 最终实测 |
| --- | --- |
| Desktop Host | Electron PID **43372**；隔离 `userData`；真实 bundled Desktop 窗口 `dsh-app://app/dsh-icode-view?dsh-icode-view=1` |
| Web Host | 独立 DSH Web launcher PID **41232**；独立 Chrome/Playwright，loopback URL（token 已隐去） |
| 同时存活 | 阶段记录 `bothAlive:true`；最终 `integrity.bothPidsAlive:true` |
| 共享 native 会话 | Desktop 真 composer 发 `WARM-DUAL-GUI-47` → `iCode OK`，Desktop 本地别名 `icode-eea7a7da-6bc1-470d-86d0-fc20377b0fec`，native ID **`bf993705-8250-443b-a60f-bc5ab29b64af`**，modelCalls=1 |
| Web 独立 Host 发现/打开 | `backend/refresh` 后 `icode/chats` 找到同一 nativeId，本地别名 **`icode-bf993705-8250-443b-a60f-bc5ab29b64af`**，title `WARM-DUAL-GUI-47`；通过真实 `/sessions` 对话框点击 `button.di-choice` 打开，`sameNativeId:true, distinctAliases:true` |

### 3.2 终端与队列不串话

- 两个真实 GUI 同时各自打开右栏终端，键盘输入并执行不同回显：Desktop `echo T47-DESKTOP-PTY-6A1`，Web `echo T47-WEB-PTY-9B2`。两真实 PTY body 均含命令回显+输出（计数≥2）。
- `terminal/list` 各自返回独立 UUID：Desktop `7b1cb069-f8f4-44d6-8148-6abfac208bca`；Web `639e9dc5-1ba3-49c8-ab6c-81252115d2c1`；交集 `[]`。
- DOM 全文：Desktop 只含 `T47-DESKTOP-PTY-6A1` 不含 Web marker；Web 只含 `T47-WEB-PTY-9B2` 不含 Desktop marker。截图 `multiclient-terminals-desktop/web.png`。
- 队列：Desktop holder 的 `session/monitor.queue:null` 全程保持；Web 冲突提交未进入 Desktop 或 Web 的模型队列（该 prompt 模型调用 0）。

### 3.3 真 inUse 拒绝与冲突侧可读 UI

1. Desktop 真 composer 发送 `queued-first`，真实 fixture 模型流被扣住；Desktop `session/monitor.running:true`、`queue:null`，native ID 同上。
2. Web 真 composer 填 `WEB-CONFLICT-47` 并按 Enter（真实 `api.sendPrompt` → `/icode/rpc session/prompt interactive:true`）。捕获真实 HTTP wire：
   `result:{ok:true,value:{accepted:false,inUse:true}}`。
3. Web 渲染的交接对话框原文（DOM innerText）：
   `会话交接 / WARM-DUAL-GUI-47 / <隔离 sample 路径> / <nativeId> / 本次消息未发送。完成交接后，请核对输入框中的草稿和附件。 / 另一个 iCode 客户端正在写入此会话。请在另一端完成工作后退出或释放，页面会自动更新。 / 关闭`
4. 可见告警原文（`[role=alert]`）：`会话正在其他 iCode 窗口使用。请完成交接后再发送。 (gateway/internal)`。
5. `WEB-CONFLICT-47` 模型调用 **0**；Desktop `running` 仍 true。截图 `multiclient-refused-web.png`。

### 3.4 同时切换、外层 DSH 独立运行

- 关闭 Web 交接对话框（真实 `关闭` 按钮，因为 modal 会拦截 pointer），在 holder 仍 running 时用 Web 真实后端切换按钮切到 DSH；外层真实 DSH 发 `DSH-PARALLEL-WEB-47`，模型请求 `model='dsh-test'` 并渲染 `DSH OK`。
- 切回 iCode：iframe 重新可见，Web 当前别名仍同一 native 别名；未发送草稿仍为 `WEB-CONFLICT-47`；Desktop holder 仍 running，Desktop iCode DOM 不含 `DSH-PARALLEL-WEB-47`（modelCalls 只增 Web DSH 的 1 次）。

### 3.5 真实释放、重连、恢复只发一次

1. 解除 fixture 扣留，Desktop monitor 变 idle；Desktop 真 `/sessions` 对话框当前会话卡片点 `交还终端`。捕获 Desktop renderer wire：`session/release → {ok:true,value:{released:"bf993705-8250-443b-a60f-bc5ab29b64af"}}`。
2. Web 真键盘 **F1** 打开 Sessions（保留草稿），点该别名卡片 `会话交接`，打开真实 Access 对话框。周期检查后渲染：
   `会话已空闲，可以在当前窗口继续。 / 连接到 Web / 关闭`。
3. 点击真实 `连接到 Web`；对话框隐藏；`session/access → {state:'here'}`。主 composer 原文恢复 `WEB-CONFLICT-47`。
4. 真 composer 重发同一草稿：wire `session/prompt → {ok:true,value:{accepted:true}}`；该 `ic-test` 模型调用恰 **1** 次；渲染 `iCode OK`；monitor idle；当前别名仍映射同一 nativeId `bf993705-8250-443b-a60f-bc5ab29b64af`。截图 `multiclient-recovered-web.png`。

### 3.6 `view.json` 跨真实 Host 写与最终完整性

Desktop 与 Web renderer 同时通过各自真实 `window.dshIcode.request` 发起 `workspace/pinSession`（Desktop 别名）与 `workspace/archiveSession`（Web 别名），并 `Promise.allSettled`：

- Desktop `pin` → `{pinnedSessionIds:["icode-eea7a7da-6bc1-470d-86d0-fc20377b0fec"]}`；
- Web `archive` → `{archivedSessionIds:["icode-bf993705-8250-443b-a60f-bc5ab29b64af"]}`；
- 两请求均成功。最终磁盘 `view.json` 可解析，具备 `pinned/archived/aliases/directories/names/sessionOrder/feedback/toolFilters` 全部类型字段；最终快照 `pinned:[desktopAlias]`, `archived:[]`，即 **Desktop pin 完整落盘，Web archive 的结果被后写覆盖**；`bothPersisted:false`，`corruptBackups:[]`。策略是 owner-only 原子替换 + 跨进程写锁串行化；最后写者胜，不提供合并事务。
- Archive 后 Web 的 UI 当前选择被清空（`webCurrentAfterArchive:null`）是归档活动会话的 UI 效果；`icode/chats` 仍能在两个 Host 各自找到同一 native 且 Web alias 未变、`webPersistedArchived:true`；Desktop 当前别名不变且 monitor 仍 idle。
- 最终完整性：两 PID 仍存活、`dataDirEntries:["view.json"]`、Desktop/Web `pageErrors:[]`、Web `consoleErrors:[]`；native 共完成 warm+recovery 2 轮，recovery 模型恰 1 次。无损坏 JSON、无页面异常、无队列/终端串话。

**建议**：DSH-OPS-08 从 t12 `blocked` 转 **pass 候选**。真实 GUI 主路径已覆盖 inUse、UI 可读、终端/队列隔离、切换、释放、恢复与并发 view 持久化；残余是压力规模和非合并语义，不是已知产品失败。

## 4. DSH-OPS-07 — 重启偏好、刷新草稿与 worker 崩溃

### 4.1 产品修复：`/btw` 草稿真实持久化（`src/aside-ui.js`）

- 修复前独立源审：`aside-ui.js` 的 `drafts=new Map()` 只活在 iframe 文档内；整页刷新/重载会重建，侧边“顺便问”未发送草稿丢失。主 composer 草稿由 DSH 原生会话持久化，原有真实 Web reload 已覆盖。
- 修复：`aside-ui.js` 为每个本地 iCode 会话使用 iframe 公共 `localStorage` 保存 `btw-draft:<sessionId>` → `{text,thread}`；`boot.js` 已把 iframe `localStorage` 完整包为 `dsh-icode:` 前缀，因此 raw 只出现 `dsh-icode:btw-draft:<id>`，外层 DSH 不出现无前缀草稿键。`readDraft` 懒恢复；`onInput/save` 写入；accepted `post`、清空输入、会话 removed 的 `clearAsideDraft` 删除 stored；try/catch 失败仍可用内存草稿，不抛错。未持久化瞬态 `pending` Promise。
- 回归：真实 Web/Desktop 探针下列刷新/重启/发送断言；`tests/wave2-icode.test.js` 增加 worker-exit 指引文本断言；`tests/wave2-dsh.test.js`、真实 Web `side`（报告见完成 payload）复核现有内存/React 侧稿行为未回归。

### 4.2 Web 实测（`probe-real-gui-ops07-web.mjs`，最终 exit 0）

#### 两独立 tab 的不同后端偏好经真实 DSH 退出重启

| 阶段 | 实测 |
| --- | --- |
| 真实 Web 进程 | 首次 PID **46512**，固定 loopback 端口建立稳定 origin；同端口退出后重启 PID **40984**，`assert.notEqual` 通过 |
| Tab1（独立 top-level context） | 显式点外层 iCode；raw `sessionStorage['dsh-icode.active']='icode'`；selected true |
| Tab2（同浏览器 context 新 page，独立 tab） | 新 tab 初始 raw preference `null`、默认外层 DSH；再点 iCode→iframe 内点 DSH；raw 变 `'dsh'`；此时 Tab1 raw 仍 `'icode'`、仍 selected |
| 重启后各自恢复 | 两 tab 分别在同 origin 导航到新 DSH URL：Tab1 raw `'icode'`、自动显示 iframe、`dshIcode.selected():true`、iC 模型就绪；Tab2 raw `'dsh'`、外层 DSH `aria-pressed=true`、iframe 不显示（`frameVisible:false`）；互不覆写 |
| 规则 | Web 是 **每顶层窗口/tab 独立**：`sessionStorage` 按 browsing context；同 tab 同源刷新/服务器重启保持，新 tab 不继承别 tab 偏好，无偏好默认 DSH。截图 `ops07-web-tab{1,2}-*-restart.png`。 |

#### sessionStorage 迁移/隔离探针

- 因真实 DSH `0.4.0-rc.2` workspace 当前仍用 `localStorage`，不改真实会话选择；探针用专用未来键 `dsh.test.migrated-ui-state` 模拟 DSH 测试版把 UI 状态迁到 `sessionStorage`：
  - 外层 raw 写 `OUTER-SURVIVES-47`；iframe 公共 `sessionStorage` 对同名键写 `INNER-SURVIVES-47`，读取自己的无前缀键得到 inner；共享 raw 同时含无前缀外层键和 `dsh-icode:dsh.test.migrated-ui-state`，外层原文未被覆盖。
  - 真实 Web 退出/同端口重启并重载后，外层 raw 原文 `OUTER-SURVIVES-47`、iframe 公共读仍 `INNER-SURVIVES-47`；raw keys `['dsh-icode.active','dsh-icode:dsh.test.migrated-ui-state','dsh.test.migrated-ui-state']`。
- 这是前向迁移功能隔离探针，不是断言 DSH 已真实迁移该键；t42 `probe-real-storage-isolation.mjs` 的 localStorage/sessionStorage/IndexedDB/cookie/SW 真实跨写证据保持独立。

#### 刷新前主草稿/`/btw` 草稿持久化、刷新后逐字恢复、各恰发一次

- 重启恢复的 iCode tab 真 composer 先发 `T47-WARM-WEB-DRAFTS` → `iCode OK`；本地 `sid=icode-159f45a8-...`，native `1edee09b-5e3c-4b6d-8fc1-76e392c49b0e`，warm 模型 1 次。
- 真 composer 主输入填 `T47-MAIN-DRAFT-WEB-47`（不按 Enter）；右栏真 Start/顺便问 dock 的 textarea 填 `T47-BTW-DRAFT-WEB-47`。
- 刷新前：主、侧正文正确；iframe 公共 `localStorage.getItem('btw-draft:'+sid)` = `{"text":"T47-BTW-DRAFT-WEB-47","thread":""}`；外层 raw localStorage 仅 `['dsh-icode:btw-draft:<sid>']`，无任何 `btw-draft:` 无前缀泄漏；模型调用数仍 1（未发送）。截图 `ops07-web-before-refresh-drafts.png`。
- 真实 `page.reload({waitUntil:'domcontentloaded'})`：raw active `icode` 自动恢复；主 composer **逐字** `T47-MAIN-DRAFT-WEB-47`；重新确认右栏 btw dock 后 textarea **逐字** `T47-BTW-DRAFT-WEB-47`；模型调用数未变（未自动发送）；stored 仍为带 `dsh-icode:` 前缀 raw 键且值含 BTW。截图 `ops07-web-after-refresh-drafts.png`。
- 真主 composer 焦点 Enter：`T47-MAIN-DRAFT-WEB-47` 作为当前 user turn 的请求恰 **1** 次；btw textarea 仍 `T47-BTW-DRAFT-WEB-47`、stored 仍在，btw 文本未作为新 user turn 发送。
- 真 side textarea 焦点 Enter：`T47-BTW-DRAFT-WEB-47` 作为当前 user turn 的请求恰 **1** 次；主文本没有作为新的 user turn 重放（只可作为原生上下文历史出现，不按“出现字符串”误判 replay）；accepted 后 side textarea 清空、公共存储 getItem 为 `null`。两发送均只一次。

#### 真 worker kill：可读错误、外层 DSH 可操作、新 PID/新发送恢复

- 产品修复 `src/worker.js`：退出/通信中断错误由“请检查 iCode 安装及版本”改为可操作中文指引：`iCode 后端已退出 (1)，请重新发送消息重试，或切换回 DSH 标签继续使用`（通信中断同样给重试/DSH 指引）；沙箱退出码 78 的专门诊断保留。旧有测试仅宽正则，新增 `tests/wave2-icode.test.js` 指引断言。
- Web 真实 in-flight：发 `queued-first`，fixture 流扣留、UI `RUNNING`；从真实 PID **46512→重启后 40984** Web launcher 的后代进程表找到 Python worker PID **31020**（parent 31556，命令行 `-u -E -X utf8 D:\dsh-icode\backend\main.py`）。只终止该 Python PID；585ms 内该 PID 从后代表消失。
- 纯读 DOM（不调用会懒重生 worker 的 RPC）观测到真实错误正文：
  `历史加载失败：iCode 后端已退出 (1)，请重新发送消息重试，或切换回 DSH 标签继续使用（gateway/internal）`。
  当时可见操作按钮含“停止生成”；**无专门一键重试图标/按钮**，但错误文本明确指导重试或切 DSH。截图 `ops07-web-worker-crash-state.png`。
- 释放 fixture 扣留后，在 iCode 标签点真实内层 DSH：外层发 `DSH-WHILE-WORKER-DEAD-WEB-47` → 请求 `model='dsh-test'`、UI `DSH OK`，证明外层 DSH 不依赖 iCode worker。返回 iCode 时已观察到自动懒重生新 worker 进程 PID **30348/47824**（不同旧 31020）；真实 composer 发送 `T47-AFTER-CRASH-WEB-47` → `ic-test` 当前 user turn 调用恰 1 次、完成 `iCode OK`、旧崩溃错误从 DOM 消失。不是只调用 `monitor` 伪造恢复。
- **边界**：没有新增独立点击式 Retry 控件；产品提供的可操作路径是读错误文案后重发（已实测可恢复）或切 DSH（已实测可用）。若合同硬性要求一一键按钮，交 t43/t14 裁决；不把它写成已有按钮。

### 4.3 Desktop 实测（`probe-real-gui-ops07-desktop.mjs`，最终 exit 0）

#### 真实 Electron Desktop 三次启动偏好

| 启动 | 真实 Electron PID | 操作/恢复 | raw `localStorage['dsh-icode.active']` |
| --- | --- | --- | --- |
| 1 | **45900** | 初始无偏好；真实点外层 iCode | 停止前 `icode` |
| 2 | **46468** | 重启自动恢复 iCode：iframe 可见、模型 `ic-test`、`selected():true`；随后真实 iframe 内点 DSH | 切换后 `dsh`，停止前 `dsh` |
| 3 | **7524** | 重启按 dsh 恢复：外层 DSH `aria-pressed=true`、iframe 不激活（不停留错误 iCode） | `dsh`；为后续草稿再真点 iCode 后 `icode` |

- 偏好存储规则：Desktop 外层与 iframe 共享同一 Electron origin 的 raw `localStorage`；通过真实单用户 profile 多轮重启验证“**最后写入者胜，重启恢复该值**”。同一 Electron `userData` 下多个 Desktop 文档/窗口共享该 raw key，理论上任一窗口最后切换即全局偏好；本探针没有同时创建两个 Electron BrowserWindow，因此“两同时 Desktop 窗口”只作明确规则说明，实际两窗口不同后端由 §4.2 真实 Web 两 tab 实测。截图 `ops07-desktop-pref-icode.png`、`ops07-desktop-restart-restored-icode.png`。

#### Desktop 真实刷新草稿

- 启动 3 真 composer 发 `T47-WARM-DESKTOP-DRAFTS` → `iCode OK`；本地 `icode-26ffe764-...`、native `f56da19a-5b8e-4721-9b0b-629fe881110d`，warm 1 次。主草稿 `T47-MAIN-DRAFT-DESKTOP-47`；右栏 btw textarea `T47-BTW-DRAFT-DESKTOP-47`。
- 刷新前 iframe 公共 stored `{"text":"T47-BTW-DRAFT-DESKTOP-47","thread":""}`；外层 raw 仅 `['dsh-icode:btw-draft:icode-26ffe764-...']`、无无前缀泄漏；raw active `icode`；模型调用仍 1。
- `page.reload({waitUntil:'domcontentloaded'})`：真实 Electron renderer 刷新；iframe 自动恢复；主草稿逐字恢复；重新打开/确认 btw dock 后侧稿逐字恢复；模型调用未变（不自动发送）。截图 before/after。
- 主 Enter：主文本当前 user turn 恰 1 次，btw 保持原文且未发送；side Enter：btw 当前 user turn 恰 1 次，主不重放，btw 清空、公共存储为 `null`。
- 更新后的错误指引在 Desktop 真实验证：真实 in-flight worker PID **40776**（parent 11704）被终止，2407ms 内消失；纯 DOM 读到 `历史加载失败：iCode 后端已退出 (1)，请重新发送消息重试，或切换回 DSH 标签继续使用（gateway/internal）`，`hasReadableCrash:true, hasRetry:true`；同样只有“停止生成”控件，无独立 Retry 按钮。外层切 DSH 发 `DSH-WHILE-WORKER-DEAD-DESKTOP-47` 用 `dsh-test` 成功；自动重生新 worker PID **2832/17060**（≠40776）；重发 `T47-AFTER-CRASH-DESKTOP-47` 恰 1 次、`iCode OK`、旧错误消失。截图 `ops07-desktop-worker-crash-state.png`。
- **边界**：未在完全退出 Desktop 再启动后保留“未发送主/侧草稿”；只验证真实刷新/重载下持久化（以及 Web 真实服务器重启偏好）。未新增一键重试按钮，理由同上。

**建议**：DSH-OPS-07 由 t12 `blocked` 转 **pass 候选**。真实缺陷 `/btw` 刷新丢失已修复并由两个真 GUI 验证；偏好规则、刷新草稿和 worker 可读错误/恢复均有真实证据。把“无点击式 Retry 控件”“Desktop 同时两窗口未另建”“整应用重启未发送草稿未测”的边界交 t43/t14；不冒充已覆盖。

## 5. IC-ARCH-07 — 真实 Desktop OS 动作与原生 TUI 交接

**复现**：`node tests/compat/probe-real-gui-os-actions.mjs` → **exit 0**，`REAL_GUI_OS_ACTIONS_OK`；证据 `os-actions-report.json`（`phases.identity/openFolder/openTerminal/tuiHandoff/boundaries/cleanup`）。使用一个真实 Desktop Electron PID **44988**；真实 bundled DSH/iCode；真实 Windows 桌面会话（`GetShellWindow` 可见），不是 mock。

### 5.1 真实 `session/openFolder`

1. Desktop 真 composer 发 `T47-OS-ACTIONS-WARM-47` → 持久化 native `7f48dc0f-12f4-49bf-b482-3934b33f74e3`，identity：`id`、`path=...\data\sessions\7f48dc0f12f4` 实际存在、`resume:"icode -s ..."`、`canOpen:true, terminal:true, turns:1, bytes:35362`。
2. 在真实 Desktop iframe renderer `window.dshIcode.request('session/openFolder',{sessionId,id,confirm:true})` → `{ok:true,value:{opened:"7f48dc0f-..."}}`。产品 `backend/handoff.py` 真正调用本机文件管理器打开该目录。
3. Windows 原生 API 观测：基线窗口句柄集之外新出现可见窗口：
   `hwnd=124128022, pid=24268, className="ArkeWindow", title="7f48dc0f12f4 - Arke"`。
   即本机默认文件夹处理器 **Arke** 的真实 OS 窗口，标题为隔离 session 目录名。`Shell.Application.Windows()` 的 Explorer 枚举为 `null` 是因为默认处理器不是 Explorer Cabinet；不把未列到 Explorer 说成未弹窗。
4. 只向该新 HWND `PostMessage(WM_CLOSE)`；轮询 `EnumWindows` 确认 `stillPresent:false`，`closed:true`。不杀用户已有 app。

### 5.2 真实 `session/openTerminal` / `launch_new_chrys_window`

1. 同一真实 Desktop renderer 调用 `session/openTerminal {id,confirm:true}` → `{ok:true,value:{opened:"7f48dc0f-..."}}`；后端 `handoff.py` 先 release 自己的 Host，再走原生 `launch_new_chrys_window`。
2. `Win32_Process` 新出现真实原生 TUI：
   `pid=26820, parent=44304, name=python.exe, command="C:\Users\Shawn\AppData\Roaming\uv\tools\icode-tui\Scripts\python.exe  -m chrys.app.cli.app __tui_subprocess__ --session 7f48dc0f-... --__sandbox-selection=jiuwenbox:off --no-sandbox"`。
3. `EnumWindows` 新可见窗口（相对基线）：
   - `hwnd=134285710, pid=26820, className="PseudoConsoleWindow", title=""`；
   - `hwnd=34672052, pid=44832, className="CASCADIA_HOSTING_WINDOW_CLASS"`（Windows Terminal 宿主窗口），title 为 iCode Python 可执行路径，宿主 PID 44832（新窗口差异内）。
   真实控制台/Windows Terminal 窗口和原生 TUI 进程实际存在；不是后台无窗口假启动。

### 5.3 真原生 TUI 交接（非 fixture peer）

让刚由产品启动的真实 TUI 自己接管会话：

- 真实 Desktop renderer 轮询 `session/access` 共 **73** 次，状态顺序 **`free:false → busy:false → offered:true`**：TUI 启动早期未持锁，随后原生 owner 接管使 Web state=busy，TUI 空闲后 advertiser 生效 state=offered。
- offered 真实对象：`{id:"7f48dc0f-...", title:"T47-OS-ACTIONS-WARM-47", cwd:"<隔离 sample>", state:"offered", offer:"<随机token>"}`。
- 真实 `session/requestRelease {confirm:true, offer}` → `{ok:true,value:{released:true}}`。后端通过原生 `TakeoverOwner`/`query_owner(peer,"take")` 联系刚启动的真实 TUI，并等待其释放锁；不是测试桩应答。
- 真实 `session/connect {id, confirm:true}` → `{ok:true,value:{connected:"7f48dc0f-..."}}`；随后 `session/access → {state:"here"}`。
- 此时原生 TUI 进程仍存活（`nativeTuiAliveAfterRelease:true`），证明是真实 TUI 协作交接而非杀进程伪造释放。探针最后只按 PID **26820** `taskkill /T /F` 清理；`cleanup.killedTuiProcesses:[{pid:26820,stillAlive:false}]`、`remainingTuiOwnedWindows:[]`、`closedOsWindows:[{hwnd:124128022,stillPresent:false}]`，没有遗留测试窗口/Python TUI 进程。

### 5.4 明确边界

- 真实弹出证据来自 Win32 进程/窗口枚举；没有对 OS 弹窗作屏幕截图或 OCR，也未向新 TUI 控制台逐键输入命令/验证其可视界面文字。原生 TUI 交接是通过其真实 takeover owner + Desktop renderer 状态机验证，不冒充键鼠人工操作。
- 本机没有 Windows Explorer `Cabinet` 窗（默认文件管理器是 Arke）；证据证明 openFolder 的真实默认文件管理器窗口弹出/关闭，不声称经典 Explorer。
- `launch_new_chrys_window` 是经真实 `openTerminal` 路径调用并实际生成原生 TUI；没有另写测试直接 import 该 Python 函数绕过产品。
- 本任务未重跑完整 PTY 矩阵（中文输入、resize、退出码、scrollback、多写者只读、删除清理等属既有证据/其它任务）；§3.2 只证明双真实 Host 各自 PTY 输入回显/隔离。IC-ARCH-07 整行仍由 t43 结合旧 PTY 证据与本文 OS/TUI 新证据独立裁决。

**建议**：t12 的 IC-ARCH-07 `blocked` 所缺“真实 OS 弹窗/真实 TUI 交接”已有真实实机证据，可转 **OS/TUI 残余 pass 候选**；上述未自动化边界如实交 t43/合同裁决。

## 6. 改动、回归与最终清理清单

| 路径 | 作用 |
| --- | --- |
| `src/aside-ui.js` | `/btw` 草稿按会话持久化到 iframe 已前缀的 localStorage；读取/写入/accepted 清理/removed 清理；存储不可用保留内存回退 |
| `src/worker.js` | worker 退出/通信中断错误文本改为可读“重新发送消息重试 / 切换回 DSH”指引；沙箱专门诊断保留 |
| `tests/compat/real-gui-harness.mjs` | 隔离真实 Desktop/Web/浏览器启动、profile 安装、RPC 记录、进程树/Worker PID 定位、端口/清理帮助 |
| `tests/compat/probe-real-gui-multiclient.mjs` | 新增 DSH-OPS-08 真双 GUI 并发探针 |
| `tests/compat/probe-real-gui-ops07-web.mjs` | 新增 DSH-OPS-07 真 Web 两 tab/重启/迁移/草稿/worker 探针 |
| `tests/compat/probe-real-gui-ops07-desktop.mjs` | 新增 DSH-OPS-07 真 Desktop 三重启/刷新草稿/worker 探针 |
| `tests/compat/probe-real-gui-os-actions.mjs` | 新增 IC-ARCH-07 真 Desktop OS/TUI 动作观测探针 |
| `tests/wave2-icode.test.js` | 补 worker 退出后重试/返回 DSH 指引回归断言 |
| `docs/compat/WAVE2-DSH-REAL-GUI.md` | 本文 |

- 受支持 Node 最终真实探针结果：multiclient exit0；OPS07 Web exit0；OPS07 Desktop exit0；OS actions exit0（见 §2）。探针运行期间对共享工作树其它 teammate 的未提交修改不作归属；本任务不修改它们的文件。
- 回归/静态/包校验在最终本地提交的 clean detached worktree 执行，结果、命令/退出码、实际包 ZIP/tgz 计数与最终 SHA 由任务完成 payload 记录；不重写旧报告/矩阵。未推送。
- 清理：最终成功运行的自建 OS 窗口/TUI 进程见 §5 清理结果；失败调试产生的临时 Arke 窗口与 TUI 进程已手动按本轮新 PID/HWND 清理，随后成功重跑确认无残留；临时 `__pycache__` 不进入包，`.local/t47-gui-evidence` 为忽略目录。
