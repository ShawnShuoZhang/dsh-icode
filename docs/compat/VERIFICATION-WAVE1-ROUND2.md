# Wave 1 独立兼容性验证 · Round 2（t19）

> **Round 3 更新（t21）**：本文件保留 Round2 历史证据。t20 修复后的独立复验、真实默认工具泄漏 R3-F01 及逐行更新见 [VERIFICATION-WAVE1-ROUND3.md](VERIFICATION-WAVE1-ROUND3.md)。

日期：2026-12-31 23:41–次日 00:00（Asia/Shanghai）。验证对象：t18 修复提交 `8ebc672`（`fix: 关闭 Wave 1 独立验证阻断并打通真实 Desktop 与 PTY 门禁`）及其上的独立 QA 增补测试。对比首轮 t8 报告：[VERIFICATION-WAVE1.md](VERIFICATION-WAVE1.md)（其结论为当时历史事实，不被本轮改写）。

本任务未修改任何产品源码、既有测试断言、合同/矩阵/路线/依赖/配置；只扩充 `tests/compat/wave1-client-guards.test.js` 的独立反例，并新增本报告。未推送远端。

## 0. Round 2 结论

**验证结论：仍未完全通过（FAIL / 未达到 Wave 1 完整 verified 门禁），但性质从“观察到 P0 产品失败”变为“已证实修复、残余证据缺口”。** 首轮全部可复现产品/测试缺陷 **F-01..F-06 已逐项独立复验关闭**；受支持 Node 24.22.3 的真实完整门禁本次由 QA 独立重跑为 **退出 0、13/13 PASS、无 SKIP**。未关闭项全部是证据链/未执行的真实交互覆盖：远端 native 自托管 job 仍 skipped、README/COVERAGE/ACCEPTANCE 旧口径仍在、真实 DSH 工具元数据/guard/hook 与逐 RPC/stub 穷尽遍历未实测、旧/未来版本真实加载及 Node 26 native full 未执行。

依据任务规则“缺少合同要求的真实交互证据/跳过项不得计为通过”，不能把上述 blocked 行升级为 verified，不能声称 Wave 1 全绿或进入发布。因此本轮验收记录齐全，但结论与下游门禁仍为**未通过**；无需再开产品修复项处理首轮 F-01..F-06，建议由 t10 或后续证据任务补残余真实合同测试，发布/文档证据由相应任务关闭。

| 范围 | Round1 t8（历史） | Round2 t19 实测 |
| --- | --- | --- |
| P0 26 行 | 0 pass / 7 fail / 19 blocked | **17 pass / 0 fail / 9 blocked** |
| Wave1 必达 P1 56 行 | 10 pass / 14 fail / 32 blocked | **37 pass / 0 fail / 19 blocked** |
| 首轮 findings | F-01..F-06 开放，F-07..F-10 证据缺口 | **F-01..F-06 独立复验关闭**；F-07 部分（远端 offline 已实证）仍阻断；F-08/F-09 及未执行真实加载等残余 |

## 1. 最新实测环境（复核前提）

- Windows x64；系统默认 Node **v24.12.0**/npm11.6.2，不满足 engines.node，只作诊断并显式 `node-policy WARN`。
- 官方 win-x64 **Node v24.22.3**/npm11.19.1，临时目录 `%TEMP%\t4\node2422\node-v24.22.3-win-x64`（仓库外）；本报告所有受支持原生结论由 QA 本轮亲自运行。
- 官方 **Node v26.13.1** 临时二进制存在并独立实跑其严格 offline（9/9 PASS）；**Node26 native full 未执行**。
- 真实 iCode-TUI **0.43.0**、Python **3.14.9**（uv `icode-tui`）；真实 DSH Desktop/ bundled CLI **0.4.0-rc.2**；Playwright-core1.66.1、Chrome 路径可用；本轮未设 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE` 跑受支持 Node full。
- 工作区/远端绑定：产品修复提交 `8ebc672d08674012373a55a84f10357dd154ab8d`；`git ls-remote origin refs/heads/main` 与本机 HEAD 均为该 SHA；本轮 QA 报告提交不改变产品代码。

## 2. QA 独立实跑结果（不是复述实现者日志）

### 2.1 必需离线（系统默认 Node24.12，诊断）

```bash
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
```

- `npm ci` 退出0，added1 ws，仅 `EBADENGINE` 警告；锁文件未变。
- `verify --suite offline` 退出 **0**：`passed 8, failed 0, warnings 1 (node-policy), skipped/blocked 0`；`static-js`74、`static-python`33；`package-build`213 ZIP entries、`package-artifacts`212 tgz 成员安全核心齐；两次 `npm run --silent package` SHA-256 清单一致；`tests-core`11/11、`tests-ci`9/9。扩增独立测试只改已有文件，不改变包条目数；最终含新报告再跑后计数见 §6。
- 官方 Node26.13.1 PATH 下 `node scripts/ci/verify.mjs --suite offline --require-supported-node`：退出 **0**，`passed 9, failed 0, warnings 0`；23.3秒左右。证明 Node26 的离线/打包候选通过，不称 Node26 native。

### 2.2 QA 独立真实门槛：受支持 Node24.22.3 `full --require-supported-node`

```bash
# PATH 前置官方 v24.22.3；PLAYWRIGHT_MODULE=.../playwright-core；CHROME_PATH=.../chrome.exe
node scripts/ci/verify.mjs --suite full --require-supported-node
```

**本次独立运行最终：退出 0；`passed 13, failed 0, warnings 0, skipped/blocked 0`；Result PASS。**

| 检查 | 独立实测结果 | 耗时 | 关键证据 |
| --- | --- | ---: | --- |
| 离线9项 | 全 PASS | 约10秒 | 74 JS/33 Python；213 ZIP/212 tgz；tests-core11、tests-ci9；node-policy PASS 无WARN |
| `npm-test` | **PASS** `tests 78, pass 78, fail 0, skipped 0` | 207699ms（约3分28秒；Node `duration_ms 207291.4356`） | `✔ real iCode workspace PTY input, output, retention and cleanup (5254.7ms)`；此前唯一失败转真实通过，无修改断言放宽。 |
| `entry-tui` | **PASS** | 10389ms | 真实 iCode0.43 TUI exit0，`TUI reference complete`。 |
| `entry-browser` | **PASS** `23/23` | 535715ms（约8分56秒） | 真实 DSH Web0.4.0-rc.2+Chrome+iCode；standard/installed/missing-icode/extended/admin/blank/media/activity/surfaces/navigation/reports/tools/support/editor/review/queue/commands/handoff/layout/entries/side/icons/tabs 全 `PASS`。 |
| `entry-desktop` | **PASS** 真实 Desktop | 83140ms（约1分23秒） | 真实 `DSH Desktop 0.4.0-rc.2` 启动多次；安装/重启/卸载全场景，`errors []` 等见下。 |

真实 Desktop 本轮 QA 日志的 PASS 阶段：first-run profile and repeatable installation；native buddy animation/XP/response/fixed composer；fullscreen and native Ctrl+O draft editor；separate DSH/native iCode models,tools,streams,workspace；Desktop native caption,concurrent chat and approved plugin tool；reload while pending/rejection/native continuation；iCode-only Start tools,side tabs,drafts；Desktop workspace file preview；sidebar browser loopback；Desktop-bundled PTY；native local file selection and iCode ZIP export；restart/history/Ctrl+N isolation/native picker/DSH Ctrl+O；unavailable Python fallback/removal/original Desktop restart/untouched Web profile。

另 QA 单独在受支持 Node 运行 `DSH_ICODE_DEBUG_DESKTOP=1 node tests/desktop.js`：退出0、83秒左右；真实 DOM 观测到 DSH 自有控件可访问名为英文 `Open right sidebar`、`Collapse right sidebar`、`New tab`、`New session` 等（rect 正常可见），`DESKTOP_DEBUG_ERRORS []`；插件自有中文按钮 `iCode` 独立保留。印证 F-04 原失败是测试错误假设 DSH chrome 为中文，而非产品缺少可操作 DSH 原标签；t18 的 boot 镜像属性修复与中英可访问名测试调整均合理，未降低对 DSH-owned 英文/中文任一真实标签的等待或 iCode 断言。

### 2.3 QA 独立旧 iCode 专项与默认 Node PTY/精确设置

- 系统默认 Node24.12 直接 `node --test --test-reporter=spec tests/terminal.test.js`：退出0，`real iCode workspace PTY...` PASS，5.0秒（总5.7秒）。说明终端修复不依赖受支持 Node 的假通过；受支持 Node full 内也真实通过。
- 默认 Node `node --test --test-reporter=spec --test-name-pattern='settings persistence' tests/configuration.test.js`：退出0，`settings persistence, native validation, origin and full panel coverage` PASS（4.5秒）。真实 iCode0.43 返回字段集合通过 t18 精确85键断言、真实流程未回归。

### 2.4 独立 `tests/compat` 增补与重跑

Round1 的23项全部保留未放宽，Round2 在 `tests/compat/wave1-client-guards.test.js` 增补3项真实源码 VM 对抗：

1. **单导出缺失**：41个名称中仅 Button 缺失，fallback + 诊断 `缺失导出 1/…`、apply不崩。
2. **内部条目/投影缺失或抛错或冻结**：`slots.entriesOfSlot` 抛错、`slots.entries` 抛错/options冻结、`sessions.retainAgentScope`/`binding` 缺失、binding抛错、`projections.clear`缺失；apply/历史重置 handler 均不抛且 `slots.entries*`/`sessions.projection` 诊断可见。
3. **原方法恢复**：dispose 全部 collected effects 后 `uiWorkspace.forkSession` 严格引用恢复为原函数。

实际：

```bash
node --test --test-reporter=spec tests/compat/wave1-client-guards.test.js
node scripts/ci/verify.mjs --suite wave1
```

结果：client guards **13/13 PASS**；platform **8/8 PASS**（含 panelInfo静态、85字段锁）；native iCode **5/5 PASS**；独立总数 **26/26 PASS**。`--suite wave1` 退出 **0**：`passed 11, failed 0, warnings 1 (系统Node显式WARN), skipped/blocked 0`；三个独立check分别13、8、5项全过。对比首轮 `--suite wave1` 退出1/三check失败，缺陷复现已转绿且测试本身未放宽。

受支持 Node full 内 `tests-core` 运行的内容仍是旧 `client/tools/compat` 11项（t3 CLI直接测试完整 `tests/compat` 由 wave1检查）。独立23+3全部默认 Node下实跑；HTTP/真实浏览器/Desktop证据取自 full。

## 3. 首轮 findings 独立复验结论

| Finding | Round1 | Round2 复核 | QA 证据 |
| --- | --- | --- | --- |
| **F-01 blocker P0-04/P1-01 Client形状守卫** | 7 VM/静态失败 | **CLOSED** | client guards 10/10 原用例全绿；t18源码检查 `src/client.js` 的 `onRemote`、commandUi/contextMenus/sidebarRightTabs/sessionPanelActivities try形状守卫、refresh/openSession返回降级；`src/panel.js` layout可选局部调用。真实 full Web/Desktop all pass；独立增补投影/条目/恢复测试也通过。 |
| **F-02 high DSH-INT-05 ModuleLoader** | 缺/畸形抛错 | **CLOSED** | `src/client.js:2` IIFE探测+console.warn/reportCapability；独立 malformed loader用例 PASS；真实页面加载正常。 |
| **F-03 high P0 IC-CMD-15 diff period** | period99空成功 | **CLOSED** | `backend/sessions.py` 非整数/负数/超过total_periods显式ValueError；独立 `QA IC-CMD-15` `assert.rejects` 通过；native独立5/5、真实 iCode0.43。 |
| **F-04 blocker真实 Desktop E2E** | tests/desktop:223超时 | **CLOSED** | QA独立 supported Node full `entry-desktop PASS`83.1s；单独debug真实英文标签/DOM/errors[]；真实多轮启动/安装/重启/卸载全部PASS。原“打开右侧边栏”行为真实存在，t18测试改中英精确或正则等待合理。 |
| **F-05 blocker真实 PTY** | terminal.test fail77/78 | **CLOSED** | `src/terminal.js` bundled asar白名单重建+缓存；QA独立 supported full npm78/78含真PTY5.25s；默认 Node targeted terminal PASS5.0s；不再只给降级提示。 |
| **F-06 medium/high精确85字段** | tests config仍>=83 | **CLOSED** | `tests/configuration.test.js` 精确85键集合断言；`tests/web-layout.js` exact85+DOM集合；独立 platform静态断言PASS；QA默认Node真实settings test PASS；真实Web layout group PASS。 |
| **F-07 blocker证据链/文档** | 远端无URL、旧口径 | **部分关闭；仍阻塞** | 新查 GitHub API：HEAD8ebc672 push run52992703056 `conclusion=success`；四个 offline matrix job全 success，有URL/步骤日志。但 native-windows job `conclusion=skipped`，没有自托管成功日志；README/ACCEPTANCE/COVERAGE旧iCode0.42/69/83口径仍在。BASE-04仍不通过。 |
| **F-08 high真实DSH工具/guard/hook证据** | 未验证 | **仍开放（证据缺口）** | 真实full的tools夹具/Desktop approval通过，但仍没有真实 `Tool.listTools` 87可见工具与iCode默认暴露面实测、真实 each-ask/guard/hook执行日志、ToolFailure/附件真实宿主回传。IC-CAP-10、IC-EXT-05、DSH-INT-11/12/13/24、DSH-ECO-02 blocked。 |
| **F-09 high传输白名单/7stub遍历** | 未验证 | **仍开放（证据缺口）** | 真实Web23/Desktop全过，但没有逐外壳RPC方法记录、7stub帧逐字段、24MiB/非法owner/非法JSON独立实测。DSH-INT-14/15/16/19/34 blocked。 |
| **F-10 old/future真实加载等** | 未验证 | **部分：Desktop依赖已全解；实际旧/未来加载仍缺** | Desktop真实0.4.0-rc.2全场景PASS；但真实0.42.0/未来DSH/iCode整进程加载、Node26 native full、单体真实iframe删导出等未执行，相关P0/P1仍blocked。 |

本轮未发现新的 P0 产品失败或关键回归；唯一的原失败点 terminal、desktop、7 VM反例、period越界、85断言已全部实际转绿，且 QA 未改产品代码或放宽自己的断言。

## 4. 远端 CI 证据（本轮新查，只读）

```bash
git ls-remote origin refs/heads/main
curl -sS -H 'Accept: application/vnd.github+json' \
  'https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs?per_page=10'
curl -sS -H 'Accept: application/vnd.github+json' \
  'https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/52992703056/jobs?per_page=100'
```

- 远端 `refs/heads/main = 8ebc672d08674012373a55a84f10357dd154ab8d`，等于本机产品HEAD。
- 最新 run：id `52992703056`，workflow `CI`，event `push`，head `8ebc672`，status completed，conclusion **success**，URL <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/52992703056>。API总历史8次run均completed/success（早期提交同工作流）；只将最新HEAD run作为当前绑定证据。
- 该 run 5 jobs：`Offline (windows-latest, Node 24.22.3)` success（15:41:49–15:42:25Z）；`Offline (ubuntu-latest, Node 26.13.1)` success；`Offline (ubuntu-latest, Node 24.22.3)` success；`Offline (windows-latest, Node 26.13.1)` success（约15:41:49–15:42:27Z）；`Native acceptance (manual, self-hosted Windows only)` **skipped**（runner null、steps空）。
- 四个托管 offline job 的 checkout/setup-node/setup-python/npm ci/verify步骤均 success，覆盖 ubuntu/windows × 24.22.3/26.13.1；这是 `BASE-04` 的离线部分真实闭环。GitHub run 的绿色是离线矩阵绿色，native job skipped 不是通过；无 `icode-native` runner成功日志。QA只读查询公开API，未触发/修改任何workflow、未输出凭据。

## 5. Round 2 逐行状态

状态定义：`pass`=合同 acceptance 该行全部所需行为有本轮实际证据（独立测试或真实 full/回归/真实API）；`blocked`=无观察到的该行失败，但某必需真实交互/版本/远端日志仍未执行，不能算 verified；`fail`=本轮观察到该行合同失败。Round2 无 fail。

### 5.1 P0（26）：17 pass / 0 fail / 9 blocked

| P0 ID | Round1 | Round2 | 实际证据 / 剩余阻塞 |
| --- | --- | --- | --- |
| BASE-01 | fail | **pass** | 最新版本实读 + QA独立受支持Node24.22.3 full exit0 13/13无SKIP；iCode0.43/DSH0.4.0-rc.2。Node26 native/远端native仍归BASE-03/BASE-04。 |
| BASE-02 | blocked | **blocked** | engines.dsh/testedVersion/CLI负例/Client守卫通过；真实旧/未来DSH安装加载拒绝未实机。 |
| BASE-03 | fail | **blocked** | 本地真实full gate已PASS；但合同指定专用Windows native runner成功日志，远端native job skipped，不能用本地替代远端。 |
| BASE-04 | blocked | **blocked** | 远端offline四job success已取得URL；native job仍skipped无成功日志；旧docs口径仍在。 |
| BASE-09 | blocked | **blocked** | 最终发布门禁，当前尚有blocked行且未到final验收/发布，不满足。 |
| IC-CAP-01 | fail | **pass** | 真实Desktop启动、双后端独立模型/工具/流/工作区、切换/恢复/缺Python回退；Web23/23；full exit0。 |
| IC-CAP-04 | blocked | **pass** | 独立真实iCode fork/atSeq/分支独立PASS；真实Desktop/Web full通过；npm native:70/workflow:168过。 |
| IC-CAP-05 | blocked | **pass** | 独立diff/quote、确认revert、saveCopies、非法路径/过期拒绝真实PASS；period校验转绿；真实Web/Desktop full。 |
| IC-CAP-11 | blocked | **pass** | 独立审批四向、五preset、auto judge、默认不误写真实PASS；npm review/native/ownership过；Desktop approval与权限/并发通过。 |
| IC-CAP-14 | blocked | **pass** | 真实npm workflow9/9、Web extended、Desktop完整E2E通过；独立diff rollback与API也过。 |
| IC-CMD-05 | blocked | **pass** | 同IC-CAP-04：独立真实后端 fork/atSeq 与真实Web/Desktop fork流程通过。 |
| IC-CMD-15 | fail | **pass** | 独立diff period2/quote、period99拒绝转绿；真实iCode0.43 native/browser。 |
| IC-CMD-16 | blocked | **pass** | 独立rollback/saveCopies、native回归、Web reports/review、Desktop回滚/继续通过。 |
| IC-CMD-17 | blocked | **pass** | 独立后端审批/预设 + 真实review/ownership + Desktop approval与底部权限E2E通过。 |
| IC-CMD-26 | blocked | **pass** | 真实workflow测试/Web扩展/Desktop全场景通过。 |
| IC-EXT-06 | blocked | **pass** | 独立五预设值、真实review/权限即时项、Web layout/Desktop approval通过。 |
| DSH-INT-07 | blocked | **blocked** | 同BASE-02旧/未来实际加载未做；静态/CLI/守卫通过。 |
| DSH-INT-25 | blocked | **blocked** | 独立VM全缺失与单Button缺失fallback诊断通过、真实Web/Desktop正常渲染；仍缺“真实隔离iframe删单个被用导出”实测及37/37实际运行导出快照归档。 |
| DSH-INT-28 | blocked | **pass** | 独立VM entriesOfSlot抛错/entries抛错/frozen options降级诊断且会话头注册不崩；真实Web/Desktop全渲染无误。 |
| DSH-INT-29 | blocked | **pass** | 独立VM frozen workspace/缺selection.subscribe/畸形panelInfo、缺openSession降级、dispose恢复forkSession引用全PASS；真实Web/Desktop fork与原生入口通过。 |
| DSH-INT-30 | blocked | **pass** | 独立VM refresh缺失select不reject、retainAgentScope/binding缺失或抛错、projections.clear缺失均诊断降级；真实Web搜索/历史重置/Desktop重启投影通过。 |
| DSH-INT-31 | blocked | **blocked** | 真实Web F1/F2/F3/F4/F6/F8/F9/F10/F12等+TUI通过、Desktop Ctrl+O/N native caption通过；仍缺对真实Desktop shortcuts registry缺失/冻结与退出恢复引用相等的独立模拟实测。 |
| DSH-INT-32 | blocked | **blocked** | 真实Web/Desktop上传、目录、宿主路径、快捷键、下载、Desktop bridge全流程通过；仍缺逐项移除/改形私有全局的真实降级矩阵。 |
| DSH-INT-33 | blocked | **blocked** | 真实Web/Desktop导出/下载/上传/storage正常与Desktop ZIP通过；仍缺导出路由改名、storage键逐字节对照等独立故障注入。 |
| DSH-OPS-01 | fail | **pass** | QA独立受支持Node真实Desktop0.4.0-rc.2多次启动全场景PASS83.1s、errors[]；安装/重装/重启/卸载/恢复均过；full exit0。 |
| DSH-OPS-04 | fail | **pass** | 独立默认/受支持Node真实terminal.test PASS、npm78/78、真实Web23/23、真实Desktop full PASS；bundled CLI形态/版本/错路径旧未来独立CLI门禁通过。 |

### 5.2 Wave1 必达 P1（56）：37 pass / 0 fail / 19 blocked

#### iCode 范围（32）：30 pass / 2 blocked

| P1 ID | Round1→Round2 | 证据 / 原因 |
| --- | --- | --- |
| IC-CAP-02 | pass→**pass** | npm activity真实命令段、真实Web commands/navigation等23全过、TUI通过；原verified无回归。 |
| IC-CAP-03 | blocked→**pass** | npm refinements/activity/native真实会话恢复/标题/fork/clear；Web navigation /clear /exit /sessions、queue/restart/Desktop重启/Ctrl+N实际通过。 |
| IC-CAP-08 | blocked→**pass** | npm轨迹/导出/存档、Web reports/tabs真实下载5格式/trajectory、Desktop真实ZIP返回200 ZIP头80,75通过。 |
| IC-CAP-09 | blocked→**pass** | npm configuration/activity真实模型/Agent/MCP全过、Web extended/admin表单/发现/陈旧/凭据不回传真实浏览器通过。 |
| IC-CAP-10 | blocked→**blocked** | 真实iCode工具桥/子Agent/工作流/Web tools/Desktop approved plugin tool均过；但真实DSH默认工具元数据/guard/hook日志未实测，F-08不得升级。 |
| IC-CAP-12 | blocked→**pass** | npm native工作区真实并发、Web navigation/entries/layout、Desktop workspace preview/add workspace/picker实际通过。 |
| IC-CAP-13 | blocked→**pass** | npm native/activity/configuration真实视觉/附件、Web media/extended/editor、Desktop文件选择/draft通过。 |
| IC-CAP-15 | fail→**pass** | ownership/refinements/TUI + 默认Node/受支持Node真实terminal.test PTY PASS + Desktop-bundled PTY真实输出；P0终端门禁修复。 |
| IC-CAP-16 | pass→**pass** | npm activity全10/ownership/workflow真实sub_agent/retry/abort；Web activity/tools、Desktop reload pending/tool approval真实通过。 |
| IC-CAP-20 | fail→**pass** | 精确85键真实configuration test独立PASS；Web layout exact85/DOM集合、主题/语言/字号/设置组真实23过；Desktop approval/设置布局通过。 |
| IC-CAP-25 | pass→**pass** | npm support/refinements/activity/ownership真实PASS；TUI/真实Desktop数据归属/历史/Web均无回归。 |
| IC-CAP-26 | fail→**pass** | QA独立真实Web23/23 PASS535.7s +真实Desktop全场景PASS83.1s，不可再计SKIP；截图/日志由测试产生，此次未附二进制但真实断言exit0。 |
| IC-DETAIL-01 | blocked→**pass** | 后端native/activity/configuration真实视觉/评分/引用；Web media/editor/extended；Desktop local picker/ZIP/side tabs/drafts真实通过。 |
| IC-DETAIL-02 | blocked→**pass** | TUI真实功能键；真实Web F1/F2/F3/F4/F6/F8/F9/F10/F12/Ctrl+O/N等组全过；Desktop原生Ctrl+O/N caption实际通过。 |
| IC-NATIVE-TUI-01 | pass→**pass** | QA独立full entry-tui PASS10.4s；真实iCode0.43.0。 |
| IC-CMD-01 | pass→**pass** | npm activity /new、Web commands/navigation、Desktop Ctrl+N/new session真实通过。 |
| IC-CMD-02 | blocked→**pass** | npm activity/native clear真实后端；Web navigation line142 /clear真实通过、queue/PTY无残留；Desktop重启历史。 |
| IC-CMD-03 | blocked→**pass** | npm exit/恢复回归；Web navigation /exit、installed/standard切换实际通过；Desktop selectDsh/reopen草稿保留。 |
| IC-CMD-04 | pass→**pass** | npm activity/resume、Web queue/side搜索恢复、Desktop history restart真实通过。 |
| IC-CMD-08 | blocked→**pass** | npm refinements/activity/sessions；Web handoff /sessions、side队列、Desktop重启历史实际通过。 |
| IC-CMD-11 | blocked→**pass** | npm native工作区；Web navigation /workspace add/rename/remove；Desktop添加工作区/目录预览真实通过。 |
| IC-CMD-12 | blocked→**pass** | npm native chdir/roots；Web navigation /chdir实际通过；Desktop添加工作区/重启保留cwd路径。 |
| IC-CMD-14 | blocked→**pass** | npm activity/search；Web reports /fold与history actual通过；TUI工作流/队列过。 |
| IC-CMD-18 | blocked→**pass** | npm configuration/activity；Web surfaces /models ic-alt与extended/admin真实模型面板；Desktop独立模型。 |
| IC-CMD-20 | blocked→**pass** | npm configuration/activity/native；Web navigation /agents、extended/admin真实；Desktop reload/agent切换。 |
| IC-CMD-21 | pass→**pass** | npm activity reload、Web extended /reload、Desktop reload-pending真实通过。 |
| IC-CMD-24 | fail→**pass** | 精确85字段锁真实PASS；Web layout/settings分组/校验/热更新/窄屏、Desktop审批设置、full均过。 |
| IC-CMD-25 | pass→**pass** | npm configuration/activity真实插件安装授权卸载；Web admin真实插件流程；无回归。 |
| IC-CMD-28 | blocked→**pass** | npm activity /man；Web reports手动打开并滚动断言、commands；Desktop全场景通过。 |
| IC-EXT-05 | blocked→**blocked** | DshTools/真实iCode审批/Web tools/Desktop approved tool过；真实DSH默认工具清单对照与真实宿主guard/hook仍缺，F-08。 |
| IC-ARCH-01 | pass→**pass** | 独立真实backend/info探针5/5中ok/total≥300/failed0全绿；npm refinements compat fixture真0.43+模拟failclosed、handshake unit通过；未声称旧/未来整进程实装。 |
| IC-ARCH-04 | pass→**pass** | npm native真实20循环并发fork×updateEnvironment/rename两顺序5秒全过；独立真实diff/rollback/fork也过。 |

#### DSH / baseline 范围（24）：7 pass / 0 fail / 17 blocked

| P1 ID | Round1→Round2 | 证据 / 原因 |
| --- | --- | --- |
| BASE-05 | fail→**blocked** | QA独立Node24.22.3 full PASS13/13；Node26.13.1严格offline PASS9/9；远端offline两版本四job success。Node26 native full与远端native仍未执行，合同“两版本native full全绿”未满足，不再有本机观察失败。 |
| BASE-06 | fail→**blocked** | 独立CLI错路径/旧/未来拒绝、Client形状守卫全部PASS；仍缺旧/未来真实整进程加载与逐项缺能力仿真。 |
| DSH-INT-05 | fail→**pass** | 独立client malformed loader PASS；真实Web/Desktop装载正常无crash。 |
| DSH-INT-06 | fail→**blocked** | engines.node/ws未变；两Node offline strict PASS；Node24 full全绿；但Node26 native full未执行，整项不能verified。 |
| DSH-INT-10 | fail→**pass** | 独立Host缺可选apply PASS、Client各可选形状缺方法/抛错/冻结的VM反例全部转绿诊断；真实full Web/Desktop23+全场景无回归。 |
| DSH-INT-11 | blocked→**blocked** | 夹具真实iCode工具执行/审批、Web tools、Desktop approved tool通过；真实ctx.tools.getAll完整元数据/ToolFailure/附件回传仍未实测，F-08。 |
| DSH-INT-12 | blocked→**blocked** | 单元元数据过滤+真实浏览器显式测试工具通过；无真实DSH87工具默认暴露面0泄漏对照，F-08。 |
| DSH-INT-13 | blocked→**blocked** | 真实iCode工具图片/文件回放与Web/Desktop场景通过；真实DSH attachments readImage/readFileStream/offloaded字节回传无独立合同日志，F-08。 |
| DSH-INT-14 | blocked→**blocked** | 真实Web/Desktop视图加载、路由owner单位通过；仍缺真实HTTP独立探测readResource缺失形状降级（部分CLI/视野现有守卫）。 |
| DSH-INT-15 | blocked→**blocked** | 真实Web/Desktop事件流/私有WS实际使用通过；无独立WS客户端非法owner/大帧/registerUpgrade缺失测试。 |
| DSH-INT-16 | blocked→**blocked** | 真实媒体/上传/文件/ZIP流程过；24MiB边界、非法JSON、非owner、multipart协议未独立逐项。 |
| DSH-INT-18 | blocked→**pass** | 原client owner/guest/abort测试 + 独立Host注入owner通过 + 真实Desktop/Web实际owner页面加载样式脚本全流程。 |
| DSH-INT-19 | blocked→**blocked** | Web/Desktop用户路径全过但7stub逐字段对照/不支持提示穷尽未完成，F-09。 |
| DSH-INT-20 | blocked→**blocked** | 真实Desktop/Web文件树、预览、workspace工作区文件实际通过；仍缺hostId非local拒绝、逐operation readBytes/changes边界独立日志。 |
| DSH-INT-21 | fail→**pass** | 真实node-pty/@xterm解析+PTY真输入输出；默认与受支持Node terminal.test全PASS；Desktop bundled PTY通过。 |
| DSH-INT-22 | fail→**pass** | 真实PTY创建/输入/缩放/退出/重连screen保留/关闭清理terminal.test PASS；Desktop PTY真实；Web handoff/TUI交接过；系统动作等仍归Wave2。 |
| DSH-INT-23 | fail→**pass** | QA独立受支持Node npm run test/full78/78全过（原71+新增）；真实worker启动、缺Python回退Desktop/Web missing-icode过；崩溃恢复归Wave2独立。 |
| DSH-INT-24 | blocked→**blocked** | 真实夹具批准拒绝release/嵌套、Web tools、Desktop approved tool执行一次过；真实each-ask/guard/hook日志与超时/多定义/附件未实测，F-08。 |
| DSH-INT-26 | fail→**pass** | 独立Client全部缺失/抛错/冻结反例转绿诊断；Host可选无崩；真实full零回归。 |
| DSH-INT-27 | blocked→**blocked** | 真实Web23/Desktop15类slot实际渲染全过；但仍缺对每个slot缺失/改名逐项模拟诊断记录，不把宽通过冒充穷尽。 |
| DSH-INT-34 | blocked→**blocked** | 真实用户路径全过；逐RPC遍历/7stub逐字段/私有协议边界未完成，F-09。 |
| DSH-INT-37 | blocked→**blocked** | 真实Web主题/语言/字号/设置组、Desktop设置与重启偏好通过；仍缺configForms/sidebarRight缺失形状模拟的独立验证。 |
| DSH-ECO-01 | blocked→**blocked** | 真实Desktop errors[]/DSH原标签并行与重启、Web23含独立标签通过；仍缺DSH原会话/设置逐字节哈希、杀worker回退压力等独立证据。 |
| DSH-ECO-02 | blocked→**blocked** | 无真实DSH each-ask/guard/hook执行日志/执行次数，F-08。 |

> 不在 Wave1 必达的8个 P1（BASE-07、IC-CAP-18、IC-CAP-24、IC-EXT-11、IC-ARCH-02、DSH-OPS-02/03/08）仍归Wave2，未因本报告改变。P0/P1剩余 blocked 均未升级 matrix；matrix 更新是后续 t14整合职责。

## 6. Round 2 残余 findings（全部为证据缺口，无新 P0 产品失败）

- **R2-01 high / P0 BASE-03、BASE-04**：远端offline四job已真实绿并有run URL，但自托管 native job skipped、无成功日志；发布文档旧口径未修。blocking：BASE-03/04、RM-V1-01远端native、DSH-GAP-P0-05。本地受支持Node full绿不能冒充远端native。
- **R2-02 high / P0 BASE-02、BASE-09、DSH-INT-07/25/31/32/33**：旧/未来真实安装加载、真实隔离iframe单导出删除、真实Desktop快捷键registry冻结/恢复、逐私有全局移除/改形、导出/storage故障注入未实测；BASE-09最终发布门禁未到。虽然守卫代码与独立VM显著加强，合同要求的真实交互证据不足，9个P0行保持blocked。
- **R2-03 high / P1-02**：F-08真实DSH工具元数据/默认清单0泄漏、each-ask/guard/hook、真实attachments/ToolFailure未实测；IC-CAP-10、IC-EXT-05、DSH-INT-11/12/13/24、DSH-ECO-02 blocked。
- **R2-04 high / P1-03**：F-09逐RPC/stub/边界未穷尽；DSH-INT-14/15/16/19/34 blocked。
- **R2-05 medium/high / P1其余**：Node26 native full未跑（BASE-05、DSH-INT-06）；DSH-INT-20/27/37/ECO-01逐形状/协议/数据哈希证据仍缺，保持blocked。补测试优先 t10或专门证据任务，不以产品修复重复已关闭项。

## 7. 最终文件集复核与限制

- QA增补测试后 `--suite wave1`：退出0、passed11 failed0 warnings1；独立26/26。最终含本报告再跑 `offline`：退出0、passed8 failed0 warnings1（系统Node显式WARN）、tests-core11、tests-ci9、static-js74、static-python33、包条目+1为214 ZIP/213 tgz，重复摘要一致；本轮完整受支持Node full原始结果仍为213/212快照（报告加入前），产品源码未变，结果不因文档计数变化而改写。
- QA 未改 `src/`、`backend/`、`tests/*.test.js`、`docs/compat/WAVE1-ICODE.md` 等t18实现；只改自己的独立 guards 测试并新增报告。未修F-08/F-09、README/COVERAGE/ACCEPTANCE；未执行远程native/触发workflow；未输出凭据。
- 风险：全绿本地full是真实Windows+iCode+DSH+Chrome+Desktop，但不是专用CI自托管runner；无Node26 native full/旧未来真实安装；宽浏览器/Desktop通过不替代逐私有形状故障注入；新增报告/测试内容不改变已绑定产品HEAD8ebc672的远端offline green事实，报告提交本身尚未推送。

## 8. 复核命令速查

```powershell
node scripts/ci/verify.mjs --suite offline                 # 系统Node24.12诊断：exit0, 8PASS+1WARN
node scripts/ci/verify.mjs --suite wave1                   # exit0, 独立26/26，旧Node显式WARN
node --test --test-reporter=spec tests/compat/wave1-client-guards.test.js   # 13/13
node --test --test-reporter=spec tests/compat/wave1-platform.test.js        # 8/8
node --test --test-reporter=spec tests/compat/wave1-icode-native.test.js    # 5/5 真实iCode
# 受支持 Node24.22.3 PATH + PLAYWRIGHT_MODULE/CHROME_PATH：
node scripts/ci/verify.mjs --suite full --require-supported-node  # QA独立实跑 exit0 13PASS
# 只读远端：
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/52992703056/jobs?per_page=100
```
