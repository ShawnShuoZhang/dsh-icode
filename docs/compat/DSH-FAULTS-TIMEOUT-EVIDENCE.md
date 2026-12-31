# t31 真实 Desktop 私有全局故障矩阵与 each-ask 超时/取消证据

日期：2027-01-01。基线：DSH Desktop/bundled 0.4.0-rc.2 + 真实 iCode-TUI 0.43.0 + 受支持 Node 24.22.3 + Playwright Electron / Chrome。基于 t30 `34ab697` 之后执行；范围仅 `src/`、`tests/`、本文。未改 contract/matrix/roadmap/README/CHANGELOG/其他 owner 报告/.github/真实安装或用户 profile；未推送。

## 1. 本轮发现与最小产品修复

### 1.1 DSH-INT-32：输出桥被移除/改形、父快捷键桥缺失

- **观察**：真实 Desktop iframe 的 `__DSH_TRANSPORT__`/`__DSH_FILE_UPLOAD__` 是 iCode `boot.js` 写给 DSH 内层客户端消费的输出桥。真实注入拦截写入后，原实现若桥被移除/改形，DSH 内层客户端会退到“选择工作区”/`send is not a function`，缺少 iCode 可读降级提示；`parent.__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`dshDesktop` 本身是 Electron contextBridge 暴露的冻结不可配对象。另 `parent.dshIcode.shortcutConfig` 或 `parent.dshDesktop` 缺失时旧 boot 完全静默跳过桌面快捷键桥，无 `desktop.shortcuts` 诊断。
- **修复 `src/boot.js`**：
  - 新增 `publishOutput(name,value,feature)`：先真实赋值给 `window[name]`；核验写入实际落地且 `fetch` 为函数；若被可重定义的拦截器改形，用配置恢复一次原始本地桥对象；随后 `Object.freeze(value)` 并 `Object.defineProperty(window,name,{value,writable:false,configurable:false,enumerable:true})` 固化。若全局已被不可配的畸形 getter 占用或锁定失败，记录可读 `upload.bridge`/`transport.bridge` 诊断、设置 `__DSH_ICODE_BOOT_PROBLEM__` 并返回；外层 switcher 移除 iframe、回到 DSH 原标签并显示 notice。正常生产路径不读取任何测试钩子。
  - `__DSH_FILE_UPLOAD__` 与 `__DSH_TRANSPORT__` 经该函数发布；`__DSH_TRANSPORT__` 现有测试包装器可先在同一赋值对象上原地包装 `fetch`，仍被接受并一起冻结。
  - Desktop 快捷键桥改为显式要求 `parent.dshIcode.shortcutConfig` 为函数且 `parent.dshDesktop.keyboard.subscribe`/`shortcuts.subscribe` 为函数；任一缺失或不兼容，记录唯一 `desktop.shortcuts` 可读诊断，不创建假 `dshDesktop`，iCode 其余功能/DSH 原标签继续可用。

### 1.2 DSH-INT-24 / DSH-ECO-02：agentless each-ask 边界可见化

- **真实 Host 语义固定**：0.4.0-rc.2 的 `tools` 服务在 `exec.agent === void 0` 时，`serviceAsk` 在 `approval.request` 之前直接返回 `APPROVAL_UNAVAILABLE`，消息 `tool "…" requires approval, but the call has no agent to route it through`；不运行 guard/execute wrapper/body。`DshTools.execute` 调 `ctx.tools.execute({calls, signal})` 不传 Agent，故 iCode 桥上的 DSH each-ask allowed-once 分支不可达；真实 DSH 自己的 Agent 路径可触发同一 Host each-ask 的 allowed-once/rejected/cancelled。`approval` 服务自身无超时配置，等待由 answerer 直到返回、`req.signal` abort 或 controlled fixture；iCode 侧的短超时来自 `CHRYS_APPROVAL_TIMEOUT_SECONDS`，300s 桥调用超时来自 `backend/tools_bridge.py`。
- **修复 `src/tools.js`**：`status()` 新增 `approval:{agentless:true,eachAsk:'unsupported-without-agent',code:'APPROVAL_UNAVAILABLE',message:…}`，摘要与 `/tools` 面板说明“无 Agent 时不支持 DSH each-ask … APPROVAL_UNAVAILABLE … 工具未执行 … 请在 DSH 原标签…”。当真实结果 `error.info.code === 'APPROVAL_UNAVAILABLE'`：记录一次 Host logger 警告，追加 `DSH_ICODE_BRIDGE_TRACE` `agentless-ask` 诊断事件（保留 DSH 原错误），抛出含该指引与原错误的可读 Error。其它错误路径不变。
- **修复 `src/views.js`**：`/tools` 页面在 bridge summary 下显式显示 `warn(data.bridge.approval.message)`；真实 Web 已读 DOM 文本。iCode 0.43 的 FunctionTool 失败会把模型可见内容收敛为 `Error: Function failed.`；详细指引在可见 `/tools` 面板、Host 诊断与 bridge trace，不声称模型可见全文。

### 1.3 仅测试夹具增强

- `tests/fixture-model.js`：动作触发在“最新消息仍是 user 回合”时也匹配任意 user 消息中的 trigger，以适配 DSH 外层 Agent 在用户提示后追加环境 reminder；tool-result 历史不会重触发。原有 iCode fixture 行为保持。
- `tests/fixtures/echo/index.js`：仅在 `DSH_ICODE_APPROVAL_ANSWERER` 测试环境变量存在时注册 `{prepend:true}` 的 `approval/request` answerer，支持 `allow-once`、`rejected`、`timeout:<ms>`（到时返回 `cancelled` 并写审计 `approval-answer`）。未设置环境时不注册，生产/普通测试无变化；原有 t24 policy audit/trace 行为保留。
- `tests/tools.test.js` 新增 agentless each-ask status/可见文案/拒绝不执行 body/只诊断一次测试；`tests/compat/wave1-transport-faults.test.js` 增强 baseline 输出桥只读冻结断言、缺失 `parent.dshDesktop`/`dshIcode.shortcutConfig` 两族诊断，新增输出桥可重定义拦截修复/不可配占用可见退避测试（现 11 项）。

## 2. DSH-INT-32 真实 Desktop 私有全局故障矩阵

探针 `tests/compat/probe-real-desktop-faults.mjs` 用 Playwright `_electron.launch` 启动真实打包 Windows Desktop 0.4.0-rc.2；隔离 fixture profile 经真实 `scripts/desktop.js install` 安装后启动；只通过 Playwright `addInitScript` 在子文档内存中注入故障，不修改打包 app、用户真实 profile 或安装。全部场景结束后 `pageErrors=[]`。

### 2.1 真实基线形状（实测值）

| 对象 | 真实实测 |
| --- | --- |
| 外层 `__DSH_TRANSPORT__`（Desktop preload/page） | 存在；data descriptor `configurable:true,writable:true,frozen:false`；keys `[ownsHost,streamBaseUrl]`，`ownsHost:true`，`streamBaseUrl:'http://127.0.0.1:<port>'`；外层无 `fetch` |
| 外层 `__DSH_DIRECTORY_PICKER__` / `__DSH_HOST_PATHS__` / `dshDesktop` | 存在；`configurable:false,writable:false`，对象 `Object.isFrozen()===true`、sealed/non-extensible；分别 keys `[pick]`、`[pathFor]`、`[browser,deviceInfo,fileActions,fileDrag,keyboard,protocolVersion,shortcuts,textures,updates]`；keyboard `[closeWindow,subscribe]`，shortcuts `[edit,get,recording,subscribe]`。iframe 子文档最早 init 时记录父对象已 `configurable:false,writable:false,frozen:true` |
| 外层 `dshIcode` | 存在、可配可写；`isIcode:false`，`activate`/`shortcutConfig` 均 function；含 `reportCapability/clearCapability/integration/...` |
| 外层 `__DSH_FILE_UPLOAD__` / `__DSH_BOOT__` / `__ModuleLoader__` | 前者外层不存在；`__DSH_BOOT__` 存在；`__ModuleLoader__` 存在 keys `[create,load,mode,pendingQueue]`、可配可写 |
| iframe 输出 `__DSH_TRANSPORT__` | 基线发布后 keys `[fetch,streamBaseUrl]`，`fetch:function`，`streamBaseUrl:'http://127.0.0.1:<port>/icode/'`，`ownsHost:undefined`；descriptor `{configurable:false,writable:false}`，对象 frozen |
| iframe 输出 `__DSH_FILE_UPLOAD__` | keys `[fetch]`，`fetch:function`，constructor `AsyncFunction`；descriptor `{configurable:false,writable:false}`，对象 frozen |
| iframe 其他桥/加载器 | `__DSH_DIRECTORY_PICKER__.pick:function`、`__DSH_HOST_PATHS__.pathFor:function`；`dshDesktop` keys `[keyboard,protocolVersion,shortcuts]`，keyboard `[closeWindow,subscribe]`，shortcuts `[get,subscribe]`；`__ModuleLoader__` mode `live`/load function；html `data-platform=win32`、`data-windows-titlebar`；baseline 最终 `integration slot.*=0` |

基线真实操作：外层 DSH 原 Agent 发送 `T31-DSH-BASELINE` → 模型请求 + 页面 `DSH OK`；切 iCode 后在真实 `input[type=file]` 上传 `t31-desktop-baseline.txt`，composer chip 出现文件名；发送 `T31-ICODE-BASELINE` → 真实 iCode 模型调用 + `iCode OK`；`pageErrors=[]`。

### 2.2 逐项故障结果

| 目标/注入 | 真实操作与结果 |
| --- | --- |
| **外层 `parent.__DSH_TRANSPORT__` 移除** | 真实 `delete window.__DSH_TRANSPORT__` → `deleted:true, exists:false, type:'undefined'`。新开 iCode → iframe boot 早退：无 `#dsh-icode-view`、`rootInert:false`、`rootChildren:1`、DSH tab `aria-pressed:true`、iCode tab 保留；外层 notice `无法连接 DSH Desktop 本地服务（传输地址缺失或形状变化）；已返回 DSH 原标签。`；唯一 console `[dsh-icode] desktop.transport` 警告；随后真实外层 DSH Agent 发送 `T31-DSH-AFTER-removed` 成功；`pageErrors=[]`。恢复原 transport 后继续下一场景重载正常。 |
| **外层 `parent.__DSH_TRANSPORT__` 改形（非 loopback）** | 置 `{ownsHost:true,streamBaseUrl:'https://example.com:443'}`；同样可读早退/回 DSH/DSH 原生 Agent 可用；`pageErrors=[]`。 |
| **外层 `parent.__DSH_TRANSPORT__` 改形（缺 ownsHost）** | 置 `{streamBaseUrl:'http://127.0.0.1:<port>'}`；同样可读早退/回 DSH/DSH 原生 Agent 可用；`pageErrors=[]`。 |
| **外层 `parent.__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`dshDesktop` 移除/改形** | **真实 Desktop renderer 注入被 Electron contextBridge 阻碍**：三者 global `configurable:false,writable:false`、对象/嵌套均 `writable:false,configurable:false`；真实 `delete` 返回 false 且仍在；真实赋值 no-throw 但对象/引用不变；`Object.defineProperty` 抛 `TypeError: Cannot redefine property: …`；嵌套函数赋值/删除不改变。子文档最早 init 已看到父对象冻结。未伪造“已移除”；缺失/非函数形状的 boot 行为由 VM 替代边界（`wave1-transport-faults`：缺 `.pick/.pathFor/subscribe` 诊断且不委托；现补缺整个 `dshDesktop`）。真实可控的相邻父桥 `parent.dshIcode.shortcutConfig` 缺失见下行。 |
| **父 `dshIcode.shortcutConfig` 缺失（真实 Desktop）** | 置 `window.dshIcode.shortcutConfig=undefined`；iCode iframe 仍 `isIcode:true`，`window.dshDesktop` 为 `undefined`（不造假桥），`integration` 恰一条 `desktop.shortcuts`：“DSH Desktop 快捷键父桥缺失或形状不兼容（需要 dshIcode.shortcutConfig 与 dshDesktop.keyboard/shortcuts.subscribe）；iCode 快捷键转发已关闭，原生快捷键与 iCode 菜单仍可用”；console 警告一次；`transport.fetch`、`upload.fetch`、picker、hostPaths 仍 function；真实 iCode 发送 `T31-ICODE-SHORTCUT-PARENT-MISSING` 成功；点真实内层 DSH tab 返回外层 `rootInert:false`，真实外层 DSH Agent 发送成功；`pageErrors=[]`。 |
| **iframe `__DSH_FILE_UPLOAD__` 写入时被可重定义拦截为 missing（undefined）** | 注入 setter 记录一次真实赋值并改为 `undefined`；boot `publishOutput` 核验并修复/冻结。iframe `isIcode:true`；upload keys `[fetch]`、fetch function、descriptor 只读不可配、frozen；integration 无 `upload.bridge` 假降级；真实上传 `t31-repaired-upload-1.txt` → chip 显示文件名；发送 `T31-REPAIRED-upload-missing` → 模型调用 + `iCode OK`；`pageErrors=[]`。 |
| **iframe `__DSH_FILE_UPLOAD__` 写入时被改形为 `{fetch:'not-a-function'}` / `{}`** | 两场景同上：真实赋值拦截计数 1、boot 修复为真实 callable/frozen 输出、真实文件 chip 添加、真实模型发送成功；无降级告警/无 pageErrors。 |
| **iframe 自身 `__DSH_TRANSPORT__.fetch` 写入时 missing / string** | boot 修复为 keys `[fetch,streamBaseUrl]`、fetch function、frozen/只读不可配；真实 `transport-fetch-missing`/`transport-fetch-string` 各上传真实文件 chip 成功并发送 `T31-REPAIRED-transport-fetch-…` 到模型成功；无 `send is not a function`/Session restoration/Session失败告警，无 pageErrors；integration 无 `transport.bridge` 假降级。 |
| **iframe 输出被不可配畸形全局占用（upload / transport）** | 子文档 init 即用 `configurable:false` getter 返回畸形值且 setter noop；boot 真实赋值后核验失败且无法重定义 → 返回。两场景均：outer `#dsh-icode-view` 不存在、`rootInert:false`、`dsh` tab pressed、外层 notice `DSH 私有输出桥 __DSH_FILE_UPLOAD__|__DSH_TRANSPORT__ 未能在当前文档安全发布（写入被移除或改形）；iCode 连接未启动，DSH 原标签保持可用`；唯一对应 `upload.bridge`/`transport.bridge` 警告；随后真实外层 DSH Agent 发送成功；outer pageErrors `[]`。iframe 已被外层移除，无假 iCode 存活。 |
| **发布后真实 iframe 篡改尝试** | 真实 iframe 内对两输出桥：`delete window[name]` 返回 false 且仍在；赋值/嵌套 `fetch=坏值` 无效果仍原对象/函数；`Object.defineProperty` 抛 `TypeError: Cannot redefine property: __DSH_TRANSPORT__ / __DSH_FILE_UPLOAD__`；descriptor 仍只读不可配、对象 frozen、keys 不变。随后真实上传 `t31-desktop-after-tamper.txt` chip 成功、发送 `T31-ICODE-AFTER-TAMPER` 到模型成功，picker/hostPaths/dshDesktop 仍可用；`pageErrors=[]`。 |
| **`__ModuleLoader__` 真实移除（有限）** | 真实外层在模块已加载后 `delete window.__ModuleLoader__` → `deleted:true, exists:false`；再点开新真实 iCode iframe 仍正常：inner 自带 `__ModuleLoader__` mode `live`/load function，`isIcode:true`，`slot.* integration=0`，无 pageErrors。**仅证明外层晚移除无副作用**；未实现 iCode 插件客户端加载前的真实 loader 移除（那会先打断 DSH 自身内层壳），预加载缺失/畸形 loader 的 `client.js` 可读诊断仍由 VM `wave1-client-guards` 及既有测试覆盖，不冒充真实。 |

真实 Desktop 探针输出摘要：`DESKTOP_REAL_BASELINE_OK`、`DESKTOP_OUTPUT_TAMPER_BLOCKED_OK`、`DESKTOP_PARENT_TRANSPORT_FAULT_OK`×3、`DESKTOP_IMMUTABLE_PARENT_GLOBALS`、`DESKTOP_OUTPUT_REPAIRED_OK`×5、`DESKTOP_OUTPUT_OCCUPIED_FALLBACK_OK`×2、`DESKTOP_SHORTCUT_PARENT_MISSING_OK`、`DESKTOP_LATE_LOADER_REMOVAL_OK`、`REAL_DESKTOP_FAULTS_OK {node:"24.22.3",desktop:"0.4.0-rc.2",totalPageErrors:0}`。

**透明残余**：该真实 Desktop 健康基线最终 `slot.* integration=0`，但本次 `page.on('console')` 在打开 iCode 前后记录到 **20 条** `[dsh-icode] slot.* … 缺失或已改名` 控制台警告（随后由 `clearCapability` 从 integration 清除）。此属 t30 逐 slot 诊断的迟到声明时序残余，非本任务故障注入导致、本轮未改 `client.js`；建议 captain/QA 评估是否另立 t30 follow-up 避免健康真实 Desktop 的瞬时假告警。输出桥修复场景过滤 slot 警告后无 `send is not a function`/恢复失败/pageErrors，正常真实发送/上传均成功。

## 3. 真实 Web each-ask / 审批语义与超时

### 3.1 `tests/compat/probe-real-host-eachask.mjs`（真实 Web Chrome + 真实 Host，无短超时）

| 场景 | 来源 | 真实 Host audit/结果 | 执行/收据 |
| --- | --- | --- | --- |
| DSH 原 Agent each-ask → 真实 outer DSH 审批 UI 点“允许一次” | DSH original Agent（`exec.agent` 非 null） | audit `pre-execute → guard → execute-wrapper-before → body → execute-wrapper-after → result`，result `isError:false`，trace=`[]`（不经 iCode 桥） | body 1，receipt `DSH-POLICY_ASK-cc6f65ac`（每次随机后缀）; **真实 agent-bound allowed-once 可达** |
| DSH 原 Agent each-ask → 真实 outer UI 点“拒绝” | DSH original Agent | audit `pre-execute → result`；result `isError:true, message:'the user rejected tool "test_echo"', code:'APPROVAL_REJECTED'`；无 guard/wrapper/body | body 0，receipts 0 |
| `/tools` 页面 UI | iCode iframe 真实 DOM | 可见文本含“无 Agent 时不支持 DSH each-ask”“APPROVAL_UNAVAILABLE”“请在 DSH 原标签”；bridge summary 与显式 warn 一致 | 可见 UI 证据 |
| iCode 点“允许一次”调用 `dsh_test_echo(ALLOW-731)` | iCode bridge standalone（`exec.agent:null`） | audit 全管线各一次：pre-execute、guard、wrapper-before、body、wrapper-after、result；trace execute-result 非错 | body 1，receipt `DSH-ALLOW-731-0592fd84` 恰好一次 |
| iCode 点“拒绝” | iCode bridge | audit `[]`、trace `[]` | receipts 0；Host 从未调用 |
| iCode 点“允许一次”但 DSH hook `POLICY_ASK` 要求 each-ask | iCode bridge agentless | audit `pre-execute → result`；无 guard/wrapper/body；result `isError:true, code:'APPROVAL_UNAVAILABLE', message:'tool "test_echo" requires approval, but the call has no agent to route it through'`；trace execute-result error 同 code；附加 trace `agentless-ask` 含完整中文指引、code、原错误 | body 0，receipts 0；iCode 模型只见 `Error: Function failed.`（如实记录），完整 explain 在可见 `/tools` 与 trace/Host 诊断 |
| iCode 审批挂起时 `window.dshIcode.request('session/cancel',{sessionId:panel.current()})` | iCode 原生审批取消（在 Host 审批前） | RPC 返回 `{accepted:true}`；approval pill 消失；延迟后 Host audit `[]`、trace `[]` | receipts 0；1.8s 后发送 `T31-POST-CANCEL` 到 iCode 模型并显示 `iCode OK`，worker 继续；`pageErrors=[]` |

### 3.2 `tests/compat/probe-real-host-approval-timeout.mjs`（短于真实等待上限的可控配置）

- 环境仅测试 fixture：`DSH_ICODE_APPROVAL_ANSWERER=timeout:250`、`CHRYS_APPROVAL_TIMEOUT_SECONDS=1`。
- **真实 DSH Host Agent each-ask + controlled fixture timeout**：fixture 以 `{prepend:true}` 注册测试 answerer；真实外层 DSH Agent 触发 `test_echo(POLICY_ASK)`。Host 真实 `approval.request` 记录 `approval-request {tool:'test_echo',agentPresent:true,mode:'timeout:250'}`，answerer 259ms 后返回 `cancelled`，Host audit `pre-execute → approval-request → approval-answer → result`；`approval-answer {outcome:'cancelled',elapsedMs:259,why:'controlled-fixture-timeout'}`；result `isError:true, code:'APPROVAL_CANCELLED', message:'approval for tool "test_echo" was cancelled'`；无 guard/wrapper/body，receipts0；outer `TOOL-FINISHED` 可见，总耗时约 1346ms。`DSH_HOST_EACH_ASK_TIMEOUT_OK`。说明：DSH 真实生产审批 UI/服务没有内建超时；此测试 answerer 是任务允许的“短于真实等待上限的可控 fixture”，不是生产超时功能，也未把它冒充真实 UI 超时。
- **iCode 原生审批超时 + DSH 工具桥**：iCode 发起 `dsh_test_echo(TIMEOUT-731)`，真实审批按钮“允许一次”出现后未点击，1s 配置到期自动消失；总观测 2228ms；Host audit `0`（未进入 DSH pre-execute/pipeline）、bridge trace `0`、receipts `0`；iCode 模型工具消息 `Error: Human approval request timed out.`（含 timeout、无收据）；清除动作后发送 `T31-POST-TIMEOUT` 到达模型并显示 `iCode OK`，worker 不悬挂；`pageErrors=[]`。输出 `ICODE_APPROVAL_TIMEOUT_NO_HOST_OK`、`REAL_HOST_TIMEOUT_OK`。

## 4. 实际命令、退出码与回归

环境：`$nodeDir="$env:TEMP\t4\node2422\node-v24.22.3-win-x64"; $env:PATH="$nodeDir;$env:PATH"`；`PLAYWRIGHT_MODULE=%APPDATA%\npm\node_modules\@playwright\cli\node_modules\playwright-core`；`CHROME_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe`。所有真实环境运行用临时 fixture/隔离 profile。

| 命令（Node 24.22.3 除注明外） | 退出码 | 结果摘要 |
| --- | ---: | --- |
| `node tests/compat/probe-real-desktop-faults.mjs` | **0** | 真实 Windows Desktop 0.4.0-rc.2：baseline + late tamper + parent transport 3 + immutable bridge evidence + output repairs 5 + occupied fallbacks 2 + shortcut parent missing + late ModuleLoader removal；`REAL_DESKTOP_FAULTS_OK totalPageErrors:0`。 |
| `node tests/compat/probe-real-host-eachask.mjs` | **0** | 6 场景：DSH Agent allowed-once/reject、iCode allow/reject、agentless `APPROVAL_UNAVAILABLE` no body、iCode cancel no Host + worker continues；`REAL_HOST_EACHASK_OK pageErrors:0`。 |
| `node tests/compat/probe-real-host-approval-timeout.mjs` | **0** | Host controlled timeout 259ms → `APPROVAL_CANCELLED` no body；iCode native timeout 2228ms → Host audit0/trace0/receipts0/model timeout/worker continues；`REAL_HOST_TIMEOUT_OK pageErrors:0`。 |
| `node tests/web.js` | **0** | 真实 DSH Web 标准 E2E：测试工具可见、工作区树/预览、DSH UI 工作区、原 registry 调用、双后端聊天/审批/拒绝/reload/CLI 导入继续全过。 |
| `node tests/desktop.js` | **0** | 真实 Windows Desktop 0.4.0-rc.2 全场景 PASS（首次/重装、native buddy、fullscreen/Ctrl+O、双后端、native caption/审批、reload、iCode-only start、预览、侧栏浏览器、PTY、picker+ZIP、重启历史、Python fallback/移除、Web profile 未动）。 |
| `node tests/compat/probe-real-transport.mjs`（t30 回归） | **0** | 真实 iframe transport/allowlist/owner WS/stub 证据保持；`REAL_TRANSPORT_OK`，输出桥发布改动兼容原测试包装器。 |
| `node tests/compat/probe-real-boot-faults.mjs`（t30/33 回归） | **0** | Web 子文档 fetch/storage/anchor 7 场景 `REAL_BOOT_FAULTS_OK`；冻结输出桥未破坏原故障注入。 |
| `node tests/compat/probe-real-host-evidence.mjs`（t24 回归） | **0** | `REAL_HOST_EVIDENCE_OK`；真实 Host policy audit/trace/attachments 计数通过，新增 `agentless-ask` trace 不破坏旧断言。 |
| `node --test tests/tools.test.js tests/compat/wave1-transport-faults.test.js` | **0** | 19/19 pass：新增 each-ask status/拒绝不执行测试 + 输出桥修复/占用/冻结测试 + 缺父桥诊断；原断言未放宽。 |
| `node --test tests/tools.test.js tests/compat/wave1-transport-faults.test.js tests/client.test.js tests/compat.test.js tests/review.test.js` | **0** | 28/28 pass：新增 tools each-ask 与 transport VM 测试、既有 client compat review 全部通过（开发中新增断言曾误在无 `dshIcode` 时读 integration，已修正为警告+bootProblem 断言并复跑 19/19、28/28）。 |
| 干净提交快照 `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline`（系统 Node24.12 诊断 WARN） | **0** | 仅本任务提交隔离 worktree（包含已提交父 `904ae3e`），排除并发未提交文件与缓存：`passed 8, failed 0, warnings 1 (node-policy显式WARN), skipped/blocked 0`；static-js87、static-python35、package-build **240 ZIP / 239 tgz**、package-reproducible 两次 SHA-256 一致、tests-core **13/13**、tests-ci9/9。 |
| 干净提交快照 `node scripts/ci/verify.mjs --suite wave1` | **0** | `passed 13, failed 0, warnings 1, skipped/blocked 0`；wave1-client-guards13/13、platform8/8、icode-native5/5、evidence10/10、**wave1-transport-faults11/11**、离线9项 PASS（240 ZIP/239 tgz）。 |

上述 clean worktree 计数已包含父提交 `904ae3e`（并发 t28）与本报告；未将系统 Node 的离线通过外推为受支持 Node 的完整 native full（由 captain 重新派发独立复验）。

## 5. 逐合同 ID 判定、提交给 compat-architect/captain 的澄清点与残余

| 合同 ID | 本轮证据 | 判定建议 | 残余/说明 |
| --- | --- | --- | --- |
| **DSH-INT-32** | 真实 Desktop 固定外层/内层 shape；真实移除/两种改形 parent `__DSH_TRANSPORT__` → 可读 notice/console 诊断 + 回 DSH + DSH 原 Agent 可用；真实缺父 `dshIcode.shortcutConfig` → 唯一 `desktop.shortcuts` 诊断、不造桥、其余功能与双标签可用；真实可重定义拦截输出桥 5 形态由 boot 修复/冻结且真实发送+上传继续；不可配占用 2 形态可读退避回 DSH；发布后删除/赋值/define/嵌套篡改均被阻断且功能保持；VM 覆盖缺/畸形 picker/hostPaths/dshDesktop 及输出桥失败分支；真实 Web/Desktop 标准 E2E exit0 | **pass 候选**（P0 原 blocked 证据缺口：真实 Desktop parent transport、输出桥移除/改形及父快捷键缺失已闭合，另加产品修复；由 QA/独立复验决定 verified） | ① Electron contextBridge 让实际打包 renderer 无法移除/改形 `parent.__DSH_DIRECTORY_PICKER__`/`__DSH_HOST_PATHS__`/`dshDesktop`：提供真实 descriptor/delete/assign/define 阻碍证据，缺失/畸形 boot 分支仅 VM 替代，不声称真实注入成功。② `__ModuleLoader__` 仅完成外层晚移除实测；插件加载前真实缺失/畸形仍未真实注入，由 VM/既有真实导出缺失探针覆盖边界。③ 输出桥现在故意锁定；故障场景通过 init 注入写入拦截/不可配占用验证修复/退避，正常路径不含测试钩子。④ 真实 Desktop 健康基线 final integration slot.*=0 但有 20 条迟到 slot warning 控制台日志，属 t30 诊断时序残余，建议另评估。 |
| **DSH-INT-24** | 真实 iCode 桥批准 DSH 工具恰好一次执行（全 pipeline 各1/receipt1）；拒绝 Host audit0/receipts0；真实 host each-ask agentless `APPROVAL_UNAVAILABLE` 无 body；真实 iCode 审批取消无 Host 调用且 worker 继续；真实短配置审批超时无 Host 调用/无收据/模型收到 timeout/worker 继续；DSH Agent allowed-once/拒绝/controlled timeout 真实 Host 结果；t24/t25 的真实授权工具可见、release、附件回传、hook/guard 证据保持 | **pass 候选**（完整回环与超时/取消/策略实测补齐；由独立复验决定） | ① 精确等待 300s 的桥调用上限未真等满；本轮按任务用短于真实上限的可控配置验证超时语义及 worker 不悬挂，300s 常量仍在 backend/tools_bridge.py 未改。② iCode 桥是 agentless standalone：DSH each-ask allowed-once 不可经由 iCode 桥到达；real allowed-once 仅由 DSH 自身 Agent 路径证明。③ 详细中文指引不进入 iCode 模型消息（被 iCode 0.43 包装为 `Error: Function failed.`），在 `/tools`/trace/Host 诊断可见。 |
| **DSH-ECO-02** | 真实 DSH 原 Agent `exec.agent` non-null：真实 UI allowed-once → 1 receipt/body1、reject → `APPROVAL_REJECTED`/body0；真实 agentless iCode 调用 ask → Host `APPROVAL_UNAVAILABLE` fail closed、无 guard/wrapper/body、原始错误在 trace 保留；`/tools` 可见显式“不支持 each-ask/请在 DSH 原标签”、bridge status approval 字段、logger 与 `agentless-ask` trace；guard/hook/body throw/attachments 语义沿用 t24 实测；iCode 沙箱边界仍按既有 UI/文档说明 | **pass 候选，但需 compat-architect/captain 评估合同措辞**：现实现是“无 Agent 时显式说明 each-ask 不支持并 fail closed，批准/拒绝/超时/取消安全语义可解释”，且 allowed-once 仅在 DSH 自身 Agent 路径可用；若合同必须要求 iCode 桥内展示/执行 DSH each-ask，则属产品边界不可达，需修订合同澄清或另立 agent-bound 桥需求，不能自动当全绿 | ① iCode 桥不携带 DSH Agent，故无法调用 DSH approval UI；真正在 iCode 批准后执行的是 iCode 原生审批，再调用 DSH policy pipeline（guard/hook 仍生效，DSH ask 会 fail closed）。② 已提交：是否接受 agentless fail-closed 边界作为 ECO-02 “明确禁止/说明”分支，或需要合同改写。③ DSH 服务本身无 each-ask 超时配置；本轮超时是真实 iCode 原生审批短配置 + 真实 DSH Agent 路径上的 controlled fixture answerer，透明区分。 |
| 其他 P0/P1（含 DSH-INT-34/BASE-09） | 本轮未改/未宣称升级 | 不适用 | DSH-INT-34 交互遍历归 t32；托管 native/release 门禁等由 captain/release 流程；不自动改 matrix/contract。 |

## 6. 本轮变更文件与提交边界

产品/测试变更：`src/boot.js`（输出桥发布修复/冻结、快捷键父桥缺失诊断）、`src/tools.js`（agentless each-ask status/trace/提示）、`src/views.js`（`/tools` 可见警告）、`tests/tools.test.js`、`tests/compat/wave1-transport-faults.test.js`、`tests/fixture-model.js`、`tests/fixtures/echo/index.js`（均仅测试环境/夹具生效）、新增 `tests/compat/probe-real-desktop-faults.mjs`、`tests/compat/probe-real-host-eachask.mjs`、`tests/compat/probe-real-host-approval-timeout.mjs`、本文。均为本地 commit（不推送）；最终 SHA、实际清洁快照计数与变更路径见完成报告。未纳入并发 t28 的 backend/tests/workflow/其他 owner 文档。
