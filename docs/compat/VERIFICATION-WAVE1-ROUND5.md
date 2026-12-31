# Wave 1 独立兼容性验证 · Round 5（t33 最终 HEAD）

日期：2027-01-01 04:21–05:10（Asia/Shanghai）。验证对象：最终稳定 **HEAD `24f8e413ad6a3c4dcad045815e90da22367abd94`**（`docs: 记录最终 HEAD 托管原生全绿证据并关闭 BASE-03/04`），产品/测试代码为 `0c3c8ccdad66343a2184d580b570b7ca486050c8`（含 t28/t30/t31/t32/t35/t36/t38 修复）；`0c3c8cc..HEAD` 与 `c9df124..HEAD` 的产品/测试字节均由本轮完整重跑覆盖。QA 只新增本报告；未修改产品、backend、既有测试/断言、合同/矩阵/路线、README 或其他 owner 报告，`scripts/ci/verify.mjs` 的 Round4 接线已足够覆盖现有独立测试，本轮无需再改。

## 0. Round 5 结论

**Wave 1 合同门禁：PASS。** 由 roadmap 明确的 Wave1 适用范围（P0 除最终发布门禁 `BASE-09` 外的 25 行 + Wave1 必达 P1 56 行）在本轮最终 HEAD 全部有独立实测/可复现证据：**Wave1 P0 25/25 pass、0 fail、0 blocked；Wave1 P1 56/56 pass、0 fail、0 blocked。** Round4 的所有 fail/blocked 均由真实修复+真实证据关闭，并在本轮由 QA 亲跑复核：

- 本地官方 Node24.22.3 与 Node26.13.1 的完整 native full 在最终代码上均 **exit0、passed 13、failed 0、warnings 0、skipped 0**；npm test 均 **82/82**，TUI、真实浏览器23/23、真实 Windows Desktop全场景、PTY全过。
- 最终 SHA `0c3c8cc` 的 GitHub **托管 windows-latest** 手动 native run **`53028922738` 实际完成并 success**：native job `completed/success`、prepare success、verify full exit0 13/13、无 WARN/SKIP；offline四job和最终文档HEAD push run也 success。BASE-03/BASE-04 的真实失败已闭环。
- t30修复的 DSH stub/逐slot诊断、t31真实 Desktop/iframe故障+审批超时取消、t34合同裁决、t32/t38真实15场景交互审计，均经 QA 独立复跑真实探针 exit0 验证；DSH-INT-19/27/32/24/ECO-02/34 不再 fail/blocked。

**整合同状态说明（不冒充发布通过）**：全部 26 个 P0 中，`BASE-09` 是 roadmap 明定的“最终发布门禁”，其验收引用 t12 最终全矩阵验证、t13 最终独立审查、t14 整合追溯、t15 发布清单，当前尚未进入最终门禁，且 Wave2/最终验证/独立审查未做。因此 `BASE-09` 如实保留 **blocked（final gate, out of Wave1 scope）**；不声称全 26 P0 已 pass、不声称“完美兼容”、不发布或创建 Release。Wave1 可以交独立审查/Wave2，发布仍需后续最终门禁全部完成。若按字面把 BASE-09 计入本轮，则整合同为 25 pass/0 fail/1 blocked，非全 26 pass；这是阶段门禁与非适用最终门禁的区别，不是产品残余失败。

| 范围 | Round4 | Round5 最终 HEAD |
| --- | --- | --- |
| Wave1 适用 P0（25 行，除 BASE-09） | 22 pass / 2 fail / 1 blocked（BASE03/04 fail，DSHINT32 blocked） | **25 pass / 0 fail / 0 blocked** |
| 全部 P0（26 行，含最终发布门禁 BASE-09） | 22 pass / 2 fail / 2 blocked | **25 pass / 0 fail / 1 blocked（仅 BASE-09 final gate）** |
| Wave1 必达 P1（56 行） | 51 pass / 2 fail / 3 blocked | **56 pass / 0 fail / 0 blocked** |

## 1. 最终提交、版本与绑定

| 项目 | 实测/核对值 |
| --- | --- |
| 最终 HEAD / origin/main | `24f8e413ad6a3c4dcad045815e90da22367abd94`；`git status --porcelain` 起始空；报告收尾仅本报告新增。推送证据：push run `53032443102` head24f8e41 completed/success（默认离线矩阵，native非手动skipped）。 |
| 产品/测试修复代码 | `0c3c8ccdad66343a2184d580b570b7ca486050c8`；`git diff --name-only 0c3c8cc..HEAD` 仅 `docs/compat/CI.md`、`docs/compat/NATIVE-CI-EVIDENCE.md`；对 `src/ backend/ tests/ package*.json scripts/ci/verify.mjs` 无差异。 |
| 环境 | Windows x64；系统默认 Node v24.12.0/npm11.6.2（仅诊断WARN）；官方临时 Node24.22.3/npm11.19.1 ABI137；官方临时完整解包 Node26.13.1/npm11.20.0 ABI147；真实iCode-TUI0.43.0/Python3.14.9；真实 bundled DSH CLI/Desktop 0.4.0-rc.2；Playwright-core1.66.1 + 系统Chrome；未设置不支持override/无秘密。 |
| 冻结快照 | Node24 full直接在最终HEAD仓库执行；Node26 full用 `git archive 24f8e41… | tar -x -C <…\Temp\t33-wt-final>` 独立冻结副本，副本内官方Node26 `npm ci` 后完整运行，排除随后报告写入对打包快照影响。 |
| 隔离保护 | 所有手动探针/fixture用临时DSH_HOME、临时iCode配置/回环模型、隔离Electron userData；用户 `.dsh/profiles/{web,desktop}` 四文件运行前后SHA-256/大小/mtime一致；未改真实安装或用户profile。 |

## 2. QA 本轮亲自执行的系统与双 Node 回归

### 2.1 系统Node24.12 offline / wave1

```bash
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node scripts/ci/verify.mjs --suite wave1
```

- `npm ci` exit0 added1 ws；仅系统Node24.12 `EBADENGINE` 告警；锁文件未改。
- `offline` exit **0**：`passed 8, failed 0, warnings 1 (node-policy显式WARN), skipped/blocked 0`；`static-js`88、`static-python`35；`package-build`245 ZIP entries、`package-artifacts`244 tgz members；两次构建sha256清单逐字节一致；`tests-core`13/13（client4+tools8+compat1）、`tests-ci`9/9。计数为本报告加入前；最终加报告后见§7。
- `wave1` exit **0**：`passed 13, failed 0, warnings 1 (Node24.12显式WARN), skipped/blocked 0`。分项：`wave1-client-guards` QA自有 **13/13**、`wave1-platform-contracts` **8/8**、`wave1-icode-native` QA自有真实iCode **5/5**（约27秒）、`wave1-evidence` **10/10**、`wave1-transport-faults`（t25/t30/t31/t38持续加强）**13/13**。QA自有独立26项未改断言全绿；测试文件与offline/full接口无误绿。
- 直接 `node --test --test-reporter=spec tests/compat/wave1-transport-faults.test.js`：**13/13 pass exit0**。新增/强化用例包括 forwardRef导出、boot私有全局正常/故障、输出桥修复/冻结/占用、R5-01 DSH-only RPC显式拒绝、R5-02 connector/MCP watch显式禁用、Host route故障、**DSH-INT-27逐slot缺失/改名显式诊断**。

### 2.2 官方 Node24.22.3 完整 full（最终HEAD产品/测试）

命令：`node scripts/ci/verify.mjs --suite full --require-supported-node`，PATH前置官方v24.22.3，Playwright/Chrome真实环境，无override。

退出 **0**；`passed 13, failed 0, warnings 0, skipped/blocked 0`；`Result PASS`。

| 检查 | QA实测 | 检查耗时 |
| --- | --- | ---: |
| offline9项 | 全PASS；88 JS/35 Python；245 ZIP/244 tgz；tests-core13、tests-ci9 | 约11秒 |
| npm-test | **PASS** `tests 82, pass82, fail0, cancelled0, skipped0, todo0`；Node `duration_ms 262664.5248` | 263099ms |
| entry-tui | **PASS** 真实iCode0.43 TUI `TUI reference complete` | 10526ms |
| entry-browser | **PASS** 真实Chrome+bundled DSH Web+iCode **23/23** exit0 | 539031ms |
| entry-desktop | **PASS** 真实DSH Desktop0.4.0-rc2全场景 exit0 | 72664ms |

真实浏览器23组：standard27/installed29/missing-icode8/extended27/admin42/blank16/media17/activity24/surfaces23/navigation27/reports39/tools15/support28/editor21/review20/queue22/commands28/handoff24/layout18/entries18/side22/icons20/tabs23秒，`Browser suites passed 23/23`。真实Desktop日志全阶段PASS：first-run/重装、native buddy XP、Ctrl+O草稿/全屏、双后端独立模型/工具/流/工作区、native caption/并发聊天/批准工具、reload pending/拒绝/继续、iCode-only Start tabs/drafts、workspace preview、sidebar browser、Desktop-bundled PTY、local picker/ZIP导出、restart/history/Ctrl+N/native picker/DSH Ctrl+O、unavailable Python fallback/removal/original Desktop restart/untouched Web profile。`npm test`实际82项包含新增 `workflow-owner.test.js` 2路径项、原workflow9项、tools真实metadata/agentless each-ask等全过。

### 2.3 官方 Node26.13.1 完整 full（本轮亲跑最终HEAD冻结副本，非旧d3d证据）

由于t28–t38修改了 `src/boot.js`、`src/client.js`、`src/index.js`、`src/tools.js`、`src/views.js`、`backend/flows.py`、多个测试与夹具，**不能复用 t23 的 d3d19ae Node26结果**。QA 从 `git archive 24f8e41…` 冻结当前最终HEAD到 `%TEMP%\t33-wt-final`，用官方完整解包 Node v26.13.1/npm11.20.0 先 `npm ci --ignore-scripts --no-audit --no-fund`：exit **0**、added1 ws（377ms）、无EBADENGINE；再执行完整 `full --require-supported-node`：

退出 **0**；`passed 13, failed 0, warnings 0, skipped/blocked 0`；`Result PASS`。

| 检查 | Node26实测 | 检查耗时 |
| --- | --- | ---: |
| offline9项 | 全PASS；88 JS/35 Python；245 ZIP/244 tgz两次SHA一致；tests-core13、tests-ci9 | 约12秒 |
| npm-test | **PASS** `tests 82, pass82, fail0, skipped0`；Node `duration_ms 233839.1254` | 234229ms |
| entry-tui | **PASS** 真实TUI | 10837ms |
| entry-browser | **PASS** 真实浏览器 **23/23** | 534918ms |
| entry-desktop | **PASS** 真实DSH Desktop0.4.0-rc.2全场景 | 72518ms |

Node26浏览器逐组：standard26/installed30/missing-icode8/extended27/admin42/blank15/media17/activity24/surfaces23/navigation27/reports38/tools15/support27/editor21/review20/queue23/commands27/handoff24/layout18/entries18/side22/icons20/tabs24秒，`Browser suites passed 23/23`。Desktop日志同Node24全阶段PASS。Node26最终HEAD证明完成，不再依赖旧Node26快照。

### 2.4 与 Node24.22.3 对照（同最终HEAD产品/测试）

| 维度 | Node24.22.3 | Node26.13.1 |
| --- | ---: | ---: |
| ABI modules | 137 | 147 |
| npm | 11.19.1 | 11.20.0 |
| npm test | 82/82，检查263099ms | 82/82，检查234229ms |
| TUI | PASS 10526ms | PASS 10837ms |
| 浏览器 | 23/23 PASS 539031ms | 23/23 PASS 534918ms |
| Desktop | 全场景PASS 72664ms | 全场景PASS 72518ms |
| full | exit0 13/13 | exit0 13/13 |

两版本行为结果无差异；Node26本轮npm检查更快约28.9秒，其余小幅差异属运行负载；全过无超时/失败。

## 3. 远程 GitHub Actions t37 最终托管全绿证据（独立读取）

### 3.1 服务端独立API结论

QA本轮以只读 GitHub API 亲自查询（无需私有凭据）：

```bash
curl -sS -H 'Accept: application/vnd.github+json' https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/53028922738
curl -sS -H 'Accept: application/vnd.github+json' 'https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/53028922738/jobs?per_page=100'
curl -sS -H 'Accept: application/vnd.github+json' 'https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs?per_page=5'
```

- **Run `53028922738`**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>，event `workflow_dispatch`，**head_sha `0c3c8ccdad66343a2184d580b570b7ca486050c8`**，status completed，**conclusion success**，created2026-12-31T19:54:41Z，updated20:18:53Z。该SHA是最终HEAD24f8e41的产品/测试代码；`0c3c8cc..HEAD` 仅证据文档，故run绑定最终代码字节。
- **Native job `164200243139`**：名称 `Native acceptance (manual, hosted windows-latest or trusted self-hosted)`，runner **`GitHub Actions 1000000956`（GitHub托管，不是自托管）**，started19:54:45Z completed20:18:52Z，status completed，**conclusion success**。API steps逐项：Set up job success；Checkout without persisting credentials success；Use supported Node version success；Use Python 3.14.9… success；Install locked dependencies success；Prepare real native prerequisites… success；**Full verification against real installed iCode, DSH, Desktop and browser success**；Post Python/Node/Checkout success；Complete job success。**无失败步骤、无SKIP。**
- **Offline四job**：ubuntu Node24 job164200243422 runner1000000957 success 19:54:45→19:55:00；ubuntu Node26 job164200243470 runner1000000958 success→19:55:01；windows Node24 job164200243604 runner1000000960 success→19:55:23；windows Node26 job164200243564 runner1000000959 success→19:55:19；各步骤均success。同代码push run `53028910554` conclusion success；最终文档HEAD24f8 push run `53032443102` conclusion success（native非手动skipped为设计，不混作native证据）。

### 3.2 完整native日志核对（release-ops留存，QA解析）

GitHub API原始log端点仍返回HTTP403 `Must have admin rights to Repository`（公开只读client无admin，已披露）；t37 release-ops留存完整下载日志 `%TEMP%\t37-evidence\final-native-job-164200243139.log`，94400 bytes、985行、SHA-256 `39c4934cc011879425a7017541d646c19a75521f426b4b6855ddf03dfcbf3b77`。QA读取并逐项交叉核对API job/steps及head：

- verify banner `dsh-icode verify — suite full`；13项全 `[PASS]`，**无[FAIL]/[WARN]/[SKIP]**；Summary原文 `passed 13, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、step exit0。Node24.22.3/npm11.19.1、Python3.14.9由托管prepare真实安装；离线9项：node-policyPASS、static-js88、static-python35、245 ZIP/244 tgz可重复、tests-core13、tests-ci9。
- **npm-test**：`[PASS] npm-test (275269ms): npm test exit 0: tests 82, pass 82, fail 0, skipped 0`；Node日志 `duration_ms 274893.1547`；82个✔、0个✖。关键原失败/新增全过：`workflow-owner.test.js` 两项 ✔（owner-correct writes accepted/foreign rejected 3868ms；canonicalizes 8.3 short and junction parents while raw aliases rejected 9383ms）；原 `tests/workflow.test.js` 9项全✔（native workflow validation7569ms、global workflow directory7465ms、package inspection7121ms、preview6925ms、workflow trust11640ms、native agent workflow7800ms、DSH tools opt-in8744ms、nested agent review10634ms、interactive retry9724ms）；真实PTY6335ms、真实tools metadata/agentless each-ask/tools explicit/attachments等全✔。
- **entry-tui**：`[PASS] entry-tui (12629ms)`真实iCode0.43 TUI reference complete。
- **entry-browser**：`[PASS] entry-browser (799914ms)`；`Browser suites passed 23/23`，日志23个组全PASS、无Failed：standard43/installed41/missing-icode12/extended41/admin64/blank27/media25/activity35/surfaces36/navigation38/reports51/tools23/support36/editor30/review30/queue36/commands42/handoff33/layout31/entries28/side31/icons28/tabs40秒。此前FAIL的installed/navigation/support/extended/review/handoff全部转绿。
- **entry-desktop**：`[PASS] entry-desktop (90780ms)`真实Windows Desktop0.4.0-rc.2；日志首轮安装/PASS各场景：native buddy/Ctrl+O全屏/双后端/审批/并发/reload/Start tabs/文件预览/loopback浏览器/Desktop-bundled PTY/picker/ZIP/重启历史/缺Python回退/卸载恢复原Desktop/errors[]全PASS。
- 日志中高版本真实环境由t26/t37归档：Windows Server2025 GitHub hosted runner、官方签名Desktop安装包过SHA512/Authenticode、prepare success185s、full step success1190s；QA服务端API独立确认job success/steps，日志文本来自留存原件并校验哈希，不冒充API直接下载。

**因此 BASE-03/BASE-04 的托管native成功日志条件已满足，可转 pass。**

## 4. QA 独立重跑的真实探针（全部最终HEAD，exit0）

以下均为QA亲自在受支持Node24.22.3 + 真实DSH0.4.0-rc.2/真实iCode0.43 + Chrome/Electron/Playwright临时环境中运行，不引用实现者旧日志；所需探针全部通过：

| 探针 | 退出 | QA本轮实际输出/验证 |
| --- | ---: | --- |
| `probe-real-engine-gate.mjs` | **0** | `REAL_ENGINE_GATE_OK`：future99.0.0 status1 bundles仅base/web-app deps{}；old0.3.0-rc.1 status1同；compatible0.4.0-rc.2 status0 bundles含dsh-icode deps link temp；用户web/desktop哈希前后相同。 |
| `probe-real-default-tools.mjs` | **0** | `REAL_DEFAULT_TOOLS_OK {node24.22.3,items:[],mode:independent-metadata,allow:null,runtimeDshTools:[],modelDshTools:[]}`；真机默认零泄漏无回归。 |
| `probe-real-host-evidence.mjs` | **0** | `REAL_HOST_EVIDENCE_OK` scenarios8 receipts1 auditCounts pre7/guard5/wrapper-before4/body4/wrapper-after4/result7/host-attachments1；allow全管线各1，iCode拒绝Host0，pre/guard deny不执行，each-ask agentless `APPROVAL_UNAVAILABLE`无body，body throw ToolFailure，真实附件readImage/webp、fileHostPath、offload image summary、file summary。 |
| `probe-real-native-data-protection.mjs` | **0** | `REAL_NATIVE_CROSS_PROTECTION_OK` DSH持久原生10文件/iCode11文件+config；`dshChangedByICode=[]`、`icodeChangedByDsh=[]`、`icodeConfigChangedByDsh=[]`；DSH活动只改自身session/projcache；`REAL_NATIVE_WORKER_RECOVERY_OK` kill40556→respawn41896 persistedTurns1 continue true files10→13；`REAL_NATIVE_DATA_PROTECTION_OK`。 |
| `probe-real-client-faults.mjs` | **0** | `REAL_CLIENT_BASELINE_OK` uiPrimitives[]、Button真实forwardRef对象、真实图标use、pageErrors[]；37项单删逐项通过；`REAL_CLIENT_FAULTS_OK {exported371,keysSha256:"acca7fe5…cac82",required37,singleExportRemovalsPassed37,allReturnedToDsh:true}`。 |
| `probe-real-boot-faults.mjs` | **0** | 安静运行：`REAL_BOOT_BASELINE_OK` transport/upload真实shape；7个`REAL_BOOT_FAULT_OK` fetch undefined/string、storage undefined/throws/malformed、anchor undefined/throws；pageErrors[]、memory Storage roundtrip `memory-value`、诊断/notice可读、外层DSH storage键值不变；`REAL_BOOT_FAULTS_OK scenarios7 facts全true`。 |
| `probe-real-transport.mjs`（t30/t38更新后） | **0** | `REAL_IFRAME_WS_OK sent10 received13`、5自动外壳+5worker流；`REAL_TRANSPORT_ALLOWLIST_OK attempts41 shared4 denied8 rpc13`；owner WS 5条item字段diff全[]、account/watch links真实`https://platform.deepseek.com/usage`与`…/top_up`；两条unsupported返回error帧 `gateway/invocation-unavailable` + “请在DSH标签使用…” + details.endpoint；realHost对比cua error arguments-invalid、productAnalytics error invocation-unavailable；nonowner401、wrong route hangup、1007/1008、underLimit24117248接受、overLimit25166848拒绝1006；`REAL_TRANSPORT_OK stubShapeDiffs`仅5条item全[]、`baselineSlotDiagnostics:0,baselineSlotCrashes:0`。 |
| `probe-real-interactions.mjs`（t38修复后新期望） | **0** | 15/15 `INTERACTION_CASE_OK`；`INTERACTION_AUDIT_OK`；`INTERACTION_SUMMARY node24.22.3,dsh0.4.0-rc.2,interactionStartupObserved41,dedicatedDefaultBaseline41Preserved:true,cases15,stats:{attempts573,nativeSuccess132,deniedExplicit62,workerSuccess379,workerError0,nativeError0,unknown0,wsItems246,wsDisabledExplicit7,wsWorkerError0,wsOtherError0,violations0},violationKinds:[]`。 |
| `probe-real-host-eachask.mjs` | **0** | `REAL_HOST_EACHASK_OK scenarios6 pageErrors0`：DSH Agent真实UI allowed-once→pre/guard/wrapper/body/result各1 receipt1；拒绝→pre+result `APPROVAL_REJECTED` receipts0；`/tools` UI note“无Agent不支持DSH each-ask…APPROVAL_UNAVAILABLE…DSH原标签”可见；iCode允许一次agentless桥→全管线各1 receipt一次（本机receipt `DSH-ALLOW-731-cf5fff86`）；iCode拒绝Host audit0/trace0/receipt0；iCode点允许触发DSH each-ask→pre+result `APPROVAL_UNAVAILABLE` body0/receipt0/模型`Error: Function failed.`详细指引在`/tools`与trace；iCode原生审批取消→Host0/trace0/receipt0且worker继续。 |
| `probe-real-host-approval-timeout.mjs` | **0** | `REAL_HOST_TIMEOUT_OK`：真实DSH Agent each-ask + fixture timeout250→answer outcome cancelled elapsed250ms、audit pre→approval-request→approval-answer→result、`APPROVAL_CANCELLED` body0 receipts0（本机总1408ms）；iCode `CHRYS_APPROVAL_TIMEOUT_SECONDS=1`→审批按钮出现后到期消失，Host audit0/trace0/receipts0，模型`Error: Human approval request timed out.`，workerContinued true（本机2261ms）；pageErrors0。 |
| `probe-real-desktop-faults.mjs` | **0** | `REAL_DESKTOP_FAULTS_OK {node24.22.3,desktop0.4.0-rc.2,totalPageErrors:0}`：真实Desktop基线外层dshDesktop/picker/hostPaths frozen不可配，输出transport/upload frozen只读；`DESKTOP_OUTPUT_TAMPER_BLOCKED_OK`发布后delete/assign/define/nested篡改全受阻功能保持；`DESKTOP_PARENT_TRANSPORT_FAULT_OK`×3 removed/nonloopback/缺ownsHost→notice/console warn、回DSH、DSH原Agent继续；`DESKTOP_IMMUTABLE_PARENT_GLOBALS`真实delete/assign/define受阻；`DESKTOP_OUTPUT_REPAIRED_OK`×5 upload missing/string/empty、transport fetch missing/string被拦截后boot恢复冻结且真实上传/发送成功；`DESKTOP_OUTPUT_OCCUPIED_FALLBACK_OK`×2不可配占用→notice回DSH；`DESKTOP_SHORTCUT_PARENT_MISSING_OK`缺shortcutConfig→唯一desktop.shortcuts诊断、不造假桥、其余桥/双标签可用；`DESKTOP_LATE_LOADER_REMOVAL_OK`外层晚移除loader后新iframe正常；真实上传/发送/切换/DSH Agent操作全通过。 |

所有探针均未出现最终产品失败；本轮未重现Round4手动探针并发时序失败（探针运行安排避免与full浏览器并发）。R4-05仍为探针固定等待设计注意项，不阻塞。

## 5. Round4 findings 逐项最终关闭与残余披露

| 原finding | 最终状态 | 本轮独立证据 |
| --- | --- | --- |
| **R4-01 BASE-03/04 托管native失败** | **CLOSED** | t37最终run53028922738 API head0c3c8cc completed/success；native job164200243139 hosted runner1000000956全步骤success；留存原始日志985行/94400B/SHA39c493…：verify13/13 allPASS exit0；npm82/82（owner2+workflow9全绿）、TUI PASS、browser23/23（原20/23恢复）、Desktop全场景 PASS；最终HEAD产品/测试字节同0c3c8cc；offline四job success。 |
| **R4-02 DSH-INT-19 stub差异** | **CLOSED** | t30修复；QA独立更新后transport exit0：5 item stub diffs[]、account links与真实Host deepEqual、两条unsupported error帧显式gateway/invocation-unavailable+指引，真实baseline零slot诊断/crash。原接受条款不放宽（D4），当前7 stub全部有真实协议/字段或显式禁用证据。 |
| **R4-03 DSH-INT-27逐slot静默** | **CLOSED（附UI noise披露）** | t30 `injectSlot`14族逐一缺失VM：健康baseline slot.*为空；每个slot族独立缺失/改名恰一条`slot.<name>`可见诊断、只丢本族、其他保留；QA wave1 transport-faults13/13与真实transport baseline0/0、真实full无回归。t31报告并D4裁决记录的“真实Desktop健康基线期间约20条迟到slot console警告、随后clearCapability移除、最终integration0”是已知瞬时noise残余，D4明确不纳入pass/fail；QA未隐藏，建议后续降噪。 |
| **R4-04 DSH-INT-32 / 24 / ECO-02 / 34证据缺口** | **CLOSED under t34 D1–D3及t31/t32/t38真实证据** | 详见§4、§6逐ID：真实Desktop故障矩阵+冻结父桥真实形状/受阻证据+VM缺形边界；agentless each-ask fail closed可见、真实DSH Agent allowed-once/reject/controlled timeout、iCode审批/取消/短超时、真实host attachments/guard/hook；真实15场景交互audit exit0 violations0。合同裁决前的blocked不再沿用，按更新后的合同验收判pass并保留透明残余。 |

**透明残余（按t34裁决/契约边界，不阻塞本Wave1判定，不夸大为全部实测）**：

- 生产300s审批超时未端到端等满；用真实同一代码路径的受控短超时（fixture250ms/iCode1s）验证，生产UI超时非真实DSH内建能力；fixture answerer非生产UI。300s常量未改；详细说明已进contract/ROUND4-DECISIONS。
- iCode桥无Agent，DSH each-ask allowed-once仅在DSH自有Agent路径可用；桥主契约按D1为“显式说明+fail closed”，真实细节在`/tools`/trace/Host日志可见，iCode模型只收敛`Error: Function failed.`。
- Electron contextBridge使桌面父picker/hostPaths/dshDesktop不可真实移除/改形；按D3接受真实descriptor/受阻证据+VM降级分支。预加载阶段真实loader缺失/畸形仍仅VM/既有晚移除边界；若未来DSH/Electron父桥不再冻结须重跑真实注入。
- t31报告真实Desktop健康基线存在约20条迟到slot警告（随后清除），D4列为UI噪声残余；功能/最终integration均正常，但发布说明/后续降噪应如实保留。
- DSH原生部分泛化错误文案（插件列表/Connectors自定义服务器loadFailed/设置toggle/远程列表）不消费gateway message；t38通过iCode可见notice、精确error code/details与inspect/scanImports原生消息补充，仍未修改DSH UI（out-of-scope）。
- R3-F01未知第三方自报independent工具共享状态风险；旧/未来版本仅安装期拒绝与当前基线运行，不为旧/未来全能力承诺；t31 worker恢复单次kill、派生cache/logs排除；探针多为受控fixture/临时目录，付费RSI/外部模型/真实登录账号边界沿用合同不适用声明。

## 6. 最终逐合同 ID 判定

### 6.1 P0（26）：25 pass / 0 fail / 1 blocked（BASE-09 final gate）

所有Wave1适用25行全部 **pass**，证据为本轮实际/绑定最终字节：

| P0 ID | 最终 | 证据摘要 |
| --- | --- | --- |
| BASE-01 | **pass** | 最新HEAD双Node24/26 full exit0 13/13；真实DSH0.4.0-rc.2/iCode0.43/Windows x64。 |
| BASE-02 | **pass** | QA真实engine-gate旧/未来DSH拒绝no install无污染，当前接受；engines.dsh/testedVersion一致。 |
| BASE-03 | **pass** | 托管native run53028922738 final code success，日志verify13/13 npm82/82 browser23/23 TUI+Desktop PASS；本地双Node full绿。 |
| BASE-04 | **pass** | 远端offline四job success（最终push53032443102与manual同run），native托管成功日志/URL/head绑定，最新文档口径已由t22/t27纠正；原始日志API403用留存原件哈希+API结论补证。 |
| BASE-09 | **blocked（final gate）** | 最终发布门禁引用t12全量终验/t13审查/t14整合/t15发布，尚未执行；不属Wave1适用25行，不声称可发布。 |
| IC-CAP-01 | **pass** | 最新双Node full真实Desktop/Web双后端、隔离、回退全过。 |
| IC-CAP-04 | **pass** | 独立native atSeq+最新full真实回归。 |
| IC-CAP-05 | **pass** | 独立diff/rollback/saveCopies/period拒绝+最新full。 |
| IC-CAP-11 | **pass** | 独立审批+真实review/ownership/Desktop。 |
| IC-CAP-14 | **pass** | latest workflow9/9真实通过，浏览器/Desktop。 |
| IC-CMD-05 | **pass** | 同fork独立/回归。 |
| IC-CMD-15 | **pass** | period99拒绝独立真实。 |
| IC-CMD-16 | **pass** | rollback独立/回归。 |
| IC-CMD-17 | **pass** | 审批真实后端/UI。 |
| IC-CMD-26 | **pass** | workflow真实/扩展/桌面。 |
| IC-EXT-06 | **pass** | presets独立/真实UI。 |
| DSH-INT-07 | **pass** | 真实loader门禁。 |
| DSH-INT-25 | **pass** | 本轮QA再跑371导出/37单删全回DSH；真实full基线。 |
| DSH-INT-28 | **pass** | QA独立slot条目故障+最新full。 |
| DSH-INT-29 | **pass** | QA独立恢复引用+desktop faults+full。 |
| DSH-INT-30 | **pass** | QA独立projection降级+full。 |
| DSH-INT-31 | **pass** | t20真实boot VM+t31桌面故障/输出冻结+最新full，无回归。 |
| DSH-INT-32 | **pass under D3** | 本轮真实Desktop故障matrix exit0（frozen父桥证据+真实可注入故障+VM边界）+Web boot7+完整真实full；残余透明列§5。 |
| DSH-INT-33 | **pass** | 本轮boot faults7全绿（fetch/storage/anchor）+真实full正常导出。 |
| DSH-OPS-01 | **pass** | 真实Desktop全场景PASS Node24 72.7s/Node26 72.5s/托管90.8s。 |
| DSH-OPS-04 | **pass** | CLI/PTY/launcher、双Node full82/82、Web23/23、Desktop绿、托管真实CLI/PTY安装。 |

### 6.2 Wave1 必达 P1（56）：56 pass / 0 fail / 0 blocked

#### iCode 32行（全pass）

| ID | 状态/依据 |
| --- | --- |
| IC-CAP-02 | **pass** 命令/别名/扩展真实回归+Web/TUI；无回归。 |
| IC-CAP-03 | **pass** 会话生命周期真实后端+Web/Desktop full。 |
| IC-CAP-08 | **pass** 轨迹/导出/存档真实+ZIP/Desktop。 |
| IC-CAP-09 | **pass** 模型/Agent配置真实后端+Web/Desktop。 |
| IC-CAP-10 | **pass** 独立真实host probe批准一次/拒绝0/guard/hook/附件/默认零泄漏；最新full真实桥。 |
| IC-CAP-12 | **pass** 工作区真实+Desktop preview/workspace故障交互。 |
| IC-CAP-13 | **pass** 附件视觉真实iCode/host probe/full。 |
| IC-CAP-15 | **pass** 真实PTY双Node/Desktop；TUI交接。 |
| IC-CAP-16 | **pass** 真实sub_agent状态机/retry/abort/工具/Desktop。 |
| IC-CAP-20 | **pass** 精确85字段真实test+Web/Desktop设置。 |
| IC-CAP-25 | **pass** 数据归属/迁移/所有权真实回归。 |
| IC-CAP-26 | **pass** 最新双Node真实Web23/23+真实Desktop全场景；托管日志也全过。 |
| IC-DETAIL-01 | **pass** 附件/引用/评分/工具内容后端+真实Web/Desktop。 |
| IC-DETAIL-02 | **pass** TUI功能键+真实Web F键+Desktop原生Ctrl+O/N。 |
| IC-NATIVE-TUI-01 | **pass** 真实iCode0.43 TUI exit0（双Node/托管）。 |
| IC-CMD-01 | **pass** /new真实命令+UI。 |
| IC-CMD-02 | **pass** /clear真实后端+Web/Desktop。 |
| IC-CMD-03 | **pass** /exit真实Web/Desktop恢复。 |
| IC-CMD-04 | **pass** /resume真实后端+Web/Desktop历史。 |
| IC-CMD-08 | **pass** /sessions真实列表搜索恢复+Desktop重启。 |
| IC-CMD-11 | **pass** /workspace真实+交互add folder/edit/rename/Desktop。 |
| IC-CMD-12 | **pass** /chdir真实后端/Web/Desktop路径。 |
| IC-CMD-14 | **pass** /fold真实搜索/UI历史。 |
| IC-CMD-18 | **pass** /models真实配置/交互选择/Desktop模型。 |
| IC-CMD-20 | **pass** /agents真实配置/切换/Desktop reload。 |
| IC-CMD-21 | **pass** /reload真实后端/交互/Desktop pending。 |
| IC-CMD-24 | **pass** /settings精确85+Web/Desktop。 |
| IC-CMD-25 | **pass** /plugins真实生命周期+Web admin。 |
| IC-CMD-28 | **pass** /man真实后端/Web reports/交互。 |
| IC-EXT-05 | **pass** /tools真实默认零泄漏、显式allow、审批/附件/agentless可见、新版交互拒绝正确。 |
| IC-ARCH-01 | **pass** backend/info真实0.43探针307、模拟漂移failclosed；本轮真实iCode0.43。 |
| IC-ARCH-04 | **pass** 真实并发fork×updateEnvironment/rename 20循环+最新回归。 |

#### DSH / baseline 24行（全pass）

| ID | 状态/依据 |
| --- | --- |
| BASE-05 | **pass** 最终代码Node24/26 full均exit0 13/13、严格offline、Node24.12拒绝、engines未降；本轮Node26真重跑。 |
| BASE-06 | **pass** 真实loader旧/未来拒绝+当前接受，能力探测/降级边界实测。 |
| DSH-INT-05 | **pass** QA VM malformed loader+真实正常/导出缺失+faults/full。 |
| DSH-INT-06 | **pass** 双Node最终full/offline+npm ci Node26无EBADENGINE/ws锁。 |
| DSH-INT-10 | **pass** QA独立Host/Client故障+faults+最新full。 |
| DSH-INT-11 | **pass** 真实host正常execute、ToolFailure、hooks/guard/body throw、getAll；unit冲突/registry故障保持。 |
| DSH-INT-12 | **pass** 真机默认零泄漏+allow/deny真实/unit+full。 |
| DSH-INT-13 | **pass** 真实附件readImage/fileHostPath/offload summaries+Host readFileStream17B；unit边界。 |
| DSH-INT-14 | **pass** 真实route/owner/CSP/503+fault注入logger readable/其余route保留+full；Host日志可见诊断已记录。 |
| DSH-INT-15 | **pass** 真实owner WS/401/坏协议/大帧边界+fault registerUpgrade/最终full。 |
| DSH-INT-16 | **pass** 真实handler边界+fault+full真实JSON/multipart（此前已闭）。 |
| DSH-INT-18 | **pass** owner/guest/inject+真实full。 |
| DSH-INT-19 | **pass** 本轮真实transport更新后exit0：5 item stubs全[]字段，account links真实，2 unsupported显式error帧+指引，baseline健康0诊断/crash；full正常。 |
| DSH-INT-20 | **pass** QA evidence10真实files/边界+交互终端/工作区/真实full。 |
| DSH-INT-21 | **pass** 真实PTY解析/输入/缩放/重连双Node/Desktop/托管。 |
| DSH-INT-22 | **pass** PTY协议/清理/交接真实TUI/Web/Desktop。 |
| DSH-INT-23 | **pass** 最终双Node/托管npm82/82真实worker+缺Python回退。 |
| DSH-INT-24 | **pass under D1/D2** 本轮host-eachask/timeout probes exit0：真实批准一次、拒绝0、guard/hook、agentless fail closed、iCode取消/短超时worker继续；300s未等满等残余透明。 |
| DSH-INT-26 | **pass** QA独立形状+faults+最新full。 |
| DSH-INT-27 | **pass** QA transport-faults13/13逐slot显式诊断+真实transport健康0 noise最终integration0；迟到console20噪声披露不纳入裁决。 |
| DSH-INT-34 | **pass** 本轮t38更新后真实interactions exit0：15/15 cases，workerError/nativeError/unknown/wsWorkerError/wsOtherError/silentFake/violations全0；覆盖设置/远程/插件/Connector/MCP/终端/目录/工作区/归档/停止/重命名与启动41，未覆盖清单/泛化UI边界透明。 |
| DSH-INT-37 | **pass** QA evidence/t25故障+真实full外观。 |
| DSH-ECO-01 | **pass** QA真实cross-protection哈希/worker recover+Desktop隔离原标签/full。 |
| DSH-ECO-02 | **pass under D1/D2** QA本轮host-eachask/timeout：DSH Agent真实UI allowed-once/拒绝/controlled timeout，iCode agentless failclosed可见/trace/logger/UI、iCode原生取消/超时无Host；真实host-evidence guard/hook/attachments保持。残余透明。 |

Wave2的8个P1（BASE-07、IC-CAP-18/24、IC-EXT-11、IC-ARCH-02、DSH-OPS-02/03/08）仍归Wave2，不由本报告升级。Wave1判定的P0/P1共81适用行全部pass。

## 7. 最终文件集、清理与可复现性

- 本轮QA只新增本文档；未改产品/backend/tests/scripts/合同/矩阵/路线/README/其他报告。`git status`报告收尾前为干净HEAD，提交仅包含本报告，SHA见交付消息。
- 最终含本报告重跑 `offline`：实际新增1成员为 **246 ZIP / 245 tgz**（产品/测试不变），两次sha一致，exit0 passed8 failed0 warnings1（系统Node24.12显式WARN）；`wave1` exit0 passed13 failed0 warnings1；详见交付输出。
- 清理：删除本轮Node26 ABI临时缓存目录`aab5505f…`、`%TEMP%\t33-wt-final`冻结副本及失败/成功探针遗留QA fixture临时目录；保留系统临时日志/官方二进制供审计复跑。用户web/desktop四profile文件前后哈希/大小/mtime一致；未改真实package或profile。
- 原始GitHub log API403已披露；QA独立读到API run/job/steps/head结论及release-ops留存原始native日志（文件哈希校验），未声称API直接下载。all Node26为QA本轮亲跑，不再引用旧d3d证据；所有精确耗时/退出码见§2–§4。

## 8. 复核命令速查

```powershell
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node scripts/ci/verify.mjs --suite wave1
# 官方Node24.22.3 PATH + PLAYWRIGHT_MODULE/CHROME_PATH:
node scripts/ci/verify.mjs --suite full --require-supported-node
# 官方Node26.13.1 PATH（完整解包临时）在 git archive 24f8e41 冻结副本:
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite full --require-supported-node
# 真实探针（受支持Node24.22.3 + 真实环境；安静环境、勿与full并发）:
node tests/compat/probe-real-engine-gate.mjs
node tests/compat/probe-real-default-tools.mjs
node tests/compat/probe-real-host-evidence.mjs
node tests/compat/probe-real-native-data-protection.mjs
node tests/compat/probe-real-client-faults.mjs
node tests/compat/probe-real-boot-faults.mjs
node tests/compat/probe-real-transport.mjs
node tests/compat/probe-real-interactions.mjs
node tests/compat/probe-real-host-eachask.mjs
node tests/compat/probe-real-host-approval-timeout.mjs
node tests/compat/probe-real-desktop-faults.mjs
# 远端只读：
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/53028922738/jobs?per_page=100
```
