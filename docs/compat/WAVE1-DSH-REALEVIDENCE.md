# Wave 1 DSH 宿主侧真实证据补齐（t24）

日期：2027-01-01 00:42–01:05（Asia/Shanghai）。目标：在不重开已关闭 product 缺陷、不修改既有断言的前提下，补齐 t21 Round3 中 DSH 宿主侧的 blocked 证据。基线：**DSH Desktop/bundled CLI 0.4.0-rc.2 + 真实 iCode-TUI 0.43.0（Python 3.14.9）+ 受支持 Node 24.22.3**。当前基线仍只声明最新 DSH 0.4.0-rc.2；未为旧版/未来版新增产品实现分支。

本次不修改真实 DSH 安装或用户 `DSH_HOME` profile；所有真实运行都在 `%TEMP%` 新建的 fixture/隔离 `DSH_HOME` 中进行；探针结束清理。未改 README/CHANGELOG/contract/matrix/roadmap/CI/其他 owner 文档；未提交或发布。

## 0. 真实环境与命令

- OS：Windows x64。系统默认 `node` 为 v24.12.0（仅诊断）；真实探针使用 `%TEMP%\t4\node2422\node-v24.22.3-win-x64\node.exe`（`v24.22.3`）。
- Playwright：`PLAYWRIGHT_MODULE=%APPDATA%\npm\node_modules\@playwright\cli\node_modules\playwright-core`（1.66.0-alpha-2026-11-18）；Chrome：`C:\Program Files\Google\Chrome\Application\chrome.exe`；headless。
- 真实 DSH CLI/Desktop：bundled `…\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`，`findCliInfo()` 回读 `{kind:"bundled",version:"0.4.0-rc.2"}`。真实 iCode：`pythonPath()` → uv `icode-tui` Python 3.14.9，iCode 0.43.0。
- 每个真实 Web 探针使用 `tests/fixture.js` 新建临时 `DSH_HOME`、`%APPDATA%\chrys`、`CHRYS_SESSION_ROOT_DIR`、本机回环模型与临时 `--patch`；`scripts/start.js --patch <temp> --no-open --port 0` 启动真实 DSH Web，关闭时 taskkill 进程树并清理 fixture。

复现命令（PowerShell）：

```powershell
cd D:\dsh-icode
$nodeDir="$env:TEMP\t4\node2422\node-v24.22.3-win-x64"
$env:PATH="$nodeDir;$env:PATH"
$env:PLAYWRIGHT_MODULE="$env:APPDATA\npm\node_modules\@playwright\cli\node_modules\playwright-core"
$env:CHROME_PATH="${env:ProgramFiles}\Google\Chrome\Application\chrome.exe"
& "$nodeDir\node.exe" tests/compat/probe-real-default-tools.mjs
& "$nodeDir\node.exe" tests/compat/probe-real-engine-gate.mjs
& "$nodeDir\node.exe" tests/compat/probe-real-host-evidence.mjs
& "$nodeDir\node.exe" tests/compat/probe-real-native-data-protection.mjs
```

必需离线复核（系统默认 Node 24.12.0 诊断）：`npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline` 退出 **0**；`passed 8, failed 0, warnings 1 (node-policy Node24.12 显式WARN), skipped/blocked 0`；`static-js` 81 文件、`static-python` 33 文件、`tests-core` 12/12（client4+tools7+compat1）、`tests-ci` 9/9、`package-build` 225 ZIP/224 tgz 且两次摘要一致。**离线 PASS 仅证明静态/打包/纯 Node；本报告的真实证据来自下面 4 个探针，系统 Node 24.12 不作为支持运行时。**

## 1. 探针与真实结果

### 1.1 `tests/compat/probe-real-default-tools.mjs`（回归，既有 R3-F01 探针）

退出 **0**：

```
REAL_DEFAULT_TOOLS_OK {"node":"24.22.3","items":[],"mode":"independent-metadata","allow":null,"runtimeDshTools":[],"modelDshTools":[]}
```

在最终 fixture/tools 代码上重跑，真实默认无 allow 仍零泄漏。fixture 只为测试显式 `tools.allow:[test_echo, test_media, test_media_offload, test_fail]`；探针启动前移除该配置行，不修改产品默认。

### 1.2 `tests/compat/probe-real-engine-gate.mjs`（BASE-02 / BASE-06 / DSH-INT-07）

退出 **0**：真实 bundled DSH 0.4.0-rc.2 `plugin --profile web add <temp copy>` 对三个临时隔离 profile 实测：

| 变体（临时副本 `engines.dsh`） | DSH CLI exit | 真实结果摘要 | 隔离 profile 状态 |
| --- | ---: | --- | --- |
| `99.0.0`（未来越界） | 1 | `dsh: installation rejected: Plugin dsh-icode@0.3.0 is incompatible with dsh 0.4.0-rc.2: requirements {"engines.dsh":"99.0.0"}. Running it may cause crashes or data loss…`；`dsh: nothing was installed.` | bundles 仅 `@deepseek-ai/dsh-base`,`@deepseek-ai/dsh-web-app`；`dependencies:{}`；无 `profiles/web/node_modules/dsh-icode` |
| `0.3.0-rc.1`（未在声明范围的旧版标记） | 1 | 同上 `installation rejected … dsh 0.4.0-rc.2: requirements {"engines.dsh":"0.3.0-rc.1"}`；`nothing was installed.` | 同上，无依赖/无链接/bundle 无 dsh-icode |
| `0.4.0-rc.2`（当前声明） | 0 | pnpm `+ dsh-icode 0.3.0 <- ..\..\..\compatible-plugin`；`Done in 405ms`；`initialized profile web at <temp>` | bundles 含 `dsh-icode`；`dependencies["dsh-icode"]="link:<temp copy>"`；`profiles/web/node_modules/dsh-icode` 存在 |

- **用户真实 profile 未被写入**：探针对真实 `%USERPROFILE%\.dsh\profiles\web\package.json` 与 `profiles\desktop\package.json` 前后 SHA-256 对比，两值完全一致（web `9797e0d7…71b17`、desktop `a24f71ae…8ad69`），且真实 `.dsh` profiles 的目录时间未变。
- 输出顶部还包含 `REAL_ENGINE_GATE_OK {...}` 完整摘要（含 userProfileHashesBefore/After、各变体 bundles/dependencies/status/outputTail）。探针默认清理临时 root；可设 `KEEP_T24_PROBE=1` 保留。
- **结论**：真实 DSH loader 对超出 `engines.dsh` 的副本给出明确 `incompatible-version` 风格安装拒绝且不写入 profile；当前声明版本可安装链接；没有出现伪拒绝/假成功。

### 1.3 `tests/compat/probe-real-host-evidence.mjs`（DSH-INT-11/13/24、IC-CAP-10/IC-EXT-05、DSH-ECO-02）

退出 **0**，输出 `REAL_HOST_EVIDENCE_OK {...}`。真实 DSH Host 中加载的测试插件（`tests/fixtures/echo/index.js`，仅当探针设置 `DSH_ICODE_POLICY_AUDIT` 时注册真实 pipeline 观察器）记录 `tools/pre-execute`、`ctx.tools.guard`、`tools/execute` wrapper、`tools/result` 与工具 body 的执行情况；`src/tools.js` 仅新增 env-gated `DSH_ICODE_BRIDGE_TRACE` 证据追加（不改变授权/返回行为），记录桥观察到的 `execute-result` 与附件路由。模型由 `tests/fixture-model.js` 回环 OpenAI 服务驱动，浏览器真实点击 iCode 审批按钮“允许一次/拒绝”。

真实汇总：`node:"24.22.3"`，audit counts `pre-execute:7, guard:5, execute-wrapper-before:4, body:4, execute-wrapper-after:4, result:7, host-attachments:1`；bridge attachment methods `["readImage","imageHostPath","offloaded-summary","fileHostPath",…]`；receipts 总计 1（仅批准成功的一次正文执行）。

| 场景（真实 iCode 提示 → DSH 工具） | iCode 审批动作 | 真实 DSH 审计事件（按顺序/次数） | iCode 收据/正文执行 | 桥/模型观察 |
| --- | --- | --- | --- | --- |
| `test_echo` text `ALLOW-392` | 允许一次 | `pre-execute:test_echo → guard:test_echo → execute-wrapper-before → body:test_echo → execute-wrapper-after(isError:false) → result(isError:false)`；`agent:null` | 收据恰 1 条 `DSH-ALLOW-392-f5b4c39a`；正文恰 1 次 | trace `execute-start`/`execute-result isError:false`；模型收到收据并完成 `TOOL-FINISHED` |
| `test_echo` text `IREJECT-392` | 拒绝 | **audit=[]，trace=[]**；DSH Host 完全未收到该调用 | 0 收据/0 正文 | iCode 审批拒绝发生在工具送入 Host 之前；Host 未执行证明 |
| `test_echo` text `POLICY_DENY` | 允许一次（iCode 先批准） | `pre-execute → result(isError:true,message:"hook denied POLICY_DENY",code:"AUDIT_DENY",reason:...)`；无 guard/execute-wrapper/body | 0 收据/0 正文 | trace `execute-result isError:true,error.code:"AUDIT_DENY"`；`ToolFailure.info` 到达桥并被抛出/模型收到错误 |
| `test_echo` text `POLICY_GUARD` | 允许一次 | `pre-execute(allow) → guard(test_echo) → result(isError:true, code:"AUDIT_GUARD", reason:"guard denied POLICY_GUARD")`；无 execute-wrapper/body | 0 收据/0 正文 | guard 在 pre-execute 之后单调拒绝；trace error code `AUDIT_GUARD` |
| `test_echo` text `POLICY_ASK`（真实 each-ask） | 允许一次 | `pre-execute → result(isError:true, message:'tool "test_echo" requires approval, but the call has no agent to route it through', code:"APPROVAL_UNAVAILABLE")`；无 guard/execute-wrapper/body | 0 收据/0 正文 | **真实 agentless 语义**：DSH 自己的 each-ask 返回 `APPROVAL_UNAVAILABLE` 拒绝，不打开 DSH 审批 UI、不等待/不悬挂、不执行 body；iCode 自有审批是此桥唯一批准入口。trace error code `APPROVAL_UNAVAILABLE` |
| `test_fail` body throw | 允许一次 | `pre-execute → guard → execute-wrapper-before → body → execute-wrapper-after(isError:true) → result(isError:true,message:"fixture body failure 392")` | 0 收据 | trace `execute-result isError:true,error.message:"fixture body failure 392"`，content text `Error: fixture body failure 392`；桥抛出可读错误而非成功 |
| `test_media` 真实附件（非 offload） | 允许一次 | pre-execute/guard/wrapper/body/result 全绿；result content `text sample-card-391, image, file` | 0 收据 | 桥 trace：`attachment:readImage {bytes:44, mediaType:"image/webp", name:"one.png"}`（DSH 将上传的单像素 PNG 规范化/压缩为 `image/webp`）；`attachment:fileHostPath {found:true, bytes:10}`；文件走 host-path 摘要；模型最终 tool 消息包含 `sample-card-391` 与 `image` 内容 |
| `test_media_offload` 真实 offloaded image + file | 允许一次 | `body:test_media_offload` 后 Host 自己 `ctx.attachments.readFileStream(file)` 读到 **17 字节**，`fileHostPath/imageHostPath` 均为 true（audit `host-attachments`） | 0 收据 | 桥对 `offloaded:true` 图片 **未调用 readImage**；trace `imageHostPath {found:true,bytes:44}` → `offloaded-summary type:image`；模型最终 tool 消息收到 `offload.png · 44 bytes · <host path>` 文本摘要与 `offload.txt` 摘要，没有把 offload 图片当 base64 成功；文件走 `fileHostPath` 摘要 |

- **真实附件结论**：DSH 0.4.0-rc.2 本地 attachments 后端真实返回 `readImage {ref,data}`（规范化 `image/webp`）、`imageHostPath`/`fileHostPath` 主机路径、`readFileStream` 真实字节流（Host 侧实测 17 bytes）；桥对非 offload 图读字节回传、对 offload 图用路径摘要且不读取字节；真实 `ToolFailure` 的 message/info.code/info.reason 与真实正文 throw 均可读传播；不伪造日志。
- **残余**：① 真实 agentless `ask` 被 DSH 拒绝为 `APPROVAL_UNAVAILABLE`，因此“DSH each-ask 获批一次后执行”的 allowed-once 分支在本桥无 Agent 模型下可达性为 0；若合同要求该分支，需要另立 DSH Agent 承载桥或明确接受此 agentless 边界。② 本地附件后端总能提供 host path，故桥的 `readFileStream` fallback 分支未被真实本地路径触发（仅 Host API 直接 `readFileStream` 17 bytes 被实测；桥该分支仍只有单元/非 host 后端路径可测）。③ iCode→DSH 300s 超时/真实慢工具取消未等待到 300s 验证；本轮未测超时路径。

### 1.4 `tests/compat/probe-real-native-data-protection.mjs`（DSH-ECO-01）

退出 **0**，两段真实输出：

```
REAL_NATIVE_CROSS_PROTECTION_OK {"dshHomeFiles":10,"icodeNativeFiles":11,"dshChangedByICode":[],"dshChangedByDsh":["sessions/--C-Users-…-Temp-dsh-icode-test-…-Documents-deepseek-harness-default-workspace--/session-…/session.v4.jsonl.zstd","storages/session_projcache/sessions/session-….json"],"icodeChangedByDsh":[],"icodeConfigChangedByDsh":[]}
REAL_NATIVE_WORKER_RECOVERY_OK {"killedPid":44848,"respawnedPid":39588,"sessionId":"icode-7814d05e-1c45-4486-bf1d-903d740ffcb7","persistedTurns":1,"nativeFilesBefore":10,"nativeFilesAfter":13,"continuedAfterRestart":true}
REAL_NATIVE_DATA_PROTECTION_OK {"node":"24.22.3","dshCli":{"kind":"bundled","version":"0.4.0-rc.2"},…}
```

- **Part A 真实 Web（Chrome+真实 DSH+iCode）**：DSH 原标签先跑一轮 → 对隔离 `DSH_HOME` 递归逐文件 SHA-256（10 个文件）与 iCode 数据 11 文件/配置做快照；切 iCode 跑一轮 → DSH 文件哈希变化列表 **[]**；iCode 自己数据/config 确有写入；再切回 DSH 原标签跑一轮 → DSH 原生 session `.zstd` 与 projcache 两个文件哈希改变（证明哈希敏感），而 iCode 原生 store 与 iCode config 的哈希变化均为 **[]**。
- **边界**：哈希只覆盖持久原生数据；**排除 DSH 自己的派生 `cache/` 与 `logs/`**。首次直接哈希整个 DSH_HOME 时观察到 iCode 活动会刷新 `cache/session-search/*.sqlite(-wal/-shm)`（且运行中 sqlite 可能 locked）；这是 DSH 的派生搜索缓存而非 DSH 会话/设置原生数据，因此探针显式不纳入字节不变断言。此边界须写入合同说明。
- **Part B 真实 Worker 崩溃恢复**：真实 iCode Worker 完成一轮 `NATIVE-KILL-392` 后记录 `child.pid=44848`；`process.kill(pid)` 后 Worker fail 日志“iCode 后端已退出 (1)，请检查 iCode 安装及版本。”，wrapper 仍可复用；重新打开 `$events` 获新 `pid=39588`；`icode/chats` 返回 1 个持久会话且 `turns=1`；同会话继续 `NATIVE-KILL-392-after` 返回 `iCode OK`；native 文件 10→13，说明历史持久且新进程继续追加。**单次 kill/respawn 已验证，非多轮压力循环**。
- **残余**：未做 2×+ 循环压力或随机时刻杀 worker；未对真实 Desktop 再逐字节哈希（Round3 QA Desktop 独立标签保护 E2E 已通过，此处为真实 Web + 直接 Worker）；派生 cache/logs 明确排除。

## 2. 逐合同 ID 证据判定（不自动改 matrix；供 captain/t27 决定）

| 合同 ID / 矩阵行 | 本轮能 pass 的证据 | 仍 blocked / 残余原因 | 证据文件 |
| --- | --- | --- | --- |
| BASE-02 / DSH-INT-07 | 真实 bundled DSH 0.4.0-rc.2 loader 对 `engines.dsh=99.0.0` 与 `0.3.0-rc.1` 临时副本均 exit1 `installation rejected … incompatible with dsh 0.4.0-rc.2`、`nothing was installed`、隔离 profile 无依赖/link/bundle；`0.4.0-rc.2` 副本 exit0 并 link；真实用户 profile 哈希前后逐字节一致 | 未见该证据项 blocked；残余：本轮验证的是真实安装/拒绝边界，兼容副本仅确认安装链接成功，未另起一个完整 Web 会话从新 manifest 重跑全能力（当前运行仍加载既有安装副本）；未见“可见降级”因为设计是安装期拒绝 | 本报告 §1.2；`tests/compat/probe-real-engine-gate.mjs` |
| BASE-06 | 同上：真实未来越界 `99.0.0` 与旧未声明 `0.3.0-rc.1` 均被 loader 拒绝，不污染隔离/用户 profile | 证据项可关闭；旧/未来版本的产品能力适配不在当前基线承诺范围；未为旧版增加分支 | 本报告 §1.2；probe-real-engine-gate |
| DSH-INT-11 | 真实 `ctx.tools.execute` standalone 调用：正常路径 body/result 成功；`ToolFailure` hook deny `AUDIT_DENY`、guard deny `AUDIT_GUARD`、ask `APPROVAL_UNAVAILABLE`、body throw message 全部被桥 trace 并抛出可读错误；`getAll` 默认零泄漏已有独立探针 | 证据项可关闭；残余：超时未跑；真实 `getAll` 同名冲突/RegistryUnavailable 仍仅单元夹具（本轮真实默认/显式 allow + metadata survey已有） | §1.1/§1.3；probe-real-default-tools、probe-real-host-evidence、`src/tools.js` trace |
| DSH-INT-13 | 真实附件：`readImage`（44 bytes，规范化 `image/webp`）回传为模型 image 内容；真实 Host `readFileStream` 读 17 bytes；`fileHostPath`/`imageHostPath` found=true；offloaded image 不读 bytes、返回 `offload.png · 44 bytes · path` 摘要给模型；Host 文件走 host-path 摘要；真实附件缺失/缺引用行为单元保持 | 证据项基本可关闭；残余：桥自身 `readFileStream` fallback 分支因真实本地后端有 host path 未触发（仅 Host API 实测 readFileStream）；未接非 host-backed 远程附件后端 | §1.3；probe-real-host-evidence、tests/fixtures/echo |
| DSH-INT-24 / IC-CAP-10 / IC-EXT-05 | 真实 iCode 审批“允许一次”后同一工具仅命中一次 receipt/body；iCode“拒绝”时 DSH audit=0/trace=0/receipt=0；真实 DSH pre-execute deny/guard deny 均不进入 body 且返回 error info；真实 each-ask agentless 被拒 `APPROVAL_UNAVAILABLE` 且不执行；真实 body throw 传播；真实附件回传成功 | 可关闭 Round3 所缺真实证据的主要部分；残余：① 超时/取消未实测；② DSH each-ask `allowed-once` 在本桥无 Agent 下不可达，若合同硬性要求需产品方案或合同明确 agentless-only 边界；③ 未知第三方 `host:'independent'` 共享状态工具残余风险（R3-F01 已记录） | §1.3；probe-real-host-evidence |
| DSH-ECO-02 | 真实 DSH Host 事件日志与计数：批准1次=pre-execute/guard/wrapper-before/body/wrapper-after/result 各1；iCode拒绝=Host 0审计；pre-deny=pre+result；guard=pre+guard+result；ask=pre+result(APPROVAL_UNAVAILABLE)；body throw 到达 result；真实 Host attachments readFileStream 17 bytes；全部来自安装的 Host pipeline，不是伪造 | 可关闭 hook/guard/次数/拒绝/Host未执行证据；残余同上：超时未测、each-ask allowed-once 不可达；tests fixtures 为受控测试插件（真实安装 Host 执行，非产品自带插件） | §1.3；probe-real-host-evidence |
| DSH-ECO-01 | 真实 Web 逐字节哈希：iCode 活动不改 DSH 持久原生 10 文件任一哈希；DSH 原标签第二轮改自身 session/projcache 2 文件但 iCode native/config 哈希变化均为0；真实 worker 被杀(44848)→新进程(39588)→`icode/chats` 持久1会话turns1→继续一轮成功 | 可关闭“逐字节数据保护+worker 可复现恢复”证据；残余：派生 `cache/`（session-search sqlite）与 `logs/` 明确排除；仅单次 kill/restart 无循环压力；Desktop 逐字节未重跑 | §1.4；probe-real-native-data-protection |
| 其余 Round3 blocked（BASE-03/04/05/09、P1-03形状、P1-07、P2等） | 本轮未覆盖，不由本报告提升 | 仍 blocked，归 t8/t10/t11/t12/t27 等各自 owner | Round3 §5；本报告不触及 |

## 3. 产品缺陷/源码变更与残余

- **未发现新的产品功能失败**；未重开 R3-F01 或已关闭 F-01..F-06；未修改既有断言放宽。
- 必要源码变更仅：`src/tools.js` 新增可选 `DSH_ICODE_BRIDGE_TRACE` 证据追加（默认未设置时零行为/零 I/O；不改变允许、审批、超时、返回内容；仍用同一 allowed/registry.execute/attachment 逻辑）。`tests/fixtures/echo/index.js` 仅在 `DSH_ICODE_POLICY_AUDIT` 设置时注册真实 pipeline 监听/guard/日志并新增 `test_media_offload`/`test_fail` 测试工具；默认现有测试无 env 时不注册监听，行为不变。`tests/fixture.js` 的测试专用显式 allow 扩展包含新测试工具。新增三个手动探针 `tests/compat/probe-real-{engine-gate,host-evidence,native-data-protection}.mjs`。
- **仍需真实环境/时间验证的残余**：① DSH each-ask `allowed-once` 在无 Agent 桥不可达（实测为 `APPROVAL_UNAVAILABLE`；iCode 自有审批为唯一入口），合同需明确接受或单立产品方案；② 300s 超时/取消/worker 不悬挂未等满验证；③ 桥 `readFileStream` fallback 仅真实 Host API 实测，未由本地 host-path 后端触发；④ DSH 派生 `cache/` 搜索索引在 iCode 活动时可能刷新，明确非原生数据但应在合同边界写明；⑤ worker 恢复为单次非压力；⑥ 旧/未来 DSH 真实整进程加载只验证了 loader 安装拒绝/当前兼容安装接受，未为未来/旧版本做全能力运行（遵循 captain 当前基线仅最新）。
- **过程卫生说明**：一次手工探索命令在 PowerShell 中误用了只读自动变量名导致 `DSH_HOME` 落到 `%USERPROFILE%\profiles\web`（并非 `.dsh` 真实 profile）；该目录创建时间可证实由本次命令产生，已按精确路径删除。所有正式探针均使用 `%TEMP%` 隔离 `DSH_HOME` 并通过用户 profile 哈希前后一致性断言；最终用户真实 `.dsh` profile 未被修改。
- 探针为手动证据入口，不加入 `npm test` 或自动离线套件；实际运行依赖受支持 Node + Playwright/Chrome/真实 iCode + bundled DSH，未运行时不得把这些行自动视为 verified。矩阵/合同状态更新留给 captain/t27 按新版本文档裁决。
