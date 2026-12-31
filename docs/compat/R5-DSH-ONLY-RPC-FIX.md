# t38 R5-01/R5-02/R5-03 修复：DSH-only RPC 与 Connector watch 不再落错 worker

日期：2027-01-01（Asia/Shanghai）。基线：受支持 Node 24.22.3 + 真实 DSH Web/Desktop 0.4.0-rc.2 + clean iCode 0.43.0 + Chrome/Playwright。基于 t32 证据 `docs/compat/DSH-INTERACTION-RPC-EVIDENCE.md`（保留为历史，不改）与已提交探针 `tests/compat/probe-real-interactions.mjs`。本轮只改 `src/boot.js`、`src/index.js`、必要测试（`tests/compat/wave1-transport-faults.test.js`、获 captain 明确批准的 `tests/compat/probe-real-interactions.mjs` 旧缺陷期望更新）与本文；未改 backend/contract/matrix/roadmap/README/CHANGELOG/.github/其他 owner 报告/真实安装/profile，未推送。

## 1. 产品修复

### 1.1 R5-01 `src/boot.js` — DSH-only 交互 RPC 按类别显式拒绝

- 明确先放行 `shared` 原生 Host API：`settings/describe`、`pluginInventory/list`、`web/listProviders`、`directoryPicker/pick|list|createDirectory`、`remoteConnection/status` 仍原样走 DSH 原生 `/api/*`，不发 worker。
- `settings/mutate` 保留真实 iCode 主题/字号/语言路径：仅 `payload.args.ns ∈ ['ui-theme','locale']` 原样交还 Host 原生 `api/settings/mutate`（t32 实测 native-success 保持）；其它 ns（个性化推荐、显示代码工作视图等 DSH UI 偏好）进入显式拒绝。malformed body 返回 HTTP400，不落 worker。
- DSH-only 分类按方法/前缀：
  - `settings/*`（除已放行的 `settings/describe` 与 `settings/mutate ui-theme/locale`）：含 `settings/mutate` 其它 ns、`settings/update`（Agent 设新任务默认）。
  - `remoteConnection/*`，仅 `remoteConnection/status` 仍在 shared 原生白名单；`pairingRequests`、`loginUrl` 等其它远程连接操作全部显式拒绝。
  - 既有 `pluginManager/*`（`listBundles` 仍单独走 iCode worker，后端真实支持）、`account/*`、`connectorAccounts/*`、`connectors/*`、`mcpManager/*`、`cuaAccess/*`、`deviceHub/*`、`schedule/*`、`automation/*` 统一使用同一结构化拒绝。
- 拒绝响应（无任何网络/worker 调用）：

```json
{"type":"server-response","rpcId":"...","result":{"ok":false,"error":{
  "code":"gateway/invocation-unavailable",
  "message":"请在 DSH 标签使用<类别>（iCode 标签未提供 <method>；DSH 原标签不受影响）",
  "details":{"endpoint":"<method>"}
}}}
```

类别映射：`settings/*→DSH 设置`，`pluginManager/*→插件管理`，`connectors/*|mcpManager/*→连接器/自定义服务器`，`remoteConnection/*→远程连接`，`account/*→账号`，`connectorAccounts/*→连接器账号`，`cuaAccess/*→CUA 与电脑操作`，`deviceHub/*→设备中心`，`schedule/*→计划任务`，`automation/*→自动化任务`。不伪造 success/数据；`rpcOk:false`，无 `/icode/rpc`、无 `/api` 网络。
- 可读呈现：拒绝同时 `reportCapability('transport.denied', …)` 写集成诊断。对 `settings/*`、`remoteConnection/*`、`pluginManager/*` 交互类别，首次遇到时在 iCode 可见 notice 区显示同一可读消息（每类别去重，不刷屏）；启动期后台 `cuaAccess/*`/`deviceHub/*`/`schedule/*` 探测不弹 notice，避免健康启动噪声。iCode 自有配置/用量/模型仍走 `config/saveSettings`、`icode/*`、`agentPresets/list`、`credentials/describe`、`session/*` 等真实 worker 路径，未被拦截。

### 1.2 R5-02 `src/index.js` — DSH-only connector/MCP watch 在 streams 壳层显式禁用

- `disabledStream` 错误帧保持 `stubUnavailable` → `{type:'error',streamId,error:{code:'gateway/invocation-unavailable',message,details:{endpoint}}}`；消息统一去掉类别前多余空格，例如 `请在 DSH 标签使用连接器/自定义服务器（…）`。
- 新增 `dshOnlyStreamFeature(endpoint)`：`connectors/*` → 连接器/自定义服务器；`mcpManager/*` → MCP 服务器管理；其它 endpoint 返回 null。
- `streams()` 在 shell 已知流、`terminal/*`、`workspaceFiles/changes` 之后、`worker.open` 之前检查该分类。命中即 `throw disabledStream(endpoint, feature)`，由既有 `sinks.fail` 发显式 disabled error frame，**不调用 `worker.open`**，不会出现 `gateway/internal`/“iCode 未提供此事件源”内部错误。`connectors/watchServers` 及同类 connector/MCP watch 均覆盖。
- 保留真实 iCode 所需壳/worker 流：`remoteAccess/follow`、`pluginEvents/follow`、`deviceHub/presence`、`account/watch`、`connectorAccounts/watch` 五条自动消费壳流原字段不变；`cuaAccess/sessionApps`、`productAnalytics/watchPolicy` 仍为 t30 显式 disabled；`terminal/*`、`workspaceFiles/changes`、`sessionStatus/follow`、`workspace/follow`、`$events`、`session/follow`、`session/control` 等继续真实 worker。

## 2. 探针期望更新（captain 明确批准；严格门槛只保留/加强）

任务原要求“不改 t32 探针断言”，但原提交的 `tests/compat/probe-real-interactions.mjs` 把旧缺陷写成了逐案例必须出现的期望（如 :238-241 强制 settings/mutate 2 个 worker-error、:247 settings/update worker-error、:266-267 remote worker-error、:316/:325 connectors/watchServers gateway/internal worker error）。产品修复后这些旧断言必然失败，无法与“重跑原探针 exit0、violations0”同时成立。已向 captain 报告并获明确批准：把这些**旧缺陷期望**更新成新正确行为，不删案例、不放宽计数、不掩盖其他失败，旧报告保留历史；QA t33 可对照下表审“修复而非改测试蒙混”。

保留且加强的严格门槛：
- 全案例 `workerError=0`、`wsWorkerError=0`、`other/unknown/nativeError=0`；最终 `audit.violations.length` 仍决定 exit code，唯一通过条件 `violations===0`；每案例 `silentFakeSuccess.length===0`，任何被拒绝路径出现 worker success 仍记 `silent-fake-success`。
- 允许路径仍要求真实 native/worker 成功与 UI 证据（主题/字号 native 成功、模型提供商对话框不提交凭据、listBundles worker 成功、pluginInventory native 成功、终端/目录/工作区/归档/停止生成真实成功）。
- transport log 增记 `error.details`，WebSocket error 增记 `details`，audit attempts/wsErrors 输出保留 details；新期望逐项断言 `code==='gateway/invocation-unavailable'`、`details==={endpoint:<exact>}`、`destination==='none'`、`rpcOk:false`、`error` 以具体类别“请在 DSH 标签使用…”开头并含 exact endpoint；WS 断言显式 code/message/details 且不得出现 worker event-source 错误。
- 新拒绝消息使既有 inspect/scanImports/Agent 默认设置 UI 实测文案改变，相应断言从旧后端“此功能需要切换至 DSH…”/旧通用 deny 文案改为新的更具体插件/设置/连接器文案；仍断言无 `install`/凭据提交、UI alert 可读。

## 3. 真实 DSH Web 实测：旧期望 → 新期望 → 产品行为

命令：受支持 Node v24.22.3 + 真实 bundled DSH Web 0.4.0-rc.2 + clean iCode 0.43.0 + Playwright/Chrome；`node tests/compat/probe-real-interactions.mjs`（隔离临时 profile，opt-in connectors bundle 仅测试 profile 启用）。

### 3.1 修复前（t32 报告保留）与修复后总计

| 指标 | 修复前原探针（t32 报告） | 修复后新探针 run1 / run2 |
| --- | --- | --- |
| 退出码 | **1**（旧断言/违规） | **0 / 0** |
| 案例 | 15（首案例旧断言即停） | 15/15 `INTERACTION_CASE_OK` 全过 |
| 总 attempts | 589 | 573 / **589**（run2 与旧总计一致；run1 启动竞争观测较少但每案例期望仍全过） |
| nativeSuccess / workerSuccess | 134 / 381 | 132 / 379；**134 / 381** |
| deniedExplicit | 69 | 62；**74**（旧 69 + 5 个改走显式拒绝） |
| workerError / nativeError / unknown | 5 / 0 / 0 | **0 / 0 / 0**（两次） |
| wsItems / wsDisabledExplicit | 246 / 2 | 246 / **7**（新增 5 次 connectors/watchServers 显式 disabled） |
| wsWorkerError / wsOtherError | 5 / 0 | **0 / 0**（两次） |
| silentFakeSuccess | 0 | **0**（每案例断言；violations 无 silent-fake-success） |
| violations | 10 | **0 / 0** |

run1：exit0 106.3s，`INTERACTION_SUMMARY … {attempts:573,nativeSuccess:132,deniedExplicit:62,workerSuccess:379,workerError:0,nativeError:0,unknown:0,wsItems:246,wsDisabledExplicit:7,wsWorkerError:0,wsOtherError:0,violations:0}`、`INTERACTION_AUDIT_OK`。run2：exit0 106.5s，`attempts:589,nativeSuccess:134,deniedExplicit:74,workerSuccess:381,workerError:0,nativeError:0,unknown:0,wsItems:246,wsDisabledExplicit:7,wsWorkerError:0,wsOtherError:0,violations:0`、`INTERACTION_AUDIT_OK`。

### 3.2 逐案例对照（旧缺陷期望 → 新期望 → 实际）

| 案例 | 旧探针期望（缺陷） | 新探针断言（正确行为） | 修复后真实输出/UI |
| --- | --- | --- | --- |
| 1 settings 通用：主题/字号/个性化推荐/显示代码工作视图 | 2× settings/mutate native-success；另 2× `worker-error`；UI 仅 `保存失败，请重试` | 2× native-success 保持；2× settings/mutate `denied-explicit`、destination none、code gateway/invocation-unavailable、details.endpoint settings/mutate；0 worker-error；UI 仍可有 DSH 通用失败但必须出现 iCode 可见 notice | attempts 8 = native4 + **denied2** + worker-success2；主题深色/15px 真实生效；两次非允许 toggle 均无 worker 网络；`.di-notice[role=alert]` 可见 `请在 DSH 标签使用DSH 设置（iCode 标签未提供 settings/mutate；DSH 原标签不受影响）`；DSH 自身按钮文案仍 `保存失败，请重试`（限制见 §4） |
| 2 settings/update：Agent 设新任务默认为 Q&A | 1× worker-error；UI alert `此功能需要切换至 DSH：settings/update` | 1× `denied-explicit` code gateway/invocation-unavailable/details endpoint/无 worker；UI alert 显示新可读消息；默认仍 Code | attempts 3 = worker-success2 + **denied1**；alert/body 显示 `请在 DSH 标签使用DSH 设置（iCode 标签未提供 settings/update；DSH 原标签不受影响）`；`新任务默认 Code` 未变；另有 iCode notice |
| 3 模型提供商对话框 | 不提交凭据/无 attempts | 原严格断言保持 | attempts0，对话框字段可见，未提交秘密 |
| 4 远程连接组 | deviceHub/list explicit denied1；pairingRequests/loginUrl 各 1× worker-error；UI 泛化 | 三者全 `denied-explicit` 无 worker；pairingRequests/loginUrl code gateway/invocation-unavailable、details exact endpoint、message `请在 DSH 标签使用远程连接…`；可见远程 notice | attempts 3 全 denied：remoteConnection/pairingRequests、deviceHub/list、remoteConnection/loginUrl；无 worker 错；UI 仍有通用 `无法加载申请，请重试以刷新列表`/`无法加载设备列表`，但 iCode visible notice 显示 `请在 DSH 标签使用远程连接（iCode 标签未提供 remoteConnection/pairingRequests；DSH 原标签不受影响）` |
| 5 插件打开/刷新重试 | listPlugins denied2 + listBundles worker3 + pluginInventory native2；WS connectors worker-error；UI 仅 `未能加载全部插件`/`刷新失败，请重试` | 同真实允许成功保持；listPlugins denied-explicit code/details endpoint；WS connectors/watchServers 显式 `gateway/invocation-unavailable`+details+连接器 guidance、0 worker；仍需 DSH 通用文案但须有 iCode `请在 DSH 标签使用插件管理` notice | attempts7 = denied2 + worker-success3 + native-success2；WS explicit disabled（见下行）；`visibleGenericAlerts:["未能加载全部插件","请在 DSH 标签使用插件管理（iCode 标签未提供 pluginManager/listPlugins；DSH 原标签不受影响）关闭","刷新失败，请重试"]`；插件页 native DSH 文案仍泛化（§4 R5-03） |
| 6 插件→添加输入安全包名→安装意图 | registries/inspect denied explicit；UI 显示旧 deny 文案；install 不可达 | 同拒绝且 code/details endpoint、message 具体插件管理；UI 文本/alert 更新为 `无法获取插件信息：请在 DSH 标签使用插件管理（iCode 标签未提供 pluginManager/inspect…`；无 install/无 worker-error | attempts7 = denied4 + worker-success2 + native-success1；inspect message 精确；alert 可见新具体提示；未出现 pluginManager/install |
| 7 插件→连接器→飞书详情→安装 | registries/inspect denied；旧文案；无 install | 同上新具体 inspect 文案/alert、无 worker-error/无 install；飞书详情真实渲染 | attempts6 = denied3 + worker-success2 + native-success1；alert 显示 `无法获取插件信息：请在 DSH 标签使用插件管理…pluginManager/inspect`；未安装 |
| 8 Connectors→添加 MCP 服务器对话框 | 预期 WS connectors/watchServers `gateway/internal` + error “iCode 未提供此事件源”；UI 泛化 `无法读取自定义服务器` | WS 必须为 `gateway/invocation-unavailable`、details endpoint、error 以 `请在 DSH 标签使用连接器/自定义服务器` 开头并含 endpoint；不得有 worker 事件源错；fetch 仍0；DSH UI 泛化文案如实保留 | WS frame `{endpoint:'connectors/watchServers',code:'gateway/invocation-unavailable',error:'请在 DSH 标签使用连接器/自定义服务器（iCode 标签未提供 connectors/watchServers；DSH 原标签不受影响）',details:{endpoint:'connectors/watchServers'}}`；attempts4 = denied(listPlugins)1+worker-success2+native1；无 connectors/mcp fetch；DSH native UI 仍显示 `无法读取自定义服务器`（§4 限制） |
| 9 Connectors→导入 MCP 服务器 | WS gateway/internal worker error；scanImports denied 旧文案 | scanImports denied-explicit code gateway/invocation-unavailable/details endpoint connectors/scanImports/message 具体连接器；WS explicit disabled；UI alert 新具体消息；0 worker事件源错 | attempts5 = denied2 + worker-success2 + native-success1；scanImports 错误 `请在 DSH 标签使用连接器/自定义服务器（iCode 标签未提供 connectors/scanImports；DSH 原标签不受影响）`；UI `未能列出可导入的服务器：请在 DSH 标签使用连接器/自定义服务器（iCode 标签未提供 connectors/scanImports…`；WS explicit disabled 同上 |
| 10 终端新建 | terminal/environment/shells/create worker-success、terminal/retain+attach流、真实 items | 全部原断言保持，不被新 DSH-only 分类误拦 | worker-success3、wsItems8、opens terminal/retain+attach、真实 pwsh 提示可见 |
| 11 添加工作区 | workspace/create + session/create worker-success、真实目录可见 | 原断言保持 | worker-success5、真实 extra-folder UI |
| 12 工作区编辑加文件夹保存 | checkResources/updateEnvironment worker-success、浮层可见、无保存失败 | 原断言保持 | worker-success2、对话框内容正确、已关闭 |
| 13 归档所有会话 | archiveAllSessions worker-success + UI 已归档 | 原断言保持 | worker-success1、真实归档提示 |
| 14 生成中/停止生成 | session/prompt、session/cancel、sessionStatus/mark worker-success；schedule/catalog denied；cuaAccess/sessionApps显式禁用 | 原断言保持，cuaAccess disabled 新无空格消息仍 code/details明确 | worker-success6 + denied1；wsItems44；wsDisabled endpoint cuaAccess/sessionApps code gateway/invocation-unavailable details endpoint；真实“已停止” |
| 15 工作区重命名 | workspace/rename worker-success、UI sample-t32、无保存失败 | 原断言保持 | worker-success2、UI selected sample-t32 |

## 4. R5-03 插件/设置/连接器 UI 明确性调查（不修改 DSH UI）

读取实际打包 0.4.0-rc.2 客户端实现并对照真实运行 DOM/alert：

- **插件管理 `dsh-client-ui-plugin-manager/client.js`**：`read()` 并发 `listBundles`/`listPlugins`；`if(!bundles.ok||!plugins.ok)` 后查 `pluginInventory.list()`，若 inventory.ok 且 `managementAvailable!==true` 显示 `unavailable` 专用文案，否则仅 `patch({status:'error'})`；error 视图固定 `t('error')`=`未能加载全部插件`，重试固定 `t('refreshError')`=`刷新失败，请重试`。它不读取 `result.error.code/message`，也不按 code 分支。因此**单靠 gateway error shape/message 无法让该 DSH 原生视图显示具体插件管理提示**（false limitation），改成 success 伪造数据会违反安全/不伪造，未做。最小插件侧实现：`boot.js` 对首次 `pluginManager/*` deny 额外发 `window.dshIcode.notice(message)`，真实最终 DOM alerts 已同时出现 `未能加载全部插件`（DSH 原生）与 `请在 DSH 标签使用插件管理（iCode 标签未提供 pluginManager/listPlugins；DSH 原标签不受影响）`（iCode 可见提示）。`pluginManager/inspect` 与 `connectors/scanImports` 所在安装/导入 view 原本会显式消费 `{message}`，新具体消息真实显示在 alert（案例6/7/9）。
- **Connectors 自定义服务器 `dsh-client-ui-connectors/client.js`**：`watchServers` stream 状态出错时 `state.status==='error'`，组件固定渲染 `t('loadFailed')`=`无法读取自定义服务器` / `useRetryNotice(...)`，不显示 gateway message；WS frame 已改为明确 `gateway/invocation-unavailable` + `details.endpoint` + 连接器/自定义服务器指引，协议/诊断显式，但 DSH 原生连接器页仍泛化（false UI limitation，未改 DSH UI）。`scanImports` 拒绝的导入对话框则直接显示新具体 message。
- **设置通用 UI**：个性化推荐/显示代码工作视图 toggle 的真实 DSH UI 仍显示 `保存失败，请重试`（组件使用 locale 固定 `developerTools.error`）；iCode 可见 notice 同步给出 `请在 DSH 标签使用DSH 设置（…settings/mutate…）`，传输 log code/details readable，无假成功。Agent 默认设置 alert 本身显示 gateway message `请在 DSH 标签使用DSH 设置（…settings/update…）`。
- **远程连接 UI**：真实页面仍显示通用 `无法加载申请，请重试以刷新列表`/`无法加载设备列表`；iCode 可见 notice 给出 `请在 DSH 标签使用远程连接（…remoteConnection/pairingRequests…）`；`loginUrl` 同样显式拒绝且不 worker。

结论：R5-03 的 DSH 原生插件列表文案不可经 error shape 改变（false limitation），但通过 iCode notice 在不修改 DSH UI、不伪造数据前提下提供具体“请在 DSH 标签使用插件管理”可见提示；inspect/scanImports 原生视图直接显示新具体消息。连接器 watch 与通用设置/远程 UI 仍泛化文本，但协议/notice/传输诊断明确，均已如实记录。

## 5. 回归测试、离线与真实运行

环境：`$nodeDir="$env:TEMP\t4\node2422\node-v24.22.3-win-x64"; $env:PATH="$nodeDir;$env:PATH"`；`PLAYWRIGHT_MODULE=%APPDATA%\npm\node_modules\@playwright\cli\node_modules\playwright-core`；`CHROME_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe`；真实 DSH Web/CLI 0.4.0-rc.2、iCode 0.43.0、Playwright/Chrome；fixture 隔离。

| 命令 | 退出码 | 实测 |
| --- | ---: | --- |
| `node --test tests/tools.test.js tests/compat/wave1-transport-faults.test.js` | **0** | 21/21 pass；新增 VM `R5-01`：settings/mutate 非 theme/locale、settings/update、remoteConnection 两方法、pluginManager/connectors/mcpManager 全为 gateway/invocation-unavailable+details.endpoint+无 native/worker 网络+可见 notice 每类别一次；`settings/mutate ui-theme/locale`、settings/describe、remoteConnection/status、pluginInventory/list、web/listProviders、directoryPicker/pick 仍 native；agentPresets/list、config/saveSettings、pluginManager/listBundles 仍 worker；新增 VM `R5-02`：connectors/MCP watch 分类 disabled error，5 壳流/cua/product/terminal/workspace/session 流不被误拦。 |
| `node tests/compat/probe-real-interactions.mjs`（旧缺陷期望更新后，Node24.22.3） | **0 / 0** | 连续 2 次 exit0（106.3s / 106.5s）；15/15案例、violations0、workerError0、wsWorkerError0、silentFakeSuccess0；run2 attempts589 native134 denied74 worker381 wsItems246 wsDisabledExplicit7。 |
| `node tests/compat/probe-real-transport.mjs` | **0** | 20.6s；`REAL_TRANSPORT_ALLOWLIST_OK attempts41 shared4 denied8 rpc13`、`REAL_TRANSPORT_OK stubs7`；启动基线41保留、共享/拒绝/worker allowlist不回归，7 stub 语义保持。 |
| `node tests/web.js`（standard） | **0** | 26.9s；真实 DSH+iCode chat、工具审批/拒绝、reload、CLI 导入续聊全过，no page errors。 |
| `node tests/run-web.js admin` | **0** | 42.2s；真实 iCode 插件/命令/skill/hook 安装与 reload 全过；新 notice 不破坏 DSH 插件交互。 |
| `node tests/run-web.js support` | **0** | 29.5s；真实 diff/rollback/settings hooks 通知等全过。 |
| 干净提交快照 `npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline`（系统 Node24.12 诊断） | **0** | passed8 failed0 warnings1（node-policy 显式 WARN）skipped0；static-js88、static-python35、package-build **245 ZIP / 244 tgz**、package-reproducible 两次 SHA-256 一致、tests-core13/13、tests-ci9/9。 |
| 干净提交快照 `node scripts/ci/verify.mjs --suite wave1` | **0** | passed13 failed0 warnings1 skipped0；client-guards13、platform8、icode-native5、evidence10、**transport-faults 13/13（新增 R5-01/R5-02 VM）**、离线9项 PASS（245 ZIP/244 tgz）。 |

说明：旧 t32 探针未更新前在产品修复后运行 exit1 是因旧案例断言仍强制 worker-error（第一个失败在旧 case1 期望，不是新 violation）；经 captain 批准更新旧期望后 exit0。未改旧报告 `DSH-INTERACTION-RPC-EVIDENCE.md`，其统计保留“修复前”事实。

## 6. 残余与非目标

- 未重派 GitHub 托管 native；t37 将在最终 HEAD 真实验证 hosted Web/全量；本轮真实探针为开发机受支持 Node+真实安装隔离环境。
- 未重跑完整23浏览器组（上一 t36 基线23/23）；本轮跑真实 transport、standard、admin、support、interaction 全15案例与 VM/offline/wave1，覆盖受影响 DSH 外壳路径；更广 Desktop 交互归 QA t33/full 后续。
- DSH 原生 UI 忽略 gateway message 的视图（插件列表、Connectors 自定义服务器 loadFailed、通用设置 toggle、远程连接列表）保持泛化文本；插件/设置/远程由 iCode 可见 notice 补充具体指引；Connectors WS 仅协议帧明确，无法从 Host streams 注入 frame 外 notice；不修改 DSH UI、不伪造成功。
- iCode 0.43 对部分 DSH-only UI 操作仍不会真实执行（主题/字号原生成功，Agent 默认仍 Code，安装/凭据未提交），符合“禁用/请去 DSH”边界；R5-01/02 关闭产品落错 worker 缺口，DSH-INT-34 完整全交互状态由 QA 独立复验决定，不在本报告自动提升 matrix。
- `disabledStream` 类别文字空格统一后，t30 两 disabled 流消息变为“请在 DSH 标签使用CUA 会话应用列表/productAnalytics …”，语义/code/details/端点为同值；t30 probe-real-transport rerun exit0 已证兼容。

## 7. 提交文件与最终复核

- `src/boot.js`（DSH-only RPC 分类、结构化 gateway error/details、类别可见 notice、shared/worker 白名单保持）
- `src/index.js`（connector/MCP streams 显式 disabled frame、`disabledStream`/`dshOnlyStreamFeature` 可测试导出）
- `tests/compat/wave1-transport-faults.test.js`（R5-01/R5-02 VM 回归）
- `tests/compat/probe-real-interactions.mjs`（captain 批准：旧缺陷期望更新为严格新行为，记录 details；不改门槛/不删案例）
- `docs/compat/R5-DSH-ONLY-RPC-FIX.md`（本文）

本地提交不推送；最终 SHA 与变更路径见完成报告。最终 SHA 的临时 detached clean worktree（排除并发未提交文件、随后已删除）实跑：offline **exit0**（passed8 failed0 warnings1 Node24.12 WARN skipped0；static-js88/static-python35/245 ZIP/244 tgz/可重复摘要一致/tests-core13/tests-ci9）；wave1 **exit0**（passed13 failed0 warnings1 skipped0；transport-faults13/13）。未改 `backend/`、contract/matrix/roadmap/README/CHANGELOG/`.github/`/其他 owner 报告/`DSH-INTERACTION-RPC-EVIDENCE.md`。
