# Wave 1 独立兼容性验证 · Round 3（t21）

日期：2027-01-01 00:21–00:41（Asia/Shanghai）。验证对象：最新产品提交 **`0ff57d5`**（`fix: 关闭真实 DSH 默认工具泄漏并补充宿主合同证据测试`，t20；父 `629599f` 为 Round2 QA 报告提交）。本报告独立于 t20 自测：QA 亲自重跑离线/wave1、真实 Host 默认工具探针与工具元数据 survey、以及**完整受支持 Node `full`（含真实浏览器与 Desktop）**。未修改产品源码/既有测试/合同/矩阵/路线/其他报告；仅新增本报告并为旧报告加指针。

## 0. Round 3 结论

**验证结论：仍未完全通过（FAIL / Wave 1 完整 verified 门禁未闭合），但最终 `0ff57d5` 没有任何可复现的 P0 失败或关键回归；残余全部是证据缺口。**

本轮新增发现并独立复核了一项真实 P1 缺陷：**Round2 之前产品在真实 DSH 0.4.0-rc.2 默认路径会把共享 Team 任务板 `team_task_create/list/get/update` 暴露给 iCode `/tools`、runtime 与模型**。t20 在 `0ff57d5` 修复；QA 用独立真实元数据 survey 确认这4个工具确为 `host:'independent'`，并在修复后的最新代码上亲自实跑真实默认探针得到 `items:[] / runtimeDshTools:[] / modelDshTools:[]`；真实显式 allow 回归仍通过。对此缺陷的正式发现编号 **R3-F01**，在最终代码已关闭，但合同要求的真实 each-ask/guard/hook 与附件/ToolFailure 仍缺，相关 P1 行仍不能全部 verified。

最新独立数字：

| 范围 | Round2（历史） | Round3 最新 `0ff57d5` |
| --- | --- | --- |
| P0 26 | 17 pass / 0 fail / 9 blocked | **18 pass / 0 fail / 8 blocked** |
| Wave1 必达 P1 56 | 37 pass / 0 fail / 19 blocked | **41 pass / 0 fail / 15 blocked** |
| QA 自有独立 tests/compat | 26/26 pass | **26/26 pass（未改断言）** |
| t20 新增 `wave1-evidence`（实现者提供、QA复跑） | 无 | **10/10 pass** |

## 1. 环境、版本与证据绑定

- Windows x64；系统 Node **v24.12.0**/npm11.6.2（低于 engines，只诊断、显式 WARN）；官方临时 **Node v24.22.3**/npm11.19.1（仓库外）用于本轮原生 full；官方 Node26.13.1仍可用（本轮未重复其 native full）。
- 真实 iCode-TUI **0.43.0**（Python3.14.9）；真实 bundled DSH CLI/Desktop **0.4.0-rc.2**；Playwright-core1.66.1 + Chrome；受支持 Node full 未设置不支持 override。
- 最新产品 HEAD/origin/main：`0ff57d5bc1c756f22258519d022bb8b7ead84728`。工作树只有 t20 已推的代码；QA仅新增本报告、旧报告指针；无未提交产品改动。没有推送任何 QA 报告或修改远端产品。

## 2. QA 本轮亲自执行的命令与结果

### 2.1 必需离线（系统默认 Node24.12，诊断）

```bash
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
```

- npm ci exit0，added1 ws，仅 `EBADENGINE` 警告；锁文件未变。
- offline exit **0**：`passed 8, failed 0, warnings 1 (node-policy), skipped/blocked 0`；`static-js`76、`static-python`33；`package-build`216 ZIP entries、`package-artifacts`215 tgz 成员；两次构建 `dist/dsh-icode-0.3.0.sha256` 逐字节一致；`tests-core`12/12（client4+tools7+compat1）、`tests-ci`9/9。报告加入后最终文件计数见 §7。
- 离线 PASS 只说明静态/打包/纯 Node，不外推原生。

### 2.2 QA 独立 `--suite wave1`（系统默认 Node诊断）

```bash
node scripts/ci/verify.mjs --suite wave1
```

退出 **0**：`passed 12, failed 0, warnings 1 (Node24.12显式WARN), skipped/blocked 0`。

| check | 实际结果 | 证据性质 |
| --- | --- | --- |
| offline 9项 | 全 PASS | 同上，含Node WARN |
| wave1-client-guards | **13/13** | QA自有独立真实源码VM；首轮7个失败+Round2增3反例全绿 |
| wave1-platform-contracts | **8/8** | QA自有静态/CLI/运行时/85字段锁 |
| wave1-icode-native | **5/5** | QA自有真实iCode0.43；diff/rollback/fork、saveCopies、审批、backend/info |
| wave1-evidence（新增） | **10/10** | t20实现者在 tests/compat 新增，QA审阅并复跑；真实 `src/index.js`/`src/files.js`/`src/boot.js`/`src/client.js` 在受控 VM/主机夹具对抗，不等同真实iframe/网络抓包 |

### 2.3 QA 独立真实默认工具证据（R3-F01）

在受支持 Node24.22.3 + 真实 bundled DSH Web0.4.0-rc.2 + Chrome + 真实 iCode0.43 下，QA 本轮亲自运行：

1. **真实工具元数据 survey**：设置 `DSH_ICODE_TOOL_SURVEY=<系统临时路径>` 后执行 `node tests/web.js`（显式 allow 正常回归，exit0）。fixture 中真实测试工具 `execute` 时读取 `ctx.tools.getAll()`，QA读回 survey：`node:"24.22.3", count:6`；`test_media/test_echo` 的 `host:null`；`team_task_create/list/get/update` 均为 **`host:"independent"`**，keys 含 description/execute/host/name/output/parameters（部分 isConcurrencySafe）。这独立确认真实 DSH 元数据把共享任务板标为 independent，旧“只看 metadata”的默认白名单必然放行4个共享写/读工具。
2. **修复后真实默认探针**：`node tests/compat/probe-real-default-tools.mjs`（t20新增手动探针；移除 fixture 显式 allow，真实 Web+iCode，非 npm test默认项），QA实跑 exit **0**：

```
REAL_DEFAULT_TOOLS_OK {"node":"24.22.3","items":[],"mode":"independent-metadata","allow":null,"runtimeDshTools":[],"modelDshTools":[]}
```

即真实 `/tools` 默认清单、`icode/runtime.dsh_tools`、实际 iCode 模型请求的工具表均无 `dsh_*`，尤其无 `dsh_team_task_*`；bridge enabled=true、mode independent-metadata、allow null、problem空，summary明示 `team_task_*` 默认隐藏。探针真实使用回环模型+真实CLI+Chrome，不是 mock 响应。
3. **显式 allow 回归**：同一真实 Web `node tests/web.js` exit0，输出 `iCode can see: dsh_test_media, dsh_test_echo`、workspace、DSH registry 同插件调用及 `Browser OK: ...`；证明默认收紧不破坏显式授权路径。
4. **否证材料有限**：修复前泄漏的4工具清单由t20实现者先记录；QA独立调查的是真实元数据（host independent）＋最终代码默认零泄漏＋显式allow绿，未自行检出旧提交的4项原始日志；但结合 `src/tools.js` 旧默认 `definition.host==='independent'` 与真实元数据，泄漏因果充分且被最终探针反证关闭。

### 2.4 QA 独立最新受支持 Node `full --require-supported-node`（完整重跑）

为验证 t20 修改没有引入回归，不只复跑 wave1：

```bash
# PATH前置官方Node24.22.3；PLAYWRIGHT_MODULE=.../playwright-core；CHROME_PATH=.../chrome.exe
node scripts/ci/verify.mjs --suite full --require-supported-node
```

**结果退出 0：`passed 13, failed 0, warnings 0, skipped/blocked 0`；Result PASS。**

| 检查 | 实际 | 耗时 | 备注 |
| --- | --- | ---: | --- |
| 离线9项 | 全 PASS | 约11秒 | node-policy PASS；static-js76；tests-core12；tests-ci9；216 ZIP/215 tgz（报告加入前） |
| `npm-test` | **PASS** `tests 79, pass 79, fail 0, skipped 0` | 208209ms（Node `duration_ms 207772.6202`，约3分28秒） | 比Round2多1项为t20真实metadata回归；包含真实PTY/Desktop/原生全部通过。 |
| `entry-tui` | **PASS** | 10445ms | 真实iCode0.43 TUI。 |
| `entry-browser` | **PASS** 真实Chrome+bundled DSH Web，**23/23** | 533181ms（8分53秒） | 所有组standard…tabs全PASS，tools组显式allow仍过。 |
| `entry-desktop` | **PASS** 真实 Windows Desktop0.4.0-rc.2全场景 | 85567ms（1分26秒） | first-run安装/重启/卸载、native buddy/Ctrl+O/双模型工具流/approval/reload pending/Start tabs/ZIP/loopback browser/PTY/picker/Python fallback/errors etc；exit0。 |

这证明 Round2 的 78/78→本轮79/79 全过、浏览器23/23、Desktop全场景、TUI均在最新 t20 代码上真实成立；不是引用历史。

## 3. 新发现 R3-F01：真实 DSH 默认工具泄漏（P1，已在最终提交修复）

- **发现来源**：t20 repair-round-3 在补F-08证据时通过真实 `Tool.listTools`/`ctx.tools.getAll` 实测发现；Round2 QA 当时将 DSH-INT-12 等列 blocked 证据缺口，正说明“不要用 mock 替代真实交互”的价值。
- **严重度**：high（P1 安全/状态边界；不是 P0）。真实默认无 allow 时旧策略推出4个共享 Team-board 工具到 iCode `/tools` 与模型；`team_task_update` 是共享 CAS 写，可能越出会话/所有者预期。合同 IC-CAP-10、IC-EXT-05、DSH-INT-12/24，路线 DSH-GAP-P1-02（Wave1必须verified）。
- **根因**：`src/tools.js` 旧 `allowed()` 默认 `definition.host === 'independent'`；真实元数据 4×team_task_* host independent（QA survey确认）。
- **修复（0ff57d5）**：默认同时要求 `host==='independent'` 且不属于已知共享/会话状态族；按真实87工具可见面列出前缀 `agent_teams_/team_task_/session_/terminal_/user_terminal_/remote_ssh_/mover_/subagent_/job_/ops_/schedule_/mcp__/skill_` 与精确名（worktree、agents、goal、web、shell、file edit、cua、UI render等）。显式 allow 是唯一可授权共享工具的路径，deny优先，enabled=false/unload/abort不变；`tests/tools.test.js` 6→7项覆盖真实metadata形状、拒绝/allow/deny及多种independent状态名。
- **QA复核结论**：真实 metadata survey、修复后真实默认探针零泄漏、真实显式allow回归、79/79 full回归均实际通过；**R3-F01 CLOSED on final**。`DSH-INT-12` 的“真实默认0泄漏+显式allow/deny”本轮有实证，可升级 pass；但 `DSH-INT-11/13/24`、`IC-CAP-10`、`IC-EXT-05`、`DSH-ECO-02` 仍包含真实 each-ask/guard/hook日志、真实 attachments/ToolFailure/offload、真实审批执行次数等未补证据，仍 blocked。
- **修复残余风险**：默认仍是“metadata + 已知状态名黑名单”的混合策略，不再“仅凭名称授予”；但未知第三方工具若自报 `host:'independent'` 却实际写共享状态，可能绕过默认。保守替代是硬白名单/所有非核心工具显式allow；当前策略有文档化说明与真实DSH可见面映射，未见本轮违约，列残余交后续评估。

## 4. t20 新增证据测试（`wave1-evidence.test.js`）审阅与限制

QA实际运行10/10；源码为读取真实产品模块在受控夹具执行，不是复制伪实现，但测试由t20实现者编写，证据级别为“实现者合同边界回归，由QA复跑”，不冒充QA自写独立测试：

- DSH-INT-14：真实 `apply()`+假webServer ctx；/dsh-icode-view owner200/guest403、HTML content type、CSP/frame、非HTML503；index-inject owner only一行style+script。未测readResource/register缺失形状。
- DSH-INT-15：真实upgrade route注册/auth、非owner socket升级前destroy；未做owner真实WS大帧/非法连接网络级。
- DSH-INT-16：真实 `/icode/rpc` handler 用Node形状假req/res：guest403、GET/text/plain/缺content-type415、坏JSON/type/rpcId/method/payload400、>24MiB拒绝；真实Web/Desktop正常JSON/multipart由full覆盖。 
- DSH-INT-33：真实export route guest403、POST405、非法/路径穿越sessionId400；不涵盖fetch/anchor/localStorage改写故障注入。
- DSH-INT-20：真实fileScope/fileRpc/fileReferences/binaryResponse/watchFiles生产函数，覆盖hostId/相对/越界/junction拒绝、只读白名单/未知操作/abort拒绝、根范围引用、Uint8Array multipart帧、watch流/缺失诊断；假worker/files/response。
- DSH-INT-31：真实boot.js在VM作Desktop外层，frozen/missing shortcuts/dipatch/invoke/config均诊断不崩，有效shape路由并cleanup精确恢复原函数引用；真实Desktop全场景本轮又通过。
- DSH-INT-37/27：真实client.js VM，configForms畸形诊断不崩、sidebarRight缺失诊断且不半注册右栏slots、sidebarRightTabs/contextMenus/sessionPanelActivities抛错可定位诊断；不等于每个slot逐项仿真实测。

因此本轮将证据最完整的 `DSH-INT-12/16/20/31/37` 升级 pass；其余按合同全部条款仍 blocked。

## 5. Round 3 逐行状态

### 5.1 P0（26）：18 pass / 0 fail / 8 blocked

| P0 ID | R2→R3 | 证据或残余 |
| --- | --- | --- |
| BASE-01 | pass→**pass** | 最新`0ff57d5` QA full exit0，真实版本实读；无回归。 |
| BASE-02 | blocked→**blocked** | 静态/manifest/守卫通过；真实旧/未来DSH加载拒绝仍未实机。 |
| BASE-03 | blocked→**blocked** | 最新本地受支持Node full13/13 PASS；远端专用native runner仍skipped无日志。 |
| BASE-04 | blocked→**blocked** | 最新远端offline四job success有URL；native skipped；README/ACCEPTANCE/COVERAGE旧口径未改。 |
| BASE-09 | blocked→**blocked** | 最终发布/追溯门禁未到，且仍有blocked证据项。 |
| IC-CAP-01 | pass→**pass** | 最新full真实Desktop/Web双后端/回退全过。 |
| IC-CAP-04 | pass→**pass** | 独立native真实fork/atSeq + full Desktop/Web回归无回归。 |
| IC-CAP-05 | pass→**pass** | 独立diff/rollback/saveCopies PASS；latest full回归。 |
| IC-CAP-11 | pass→**pass** | 独立审批真实PASS；latest79项review/ownership/desktop通过。 |
| IC-CAP-14 | pass→**pass** | latest workflow9/9与真实Web/Desktop通过无回归。 |
| IC-CMD-05 | pass→**pass** | 同上fork真实。 |
| IC-CMD-15 | pass→**pass** | 独立period99拒绝；latest回归。 |
| IC-CMD-16 | pass→**pass** | 独立rollback/saveCopies；latest回归。 |
| IC-CMD-17 | pass→**pass** | 后端+Web/Desktop真实审批通过。 |
| IC-CMD-26 | pass→**pass** | latest workflow真实/扩展/Desktop通过。 |
| IC-EXT-06 | pass→**pass** | 独立presets+真实权限UI通过。 |
| DSH-INT-07 | blocked→**blocked** | 同BASE-02。 |
| DSH-INT-25 | blocked→**blocked** | VM单导出fallback+真实正常渲染通过；仍缺真实隔离iframe删单导出/37导出快照归档。 |
| DSH-INT-28 | pass→**pass** | QA VM entries缺失/抛错/冻结降级 + latest full真实正常。 |
| DSH-INT-29 | pass→**pass** | QA VM冻结/缺形/openSession缺失/dispose恢复引用 + latest full真实。 |
| DSH-INT-30 | pass→**pass** | QA VM refresh/retain/binding/projections缺失降级 + latest full真实搜索/投影。 |
| DSH-INT-31 | blocked→**pass** | t20真实boot.js VM冻结/缺形诊断+cleanup精确恢复引用，QA复跑10项含此；latest真实Desktop+Web快捷键全场景通过。 |
| DSH-INT-32 | blocked→**blocked** | 真实Web/Desktop桥全流程过；仍缺逐私有全局移除/改形故障矩阵。 |
| DSH-INT-33 | blocked→**blocked** | t20 export路由边界通过、真实full下载/上传/storage正常；仍缺fetch/anchor/localStorage故障注入。 |
| DSH-OPS-01 | pass→**pass** | latest真实Desktop0.4.0-rc.2全场景PASS85.6s，安装/重启/卸载/errors全过。 |
| DSH-OPS-04 | pass→**pass** | latest真实PTY/78→79项/Web23/Desktop全过；CLI边界/版本通过。 |

### 5.2 Wave1必达 P1（56）：41 pass / 0 fail / 15 blocked

iCode 32行与Round2相同：**30 pass / 2 blocked**。仅 `IC-CAP-10`、`IC-EXT-05` 仍 blocked：真实默认工具泄漏已修且探针零泄漏，但真实 each-ask/guard/hook、超时/多定义/真实附件ToolFailure合同日志未补。其余 pass 行（IC-CAP-02/03/08/09/12/13/15/16/20/25/26、DETAIL-01/02、NTI-01、CMD-01/02/03/04/08/11/12/14/18/20/21/24/25/28、ARCH-01/04）由QA latest full 79/79、23/23、Desktop全场景与独立26项复跑保持，无回归。

DSH/baseline 24行：

| P1 ID | R2→R3 | 证据/残余 |
| --- | --- | --- |
| BASE-05 | blocked→**blocked** | Node24 full最新PASS，Node26严格offline历史PASS；Node26 native full未跑、远端native skipped。 |
| BASE-06 | blocked→**blocked** | CLI负例+VM形状守卫通过；真实旧/未来整进程加载未做。 |
| DSH-INT-05 | pass→**pass** | QA VM malformed loader；latest真实页面加载过。 |
| DSH-INT-06 | blocked→**blocked** | engines/ws未降，Node24 full过；Node26 native未跑。 |
| DSH-INT-10 | pass→**pass** | QA独立Host/Client形状故障全过；latest full无回归。 |
| DSH-INT-11 | blocked→**blocked** | 真实getAll survey六工具与fixture执行通过；ToolFailure真实错误/附件回传仍缺。 |
| DSH-INT-12 | blocked→**pass** | 真实survey证明team_task_* independent；修复后真实探针默认items/runtime/model零dsh；显式allow真实Web绿、deny/默认回归7/7、QA full79/79。未知第三方independent残余风险记录。 |
| DSH-INT-13 | blocked→**blocked** | 真实iCode图片/文件回放过；真实DSH attachments readImage/readFileStream/offloaded合同日志仍缺。 |
| DSH-INT-14 | blocked→**blocked** | t20真实apply路由owner/CSP/503边界+latest真实打开通过；缺readResource/register缺失形状模拟。 |
| DSH-INT-15 | blocked→**blocked** | route/auth/非owner destroy边界绿；缺真实owner WS大帧/非法owner网络级。 |
| DSH-INT-16 | blocked→**pass** | t20真实handler边界面（owner/方法/media/坏包/24MiB），latest真实JSON/multipart浏览器与Desktop流程全过。 |
| DSH-INT-18 | pass→**pass** | owner/guest/index-inject测试+latest真实页面。 |
| DSH-INT-19 | blocked→**blocked** | 真实用户路径全过；7stub逐字段/每RPC穷尽未做。 |
| DSH-INT-20 | blocked→**pass** | t20真实fileScope/fileRpc/fileReferences/binaryResponse/watchFiles边界10项+QA真实files预览/循环等full通过。 |
| DSH-INT-21 | pass→**pass** | 真实PTY解析/使用在79项/Desktop全过。 |
| DSH-INT-22 | pass→**pass** | 真实PTY协议测试+Web/Desktop/TUI过。 |
| DSH-INT-23 | pass→**pass** | latest79/79真实worker全过、缺Python回退Desktop过。 |
| DSH-INT-24 | blocked→**blocked** | 真实夹具回环过，但真实DSH each-ask/guard/hook/超时/附件日志未补。 |
| DSH-INT-26 | pass→**pass** | QA独立Client形状故障全过；latest full。 |
| DSH-INT-27 | blocked→**blocked** | t20对configForms/sidebarRight/activity/menu/tabs部分形状故障绿+真实渲染全过；仍未逐slot缺失/改名穷尽。 |
| DSH-INT-34 | blocked→**blocked** | 真实用户路径/部分RPC边界绿；逐RPC白名单/7stub/真实网络穷尽仍缺。 |
| DSH-INT-37 | blocked→**pass** | t20真实client VM configForms畸形/sidebarRight缺失诊断+不半注册，最新真实Web主题/语言/字号/Desktop偏好全过。 |
| DSH-ECO-01 | blocked→**blocked** | 真实Desktop/Web独立原标签保护全过；仍缺逐字节数据哈希、杀worker恢复压力/所有边界。 |
| DSH-ECO-02 | blocked→**blocked** | 真实each-ask/guard/hook执行日志与Host未执行证明仍缺。 |

未列Wave1的8个P1（BASE-07、IC-CAP-18/24、IC-EXT-11、IC-ARCH-02、DSH-OPS-02/03/08）仍归Wave2，状态不由本报告升级。

## 6. Round 3 残余 findings（无最终产品失败可复现）

- **R3-F01 high（已关闭 on `0ff57d5`）**：真实默认工具泄漏4个 team_task_*（P1 IC-CAP-10/IC-EXT-05/DSH-INT-12/24）；修复后真实探针零泄漏+allow回归+full79/79。残余未知第三方independent状态风险，见§3。
- **R3-F02 high / P0**：`BASE-02/03/04/09`、`DSH-INT-07/25/32/33` 8行仍 blocked。主因：远端native job skipped无自托管成功日志、README/COVERAGE/ACCEPTANCE旧口径未修；旧/未来DSH/iCode真实整进程加载未做；真实隔离iframe单导出删除/37导出快照未归档；逐私有全局故障矩阵、fetch/anchor/storage故障注入未做；最终发布/追溯门禁未到。**P0 证据链仍未闭合**。
- **R3-F03 high / P1-02残余**：真实 default零泄漏已证实，但真实 DSH each-ask/guard/hook审批/拒绝/超时/执行次数、attachments真实图片/文件/offloaded/ToolFailure、87可见工具逐项host映射未完成；IC-CAP-10、IC-EXT-05、DSH-INT-11/13/24、DSH-ECO-02仍blocked。
- **R3-F04 high / P1-03及形状残余**：逐RPC/真实WS owner/大帧/7stub逐帧未穷尽；DSH-INT-14/15/19/34 blocked。DSH-INT-27/ECO-01/32/33等形状/数据保护证明仍缺；DSH-INT-37已由本轮边界+真实full关闭。
- **R3-F05 high / 版本门禁**：Node26.13.1 native full未执行（仅历史严格offline）；BASE-05、DSH-INT-06 blocked。无Node26产品失败证据，只是未验证不得通过。

结论仍为未通过/不声称兼容发布；本轮无需新增产品修复项处理已关闭F-01..F-06及R3-F01默认泄漏（最终已修），残余应由后续证据任务或t10/t11和发布/矩阵任务关闭，t9审查不得把blocked当verified。

## 7. 最终文件集复核与限制

- 最新 full 完整日志为 QA 本轮真实运行，退出0、13/13、warnings0/skip0；npm79/79、TUI10.4s、浏览器23/23 533.2s、Desktop85.6s。Node26 native未跑、远端native skipped、旧/未来真实安装未执行，不计通过。
- QA未改产品/合同/矩阵/路线/其他实现者文档；仅新增本报告与旧报告指针。t20新增evidence/probe由t20拥有，QA只复跑审阅。
- 含本报告最终 `offline` 再跑：新报告新增1打包成员，实际 **ZIP 217 / tgz 216**，两次构建 sha256 清单一致，退出0 `passed8 failed0 warnings1`；`wave1` 最终实跑仍退出0 `passed12 failed0 warnings1`（各独立check13/8/5/10全过）。产品/测试文件未再改，构建仍确定性。
- 未宣称已推送远端native，未宣称本报告提交已推送；产品0ff57d5已在origin，最新远端run证据见§8。

## 8. 最新远端 CI（只读）

- `git ls-remote origin refs/heads/main` / `git rev-parse origin/main` → `0ff57d5bc1c756f22258519d022bb8b7ead84728`。
- GitHub Actions API：run **52998693663**，head `0ff57d5`，workflow CI，event push，status completed，**conclusion success**，<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/52998693663>。
- jobs（API `.../runs/52998693663/jobs`）：`Offline (ubuntu-latest, Node26.13.1)` success；`Offline (windows-latest, Node24.22.3)` success；`Offline (ubuntu-latest, Node24.22.3)` success；`Offline (windows-latest, Node26.13.1)` success（2026-12-31T16:22:01–40Z）；`Native acceptance (manual, self-hosted Windows only)` **skipped** runner null。托管四job的离线闭环继续绿；native仍无成功证据。文档旧口径未变。

## 9. 复核命令

```powershell
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline    # 系统Node24.12诊断：exit0 8PASS+1WARN
node scripts/ci/verify.mjs --suite wave1      # exit0 passed12；QA26/26 + evidence10/10
# 受支持 Node24.22.3 + PLAYWRIGHT/CHROME环境：
node scripts/ci/verify.mjs --suite full --require-supported-node  # exit0 13/13
node tests/compat/probe-real-default-tools.mjs                    # REAL_DEFAULT_TOOLS_OK
$env:DSH_ICODE_TOOL_SURVEY='<temp json>'; node tests/web.js        # 真实survey+显式allow回归
curl -sS https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/52998693663/jobs?per_page=100
```
