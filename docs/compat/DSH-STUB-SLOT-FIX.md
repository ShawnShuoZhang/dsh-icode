# R4-02/R4-03 修复记录：DSH stub 语义与逐 slot 降级诊断（t30）

日期：2027-01-01。基线：DSH Desktop/bundled 0.4.0-rc.2 + 真实 iCode-TUI 0.43.0 + 受支持 Node 24.22.3。范围仅 `src/`、`tests/`、本文；未改 contract/matrix/roadmap/README/CHANGELOG/其他 owner 报告/.github，未改安装或真实用户 profile，未推送。

## 1. 根因（t27 Round4）

- **R4-02 / DSH-INT-19**：`src/index.js` 的 shell stream stub 对 `cuaAccess/sessionApps` 固定回 `[]`、`productAnalytics/watchPolicy` 固定回 `false`。真实 DSH Host 0.4.0-rc.2 对 args-less CUA 请求回 `gateway/arguments-invalid`（缺 `sessionId`），对 `productAnalytics/watchPolicy` 回 `gateway/invocation-unavailable`；iCode 无法真实提供这两项数据，却以合法 item 假值冒充，既非真实兼容也非显式禁用。`account/watch` 虽结构相同，但 `links.usageUrl/topUpUrl` 置空字符串，真实 Host 为 `https://platform.deepseek.com/usage`、`https://platform.deepseek.com/top_up`。
- **R4-03 / DSH-INT-27**：`src/client.js` 约 14 处 `ctx.slots.inject(name, …)` 在 slot 族缺失/改名时只静默不执行回调；VM 能证明“不抛、不丢其他族”，但没有逐族 `reportCapability`/可见诊断。真实 0.4.0-rc.2 正常启动 15 类 slot 渲染全过，不能用宽覆盖代替逐族降级提示。

## 2. 修复

### 2.1 `src/index.js` — 不再伪造不可用流数据

- 新增 `disabledStream(endpoint, feature)`：返回带 `stubUnavailable:true, code:'gateway/invocation-unavailable', details:{endpoint}` 的 Error；`sinks.fail` 对带 `stubUnavailable` 的错误发出标准 `{type:'error', streamId, error:{code,message,details}}` 帧，其它错误仍走原 `failure`（`gateway/internal`）不变。
- `cuaAccess/sessionApps` 与 `productAnalytics/watchPolicy` 不再返回 item 假值，改为抛 `disabledStream`：真实 owner WS 收到 `type:'error'`、`code:'gateway/invocation-unavailable'`、`details.endpoint` 与该 endpoint，message 明确“请在 DSH 标签使用 …（iCode 标签未提供 …；DSH 原标签不受影响）”。这是真实 DSH Remote 客户端可消费的 error 帧形状（与真实 Host 自己的 error 帧同构），不会把假 `[]`/`false` 当数据。
- `account/watch` 保持 `{type:'snapshot', state:{status:'signed-out', attempt:null, links:{usageUrl:'https://platform.deepseek.com/usage', topUpUrl:'https://platform.deepseek.com/top_up'}}}`，与真实 Host 默认 `platformOrigin` 的 signed-out 快照字段和值一致，不再用空字符串冒充。
- 保留真实前端自动消费的 5 条 stub 既有兼容字段：`remoteAccess/follow`（`{type:'baseline',owner:true}`）、`pluginEvents/follow`（`{type:'baseline',graph:…}`，clientModules 缺失时最小合法 baseline + 诊断仍保留）、`deviceHub/presence`（hostId/recognition）、`account/watch`（同真实 signed-out 快照）、`connectorAccounts/watch`（`accounts:[]`）。未改其它 RPC allowlist/拒绝逻辑、未绕过 owner/24MiB 等边界。

### 2.2 `src/client.js` + `src/boot.js` — 逐 slot 可见降级与正常基线零告警

- `src/client.js` 在 `apply` 内新增 `slotLabels` 与 `injectSlot(name, callback)`；全部 14 处原 `ctx.slots.inject(...)` 调用改经该 helper。对每个被用 slot 族：
  - 回调正常同步触发 → 不产生任何 slot 诊断；
  - `ctx.slots.inject` 回调未触发（slot 缺失/改名）→ 以 feature **`slot.<slot名>`** 调用 `reportCapability`，message 含精确 slot 名、中文降级功能标签（例如 `slot.conversation.input.model.options` → 模型菜单的“管理模型/编辑 Agent 预设”入口），并以“缺失或已改名；对应 iCode 功能已降级，其他功能与 DSH 原标签可用”结尾；同一族多次尝试（如 `contextMenu.icon` 8 个键、`conversation.view` 3 个视图）只报一次去重；
  - `ctx.slots.inject` 缺失或调用抛错 → 同样以 `slot.<name>` 报可读诊断/返回 noop，不中止其他族；
  - 若声明稍后才到达（真实 Cordis `Slots.inject` 会在声明出现时再次执行回调），回调触发时调用 `api.clearCapability('slot.<name>')` 撤回先前降级诊断，避免正常 0.4.0-rc.2 出现持久虚假告警。
- `src/boot.js` 的 `integration` 诊断数组新增 `resolveCapability(feature)` 去除对应族并暴露为 `window.dshIcode.clearCapability`；`reportCapability`/`integration()` 原有行为不变。诊断通过既有 `/diagnostics` 顶部“DSH 集成自检”可见，亦写 console warn（仅真实缺失时）。

### 2.3 测试更新（未放宽旧断言）

- `tests/compat/wave1-transport-faults.test.js` 第 10 项改为更强断言：健康 all-slots baseline 的 `slot.*` 诊断必须为空 `[]`；对基线实际 `inject` 的每个 slot 族逐一缺失，断言 `error=null`、恰一条 `slot.<family>` 诊断、message 含 slot 名及“缺失或已改名/已降级”、本族条目只丢自身、其他族注册全保留（含非注册型 `conversation.trajectory.images` 钩子）。
- `tests/compat/probe-real-transport.mjs` 更新为新的正确语义：健康真实 iframe baseline 断言 `slotDiagnostics=0`、`slotCrashes=0`、`pageErrors=[]`；owner WS 对 `cuaAccess/sessionApps`、`productAnalytics/watchPolicy` 断言收到 `type:'error'`（非 item 假值）并验证 `gateway/invocation-unavailable`/message/details；保留 5 条 item stub 的字段/diff 与 `account/watch` 与真实 Host `links` **deepEqual**；对两条真实 Host ground truth error 帧断言 `gateway/arguments-invalid`（cua args-less）与 `gateway/invocation-unavailable`（productAnalytics）；最终 `REAL_TRANSPORT_OK` 拆分 `stubShapeDiffs`（仅 5 条 item，全为 `[]`）、`disabledEndpoints`（stubFrame/realHostFrame/code/message 对照）、`baselineSlotDiagnostics:0`、`baselineSlotCrashes:0`。

## 3. 实际验证命令、退出码与真实输出摘要

受支持 Node 环境（与 Round3/4 相同）：`$nodeDir="$env:TEMP\t4\node2422\node-v24.22.3-win-x64"`；`PATH=$nodeDir;$PATH`；`PLAYWRIGHT_MODULE=%APPDATA%\npm\node_modules\@playwright\cli\node_modules\playwright-core`；`CHROME_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe`；真实 bundled DSH 0.4.0-rc.2 + 真实 Chrome + 真实 iCode 0.43.0；仅临时 fixture。

| 命令 | 退出码 | 实测输出摘要 |
| --- | ---: | --- |
| `node scripts/ci/verify.mjs --suite wave1`（系统 Node v24.12.0，仅诊断 WARN） | **0** | `passed 13, failed 0, warnings 1 (node-policy Node24.12显式WARN), skipped/blocked 0`；`wave1-client-guards 13/13`、`wave1-platform-contracts 8/8`、`wave1-icode-native 5/5`、`wave1-evidence 10/10`、**`wave1-transport-faults 10/10（修改后新强断言通过）`**；offline 9 项全 PASS（`static-js`83、`static-python`33、`package-build`231 ZIP / 230 tgz、两次摘要一致、`tests-core`12、`tests-ci`9）。 |
| Node24.22.3 + env `node tests/compat/probe-real-transport.mjs` | **0** | `REAL_IFRAME_WS_OK {sent:10,received:13,autoEndpoints:[5个自动外壳流+5个worker流],shellSamples:{remoteAccess baseline, pluginEvents graph, deviceHub presence, account links真实URL, connectorAccounts []}, slotDiagnostics:0, slotCrashes:0}`；`REAL_TRANSPORT_ALLOWLIST_OK {attempts:41,shared:4,denied:8,rpc:13}`；`REAL_WS_NON_OWNER_REJECTED {status:401}`、`REAL_WS_WRONG_ROUTE_REJECTED socket hang up`；`REAL_WS_OWNER_STUBS_OK`：5 条 item stub + `explicitErrors` 两条 `{code:'gateway/invocation-unavailable', message:'请在 DSH 标签使用 …（iCode 标签未提供 …）', details:{endpoint}}`；`REAL_STUB_FIELD_COMPARE`：5 条 item fieldDiffs `[]`，account/watch real/stub links 完全相同（`https://platform.deepseek.com/usage` / `…/top_up`），真实 Host `cuaAccess/sessionApps` error `gateway/arguments-invalid`、`productAnalytics/watchPolicy` error `gateway/invocation-unavailable`；`REAL_WS_PROTOCOL_REJECTIONS_OK`（1007/1008/大帧/重复streamId等沿用通过）；`REAL_TRANSPORT_OK {stubShapeDiffs:{5条item全[]}, disabledEndpoints:{…realHostFrame:'error'…}, baselineSlotDiagnostics:0, baselineSlotCrashes:0}`。 |
| Node24.22.3 + env `node tests/web.js`（真实 DSH Web 标准端到端） | **0** | `iCode can see: dsh_test_media, dsh_test_echo, dsh_test_media_offload, dsh_test_fail`；`Workspace file tree and preview OK`；`Browser OK: tabs, DSH + iCode chat, tool approval / rejection, reload, native CLI import and continuation`；真实 Web 正常渲染/工具/草稿/重启无回归（slot helper 未产生错误诊断；若产生 slot.* 该端到端/诊断自检将与 probe 的 slotDiagnostics:0 对照）。 |
| Node24.22.3 + env `node tests/desktop.js`（真实 Windows Desktop 0.4.0-rc.2） | **0** | 全场景 PASS：first-run/重装安装、native buddy、fullscreen/Ctrl+O、双后端独立模型/工具/流/工作区、native caption/concurrent chat/approved plugin tool、reload pending/rejection/native continuation、iCode-only Start tools/side tabs/drafts、workspace file preview、sidebar browser loopback、Desktop-bundled PTY、native file picker + iCode ZIP export、restart/history/Ctrl+N/native picker/DSH Ctrl+O、unavailable Python fallback/removal/original Desktop restart/untouched Web profile。 |
| Node24.22.3 + env `node tests/compat/probe-real-client-faults.mjs`（可选既有真实客户端故障探针） | 未在本轮重跑（由 QA full/独立复验覆盖；本轮已实跑真实 transport + Web 标准 + Desktop 全场景） | 既有 Round4 证据保持；新增 slot helper 的健康基线零诊断由 `probe-real-transport` 的 `slotDiagnostics:0` 与 VM baseline 断言直接验证。 |

最终提交快照的受支持/必需离线复核：在仅含本任务提交的隔离干净 worktree（排除并发 t28 未提交文件及其 Python `__pycache__`，这些不属于本任务提交）执行 `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline`，退出 **0**；`passed 8, failed 0, warnings 1 (node-policy Node24.12 显式 WARN), skipped/blocked 0`；`static-js` 83、`static-python` 33、`package-build` **232 ZIP / 231 tgz**、`package-reproducible` 两次 SHA-256 清单一致、`tests-core` 12/12、`tests-ci` 9/9。共享工作区曾因并发 t28 的未跟踪 `tests/__pycache__` 导致 `package-build` 拒绝 `.pyc`；该缓存不是本提交成员，也未修改打包规则或放宽检查；干净提交快照离线全过。受支持 Node 24.22.3 下未再运行整个 `wave1` 套件（iCode 原生/离线部分在系统 Node 已全过；Node24 下专项 `wave1-transport-faults` VM 10/10、真实探针、真实 Web 与真实 Desktop 均实跑 exit0），未把系统 Node 的离线通过外推为受支持 Node 全套原生门禁；完整 `full` 由 captain 安排独立复验。

## 4. 逐合同 ID 证据判定与残余

| 合同 ID | 本轮证据 | 预期判定 | 残余/说明 |
| --- | --- | --- | --- |
| **DSH-INT-19**（7 壳层 stub） | 真实 owner WS 7 条全查；5 条自动消费 stub 与真实 Host 字段 diff `[]`，`account/watch` links 与真实 Host 逐值相等；两条不可真实提供的 endpoint 改为显式 `gateway/invocation-unavailable` error 帧 + “请在 DSH 标签使用”，不再有假 `[]`/`false`；真实 Host ground truth error codes 记录（cua args-less `arguments-invalid`、productAnalytics `invocation-unavailable`）；真实 Web 启动自动消费 5 条无 pageErrors/slot crash；真实 Web 标准与 Desktop 全场景回归 exit0 | **pass 候选**（原 fail R4-02 已修；由 t27/QA 复验后转 verified） | ① `cuaAccess/sessionApps`、`productAnalytics/watchPolicy` 在 0.4.0-rc.2 启动基线未自动订阅，故 error 帧由 owner WS 协议级实测与真实 Host error 帧同构验证；未观察到真实前端主动订阅这两条时的展示文案/禁用 UI（error 帧是真实 Remote 客户端可消费形状，不应 crash，但 UI 未逐页截图）。② `account/watch` 仍固定为真实 Host 默认平台 origin 的 signed-out 快照；若用户配置自定义 `platformOrigin` 或 DSH 实际账号已登录，iCode 外壳不镜像其登录态（设计上账号只在 DSH 原标签；当前 stub 不冒充已登录，仅链接真实平台默认 URL）。③ 真实账号/插件/连接器/CUA 逐页操作并非本轮修复范围；既有 full 真实 browser/Desktop 回归已过，交互穷尽归 DSH-INT-34。 |
| **DSH-INT-27**（~15 类 slot） | VM：健康 baseline `slot.*` 诊断 `[]`；每个被用 slot 族逐一缺失：无 throw、恰一条 `slot.<name>` 含标签/缺失或已改名/已降级诊断、仅丢本族注册、其他族保留；非注册型 `conversation.trajectory.images` 也诊断；真实 `probe-real-transport` 健康 iframe `slotDiagnostics:0, slotCrashes:0, pageErrors:[]`；真实 Web 标准与真实 Desktop 全场景 exit0 正常渲染无回归 | **pass 候选**（原 fail R4-03 已修；由 t27/QA 复验后转 verified） | 未做真实逐 slot 改名注入/DOM 清单截图（任务“如可行”）；当前由真实 VM 全族新建诊断 + 真实健康 E2E/transport 证明，逐 slot 真实改名留作残余证据增强；`clearCapability` 后到声明清除逻辑未单独 VM 模拟晚到声明（真实 Cordis reconcile 回调触发时调用 clear；健康同步基线不触发该路径）。 |
| 其他 Round3/4 行 | 未由本修复改动或宣称升级 | 不适用 | 未重开已关闭 F-01..F-06/R3-F01/F-07/F-08；既有 `wave1` 13/13 与真实 Web/Desktop 回归通过，未改其它 owner 文档/断言。 |

## 5. 变更文件与本地提交

本轮仅改：`src/index.js`（stub 语义）、`src/boot.js`（clearCapability）、`src/client.js`（injectSlot 逐族诊断）、`tests/compat/wave1-transport-faults.test.js`（强断言）、`tests/compat/probe-real-transport.mjs`（新语义真实探针）、新增本文。已固化为本地 commit `fix: 修复 DSH stub 语义与逐 slot 降级诊断`（父 `c9df124`），不推送；最终 SHA 与变更路径由完成报告给出。未改 `backend/`、README、CHANGELOG、contract、matrix、roadmap、其他 owner 报告或 `.github/`；未将并发 t28 的 `backend/flows.py`、`tests/workflow-*`、`tests/web-handoff.js` 纳入本提交。
