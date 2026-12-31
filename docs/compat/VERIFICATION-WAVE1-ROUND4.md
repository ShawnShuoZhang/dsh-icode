# Wave 1 独立兼容性验证 · Round 4（t27）

日期：2027-01-01 01:44–02:20（Asia/Shanghai）。验证对象：最新 **HEAD `7cad3c0363cef9b379996fad1ff5c1c4fbe76bf3`**（`docs: 记录 GitHub 托管原生验收实际证据与残余`），其产品/测试核心为 `d3d19ae`（含 t24/t25），其上 `19bb6d6`/`76d78ea`/`5a03e48`/`7cad3c0` 仅 CI 准备脚本、证据与报告/文档改动。QA 在本轮只修改 `scripts/ci/verify.mjs`（把 t25 新增 `wave1-transport-faults` 接入 wave1 分类）并新增本报告；未修改产品源码、backend、既有测试断言、合同/矩阵/路线、README/CHANGELOG 或其他 owner 报告。报告与脚本变更由一个独立提交固化（SHA 见交付消息）。

## 0. Round 4 结论

**结论：仍未通过（FAIL），不得进入 Wave2 或发布。** 与 Round3 相比，真实证据显著补齐：官方 Node24.22.3/Node26.13.1 的完整本地 native full 都通过；真实 DSH 工具审批/guard/hook/附件/数据保护、真实旧/未来 DSH 安装门禁、真实 iframe 371 导出/37 单删除与私有全局故障、真实 WS 协议均有 QA 亲跑的成功日志；iCode P1 全部通过，原 P0 后端/客户端/终端/Node 矩阵缺口基本关闭。

但合同 P0 门禁仍存在**真实失败**：t26 两次 GitHub **托管** native full 都实际执行并失败（`failure`），残余为 9 个原生 workflow Node 测试 + 3 个浏览器 workflow 组，同指 iCode 原生 workflow 来源发现错误；最终 `d3d19ae/7cad3c0` 上没有再派发修复后的托管 native 成功 run。另有 P1 观察到真实残留：`DSH-INT-19` 两条 stub 假值/空链接与真实 Host 不符且无明确禁用帧；`DSH-INT-27` 缺逐 slot 显式诊断；`DSH-INT-32` 逐私有全局真实 Desktop/upload 故障注入仍缺；`DSH-INT-24`/`ECO-02` 超时与 each-ask allowed-once 语义、`DSH-INT-34` 交互操作集穷尽证据仍缺。按“全部 P0 与 Wave1 必达 P1 合同条款都有本轮实测/可复现证据才通过”，不能判 pass，也不把离线/本地全绿冒充远端托管 native 全绿。

| 范围 | Round3 | Round4 最新 HEAD |
| --- | --- | --- |
| P0 26 行 | 18 pass / 0 fail / 8 blocked | **22 pass / 2 fail / 2 blocked** |
| Wave1 必达 P1 56 行 | 41 pass / 0 fail / 15 blocked | **51 pass / 2 fail / 3 blocked** |
| QA 独立 tests/compat | 26/26（guards13/platform8/native5）+ evidence10 | **46/46**：QA自有26 + t20 evidence10 + t25 transport-faults10，全部经QA复跑 |

## 1. 实际 HEAD、证据绑定与环境

- **实际 HEAD/origin**：`7cad3c0363cef9b379996fad1ff5c1c4fbe76bf3`。开始验证时 `git status --porcelain` 空；验证中唯一 QA 改动为 `scripts/ci/verify.mjs` 接入新套件和本报告新增。
- **产品/测试字节**：`git diff --stat d3d19ae..HEAD -- src backend tests package.json package-lock.json scripts/ci/verify.mjs scripts/dsh.js ...` 输出为空；`d3d19ae..HEAD` 总差异仅 `docs/compat/NATIVE-CI-EVIDENCE.md`、`docs/compat/VERIFICATION-NODE26.md`、`scripts/ci/prepare-native-hosted.ps1`。因此 t23 在 `d3d19ae` 上独立取得的 Node26 native full 证据与当前 HEAD 的产品/测试/命令字节相同；当前 HEAD 的远端 push run 只走离线矩阵。
- **系统默认**：Windows x64，Node v24.12.0 / npm11.6.2（低于 engines，仅诊断，显式 WARN）；系统Python3.12.2用于静态/打包。
- **官方临时受支持 Node24.22.3**：`…\Temp\t4\node2422\node-v24.22.3-win-x64\node.exe`，npm11.19.1，ABI137；`PLAYWRIGHT_MODULE=…/.dsh/profiles/desktop/node_modules/playwright-core`（1.66.1），`CHROME_PATH=…Google/Chrome/Application/chrome.exe`；未设置不支持 override。
- **官方临时 Node26.13.1**：`…\Temp\t4\node2613-full\node-v26.13.1-win-x64\node.exe`（v26.13.1/npm11.20.0，ABI147；官方zip SHA e2edda…，exe SHA f5109d…），t23 在 `git archive d3d19ae` 冻结副本上完整 npm ci + full exit0 13/13；本轮复核 HEAD 与 d3d 产品/测试无差异，未重复第二次 Node26 full，但采用本 QA 上轮同 attempt 链的亲跑日志与报告，不引用他人转述。
- **真实依赖**：iCode-TUI 0.43.0、Python3.14.9（uv `icode-tui`）；bundled DSH CLI/Desktop 0.4.0-rc.2；Chrome/Playwright真实；全部探针/fixture使用隔离 `%TEMP%` profile，环回模型，无外部凭据；运行后四个用户 `.dsh` profile 文件 SHA-256/大小/mtime 与运行前一致。

## 2. QA 亲自执行的必需与全量套件

### 2.1 系统 Node24.12 offline / wave1（最终工作树含本轮 verify 接入）

```bash
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node scripts/ci/verify.mjs --suite wave1
```

- `npm ci`：退出0，added1 ws；仅 `EBADENGINE` 对系统Node24.12的告警；锁文件未改。
- `offline`：退出 **0**；`passed 8, failed 0, warnings 1 (node-policy), skipped/blocked 0`。`static-js`83、`static-python`33；`package-build`230 ZIP entries、`package-artifacts`229 tgz成员；两次构建sha256清单逐字节一致；`tests-core`12/12（client4+tools7+compat1）、`tests-ci`9/9。计数为本报告加入前快照；报告加入后最终重新运行+1，见§7。
- `wave1`：退出 **0**；`passed 13, failed 0, warnings 1 (Node24.12显式WARN), skipped/blocked 0`。分项：offline9项；`wave1-client-guards` **13/13**（QA自有）；`wave1-platform-contracts` **8/8**（QA自有）；`wave1-icode-native` **5/5**（QA自有真实iCode约27s，period99拒绝等）；`wave1-evidence` **10/10**（t20实现者提供，QA复跑）；**新增接线** `wave1-transport-faults` **10/10**（t25提供，默认Node实跑）。QA自有独立26项断言未放宽、全部绿；新增接入只改WAVE1分类和runWave1，原offline/full兼容且tests-ci9/9通过。

### 2.2 官方受支持 Node24.22.3 完整 `full --require-supported-node`（本轮亲自重跑最新HEAD）

```powershell
$env:PATH='…\Temp\t4\node2422\node-v24.22.3-win-x64;' + $env:PATH
$env:PLAYWRIGHT_MODULE='C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core'
$env:CHROME_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/ci/verify.mjs --suite full --require-supported-node
```

退出 **0**；`passed 13, failed 0, warnings 0, skipped/blocked 0`；`Result PASS`。

| 检查 | 实测结果 | 检查耗时 |
| --- | --- | ---: |
| offline9项（Node policy/静态/打包/core/ci） | 全PASS；83JS/33Python；230ZIP/229tgz；tests-core12、ci9 | 约11秒 |
| npm-test | **PASS** `tests 79, pass79, fail0, cancelled0, skipped0, todo0`；Node `duration_ms 231656.3886` | 232100ms |
| entry-tui | **PASS** 真实iCode0.43 TUI `TUI reference complete` | 12671ms |
| entry-browser | **PASS** 真实Chrome+bundled DSH Web+iCode，**23/23**，exit0 | 542547ms |
| entry-desktop | **PASS** 真实DSH Desktop0.4.0-rc.2全场景，exit0 | 78415ms |

真实浏览器23组：standard31/installed32/missing-icode8/extended28/admin42/blank16/media17/activity24/surfaces23/navigation27/reports36/tools15/support27/editor21/review19/queue23/commands30/handoff24/layout18/entries18/side22/icons20/tabs24秒，`Browser suites passed 23/23`。Desktop真实日志同样全阶段PASS：首轮安装/重启、buddy/Ctrl+O/全屏、双后端模型/工具/流/工作区、native caption与审批、reload pending、Start tabs、文件预览、loopback browser、Desktop-bundled PTY、本地picker/ZIP导出、重启恢复/Ctrl+N/Ctrl+O、缺失Python回退、卸载与恢复原Desktop。无SKIP/失败。

### 2.3 Node26.13.1 native full（t23 独立结果核验）

- 同产品/测试字节的 `d3d19ae` 干净冻结副本，官方 Node26.13.1/npm11.20.0：`npm ci` exit0（无EBADENGINE）；`full --require-supported-node` 退出0、passed13 failed0 warnings0 skips0；`npm-test79/79 pass`（Node duration222880.0605ms、检查223280ms，真实PTY6092.6ms）、TUI PASS11441ms、真实浏览器23/23 PASS541393ms、真实Desktop0.4.0-rc.2全场景PASS81106ms。详见 [VERIFICATION-NODE26.md](VERIFICATION-NODE26.md)。
- 本轮核验最新HEAD与该快照在 `src/backend/tests/package/verify` 无差异（只多 docs/CI脚本），因此该结果可绑定最新HEAD产品/测试；Node26证据不由离线推断，不引用旧0ff结果。`BASE-05/DSH-INT-06`据此可转pass。

## 3. QA 独立复跑真实探针（t24/t25新增证据）

均在官方Node24.22.3 + 真实 DSH 0.4.0-rc.2 + iCode0.43 + Chrome/Playwright下，从最新HEAD真实源码执行，使用各自临时 fixture/隔离DSH_HOME；探针为实现者新增，QA审阅并亲跑，不直接采信其自测：

| 探针/命令 | 退出 | QA实测关键输出 | 对应合同 |
| --- | ---: | --- | --- |
| `node tests/compat/probe-real-default-tools.mjs` | **0** | `REAL_DEFAULT_TOOLS_OK {node:"24.22.3",items:[],mode:"independent-metadata",allow:null,runtimeDshTools:[],modelDshTools:[]}`；修复后默认零dsh_*回归 | DSH-INT-12、IC-CAP-10/EXT-05 |
| `probe-real-engine-gate.mjs` | **0** | 真实 bundled CLI `plugin --profile web add` 临时插件副本：`engines.dsh=99.0.0`、`0.3.0-rc.1`均 exit1、`nothing was installed`、bundles仅base/web-app、dependencies{}、无安装；`0.4.0-rc.2` exit0、bundles含dsh-icode、dependency `link:<temp>`、node_modules存在；用户web/desktop package hash前=后（9797e0…/a24f71…） | BASE-02/06、DSH-INT-07 |
| `probe-real-host-evidence.mjs` | **0** | `REAL_HOST_EVIDENCE_OK`：scenarios8、receipts1、auditCounts pre-execute7/guard5/wrapper-before4/body4/wrapper-after4/result7/host-attachments1；allow: pre+guard+wrapper+body+result各1 receipt1；iCode拒绝: Host audit0 trace0 receipt0；pre-execute deny: pre+result AUDIT_DENY no body；guard deny: pre+guard+result AUDIT_GUARD no body；each-ask agentless: pre+result `APPROVAL_UNAVAILABLE` no body；body throw: message到bridge/ToolFailure；真实附件 readImage(webp44)/fileHostPath/offloaded image→imageHostPath summary/offloaded file→fileHostPath summary；Host API readFileStream真实17字节 | DSH-INT-11/13/24、ECO-02、IC-CAP10/EXT05 |
| `probe-real-native-data-protection.mjs` | **0** | `REAL_NATIVE_CROSS_PROTECTION_OK`：DSH持久原生10文件/iCode 11文件+config哈希；iCode活动 `dshChangedByICode=[]`；DSH再活动只改自身session.v4.jsonl.zstd/projcache2项，`icodeChangedByDsh=[]`、`icodeConfigChangedByDsh=[]`；`REAL_NATIVE_WORKER_RECOVERY_OK`：kill pid38940→新pid2592，persistedTurns1，continuedAfterRestart=true，native files10→13；`REAL_NATIVE_DATA_PROTECTION_OK` | DSH-ECO-01 |
| `probe-real-client-faults.mjs` | **0** | `REAL_CLIENT_BASELINE_OK`：uiPrimitives空、Button真实React.forwardRef对象、真实图标`<use href=#dsw-icon-ellipsis-outline-medium>`、pageErrors[]；37条`REAL_PRIMITIVE_REMOVED_OK`；`REAL_CLIENT_FAULTS_OK {exported:371,keysSha256:"acca7fe5…cac82",required:37,singleExportRemovalsPassed:37,allReturnedToDsh:true}` | DSH-INT-25 |
| `probe-real-boot-faults.mjs`（安静单独运行） | **0** | baseline transport keys[fetch,streamBaseUrl]、upload keys[fetch]、isIcode true；7个`REAL_BOOT_FAULT_OK`：fetch-undefined/fetch-string pageErrors[] outer rootInert=false panelfalse notice可读；localStorage undefined/getter throws/malformed方法 throws：memory Storage roundtrip `memory-value`、pageErrors/consoleErrors[]、存储诊断可见、outer DSH storage键值不变；anchor undefined/throws：click ok不抛、href改到`/icode/session.export?sessionId=icode-probe`、notice/anchor诊断可见；`REAL_BOOT_FAULTS_OK scenarios7 facts全ok` | DSH-INT-33、DSH-INT-32部分 |
| `probe-real-transport.mjs`（安静重跑） | **0** | `REAL_IFRAME_WS_OK sent10 received13`、auto endpoints5外壳+5 worker、pageErrors[]；`REAL_TRANSPORT_ALLOWLIST_OK attempts41 shared4 denied8 rpc13`，shared实际200到原生`/api`，denied8全部ok:false含“请在DSH标签使用”且无网络落点，rpc13实际到worker且result.ok=true；`REAL_WS_NON_OWNER_REJECTED401`、wrong route socket hang up；owner7 stub帧；非法JSON1007、binary/缺streamId/重复streamId1008、未知type忽略连接仍OPEN、underLimit24117248接受并回baseline、overLimit25166848 close1006无item；`REAL_TRANSPORT_OK`同时如实报告stubShapeDiffs两条cuaAccess/productAnalytics无真实item帧、account links差异 | DSH-INT-14/15/19/34、DSH-INT-33部分 |

**探针可重复性观察（R4-05，低；非产品失败）**：`probe-real-boot-faults` 在完整 Node24 full 浏览器并发负载时两次运行都在 baseline `page.frame` 固定 `delay(3200)` 处得到info null失败；full结束后安静单独运行立即exit0全部7场景。`probe-real-transport` full结束后首次单独运行在启动 `delay(2200)`后只捕获到2条denied（断言要求8）失败；立即第二次安静重跑exit0 attempts41 denied8。两者是手动探针固定等待对机器负载敏感，不是被测产品断言回归；报告如实保留，建议后续把固定延迟改成条件等待。核心产品自动full/TUI/browser/Desktop与单元不受影响。

## 4. 新发现/残余 findings

### R4-01 — blocker — P0 `BASE-03` / `BASE-04`：托管 native full 实际执行但失败

- 独立 GitHub API 复核（只读）：最新 push run **`53010718058`**，head7cad3c0，conclusion success，但 offline四job success、native job `completed/skipped`（push非手动设计）；最新手动 native run **`53007443281`**，head76d78ea，run conclusion **failure**，native job **`164128569512`** completed/failure，runner `GitHub Actions 1000000897`，started17:21:18Z completed17:40:55Z，prepare success、`Full verification…` step failure；offline四job仍success。更早手动run53002992041也failure。
- QA尝试下载原始job log API返回HTTP403 “Must have admin rights to Repository”，不能独立下载全文；服务端job结论/step结论由公开API独立读回；t26报告 `NATIVE-CI-EVIDENCE.md` 提供了其读取的日志摘要：第二轮 verify `passed11 failed2 warnings0 skipped0` exit1，真实TUI PASS、真实Desktop PASS、`npm-test` **70/79**（9项均workflow.test.js报 `工作流已移动或更新，请重新读取源码。`）、browser **20/23**（extended/review/handoff因同workflow inspect错误失败），其余真实场景通过。
- 绑定边界：该失败run是 `76d78ea`，不含最终 d3d19ae 的 t24/t25 修复；t24/t25未修 workflow来源，最终HEAD没有新的托管native dispatch/成功日志。不能用本地Node24/26 full绿替代合同远端native全绿。根因可能是iCode原生workflow owner SID校验在GitHub托管管理员上下文跳过运行期文件（t26明确为未完全证实机制），需后续产品/CI修复后重新派发；本任务不改产品。
- 严重度：blocker（P0 Wave1门禁真实红）。阻塞 `BASE-03`、`BASE-04`（并影响RM-V1-01远端维度）。

### R4-02 — high — P1 `DSH-INT-19`：真实七 stub 中两条与 Host 语义不一致、无显式禁用

- 独立真实 `probe-real-transport` exit0证据：`cuaAccess/sessionApps` 在真实Host显式args-less请求回 `gateway/arguments-invalid`（缺sessionId），iCode stub却回 `[]`；`productAnalytics/watchPolicy` 真实Host回 `gateway/invocation-unavailable`，stub回 `false`；`account/watch` links真实Host为平台usage/top-up URL，stub置空字符串。五条自动消费外壳流字段覆盖diff[]，但这两条无真实item帧（`REAL_STUB_FIELD_COMPARE` `stubShapeDiffs`明确记录）。合同DSH-INT-19要求stub与0.4前端逐字段对照或明示“不支持/请在DSH标签使用”；假值/空链接不等同真实帧兼容也非明确禁用，且未逐页操作账号/插件/连接器/CUA外壳。严重度 high（P1真实行为差异）；blocked→**fail**。

### R4-03 — medium/high — P1 `DSH-INT-27`：逐 slot 缺失/改名无显式可见诊断

- t25新增 `wave1-transport-faults`第10项 QA复跑通过证明真实client.js VM对每个slot族缺失时不会抛、不会丢其他族，但t25报告R4-GAP-27明确：只是静默跳过注册，没有对应`reportCapability`/warning；真实逐slot改名注入与截图/DOM清单未做。合同要求缺失/改名时对应UI降级并有提示；现为静默跳过，故 **fail**（P1，medium/high）。未改产品，留后续修复。

### R4-04 — high（证据缺口/语义待确认）— blocked P0/P1 残余

- **P0 `DSH-INT-32`**：真实 baseline shapes已固定，VM对fetch/storage/anchor/Desktop parent transport/picker/hostPaths/shortcuts故障有降级证据、真实Web子文档fetch/storage/anchor故障验证通过；但真实Desktop进程内逐项移除/改形parent桥、真实iframe移除/改形`__DSH_FILE_UPLOAD__`与自身transport.fetch的可见降级/上传未做，`__ModuleLoader__`真实移除未做；仍 blocked。合同完整逐项私有全局矩阵未闭合。
- **P1 `DSH-INT-24` / `DSH-ECO-02`**：真实Host probe证明iCode允许执行一次/拒绝Host0审计/pre-deny/guard deny/body throw/附件回传，是强证据；但真实DSH each-ask在无Agent桥返回`APPROVAL_UNAVAILABLE`立即拒绝（安全不执行），合同所写each-ask allowed-once分支不可达；超时/取消未实测；实测agentless语义尚未写入合同/UI诊断。按完整条款仍 blocked，不当作全绿。
- **P1 `DSH-INT-34`**：真实启动41次transport审计/实际网络归属、owner/非owner401、协议1007/1008、大帧24MiB边界通过，但仅启动操作集；设置mutations/插件操作/Connectors/MCP/终端新建重连/文件选择/工作区Edit/Folder/会话stop/archive等交互遍历及升级重跑未穷尽，仍 blocked。
- **P0 `BASE-09`**：最终发布/追溯门禁尚未执行，且上述fail/blocked存在，不能pass。

## 5. Round 4 逐合同 ID 状态

状态：pass=合同acceptance所有条款有实际可复现实测证据；fail=观察到真实失败/行为不符；blocked=无产品失败但仍有明确未执行/未闭合证据。升级依据是本轮QA实际运行/探针或同一绑定字节的t23证据，不自动改matrix。

### 5.1 P0（26）：22 pass / 2 fail / 2 blocked

| P0 ID | R3→R4 | 证据或阻塞 |
| --- | --- | --- |
| BASE-01 | pass→**pass** | 本地Node24.22.3/Node26.13.1最新产品/测试字节full均exit0 13/13；真实版本/OS/隔离通过。远端native另记BASE03/04。 |
| BASE-02 | blocked→**pass** | QA亲跑真实DSH engine-gate：旧0.3.0rc1/未来99.0.0被真实loader exit1拒绝nothing installed无污染；当前rc2安装链接exit0；用户profile哈希不变。 |
| BASE-03 | blocked→**fail** | 托管native实际执行失败R4-01；本地绿不能替代。 |
| BASE-04 | blocked→**fail** | offline四job success/文档已更新，但托管native成功日志仍无且实际failure；P0证据链未闭合。 |
| BASE-09 | blocked→**blocked** | 最终发布门禁未到，仍有fail/blocked。 |
| IC-CAP-01 | pass→**pass** | latest full真实Desktop/Web双后端/回退全部PASS。 |
| IC-CAP-04 | pass→**pass** | 独立native atSeq+latest full回归；无回归。 |
| IC-CAP-05 | pass→**pass** | 独立diff/rollback/saveCopies+latest回归。 |
| IC-CAP-11 | pass→**pass** | 独立审批/回归/真实Desktop。 |
| IC-CAP-14 | pass→**pass** | latest npm workflow9/9+真实Web/Desktop。 |
| IC-CMD-05 | pass→**pass** | 同上fork。 |
| IC-CMD-15 | pass→**pass** | 独立period99拒绝+latest。 |
| IC-CMD-16 | pass→**pass** | 独立rollback/saveCopies+latest。 |
| IC-CMD-17 | pass→**pass** | 审批真实后端+UI。 |
| IC-CMD-26 | pass→**pass** | latest workflow/扩展/Desktop。 |
| IC-EXT-06 | pass→**pass** | 独立presets+真实权限UI。 |
| DSH-INT-07 | blocked→**pass** | 同BASE-02真实loader门禁；engines.dsh/rc2一致。 |
| DSH-INT-25 | blocked→**pass** | QA亲跑真实iframe371导出/keysSHA归档、Button forwardRef修复后baseline ui诊断空，37个单导出逐个删除均1/37降级诊断、无pageerror/slot crash、矢量fallback DOM与返回DSH可用37/37；真实full回归。 |
| DSH-INT-28 | pass→**pass** | QA独立VM slots缺失/冻结+latest full真实；无回归。 |
| DSH-INT-29 | pass→**pass** | QA独立VM恢复引用+full。 |
| DSH-INT-30 | pass→**pass** | QA独立VM projections/refresh降级+full。 |
| DSH-INT-31 | pass→**pass** | t20真实boot VM冻结/缺形/恢复/t25故障矩阵+latest full；已在wave1复跑无回归。 |
| DSH-INT-32 | blocked→**blocked** | 见R4-04；仍缺真实Desktop parent/upload/自身transport移除等故障注入。 |
| DSH-INT-33 | blocked→**pass** | QA安静独立真实iframe boot故障7场景：fetch undefined/string、localStorage undefined/throws/malformed、anchor undefined/throws全pageErrors[]/诊断可见/DSH外层可用且storage键不变，详见§3；真实full正常导出/storage回归。 |
| DSH-OPS-01 | pass→**pass** | latest真实Desktop0.4.0-rc2全场景PASS78.4s（Node24）/81.1s（Node26）安装重启卸载全过。 |
| DSH-OPS-04 | pass→**pass** | Node24/26 latest产品/测试字节真实PTY79/79、Web23/23、Desktop全过、CLI门禁。 |

### 5.2 Wave1 必达 P1（56）：51 pass / 2 fail / 3 blocked

#### iCode 范围（32）：32 pass / 0 fail / 0 blocked

`IC-CAP-02/03/08/09/10/12/13/15/16/20/25/26`、`IC-DETAIL-01/02`、`IC-NATIVE-TUI-01`、`IC-CMD-01/02/03/04/08/11/12/14/18/20/21/24/25/28`、`IC-ARCH-01/04` 全部 **pass→pass**。依据：QA本轮最新full Node24（及t23 Node26）真79/79、TUI、23/23、Desktop全场景回归；QA独立26项全过；新并入wave1-transport-faults10全过。本轮新关闭：`IC-CAP-10`、`IC-EXT-05` 由blocked→**pass**——QA真实host probe证明默认零泄漏、iCode允许一次仅一次、拒绝Host0审计、pre/guard deny、ToolFailure/附件回传真实通过；t25 forwardRef修复确保真实控件正常。残余each-ask allowed-once/超时不在该bridge核心验收范围，归DSH-INT24/ECO02 blocked并在报告明示；不再把已取得的真实批准/拒绝/执行次数当缺证据。

#### DSH / baseline 范围（24）：19 pass / 2 fail / 3 blocked

| P1 ID | R3→R4 | 证据/残余 |
| --- | --- | --- |
| BASE-05 | blocked→**pass** | Node24本轮full exit0 13/13 + Node26 t23同绑定字节full exit0 13/13；两版严格offline全绿；Node24.12拒绝/engines未降。 |
| BASE-06 | blocked→**pass** | QA真实engine-gate旧/未来副本被loader拒绝nothing installed无依赖污染，当前rc2接受；真实前向边界实测。 |
| DSH-INT-05 | pass→**pass** | QA VM loader malformed+真实加载正常。 |
| DSH-INT-06 | blocked→**pass** | Node24/26 full+严格offline全绿，锁ws未改；Node26官方npm ci exit0无EBADENGINE；Node24远端CI npm ci success。 |
| DSH-INT-10 | pass→**pass** | QA独立形状故障+full无回归。 |
| DSH-INT-11 | blocked→**pass** | QA真实host probe正常execute/ToolFailure hooks/guard/body throw可读；getAll默认零泄漏metadata survey；同名冲突/Registry unavailable单元回归保留。 |
| DSH-INT-12 | pass→**pass** | QA真实default tools probe零dsh_*、显式allow真实Web/full79项；修复后无回归。 |
| DSH-INT-13 | blocked→**pass** | QA真实附件host probe readImage规范化webp回传、fileHostPath、offloaded image不读bytes而摘要、offload file摘要；Host readFileStream真实17bytes；unit缺失/缺引用降级保留；残余桥fallback只非host后端未真触发，不冒充。 |
| DSH-INT-14 | blocked→**pass** | QA full真实视图/owner/CSP/503正常；t20真实apply边界+fault注入register/readResource缺失/抛错产生可读Host logger.warn且其余route保留；诊断可见为Host日志（记录限制），无崩溃。 |
| DSH-INT-15 | blocked→**pass** | QA真实transport probe：owner WS帧/401/错误upgrade/坏协议1007/1008/大帧24MiB接受、>24MiB拒绝无item；registerUpgrade缺失/抛错单元降级保留；overlimit1006仍证拒绝，未冒称1009。 |
| DSH-INT-16 | pass→**pass** | 真实handler边界+fault+full真实JSON/multipart。 |
| DSH-INT-18 | pass→**pass** | owner/guest/inject+真实load。 |
| DSH-INT-19 | blocked→**fail** | R4-02真实stub差异；仍无显式禁用/字段真实兼容。 |
| DSH-INT-20 | pass→**pass** | QA wave1 evidence10 +真实full files；无回归。 |
| DSH-INT-21 | pass→**pass** | 真实PTY/79项全过；Node24/26。 |
| DSH-INT-22 | pass→**pass** | PTY协议/Desktop/Web/TUI。 |
| DSH-INT-23 | pass→**pass** | Node24/26 worker79/79+缺Python回退。 |
| DSH-INT-24 | blocked→**blocked** | 真实host强证据通过，但超时/取消未实测、each-ask allowed-once不可达/agentless语义未合同化；完整验收仍缺，R4-04。 |
| DSH-INT-26 | pass→**pass** | QA独立形状+fault+full。 |
| DSH-INT-27 | blocked→**fail** | R4-03每slot缺失静默跳过无显式提示，真实逐slot改名/截图未完成。 |
| DSH-INT-34 | blocked→**blocked** | 真实启动41次allowlist/协议/owner通过；全交互操作集/升级重跑未穷尽，R4-04。 |
| DSH-INT-37 | pass→**pass** | QA evidence/t25真实client故障+full外观。 |
| DSH-ECO-01 | blocked→**pass** | QA真实cross-protection哈希：iCode不改DSH持久原生文件，DSH不改iCode原生/config；真实Web+DSh标签+worker kill/respawn继续会话；派生cache/logs边界明确，单次kill非压力残余记录；真实Desktop隔离原标签保护full回归。 |
| DSH-ECO-02 | blocked→**blocked** | 真实host审计计数/guard/body throw通过，但each-ask agentless拒绝与合同允许分支语义、300s超时、写入合同/UI诊断仍缺，R4-04。 |

> 未列Wave1的8个P1（BASE-07、IC-CAP-18/24、IC-EXT-11、IC-ARCH-02、DSH-OPS-02/03/08）仍归Wave2，不由本报告升级。Wave1共56项。

## 6. 总体门禁与下一步

- **P0 未全pass**：`BASE-03/BASE-04`真实托管native失败；`BASE-09`未到；`DSH-INT-32`真实私有全局故障矩阵未闭合。因此 Wave1门禁不成立，**不进入Wave2、不发布、不标全部verified**。
- **P1未全闭合**：`DSH-INT-19`、`DSH-INT-27`真实失败；`DSH-INT-24`、`DSH-INT-34`、`DSH-ECO-02`证据/语义未闭合。其余51项在本轮或t23同绑定字节已有实际证据。
- 建议后续优先：①修复托管Windows高权限runner中 iCode workflow来源发现/owner校验兼容（不能简单绕过安全检查/删断言），在main修复后重新手动派发 `native=true,native_runner=hosted`，直到verify full exit0、failed0 skipped0；②明确并修复两个假stub为真实兼容或明确禁用；③逐slot缺失/改名显式可见诊断；④补真实Desktop parent/upload移除矩阵；⑤明确agentless each-ask/超时合同语义并记录UI；⑥穷尽交互传输审计。本轮不修改产品/合同/矩阵，仅记录。

## 7. 最终文件集、清理与复核

- QA变更仅 `scripts/ci/verify.mjs`（WAVE1新增 `wave1-transport-faults` 与runWave1调用，向后兼容offline/full，tests-ci9/9）及本报告。未改t25/t24实现或探针；未改产品/既有断言/合同/矩阵/路线/README。
- 最终含本报告重跑 `offline`：实际新增1成员为 **231 ZIP/230 tgz**，两次sha一致、exit0 passed8 failed0 warnings1；`wave1` exit0 passed13 failed0 warnings1。先前full原始快照计数230/229已在本报告§2注明，文档增加不改变产品结果。
- 用户四个profile文件前后哈希/大小/mtime一致；探针失败尝试遗留的QA fixture临时目录已删除，其他owner的临时探索日志未动；`dist/`由验证器重建被gitignore；未推送本报告/verify改动，HEAD产品已推origin。
- 远端原始job日志API403限制已披露；只独立读取服务端run/job/步骤结论，日志文本引用t26归档报告，不声称下载到原始全文。Node26原始证据为本QA t23亲跑日志；不声称本轮再次跑第二次Node26 full。

## 8. 复核命令速查

```powershell
node scripts/ci/verify.mjs --suite offline    # 系统Node24.12诊断 exit0 8PASS+1WARN
node scripts/ci/verify.mjs --suite wave1      # exit0 passed13；新增transport-faults10
node tests/compat/probe-real-engine-gate.mjs
node tests/compat/probe-real-host-evidence.mjs
node tests/compat/probe-real-native-data-protection.mjs
node tests/compat/probe-real-default-tools.mjs
node tests/compat/probe-real-client-faults.mjs
node tests/compat/probe-real-boot-faults.mjs   # 安静单独运行，避免并发固定等待
node tests/compat/probe-real-transport.mjs
# 受支持 Node24.22.3 + PLAYWRIGHT_MODULE/CHROME_PATH：
node scripts/ci/verify.mjs --suite full --require-supported-node   # 本轮exit0 13/13
# 远端只读：
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/53010718058/jobs?per_page=100
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/53007443281/jobs?per_page=100
```
