# Wave 2 最终独立兼容性验证 Round 2（t43 / QA）

日期：2027-01-01 13:31–14:22（Asia/Shanghai）。绑定最终 `HEAD=origin/main=82bdb047c5d3a0420db07aa46113d51395832d91`；代码/测试内容 SHA=`e4d00f24ed7747f143041b7277cc6b92473c0a95`（t61）。`82bdb04` 仅 README/COVERAGE/ACCEPTANCE/ENTRY-AUDIT；父 `38ba9e7` t62 docs、`4479ba5` t59 docs（hosted run head）、`e4d00f24`、`dc649219` t60 docs、`9c2d211` t58 修复。开始工作树 clean；`git diff --name-only e4d00f24..HEAD` 仅 docs（NATIVE/CI/用户四文档）。本报告为 **Round 2 最终报告**；`docs/compat/VERIFICATION-FINAL.md` 保留为 t12 历史（b196/181ba3b）。QA 仅修改 `tests/compat/wave1-client-guards.test.js`、`tests/compat/wave1-evidence.test.js`（浏览器 VM 补标准 `location`，见 §4 QA-H1）并新增本报告；未改产品/后端/既有实现者断言/合同/矩阵/路线/README/其他 owner 报告，未推送。

## 0. 最终结论：FAIL

**验证未通过，不得进入最终发布/BASE-09。** 虽然 t62 托管 native 全绿、F-01/F-05 真实修复、i18n/新证据探针绝大多数通过，但在最终 HEAD 的两个官方受支持 Node 上，**QA 独立完整 `full` 均实际失败**：

- Node24.22.3：`passed 12, failed 1`，`entry-browser FAIL`，Browser **22/23**，`surfaces FAIL`（真实 Chrome/DSH/iCode）。
- Node26.13.1 冻结最终 HEAD 快照：完全相同 `passed 12, failed 1`，Browser **22/23**，`surfaces FAIL`。
- 安静环境单独复跑 `node tests/run-web.js surfaces`（Node24.22.3 真实环境）仍 exit1 31s；不是一次偶发抖动。三份日志见 §2。
- 失败点：真实 Web `tests/web-surfaces.js:61` 等待 `surface composer editable after locale rebuild` 12000ms 超时；失败时 iframe 退成“选择工作区 / Code Agent / 选择一个工作区开始”的 inert 占位，不能输入消息。该 surfaces 流程先前已成功完成主题切换、`/language` English、`/language` 中文、官方 locale snapshot active=en/zh 与文档重建、访过插件/工作流/设置/日志/指南面板；切回 zh 后重建文档的 native workspace 未恢复可编辑状态。产品/测试在本轮 t43 未改（HEAD 产品字节=t62 托管成功 e4d00f24）。
- 该失败直接影响合同 **P0 BASE-01**（受支持 Node 完整 full 必须 exit0）、**P0 DSH-OPS-04**（真实 Web 23 组/浏览器入口）、**P1 IC-CAP-26**（真实 Web23/23+Desktop），并在实际用户体验上否定 **P2 DSH-OPS-11 / IC-CMD-10** 的语言切换后 zh-Hans 可用性/不回归。托管成功不能抵消本地受支持双 Node 独立实测失败；任何 P0 失败即验证未通过。

### 0.1 Round2 状态汇总（154/154，矩阵 status 字段未改，仍为历史实现前计数）

| 范围 | pass | fail | blocked | 合计 |
| --- | ---: | ---: | ---: | ---: |
| P0 | **23** | **2**（BASE-01、DSH-OPS-04） | **1**（BASE-09） | 26 |
| P1 | **63** | **1**（IC-CAP-26） | **0** | 64 |
| P2 | **62** | **2**（IC-CMD-10、DSH-OPS-11） | **0** | 64 |
| 全矩阵 | **148** | **5** | **1** | **154** |

对照 t12（135 pass/7 fail/12 blocked）：F-01 空手册（2 P1）、F-03 DSH-OPS-02/08（2 P1）、F-05 安全诊断、F-06 存储隔离、F-04 文档计数（3 P2）及 F-07 的全部 7 个证据缺口经独立 t43 真机复跑**已关闭转 pass**；BASE-03/04 由 t62 托管真绿关闭；但新发现 R2-01 导致 5 项红。不能写成全 154 pass/完美兼容/可发布。

## 1. 真实缺陷 R2-01（blocker）

**ID R2-01；severity blocker；合同 BASE-01(P0)、DSH-OPS-04(P0)、IC-CAP-26(P1)、DSH-OPS-11(P2)、IC-CMD-10(P2)。**

复现（受支持 Node24.22.3 与官方 Node26.13.1 都复现；真实 bundled DSH Web 0.4.0-rc.2 + Chrome + 真实 iCode 0.43.0 + 隔离 fixture）：

```powershell
$env:PATH='<Node24.22.3或Node26.13.1目录>;'+$env:PATH
$env:PLAYWRIGHT_MODULE='C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core'
$env:CHROME_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/ci/verify.mjs --suite full --require-supported-node   # Node24与Node26均exit1, entry-browser FAIL22/23
node tests/run-web.js surfaces                                    # 安静单独复跑仍exit1 31s
```

实际日志位置/哈希：Node24 `%TEMP%/t43-full-node24.txt` SHA `2b90adfd06e087ef8337fc4bfe9d79cfc9f8338afd6ed29fc92f64bfc5482c4a`，第239行 `<<< surfaces FAIL 30s`、341 `22/23`、`entry-browser FAIL`，Summary `passed12 failed1` exit1；Node26 `%TEMP%/t43-full-node26.txt` SHA `40e0b9cbd681c33058823bb2cb67f8ae7f6542191aa68a1f8adcad5775025b16`，第301 `surfaces FAIL31s`、431 `22/23`、Summary同 exit1；单独 surfaces `%TEMP%/t43-surfaces-rerun.txt` SHA `9b81193c32914c571183851ab227a5f77d1856296005eb1ca53f3ca64d60a008`，exit1 31s。三份均报 `Timed out waiting for surface composer editable after locale rebuild` at `tests/web-surfaces.js:61`；失败时文本含“选择工作区/Code Agent/选择一个工作区开始”。

重要区分：t62 托管 run 的真实日志里 surfaces 是 PASS，且 t43 亲跑真实 `probe-real-i18n` 54s 全阶段 exit0、`probe-real-desktop-i18n`55s exit0；因此不是“英文未实现”，而是**特定真实路径（先切 English、再切回中文并重建 iframe/访问多面板后）native workspace 未恢复可编辑、中文 zh-Hans 回归**。本轮未改任何产品/测试实现者代码；t43 只读运行。修复责任交首个实现者 stack；修复后必须重新跑双 Node full、单 surfaces、真实 i18n 与新报告，不能仅以 hosted 绿关闭。severity blocker 因 P0 双 Node full 红且用户切换语言后主输入不可用。

## 2. 本轮实际命令、退出码、版本与日志

环境：Windows x64；系统 Node v24.12.0/npm11.6.2（仅必要 offline 诊断，显式 WARN）；官方 Node24 v24.22.3（npm11.19.1）、官方 Node26 v26.13.1（npm11.20.0）；真实 DSH CLI/Desktop 0.4.0-rc.2；iCode-TUI 0.43.0 / Python 3.14.9；`package.json dsh-icode@0.3.0 engines.node ^24.22.3||>=26.13.1 engines.dsh 0.4.0-rc.2 private true ws8.23.4`。

| 命令 | 版本/环境 | exit / 实际摘要 |
| --- | --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund` | 系统Node24.12（实际 `npm ci` 最终文件集在 Node26成功）；Node26 npm ci `added 1 package` 无EBADENGINE | exit0；仅既有EBADENGINE诊断；无新依赖 |
| `node scripts/ci/verify.mjs --suite offline --require-supported-node` | 官方Node24，最终 HEAD clean | **exit0 passed9 failed0 warnings0 skipped0**；static-js116、static-python43（解释器3.12.2静态AST）、package340 ZIP/339 tgz、两次sha一致、tests-core17/17、tests-ci9/9；证据 `/tmp/t43-offline-node24.txt` |
| 同上 / Node26冻结快照 | 官方Node26.13.1 | **exit0 passed9 failed0 warnings0 skip0**；py43、340ZIP/339tgz、tests-core17、tests-ci9；`/tmp/t43-offline-strict-node26.txt` |
| 强制 en 的 `tests-core`：`LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 node --test --test-concurrency=1 tests/client.test.js tests/tools.test.js tests/compat.test.js tests/review-fixes.test.js` | 官方Node24 | **exit0 17/17**，无skip；证明纯Node英文环境不误选locale/无回归；`/tmp/t43-core-forceen.txt` |
| `node --test tests/frontend-i18n.test.js` | 官方Node24 | **exit0 6/6**：1744键完整zh/en、en零CJK、locale映射/官方bind/纯Node保持中文/forced en/浏览器provisional/iframe bound优先 |
| `node scripts/ci/verify.mjs --suite wave1 --require-supported-node` | 官方Node24，修复QA VM测试后（§4 QA-H1） | **exit0 passed15 failed0 warnings0 skipped0**：offline9、client-guards13/13、platform8/8、真实icode-native5/5（约38s）、evidence10/10、transport-faults18/18、wave2-final-regression10/10（含F-01/F-05/ENV/CSS/storage lock等）。修复前首次运行exit1（client-guards10/13、evidence9/10，均因QA VM缺location，不是产品失败）；不隐瞒首次日志 `/tmp/t43-wave1-node24.txt` |
| 官方Node24 `node scripts/ci/verify.mjs --suite full --require-supported-node`（仓库最终HEAD） | Node24.22.3 | **exit1；passed12 failed1 warnings0 skipped0**；npm-test PASS313834ms **114/114** skipped0（Node duration313354.4973ms）；entry-tui PASS11627ms；entry-browser **FAIL22/23 surfaces**（579139ms），其余22组及Desktop PASS；entry-desktop PASS全场景（真实Desktop0.4.0-rc.2） |
| 官方Node26冻结最终HEAD `git archive` 快照，npm ci后 full | Node26.13.1 | **exit1；passed12 failed1**；npm-test PASS278386ms **114/114**（duration277932.0767ms）；TUI PASS10455ms；entry-browser **FAIL22/23 surfaces**；Desktop PASS75757ms全场景；日志 `%TEMP%/t43-full-node26.txt` |
| 安静单独 `node tests/run-web.js surfaces` | 官方Node24真实Chrome/DSH/iCode | **exit1 31s**，同§1超时；证明非并发负载偶发，两次full+单跑共3次复现 |
| 11旧真实探针（engine-gate/default-tools/host-evidence/native-data-protection/client-faults/boot-faults/transport/interactions/host-eachask/host-approval-timeout/desktop-faults） | 上一t12 b196证据；本轮t43未全部重跑；本轮重跑下列新增/修复探针 | t12 11项曾全exit0；其脚本 t42/t50/t54有修改，不能把旧输出冒充当前。t43按captain指定重跑新行为和关键修复探针（下表全exit0） |
| t43 亲自重跑关键真实探针（官方Node24.22.3，真实环境，隔离fixture） | 见下表 | **全部 exit0**；每份实际耗时/标记/输出日志 `/tmp/t43-probe-*.txt` |

### 2.1 t43 新/更新真实探针结果（全部在最终 HEAD 82bdb04 字节；环境仅用 fixture.env，不叠 ambient）

| 探针 | exit/秒 | 本轮实际输出摘要 |
| --- | ---: | --- |
| safe-mode | 0 /16 | `REAL_SAFE_MODE_OK`：bridgeEnabled=false、**mode=safe-mode**、problem保留安全模式因DSH_ICODE_SAFE_MODE=1强制关闭非config、summary可读；终端可读拒绝、工具items0/runtime0/模型无dsh_、DSH原Agent+iCode原生聊天+pageErrors0。F-05真实关闭。 |
| storage-isolation | 0 /15 | `REAL_STORAGE_ISOLATION_OK`：真实Chrome跨写 localStorage/sessionStorage/IndexedDB/cookies=`prefixed`，outer DSH原key/DB/cookie未改，intentionalActiveKey=dsh-icode.active；SW iframe=`registration-disabled`、outer原生保留。同源命名空间功能边界（非安全沙箱）。F-06关闭。 |
| config-ui | 0 /22 | `REAL_CONFIG_UI_OK`：真实 `cordis_inspect Config.listConfigs {id:include:dsh-icode}` status=`schema`/acceptsMissing/schemaKeys；合法allow/deny保存生效、UI显示来源“dsh-icode config.tools”、非法重复/空项拒绝并恢复原值/patch未改、enabled切换生效；截图4张已存在。DSH-INT-09关闭。 |
| eco-web / eco-desktop | 0/23、0/41 | `REAL_ECO_WEB_OK`/`REAL_ECO_DESKTOP_OK`：真实DSH skills/hook策略与iCode skills/hooks各自配置根双向不进入/不触发，真实DSH技能正文由DSH读取、iCode工具不混；共享`.agents`约定不作隔离边界。DSH-ECO-04关闭。 |
| desktop-i18n | 0 /55 | `REAL_DESKTOP_I18N_OK`：真实Desktop切en/中文/面板/刷新/重启保持，阶段全过、leaks0；与Web probe共同证英文实现真实，但Web surfaces重建可用性R2-01仍红。 |
| web i18n | 0 /54 | `REAL_GUI_I18N_OK`：phases launch/initialEn/commandPanels/switchZh/refreshZh/switchEn/refreshEn/restartEn/otherLocaleFallback；scans55 leaks0 pageErrors[] consoleErrors[]；日志SHA `c223a2dc…644d`。 |
| profile-upgrade | 0 /19 | `REAL_PROFILE_UPGRADE_OK`：真实bundledDSH CLI旧其他目录已link→产品`desktop.js install`升级当前checkout，manifest dependency/junction/lock/patch/native检查；真实remove清stale junction、重复remove幂等，隔离userData。DSH-OPS-02关闭。 |
| multiclient | 0 /61 | `REAL_MULTICLIENT_OK`：两真实OS Python worker PID不同 sameNativeId；第二进程interactive prompt被 inUse 拒绝（accepted:false/modelCalls0），第一release后第二接受modelCalls1重连；并行view写有效typed JSON、最后写者生效、覆盖丢失明示bothPersisted:false。 |
| gui-multiclient | 0 /50 | `REAL_GUI_MULTICLIENT_OK`：真实Desktop Electron+独立真实DSH Web/Chrome双GUI同会话inUse可读UI、终端隔离、切DSH、Sessions释放/连接Web恢复、只发一次；DSH-OPS-08关闭。 |
| gui-ops07-web | 0 /66 | `REAL_GUI_OPS07_WEB_OK`：两真实tab各自重启偏好恢复、刷新主/btw草稿逐字恢复不发送、各发1次、杀真实worker PID可读错误与重连恢复、迁移记录；DSH-OPS-07关闭。 |
| gui-ops07-desktop | 0 /68 | `REAL_GUI_OPS07_DESKTOP_OK`：真实Desktop偏好保持/重启恢复、刷新主/btw草稿恢复、各发1次、worker崩溃可读/恢复；DSH-OPS-07关闭。 |
| gui-os-actions | 0 /40 | `REAL_GUI_OS_ACTIONS_RESULT`：真实Desktop `session/openFolder` 实开/关闭OS窗口；`session/openTerminal`真实启动原生iCode TUI进程/可见Windows Terminal窗口；真实原生TUI offer→requestRelease(released:true)→connect→here交接；IC-ARCH-07关闭。 |
| web-visual | 0 /23 | `REAL_WEB_VISUAL_OK`：12状态 light/dark×14/16×320/390/1380截图/DOM；active tab对比度6.47/9.46、body18.9/17.45≥4.5；Aside字号14→16跟随；可见区无水平溢出/隐藏移动抽屉记录。 |
| desktop-visual | 0 /49 | `REAL_DESKTOP_VISUAL_OK`：真实Desktop12状态、INT35几何/titlebar/notice/expanded-collapsed-fullscreen/截图；DSH-INT-35/36/OPS-10关闭；非像素diff/非axe边界如实保留。 |

说明：探针运行后重新生成的 `docs/compat/screens/*.png|json` 只是重拍元数据，QA已 `git restore` 回原提交，不纳入报告提交。用户真实 `.dsh` profile 四文件在 t43 开始前已存在历史变更（mtime 09:04/09:12，早于t43 13:31；t12基线→当前diff1，属此前事故/清理历史，不是t43写入）；t43探针全部仅fixture.env，未触碰真实profile；提交前确认未由本轮修改。

## 3. 托管 CI t62 独立核对（API/留存日志）

- `git ls-remote origin refs/heads/main` = `82bdb047…`；最新push run `53094985884` head82b completed/success：四Offline success，native id164414830237 **skipped**（push不跑native）。它是t51 docs-only，无托管native。
- 手派 **run `53091293554`**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>）独立API：event workflow_dispatch、head_sha=`4479ba52bc32786738806bd77d5170d4c35729c9`、created2027-01-01T04:56:20Z、updated05:19:13Z、status completed、conclusion **success**。head4479ba5是t59失败证据docs-only，其父e4d00f24为最终产品/测试字节；`git diff e4d00f24..4479ba5`仅NATIVE-CI-EVIDENCE/CI docs；HEAD82仅其后t62证据与t51用户文档docs-only，因此t62成功绑定最终产品字节（不改变本轮本地实测红）。
- 5 jobs全completed/success：Native `164403207831` runner GitHub Actions `1000001057` 04:56:23→05:19:12Z；steps #1-5全success、Prepare real native prerequisites success、Full verification success、post全success。Offline ubuntu24 `164403208081` runner1000001058 success；ubuntu26 `164403208199` runner1000001060 success；win24 `164403208264` runner1000001061 success；win26 `164403208156` runner1000001059 success。
- release-ops留存 `/tmp/t62-evidence`：native-job log1020行/100223B及4份offline日志；t43解析native verify全13 `[PASS]`、Summary passed13 failed0 warnings0 skipped0 Result PASS；npm `tests114 pass114 fail0 skipped0` duration285924.8888ms、PASS；TUI PASS；`Browser suites passed 23/23`；Desktop全场景含PTY PASS；offline四份逐份passed9 failed0 warnings0 skip0、python43/116JS/340ZIP/339tgz/tests-core17/ci9。API原始log下载权限403边界沿用披露，本轮用release-ops留存件+API独立结论，未假冒下载。
- 结论：BASE-03/04 的 t62 托管证据充分并转pass；但 hosted 环境未复现本地受支持双Node surfaces失败，不能作为本地全绿的替代；R2-01阻断最终判定。

## 4. 历史 F-01..F-07 最终关闭与 QA-H1

- **F-01（t12 high P1 IC-CAP-02/CMD28）CLOSED**：真实 `commands.manuals()` workflow/help now nonblank localized fallback；独立回归真实28行全非空白+第29th中英模拟通过，npm114含activity真实`body.trim().length>0`；t43 wave1 exit0。
- **F-02（t12 P0 hosted）CLOSED**：t62真绿见§3。
- **F-03（DSH-OPS-02/08）CLOSED**：profile-upgrade/两OS multiclient/gui-multiclient真实exit0；view锁和真实Host inUse/终端隔离/恢复证据齐；last-writer-wins覆盖丢失明确边界。
- **F-04（i18n/文档）部分**：DSH-OPS-11/IC-CMD-10英文实现与en/zh真实probe全过（UI字典1744键/en零CJK/后端Localizer/官方locale绑定/独立ThemeLocale/detail英文全通过），**但真实语言重建后composer inert使最终可用性仍红，见R2-01**；IC-ENV-01文档计数已t51同步最终实测并保留历史，pass。
- **F-05（安全模式诊断）CLOSED**：safe-mode探针现exit0且bridge mode/problem/summary正确；npm tools9/9含catalog后status；Non-safety functional safe mode通过。
- **F-06（存储隔离）CLOSED**：storage-isolation真机exit0，localStorage/session/IDB/cookie/SW边界与outer保护；非安全沙箱/共享.agents路径透明。
- **F-07（7证据缺口）CLOSED**：config-ui、web/desktop visual（12状态截图矩阵/几何）、eco-web/desktop、gui-os-actions、gui-ops07-web/desktop真实探针全exit0。保留真实外部服务边界（已登录账号/第三方远程MCP/真实付费RSI）、300s未等满受控D1/D2、D3冻结父桥/预加载VM边界、视觉非像素diff/axe、DSH用户hooks产品无文件UI以Host策略hook替代等透明残余；这些不再作为blocked。
- **QA-H1（t43发现的QA自有VM测试缺口，已修并复测）**：最终client.js在官方locale绑定时读标准浏览器`location`；QA旧 `wave1-client-guards.test.js` 与 `wave1-evidence.test.js` 的 `vm.runInNewContext` 只给window/navigator未给location，故测试VM抛`location is not defined`生成额外`locale`诊断，造成client-guards fail3/evidence fail1（实际浏览器有location、真实i18n probe exit0）。t43只为两个QA VM上下文补 `location:{protocol:'http:',hostname:'127.0.0.1',href:'http://127.0.0.1/'}`，不改任何期望值/放宽断言/改产品；复跑guards13/13、evidence10/10、wave1 exit0 15/15。此为测试环境缺口，不是产品回归；不能拿修复后绿掩盖R2-01真实浏览器红。
- **TEST-ISOLATION-INCIDENT**：t49首版调试探针误叠ambient env碰真实DSH profile（一次HTTP402无成功用量；captain备份清理事故session/cache/workspace条目），最终t49及后续t43探针只用fx.env/fixture；t43重跑所有新探针均为隔离fixture，未读取/输出凭据；t56披露与用户文档链接存在。该事故不作为验证证据，t43未声称历史t49全程未碰真实数据。

## 5. 逐合同 ID 最终状态（154/154；含测试/命令/结果/证据位置）

> 状态：pass（含合同明确受控/边界）、fail（已证真实失败/未达验收）、blocked（仅最终门禁/证据未达）。每行证据见列；全部npm114/full/probe均§2，历史未变证据延续t12文件 `VERIFICATION-FINAL.md` 并通过当前 npm114/真实探针保持。矩阵文件未改status；本表为QA最终判定。

| ID | 优先级 | 最终 | 证据（测试/命令/结果/位置） |
| --- | --- | --- | --- |
| BASE-01 | P0 | **fail** | R2-01：官方Node24.22.3与Node26.13.1 full均exit1（12pass/1fail）：entry-browser 22/23，surfaces真实超时；产品基线门禁不再exit0无skip（§2）。 |
| BASE-02 | P0 | **pass** | package engines.dsh精确0.4.0-rc.2；真实DSH loader engine-gate future99/old0.3拒绝、current接受；§3.6 |
| BASE-03 | P0 | **pass** | t62独立API run53091293554 head4479ba5(代码e4d00f24=最终产品字节；HEAD82b仅docs)completed/success；本地双Node full虽surfaces红但hosted真实native成功，P0门禁证据已取得；功能回归单列R2-01。 |
| BASE-04 | P0 | **pass** | t62 API五job全success；四离线job日志逐份passed9 failed0 warnings0 skip0（340ZIP/339tgz/tests-core17/ci9）；native13pass full日志；文档/CI已更新；原始log403边界保留。 |
| BASE-05 | P1 | **pass** | 双Node官方full/离线全绿；Node26 npm ci无EBADENGINE；独立Entry实测Node24.12产品入口拒绝；§3.2–3.4 |
| BASE-06 | P1 | **pass** | engine-gate旧/未来DSH拒绝且不安装零污染；boot/desktop真实故障降级与健康基线；能力边界非旧未来全能力承诺 |
| BASE-07 | P1 | **pass** | 仅win32声明支持；独立测试darwin受控拒绝、DSH_PROFILE异profile在写前拒绝无DSH_HOME；不声明macOS/Linux原生 |
| BASE-08 | P2 | **pass** | N/A边界：isOwner/owner-only注入，DSH TUI不加载插件，原生iCode TUI只记IC-NATIVE-TUI-01；合同范围排除 |
| BASE-09 | P0 | **blocked** | 最终发布门禁：t43独立验证FAIL（R2-01本地双Node full surfaces红），t13独立审查/t14追溯/t15发布未完成；不得发布/称完美兼容。 |
| IC-CAP-01 | P0 | **pass** | npm104含client/launcher；真实Web23/23与Desktop全场景双后端/隔离/失败回退；§3.3–3.4 |
| IC-CAP-02 | P1 | **pass** | F-01闭环：t42修复真实commands.manuals()空正文；独立wave2-final-regression真实28行非空白+29th中英通过；npm114/114含activity非空白强断言；wave1 real transport等全过。 |
| IC-CAP-03 | P1 | **pass** | npm104真实activity/refinements会话生命周期+Web commands/queue/Desktop restart/history全过；§3.3–3.4 |
| IC-CAP-04 | P0 | **pass** | npm104 native真实atSeq fork与原会话/工作树/失败清理断言；真实Web/Desktop fork入口通过 |
| IC-CAP-05 | P0 | **pass** | npm104 native真实diff/rollback计划、恢复字节/副本/过期拒绝/revert:false；Web review/Desktop全过 |
| IC-CAP-06 | P2 | **pass** | npm104 activity/refinements侧问并行/追问/撤回/历史/重放；真实Web queue/标准23组通过 |
| IC-CAP-07 | P2 | **pass** | npm104 activity/search/native上下文投影/usage/fold；真实Web usage/fold响应式套件通过 |
| IC-CAP-08 | P1 | **pass** | npm104 activity/refinements轨迹/导出；真实Web reports/Desktop原生文件选择与iCode ZIP导出通过 |
| IC-CAP-09 | P1 | **pass** | npm104 configuration真实模型/Agent发现、增删、陈旧拒绝、无凭据回环；真实Web/Desktop模型切换通过 |
| IC-CAP-10 | P1 | **pass** | 真实host-evidence允许一次仅执行一次/拒绝0/guard/hook/body错误/附件；default-tools零泄漏；true npm104 ownership/workflow |
| IC-CAP-11 | P0 | **pass** | npm104 native/ownership/review真实manual-auto-bypass、沙箱拒绝/告警；真实Web review/Desktop审批并发通过 |
| IC-CAP-12 | P1 | **pass** | npm104 native工作区/附加目录/MRU/切换；真实Desktop workspace preview/add；真实interactions工作区编辑/添加流程 |
| IC-CAP-13 | P1 | **pass** | npm104 native/activity/config附件与引用；真实host-evidence非offload/offload图片及文件；真实Web media套件通过 |
| IC-CAP-14 | P0 | **pass** | npm104 workflow9项真实运行/审批/重试/取消/历史/回滚/嵌套DSH工具；真实Web review/Desktop workflow通过 |
| IC-CAP-15 | P1 | **pass** | npm104真实PTY terminal及ownership/handoff；真实Web handoff、Desktop-bundled PTY通过 |
| IC-CAP-16 | P1 | **pass** | npm104 activity/ownership/workflow真实子Agent调用树、暂停/重试/中止、阻塞hook、后台shell/kill；Web activity/queue过 |
| IC-CAP-17 | P2 | **pass** | npm104 activity/refinements 28物种原生帧一致；真实Desktop buddy animation/XP/response；Web通过 |
| IC-CAP-18 | P1 | **pass** | Wave2：独立真实DraftEditors停2s+保持Vim/insert/parked恢复/组合输入；npm104真0.43编辑器及真实Web editor通过 |
| IC-CAP-19 | P2 | **pass** | npm104 support任务文件编码/超限/二进制；真实Web media/standard UTF-16导入通过 |
| IC-CAP-20 | P1 | **pass** | npm104 configuration精确85字段/校验/热更新；真实Web/Desktop设置主题字号窄屏与settings通过 |
| IC-CAP-21 | P2 | **pass（受控边界）** | npm104真实stdio MCP/插件/技能/hooks校验；真实Web admin/support；付费真实RSI/第三方远程MCP按合同明确不声明，入口可读拒绝/job |
| IC-CAP-22 | P2 | **pass** | npm104 support/configuration通知条件、日志过滤、凭据不回传；真实Web support通知/日志/诊断；Desktop全过 |
| IC-CAP-23 | P2 | **pass** | Wave2独立真实UTF-8尾/保留名/组合输入+真实Web layout 320×568/390×844/中文aria；npm104 support/refinements通过 |
| IC-CAP-24 | P1 | **pass** | Wave2：npm104真实长任务超时/取消子进程无晚写、worker SIGKILL重连、view恢复/continuation；独立OS进程view锁；§3.6 |
| IC-CAP-25 | P1 | **pass** | npm104 support/refinements/activity/ownership真实迁移/所有权/跨聊天引用；真实Desktop历史重启/Web handoff通过 |
| IC-CAP-26 | P1 | **fail** | R2-01 P1：官方Node24.22.3与Node26.13.1真实full均Web22/23、surfaces FAIL；真实Desktop全场景PASS/TUI PASS不足；重复单独surfaces仍exit1（§2）。 |
| IC-DETAIL-01 | P1 | **pass** | npm104 native/activity/configuration输入/附件/引用/评分；真实Web支持/媒体与Desktop文件预览/选择通过 |
| IC-DETAIL-02 | P1 | **pass** | 真实TUI功能键、Web editor/commands/Desktop Ctrl+O/N/fullscreen；transport-faults18含快捷键失败降级 |
| IC-NATIVE-TUI-01 | P1 | **pass** | 双Node full entry-tui真实iCode TUI exit0含TUI reference complete（Node24 11414ms，Node26见§3.4） |
| IC-ENV-01 | P2 | **pass** | F-04文档闭环：t51最终用户文档已写最终代码e4d/t62 hosted全绿/事故披露；README/ACCEPTANCE/COVERAGE/ENTRY-AUDIT计数与实测一致（npm114/114、340ZIP/339tgz、static-js116/python43）；旧82/85段明确历史；t43最终报告另述本地surfaces红。 |
| IC-CMD-01 | P1 | **pass** | npm104 activity真实/new新id+真实Web commands新建套件+Desktop通过 |
| IC-CMD-02 | P1 | **pass** | npm104 activity /clear及真实Web commands/Desktop清除流程；无残留PTY/缓存回归 |
| IC-CMD-03 | P1 | **pass** | npm104 activity /exit面板+真实Web commands/Desktop双后端切回DSH且历史保留 |
| IC-CMD-04 | P1 | **pass** | npm104 activity /resume精确/前缀恢复与native历史；真实Web命令/Desktop恢复通过 |
| IC-CMD-05 | P0 | **pass** | npm104 native真实/fork atSeq+真实Web commands/Desktop fork目的地通过 |
| IC-CMD-06 | P2 | **pass** | npm104 activity真实/btw独立并行保存；真实Web queue/commands侧问套件通过 |
| IC-CMD-07 | P2 | **pass** | npm104 activity/refinements rename与空标题恢复自动；真实Web commands/Desktop标题通过 |
| IC-CMD-08 | P1 | **pass** | npm104 refinements/activity会话列表恢复与元数据；真实Web commands/queue归档删除搜索及Desktop历史通过 |
| IC-CMD-09 | P2 | **pass** | npm104 support真实/theme生命周期；真实Web/Desktop主题外观切换回归通过 |
| IC-CMD-10 | P2 | **fail** | R2-01：真实i18n probe各阶段/刷新/重启全过，但真实Web surfaces在语言切换/面板重建后composer持续inert（选择工作区占位），zh-Hans回归用户不可继续输入；官方双Nodefull全红。 |
| IC-CMD-11 | P1 | **pass** | npm104 native/真实interactions工作区Edit/Folder/rename；真实Web/Desktop工作区布局通过 |
| IC-CMD-12 | P1 | **pass** | npm104 native/chdir真实移动并保留历史；真实interactions目录迁移/工作区套件通过 |
| IC-CMD-13 | P2 | **pass** | npm104 activity /copy all真实；真实Web commands复制/回退套件通过 |
| IC-CMD-14 | P1 | **pass** | npm104 activity/search /fold及历史；真实Web surfaces/commands折叠DOM通过 |
| IC-CMD-15 | P0 | **pass** | npm104 native真实/diff多轮文件、unified patch、quote、period严格整数/越界拒绝；真实Web review通过 |
| IC-CMD-16 | P0 | **pass** | npm104 native真实/rollback预览/执行/拒绝/恢复；真实Web review/Desktop恢复通过 |
| IC-CMD-17 | P0 | **pass** | npm104 native/ownership真实/approval四向与非法拒绝；真实Web review/Desktop权限面板通过 |
| IC-CMD-18 | P1 | **pass** | npm104 activity/config /models直接选择/面板/发现测试陈旧拒绝；真实Web/Desktop模型选择通过 |
| IC-CMD-19 | P2 | **pass** | npm104 activity/refinements伙伴操作；真实TUI 28物种及真实Desktop buddy通过 |
| IC-CMD-20 | P1 | **pass** | npm104 config/activity /agents克隆/自定义工具/切换/reload；真实Web/Desktop模型Agent切换通过 |
| IC-CMD-21 | P1 | **pass** | npm104 activity /reload真实投影刷新/历史保留；真实Web review/admin/Desktop reload pending通过 |
| IC-CMD-22 | P2 | **pass** | npm104 activity /runtime非敏感字段/无凭据；真实Web admin/runtime与Desktop runtime套件通过 |
| IC-CMD-23 | P2 | **pass** | npm104 activity usage汇总/日期边界；真实Web reports/usage周合计趋势通过 |
| IC-CMD-24 | P1 | **pass** | npm104 configuration/support真实85设置项校验热更新/审批即时项；真实Web layout/settings与Desktop设置通过 |
| IC-CMD-25 | P1 | **pass** | npm104 configuration真实本地插件安装/权限计划/激活/卸载；真实Web admin/Desktop approved plugin tool通过 |
| IC-CMD-26 | P0 | **pass** | npm104 workflow真实/ workflow面板与全生命周期；真实Web review/Desktop workflow执行通过 |
| IC-CMD-27 | P2 | **pass** | npm104 activity /help面板+真实Web support/guide本机指南与语言/可访问性通过；与/man空body分开 |
| IC-CMD-28 | P1 | **pass** | F-01闭环：真实/man 28条workflow/help已给本地化定位/用法/metadata正文；独立回归及full activity/npm114通过。 |
| IC-ALIAS-01 | P2 | **pass** | npm104 activity别名注册/解析；真实commands/list/执行Web套件覆盖5别名 |
| IC-EXT-01 | P2 | **pass** | npm104 activity真实/retry失败请求；真实Web queue Continue/Desktop重启继续通过 |
| IC-EXT-02 | P2 | **pass** | npm104 activity真实/inject运行中任务；真实Web queue/interactions运行控制通过 |
| IC-EXT-03 | P2 | **pass** | npm104 activity真实/steer运行中任务；真实Web queue/Desktop streams通过 |
| IC-EXT-04 | P2 | **pass** | npm104 activity/workflow /tasks后台/子Agent/待办树；真实Web activity/queue运行状态通过 |
| IC-EXT-05 | P1 | **pass** | 真实default-tools零泄漏default-closed；host-evidence真实显式allow批准一次/拒绝0；真实interactions /tools与npm104 tools过 |
| IC-EXT-06 | P0 | **pass** | npm104 native/ownership真实/permission五预设与状态同步；真实Web review/Desktop审批通过 |
| IC-EXT-07 | P2 | **pass** | npm104 activity真实/trajectory分析；真实Web reports/Desktop native轨迹入口通过 |
| IC-EXT-08 | P2 | **pass** | npm104 activity真实/export会话；真实Web reports/Desktop iCode ZIP导出通过 |
| IC-EXT-09 | P2 | **pass** | npm104 support真实/logs日志；真实Web support日志弹窗/隐私过滤通过 |
| IC-EXT-10 | P2 | **pass** | npm104 activity真实/history开关；真实Web命令/历史重放通过 |
| IC-EXT-11 | P1 | **pass** | Wave2独立真实DraftEditors与npm104浏览器editor真实Vim/Emacs停2.6s仍工作；§3.5 |
| IC-EXT-12 | P2 | **pass** | npm104 activity/refinements离线Mermaid真实解析/错误拒绝；真实Web review /diagram放大编辑重绘通过 |
| IC-EXT-13 | P2 | **pass** | npm104 support真实/guide本机指南与en/zh；真实Web support指南通过 |
| IC-EXT-14 | P2 | **pass** | npm104 support /diagnostics集成信息/日志；真实Web support诊断/日志与boot/safe诊断通过 |
| IC-EXT-15 | P2 | **pass** | npm104 support真实/migrate预览/复制/不覆盖/陈旧拒绝；真实Web support通过 |
| IC-EXT-16 | P2 | **pass** | npm104 configuration真实/skills资源校验/激活；真实Web admin/Desktop skills通过 |
| IC-EXT-17 | P2 | **pass** | npm104 configuration真实/shortcuts校验/托管；真实Web admin/support通过 |
| IC-EXT-18 | P2 | **pass** | npm104 configuration真实/hooks加载/校验/真实阻塞hook；真实Web admin/Desktop通过 |
| IC-EXT-19 | P2 | **pass** | npm104 configuration真实stdio MCP发现调用/reload；真实Web admin/connectors显式边界与Desktop通过 |
| IC-EXT-20 | P2 | **pass** | npm104 config/管理真实/sandbox状态/能力告警；真实Web admin/Desktop通过 |
| IC-EXT-21 | P2 | **pass** | npm104 ownership/review可复用授权范围/陈旧拒绝；真实Web review/Desktop授权通过 |
| IC-EXT-22 | P2 | **pass（合同边界）** | npm104 configuration RSI隔离/模拟生命周期；真实Web/Desktop admin RSI面板；Wave2真实长任务job/poll/cancel；付费真实RSI按合同不声明 |
| IC-ARCH-01 | P1 | **pass** | npm104 refinements真实0.43私有API探针307、未来0.44/漂移子进程零写入可读拒绝；真实engine/current iCode运行通过 |
| IC-ARCH-02 | P1 | **pass** | Wave2 npm104真0.43两路径校验/非法题保留pending/跨会话拒绝/重复拒绝/合法自定义；独立审阅测试实跑非桩；§3.3 |
| IC-ARCH-03 | P2 | **pass** | Wave2独立真实/man28且模拟29不崩；npm104真workflow非法模型/timeout bool/NaN/inf/负超界拒绝、空rename恢复自动；§3.5 |
| IC-ARCH-04 | P1 | **pass** | npm104 native真实fork×workspace并发回归（Round5独立20循环无pending）当前字节full通过；锁顺序无新反向 |
| IC-ARCH-05 | P2 | **pass** | Wave2独立真实NTFS junction与目标identity相等、不同目标不等；npm104 refinements/native别名去重/refresh通过；§3.5 |
| IC-ARCH-06 | P2 | **pass** | 产品书面决策保留已确认auto/bypass已记录ROUND/WAVE报告且真runtime回归通过；合同/README说明同步归t15，不影响功能判定。 |
| IC-ARCH-07 | P2 | **pass** | F-07闭环：t43真实probe-real-gui-os-actions exit0 40s（真实Desktop openFolder/openTerminal实际OS窗口/TUI交接 offer→release→connect）；Web PTY/中文/清理与策略通过full。 |
| DSH-INT-01 | P2 | **pass** | 静态manifest/test-core通过；profile link加载真实Desktop全场景与源b196一致；npm104 launcher核manifest |
| DSH-INT-02 | P2 | **pass** | R2增强：locale/en.json meta.title/description英文、detail=docs/DETAIL.en.md真实英文无CJK；zh中文详情保留；独立ThemeLocale用例+真实i18n/desktop-i18n/Plugin Manager页面通过；完整英文UI另有R2-01 surfaces可用性缺陷。 |
| DSH-INT-03 | P2 | **pass** | cordis.patch bundle仅include dsh-icode；真实Desktop/Web加载outer slot active、npm104全场景；static-manifest |
| DSH-INT-04 | P2 | **pass** | static-manifest dsh.client platform web/immediately/inject；真实Web/Desktop模块图正常；npm104 full |
| DSH-INT-05 | P1 | **pass** | transport-faults18含真实HTTP upgrade+WS malformed loader降级；真实Web/Desktop iframe渲染；npm104 full |
| DSH-INT-06 | P1 | **pass** | 官方Node24.22.3/26.13.1 npm ci/full通过无EBADENGINE，ws8.23.4锁；独立Entry Node24.12拒绝 |
| DSH-INT-07 | P0 | **pass** | package engines.dsh精确pin+scripts testedVersion一致；真实loader旧/未来拒绝当前link；engine-gate本轮重跑exit0 |
| DSH-INT-08 | P2 | **pass** | 独立真实package.py复制required241成员，删schema/locale/contract均可读拒绝；offline归档261成员与260tgz安全核对；§3.5 |
| DSH-INT-09 | P2 | **pass** | F-07闭环：t43真实probe-real-config-ui exit0：[include:dsh-icode] status=schema/acceptsMissing/schemaKeys，有效保存allow/deny、非法重复/空项拒绝恢复、enabled开关真实UI、/tools来源显示；full真实配置接受。 |
| DSH-INT-10 | P1 | **pass** | transport-faults18缺tools/attachments/host服务仍激活/诊断；真实host-probes健康五服务及Desktop/Web回归；npm104 |
| DSH-INT-11 | P1 | **pass** | 真实host-evidence本轮exit0：批准一次、ToolFailure正文、pre/guard deny零body、附件；npm104 tools真实metadata/registry冲突 |
| DSH-INT-12 | P1 | **pass** | 真实default-tools本轮default-closed/allow:null/items/runtime/model全零；host-evidence显式allow与拒绝；npm104 tools |
| DSH-INT-13 | P1 | **pass** | 真实host-evidence本轮readImage/fileHostPath/non-offload与offloaded-image summary审计、receipts；npm104 host真实回传 |
| DSH-INT-14 | P1 | **pass** | 真实Web/Desktop路由、owner拒绝/CSP；transport-faults18缺/抛route不中止并诊断；npm104 full |
| DSH-INT-15 | P1 | **pass** | 真实remote.mux本轮owner WS sent12 received15、协议/401/24MiB边界通过；transport-faults18缺registerUpgrade诊断；full |
| DSH-INT-16 | P1 | **pass** | 真实transport协议边界与大帧本轮exit0；npm104 full真实JSON/multipart附件字节往返；owner/415/400 |
| DSH-INT-17 | P2 | **pass** | 真实Web/Desktop原生iCode ZIP导出与文件选择（npm104 Desktop套件）、boot导出路由；合法ZIP内容/非法sessionId边界由wave1 evidence/协议套件覆盖 |
| DSH-INT-18 | P1 | **pass** | 真实Web/Desktop owner页面注入CSS/JS及iframe启动；非owner不注入fault单元；npm104 full；安全模式真实注入标志由新probe确认 |
| DSH-INT-19 | P1 | **pass（t30/显式降级）** | 真实transport本轮exit0：2 item stubs字段diff=[]，5条不支持流显式error gateway/invocation-unavailable+指引，baseline slotDiagnostics0/crashes0；full |
| DSH-INT-20 | P1 | **pass** | Wave1真实workspaceFiles读取/搜索/stat/边界；真实interactions工作区/终端/目录本轮535 attempts覆盖；npm104 full |
| DSH-INT-21 | P1 | **pass** | npm104 terminal真实PTY解析node-pty/xterm双Node；真实Web/Desktop PTY中文/缩放/退出；transport-faults缺模块降级 |
| DSH-INT-22 | P1 | **pass** | npm104 terminal真实environment/shells/create/close/watch/attach/handBack unavailable、清理；真实Web handoff/Desktop PTY通过 |
| DSH-INT-23 | P1 | **pass** | 双Node full与托管iCode worker真实启动；独立Entry/Dsh workdir拒绝不存在不静默建；真实native-data kill/respawn；Python错误回退Desktop过 |
| DSH-INT-24 | P1 | **pass under D1/D2** | 真实host-eachask/timeout本轮exit0：iCode批准一次/拒绝0、DSH Agent allowed-once/reject/受控250ms取消、iCode cancel/1s超时worker继续；300s未等满如实保留 |
| DSH-INT-25 | P0 | **pass** | 真实client-faults本轮371导出SHA、37单删全部回DSH、pageErrors0；npm104 full真实按钮forwardRef图标；fallback诊断VM |
| DSH-INT-26 | P1 | **pass** | transport-faults18缺可选Client服务逐项诊断/其余可用；真实boot故障7场景；npm104 full真实Web/Desktop |
| DSH-INT-27 | P1 | **pass** | transport-faults18逐slot缺失/改名可见诊断保留其他族、迟到注册撤回；真实transport本轮baseline slotDiagnostics0/crashes0；full Web/Desktop |
| DSH-INT-28 | P0 | **pass** | Wave1/VM entries缺失/冻结降级；真实full iframe会话头/详情与Desktop交互；npm104 full |
| DSH-INT-29 | P0 | **pass** | Wave1恢复引用/冻结降级；真实desktop-faults本轮outer故障与DSH原Agent可用；npm104 full真实fork/切换/恢复 |
| DSH-INT-30 | P0 | **pass** | Wave1真实searchStream/投影降级；npm104 native真实fork/rollback/历史重置；真实Web search/queue/navigation全过 |
| DSH-INT-31 | P0 | **pass** | 真实Desktop shortcuts故障降级及输出桥/受控父桥证据；npm104 full F键/Ctrl+O/N/fullscreen；transport-faults18 guard |
| DSH-INT-32 | P0 | **pass under D3** | 真实desktop-faults本轮exit0：基线descriptor冻结、parent transport removed/nonloopback/no-ownsHost回DSH且DSH Agent可用、输出注入protected/cannot-repair、totalPageErrors0；缺形VM边界透明 |
| DSH-INT-33 | P0 | **pass** | 真实boot-faults本轮7场景fetch/storage/anchor exit0，健康baseline；真实client-faults导出回退；npm104 full正常导出/存储 |
| DSH-INT-34 | P1 | **pass** | 真实interactions本轮15/15、attempts535、native131/denied26/worker378、workerError/nativeError/unknown/wsWorkerError/wsOtherError/violations全0；allowlist transport/faults18 |
| DSH-INT-35 | P2 | **pass** | F-07闭环：t43真实probe-real-desktop-visual exit0 49s（12状态light/dark×14/16×320/390/1380截图/DOM，INT35几何/caption/notification/fullscreen真实Desktop）；独立token fallback扫描通过。 |
| DSH-INT-36 | P2 | **pass** | F-07闭环：真实Web/Desktop视觉12状态矩阵、字号跟随、静态私有token全部fallback与deadselector移除；独立测试CSS校验通过。 |
| DSH-INT-37 | P1 | **pass** | Wave1真实宿主theme/locale/configForms/command/api-session桥与失败降级；真实Web layout/support主题语言持久化与Desktop完整外观回归通过 |
| DSH-INT-38 | P2 | **pass** | 真实client-faults primitives单删降级；真实Web layout/editor/review/icons/tabs、Desktop全场景及独立a11y/窄屏通过；npm104 full |
| DSH-INT-39 | P2 | **pass** | F-06闭环：t43真实probe-real-storage-isolation exit0 15s：真实Chrome跨写localStorage/sessionStorage/IndexedDB/cookies均prefixed且outer DSH原键/DB/cookie未改，ServiceWorker iframe注册显式拒绝，outer原生不变；为同源功能隔离非安全沙箱。 |
| DSH-ECO-01 | P1 | **pass** | 真实native-data本轮DSH10文件/iCode11文件跨写0、DSH只改自身会话、kill/respawn继续；Desktop原标签与并发审批通过；full |
| DSH-ECO-02 | P1 | **pass under D1/D2** | 真实host-eachask本轮agentless each-ask→APPROVAL_UNAVAILABLE、body0/receipt0、允许一次仅一次、DSH Agent allowed-once/reject/受控超时；300s/生产UI非内建透明标注 |
| DSH-ECO-03 | P2 | **pass（合同边界）** | 真实interactions connectors/watchServers本轮显式disabled且无iCode connector fetch；npm104真实stdio MCP独立；账号/远程MCP登录态外部边界不声明 |
| DSH-ECO-04 | P2 | **pass** | F-07闭环：t43真实probe-real-eco-web exit0 23s及eco-desktop exit0 41s：真实DSH技能/hooks与iCode原生技能/hooks双向隔离，DSH工具策略hooks观察、iCode工具不串；边界为各自配置根，不混用共享.agents约定。 |
| DSH-ECO-05 | P2 | **pass（显式降级）** | 真实transport/interactions显示account/connectorAccounts/deviceHub显式gateway/invocation-unavailable提示、无假登录；iCode模型仅ic-test；DSH原标签模型/账号不受影响；外部真实已登录态不声明 |
| DSH-ECO-06 | P2 | **pass（独立边界）** | 真实interactions automations/schedule等DSH-only显式disabled、worker无错；npm104 workflow/RSI走真实iCode Python；源码无DSH已删workflow/Ralph依赖；独立边界 |
| DSH-OPS-01 | P0 | **pass** | 真实full双Node Desktop0.4.0-rc.2所有场景通过（Node24 80655ms、Node26见§3.4）；安装/重装幂等/重启与Web profile未改；npm104 |
| DSH-OPS-02 | P1 | **pass** | F-03闭环：真实probe-real-profile-upgrade exit0 19s（t43亲跑）：真实bundledDSH CLI旧其他目录link→产品desktop.js install升级到当前checkout，dependency/lock/junction/patch/native校验；remove清残留/幂等。 |
| DSH-OPS-03 | P1 | **pass** | 真实Desktop测试确认安装/移除不创建/改写Web profile；launcher隔离DSH_HOME与仅临时overlay；npm104全过；共享iCode历史/并发限制写报 |
| DSH-OPS-04 | P0 | **fail** | R2-01：真实Web entry-browser在最终HEAD官方双Node均22/23（surfaces失败），DSH-OPS-04 target含真实Web23组全过；HEAD仅docs与t62托管通过不能抵消本地受支持基线真实失败。 |
| DSH-OPS-05 | P2 | **pass** | 独立真实进程launch在DSH_PROFILE冲突/路径名非法拒绝且不创建DSH_HOME；独立workdir不存在不创建/file拒绝/有效生效；双Node真实Desktop/Web cwd通过 |
| DSH-OPS-06 | P2 | **pass** | 最终文件集offline package-build/reproducible真实两次构建SHA一致，artifact独立校验ZIP头/2摘要/安全成员；§3.1；解压smoke由完整ZIP真实使用证据补 |
| DSH-OPS-07 | P2 | **pass** | F-07闭环：t43真实probe-real-gui-ops07-web exit0 66s与desktop exit0 68s：两真实tab各自重启恢复、Web/Desktop刷新主/btw草稿逐字恢复不发送、各发一次、真实worker崩溃可读错误与恢复；完整浏览器surfaces失败另归R2-01非本行。 |
| DSH-OPS-08 | P1 | **pass** | F-03闭环：t43真实probe-real-multiclient exit0（两OS backend inUse拒绝/释放后接受/model1次/view lock）；probe-real-gui-multiclient exit0 50s真实Desktop Electron+独立DSH Web双GUI同会话inUse/终端隔离/释放恢复；真实终端独立但原生inUse/交接成立。 |
| DSH-OPS-09 | P2 | **pass** | F-05闭环：t43真实probe-real-safe-mode exit0 16s：REAL_SAFE_MODE_OK bridgeEnabled=false/mode=safe-mode/problem保留安全原因/summary真实非config；工具零泄漏、终端可读拒绝、DSH原Agent/iCode原生聊天可用、pageErrors0；独立Terminals/tools回归及npm114全过。 |
| DSH-OPS-10 | P2 | **pass** | F-07闭环：t43真实web-visual exit0 23s及desktop-visual exit0 49s：双端12状态主题/字号/320/390/1380对比度≥4.5、Aside字号跟随、无可见水平溢出、新截图/DOM JSON；非像素diff/axe边界透明。 |
| DSH-OPS-11 | P2 | **fail** | R2-01：英文UI真机probe exit0（desktop-i18n55s/Web i18n54s，en/zh/其它回退/扫描0泄漏）；但真实Web surfaces先切en再切zh后重建文档不可编辑，zh不回归/可用性合同未满足。 |
| DSH-OPS-12 | P2 | **pass** | 独立CSS扫描data-windows-menu死选择器完全移除、titlebar token有0px fallback；真实Desktop full native caption/fullscreen/侧栏标题布局通过；详细截图矩阵归OPS10未测 |

## 6. 剩余风险/限制与下一步

1. **R2-01是唯一产品阻塞**：本地双官方Node full surfaces真实失败，P0 BASE-01/DSH-OPS-04与P1 IC-CAP-26/P2语言回归均红；必须实现者首先调查 `tests/web-surfaces.js:61` 后 locale 重建的 iframe/workspace恢复，而非只加timeout或依赖hosted绿。修复后需重跑双Node full、单surfaces至少3次/热运行、真实i18n探针与独立报告t44等。
2. BASE-09仍blocked：t43 FAIL，t13独立审查/t14追溯整合/t15发布准备未完成；不能称完美兼容/全部verified/已发布/所有P0 pass。
3. 透明合同边界：真实已登录账号/Connector动态、第三方远程MCP/真实第三方插件服务、付费真实RSI优化/真实外部模型不实测；生产审批300s未真等满（受控250ms/1s及取消按D1/D2）；Electron冻结父桥以真实可测故障+VM缺形覆盖（D3）；iCode原生TUI语言独立属产品设计；DSH 0.4无用户hooks文件UI，以真实Host工具策略hooks/guards观察替代；视觉证据是真实CSS computed对比度/截图/DOM非像素diff/axe；共享`.agents/skills`约定路径非配置根隔离证据；storage为同源命名空间功能边界非安全沙箱；last-writer-wins并行view不合并丢失旧快照已披露。
4. 本地profile差异mtime早于t43，事故披露/清理已有记录；t43未写真实profile。冻结快照 `/tmp/t43-wt-82b`/Node26 ABI cache/临时fixtures应在交付清理；保留OS临时日志。
5. 本报告与QA VM两文件提交（SHA由完成报告返回；不push），不混入其他owner改动。

## 7. 收尾文件集与清理

- 最终含本报告及QA VM两文件改动，`node scripts/ci/verify.mjs --suite offline`（系统Node24.12诊断）重跑：**exit0，passed 8 / failed 0 / warnings 1（仅node-policy显式WARN）/ skipped0**；报告新增1成员后实际 **341 ZIP / 340 tgz**，两次sha清单一致；static-js116、static-python43、tests-core17/17、tests-ci9/9（`/tmp/t43-offline-report.txt`）。
- 最终 `wave1 --require-supported-node`（官方Node24.22.3）重跑：**exit0 passed 15 / failed 0 / warnings 0 / skipped0**；offline9、guards13、platform8、真实iCode native5、evidence10、transport18、wave2-final10全过（`/tmp/t43-wave1-report.txt`）。这是QA VM location修复后的最终绿，不抵消R2-01真实Web surfaces红。
- 清理：删除本轮Node26 ABI缓存 `%TEMP%/dsh-icode-terminal-deps/aab5505f9538edb8e44078a0`、冻结快照 `%TEMP%/t43-wt-82b`；探针使用fixture自身清理，不删除早于t43的旧`dsh-icode-test-*`/旧ABI缓存。保留原始t43日志及t62 evidence供审计。重拍 screenshots 已restore不提交；`git status`仅QA两VM测试修改与本报告。
