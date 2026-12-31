# Wave 1 客户端、传输与私有全局故障证据（t25 / Round 4）

日期：2027-01-01（Asia/Shanghai）。范围：只补 t21 Round3 中客户端、传输、故障注入类证据缺口，并新增本报告。**不改合同 `contract.md`、`matrix.json`、`roadmap.md`、README/CHANGELOG、`VERIFICATION-WAVE1-ROUND3.md`、`WAVE1-DSH-REALEVIDENCE.md` 或其他 owner 报告；不把任何 blocked 行直接写成 verified。** 本报告中的“可转 pass 候选”只表示证据已覆盖该行合同/验收文本、可供独立 QA 复核升级；最终状态由 QA/矩阵 owner 判定，实现者不自批。

本轮同时修复了真实 iframe/真机故障注入发现的实现缺陷（全部在 `src/`，有回归），其余未覆盖边界如实列在各合同项“仍 blocked 原因”。

## 0. 逐合同 ID 结论

| 合同 ID | t21 → t25 建议 | 本轮证据 | 仍 blocked 原因（若有） |
| --- | --- | --- | --- |
| **DSH-INT-14** | blocked → **可转 pass 候选（QA 复核）** | `wave1-evidence` 已有真实 `apply()` route/owner/HTML/CSP/503；本轮 `wave1-transport-faults` 新增 `webServer.register` 缺失/抛错、`readResource` 缺失/抛错/非 HTML/无 headers 的故障注入：Host 激活不抛、其余 HTTP route 仍注册、每次降级 `logger.warn` 可读；真实 Web/Desktop 最终回归见 §8。 | 诊断是 Host logger 告警而非 iCode UI 条目；若独立 QA 要求 UI 可见诊断则仍须补。 |
| **DSH-INT-15** | blocked → **可转 pass 候选（QA 复核）** | 真实 owner cookie 连接 `ws://…/icode/api/remote.mux` 建立；真实 iframe DSH 客户端自身开 10 帧/收 13 帧；无 cookie **401**；23 MiB under-limit 帧被接受并回 `baseline`；>24 MiB 被拒且未产生 item；非法 JSON 1007、binary/缺 streamId/重复 streamId 1008、未知 type 被忽略后连接仍可用；错误 upgrade 路径被拒。`registerUpgrade` 缺失/抛错单元注入：其余 route 保留、logger.warn 可读、不崩。 | 真实超限关闭观察为 1006（异常断开，未产生 item），不是理想 1009；仍证拒绝语义。真实 Desktop 网络级未单独抓包（最终真实 Desktop 正常回归）。 |
| **DSH-INT-19** | blocked → **仍 blocked** | 真实 iframe DSH 客户端自动订阅并消费 iCode stub 的 5 条：`remoteAccess/follow`、`pluginEvents/follow`、`deviceHub/presence`、`account/watch`、`connectorAccounts/watch`，无 pageerror；owner WS 实测 7 条 stub 均回合法 JSON 帧。 | `cuaAccess/sessionApps`、`productAnalytics/watchPolicy` 在本启动基线未自动订阅；显式 args-less 调用真实 DSH Host 分别回 `gateway/arguments-invalid`（缺 sessionId）与 `gateway/invocation-unavailable`，iCode stub 却回 `[]`/`false`，非“真实帧兼容”也非显式“请在 DSH 标签使用”错误。`account/watch` shape 兼容但 links 填空白 string，真实 Host 给平台 URL（内容不同，不谎称相同）。未逐页真实操作账号/插件/连接器/CUA 外壳页。 |
| **DSH-INT-25** | blocked → **可转 pass 候选（QA 复核）** | 真实 iframe require 捕获 **371** 导出并归档快照（keys SHA-256 `acca7fe5…`），iCode 使用 **37/37** 实际存在；发现 `Button` 是 `React.forwardRef` 对象（`$$typeof/render`）被旧适配器误报缺失并修复。真实 DSH loader 单独删 37 个被用导出逐个：每次仅报缺失该 1 项、无 uncaught/slot crash、受影响图标/菜单真实降级 DOM、返回 DSH 原标签均可用。真实基线修正后 `ui.primitives` 诊断为空。 | 无（仍保留直接 require，但精确锁定 `engines.dsh=0.4.0-rc.2` 且快照归档/每次升级需重跑；最终由 QA 判断）。 |
| **DSH-INT-27** | blocked → **仍 blocked** | 真实基线：DSH 客户端可选服务缺失（`sessionPanelActivities`/`sidebarRightTabs`/`sidebarRight`/`commandUi`/`workspaceFiles`/`sessions`/`uiWorkspace`）各有可读诊断且真实 iframe UI 正常；VM 对 `ctx.slots.inject` 每个被用 slot 族逐一缺失：仅跳过该族注册，不抛、不丢其他族条目。真实 primitives 删除下标题/菜单/Fallback 正常工作。 | **逐 slot 缺失/改名的显式可见诊断尚未实现**（见 R4-GAP-27；VM 中只观察到跳过注册，没有对应 `reportCapability`/警告）；真实逐 slot 改名注入与截图/DOM 清单未做。 |
| **DSH-INT-32** | blocked → **仍 blocked（大部分已补真实/VM 覆盖）** | 真实 Web 故障注入与 VM 矩阵见 §5：`fetch`、`localStorage`、原生 anchor click、Desktop parent transport/picker/hostPaths/shortcut subscribe 都有降级证据；真实正常形状固定：`__DSH_TRANSPORT__` keys `[fetch,streamBaseUrl]`→`…/icode/`、`__DSH_FILE_UPLOAD__` keys `[fetch]`、`dshIcode`、Storage 前缀隔离。 | 仍缺**真实 Desktop** 进程内逐项移除/改形 `parent.__DSH_TRANSPORT__`/`__DSH_DIRECTORY_PICKER__`/`__DSH_HOST_PATHS__`/`dshDesktop` 的注入（本轮为严格受限 VM）；以及真实 iframe 去掉/改形 `__DSH_FILE_UPLOAD__`、自身 `__DSH_TRANSPORT__.fetch` 后上传/连接的可见降级；`__ModuleLoader__` 仅 QA VM + 真实单导出代理，未真实移除 loader。 |
| **DSH-INT-33** | blocked → **可转 pass 候选（QA 复核）** | 真实 iframe 子文档注入（outer 不动）：`fetch` undefined/string → 可读提示、面板移除、外层 DSH root `inert=false`、原标签可操作；`localStorage` undefined/getter 抛错/运行时方法抛错 → iCode 仍加载、DSH inner 无 console error、内存 Storage roundtrip/key/length 可用、存储诊断可见；原生 anchor `click` 缺失/抛错 → 导出点击不抛、通知可见、href 仍只重写 iCode export；DSH 外层既有非 `dsh-icode:` 键值前后不变；VM export HTTP 503/Markdown RPC 失败显示可读通知，非 export 点击不改写/异常保持。 | “导出路由改名”未做真实 DSH 改名注入（仅 HTTP 503/RPC 失败与错误路径不匹配）；真实上传/原 DSH 下载全量仍依 t21 full 历史（最终本轮重跑真实 Web 标准与 Desktop）。 |
| **DSH-INT-34** | blocked → **仍 blocked（启动操作集全录）** | 真实 iframe 启动捕获 DSH 外壳 **41 次** `__DSH_TRANSPORT__.fetch`：shared 4 个实际到原生 `/api/*` 且 200；denied 8 个实际回明确“请在 DSH 标签使用”且无网络落到 `/api`/`/icode/rpc`；其余 13 个实际到 `/icode/rpc` 且后端有具体成功结果；真实 iframe 网络记录 `/icode/rpc` 14 个方法（含 iCode 自身 `icode/buddy`）。详见 §6。 | 仅覆盖真实启动路径（设置 describe、插件 inventory/list、providers、models/credentials/presets/dynamic runner/workspace initialize/session list+create/commands/skills、cua/device 拒绝）。未真实遍历设置各组 mutate、插件管理非 listBundles 动作、Connectors/MCP、终端新建/重连、文件选择器、工作区 Edit/Folder、会话停止/归档等交互操作集；升级重跑契约未建。 |

未列入本次范围的 `DSH-INT-16/20/31/37` 等 t21 pass 行未被本报告降级或改写；F-01..F-06 不重开；旧/未来版本真实整进程加载、Node26 native full 不属 t25，仍留 t26/t28 与 QA，不在本报告冒充。

## 1. 本轮改动（全部 in-scope；未提交/未推送）

| 路径 | 类型 | 说明 |
| --- | --- | --- |
| `src/client.js` | 修复 | `loadUi` 接受 React 组件类型对象（`$$typeof`/`render`）用于 `Button/Tooltip/Menu/UserMessageBubble`；icons/writeClipboard 仍函数；真缺失继续 fallback+诊断。 |
| `src/boot.js` | 修复 | fetch 缺失/非函数早期可读退出；Storage 前缀包装+内存降级；fetch/anchor 导出守护及失败通知；Desktop parent transport/picker/hostPaths/shortcut 形状守卫；外层 iframe load 失败（Web+Desktop）移除并返回 DSH。 |
| `src/index.js` | 修复 | Host `webServer.register`/`registerUpgrade` 逐项安全注册；`readResource` 缺失/抛错/返回畸形文档 warn+503，不中止其他功能。 |
| `tests/compat/wave1-transport-faults.test.js` | 新增 | 10 项纯 Node/VM 证据（client forwardRef、boot 私有全局/Desktop 形状、Host route API、逐 slot 缺失）。默认 Node 与受支持 Node 均通过。 |
| `tests/compat/probe-real-client-faults.mjs` | 新增手动真机探针 | 真实 iframe loader 捕获 require；371 导出快照比对；37 个单导出删除逐个真实页面。 |
| `tests/compat/probe-real-boot-faults.mjs` | 新增手动真机探针 | 真实 iframe 子文档 fetch/localStorage/anchor 故障 7 场景 + 基线；外层 DSH 存储/标签保护。 |
| `tests/compat/probe-real-transport.mjs` | 新增手动真机探针 | 真实 iframe CDP WS 帧、41 次 transport 尝试对照网络、Node ws owner/non-owner/大帧/拒绝、7 stub 与真实 Host shape 对照。 |
| `tests/compat/snapshots/dsh-0.4.0-rc.2-primitives-exports.json` | 新增归档 | 真实 0.4.0-rc.2 运行时导出快照 371 keys、SHA-256、37 个 iCode 使用导出与观测类型。 |
| `docs/compat/CLIENT-TRANSPORT-EVIDENCE.md` | 新增 | 本报告。 |

未修改既有 QA 测试 `tests/compat/wave1-client-guards.test.js`、`wave1-platform.test.js`、`wave1-icode-native.test.js`、`wave1-evidence.test.js` 的断言；未改 t24 的 `src/tools.js`/`tests/fixture.js`/`fixtures/echo`/其 probes；未改 out-of-scope 文件。真实探针只启动 `tests/fixture.js` 临时 profile，不改真实用户 profile/安装包。

## 2. 本轮发现并修复的真实缺陷

- **R4-F01（DSH-INT-25，真实基线误报/降级错误）**：真实 DSH 0.4.0-rc.2 `@deepseek-ai/dsh-client-ui-primitives/client` 有 371 导出，`Button` 存在但为 `React.forwardRef` 返回对象 `{$$typeof,render}`；旧 `loadUi` 只认 `typeof==='function'`，真实 iframe `integration()` 报 `ui.primitives 缺失导出 1/37（Button）` 并全局退回内置按钮。已修 `isExport` 接受组件对象；修复后真实基线 `ui.primitives=[]`，真实图标 DOM `data-icon="dsw-icon-ellipsis-outline-medium"` 为真实 `<use>` 而非 fallback；删除 Button 仍正确回退诊断 1/37。回归：`tests/compat/wave1-transport-faults.test.js` 首项、真实 client probe。
- **R4-F02（DSH-INT-32/33，高；真实白屏/inert）**：真实 iframe 子文档无 `fetch`（undefined 或非函数字符串）时旧 boot 在 `window.fetch.bind` 抛未捕获，`window.dshIcode` 未建立，Web `panel` 未校验 `isIcode` 留在 DOM 且外层 `#root.inert=true`、无 notice → iCode 空白且 DSH 原标签不可用。`localStorage` getter 抛 SecurityError 同类。已在 isIcode 开头对 fetch 做可读 `__DSH_ICODE_BOOT_PROBLEM__` 早退；外层 load 检查扩展到 Web+Desktop：移除 iframe、`activate('dsh')`、显示可读 notice。真实探针：pageErrors `[]`、panel false、rootInert false、notice 精确可读。
- **R4-F03（DSH-INT-33，中高；Storage 故障污染 inner DSH）**：`localStorage` undefined/形状坏/方法抛错时旧 boot 建出调用空 raw 的包装器，iCode 对象虽建立但 DSH inner 多个 snapshot store rehydration 报错（`Cannot read properties of undefined (reading 'getItem')`/`broken getItem`）。现在 raw 读取/可用性 try/catch，写读删/keys/clear 失败时切到本页面内存镜像并 `storage` 诊断一次；真实探针 3 个 Storage 故障场景 pageErrors/consoleErrors 均为空、inner 正常装载会话/布局键、显式 `t25-roundtrip` 可读写、`length/key` 可用。
- **R4-F04（DSH-INT-33，中；anchor 导出点击）**：原生 `HTMLAnchorElement.prototype.click` 缺失或抛错时旧代码 `clickNative.call` 抛 `Cannot read properties of undefined` 或裸异常。现在缺 primitive 记录 `download.anchor` 诊断+点击通知，抛错被捕获并通知“iCode 导出下载失败…”，非 export anchor 保持原生结果/异常；实时通知只作用于 iCode iframe。真实探针两场景点击不抛、href 精确改到 `/icode/session.export`、通知可见。
- **R4-F05（DSH-INT-14/15，Host route API）**：直接 `ctx.webServer.register/registerUpgrade` 在方法缺失/抛错时会让 `apply()` 中止；现在逐项 `safe()` 捕获并记录 `webServer.<method>` logger.warn，其他 route 继续；`readResource` 缺失/抛错/返回畸形文档返回 503 并 warn；真实正常响应不变（真实 Web/Desktop 回归）。
- **R4-GAP-27（仍未关闭）**：`ctx.slots.inject` 在 slot 族缺失时只静默跳过注册，没有逐 slot 的 `reportCapability`/可见提示。单元测试记录每族只丢失自身条目、不抛不丢其他；但按合同“缺失/改名时对应 UI 降级并提示”，提示缺口仍使 DSH-INT-27 blocked。
- **R4-OBS-19（观察，未改产品）**：见 §4 七 stub 对比，两个 stub 与真实 Host 错误语义不同、account links 内容不同；未在本轮改 stub 以免未经 QA 改变外壳行为，记录为 DSH-INT-19 blocked 原因。

## 3. DSH-INT-25：真实导出快照与逐导出删除

归档 `tests/compat/snapshots/dsh-0.4.0-rc.2-primitives-exports.json`：

- 采集方法：受支持 Node v24.22.3 + 真实安装 bundled DSH Web/Desktop 0.4.0-rc.2 + 真实 iCode 0.43.0 + Chrome + Playwright-core 1.66.1；`addInitScript` 包装 DSH 自己 live `window.__ModuleLoader__.load` 的 `dsh-icode` 注册，保存 DSH 传给插件的 `require`，只在真实 iCode iframe 内 `require('@deepseek-ai/dsh-client-ui-primitives/client')` 取导出键，不修改安装包。
- 结果：模块实际导出 **371** keys（排序 JSON 规范化 SHA-256 **`acca7fe5b1ca3be29ac1169c8aa5a4e03691a999450f5093e2f04791e18cac82`**）；iCode `loadUi` 使用名单 **37** 个全部存在（37/37）；观测类型：`Button` `typeof object`、`isObject=true`、`forwardRef=true`、`hasRender=true`，其余 36 个 `typeof function`。合同旧文案“37/41”以真实运行时为准记录为 371 总导出、37 所需导出；不虚构 41。
- 真实逐删除探针 `probe-real-client-faults.mjs`：每个被用导出一个**新页面/新 iframe**，通过 DSH 真实 require 代理只移除该 key，不替换产品源码。37/37 全部：
  - `integration()` 恰有一条 `ui.primitives`：`缺失导出 1/37（<name>），已使用内置控件/备用图标`；
  - `pageErrors=[]`、console 无 `slot entry crashed`/`slot item crashed`；
  - iFrame `dshIcode.isIcode=true`、外层 DSH root 存活；点击可见 `.di-tabs [data-backend=dsh]` 返回原标签后 `rootInert=false`、`panelHidden=true`，DSH 原界面可操作。
  - 代表 DOM：`IconEllipsisOutlineMedium` 删除后 `.di-more svg` 是 fallback `<svg viewBox="0 0 24 24" width="14" height="14"><circle …></circle><path d="M9 12h6" …></path></svg>`；`Menu` 删除后点击 `.di-more` 出现 fallback `[role=menu] button[role=menuitem]` 列表 `iCode 设置/DSH 工具/钩子记录/调试事件/日志/指南`；真实基线相同位置为 `<svg …><use href="#dsw-icon-ellipsis-outline-medium">`（真实导出生效）。
- 输出：`REAL_CLIENT_BASELINE_OK {isIcode:true,uiPrimitives:[],buttonReal:{type:object,isObject:true,forwardRef:true,hasRender:true},…}`；`REAL_CLIENT_FAULTS_OK {node:"24.22.3",exported:371,keysSha256:"acca7…",required:37,singleExportRemovalsPassed:37,allReturnedToDsh:true}`，exit 0。归档快照仅代表本机已安装 0.4.0-rc.2；升级必须重跑。

## 4. DSH-INT-19/34：真实 iframe WebSocket、stub 对照与 allowlist 审计

真实探针 `probe-real-transport.mjs`（同一受支持 Node/真实 DSH/Chrome 隔离环境）用 CDP `Network.webSocket*` 抓真实 iframe 连接：

- 真实 DSH inner client 在 iframe 建立 `ws://127.0.0.1:<port>/icode/api/remote.mux`，本次启动 sent **10** / received **13** JSON 帧；自动订阅：`remoteAccess/follow`、`pluginEvents/follow`、`deviceHub/presence`、`account/watch`、`connectorAccounts/watch`（5 个 iCode stub），以及 `sessionStatus/follow`、`workspace/follow`、`$events`、`session/control`、`session/follow`（经 `worker.open` 到 iCode 后端并收到真实投影 item/emit）。页面 `pageErrors=[]`，无 slot crash。

七 stub 逐字段对照（iCode owner WS 实发 7 条 `open`；真实 DSH Host 外层 `/api/remote.mux` 也发同 7 条作为真实帧 ground truth）：

| endpoint | 真实 iframe 自动订阅/消费 | iCode stub 值 | 真实 DSH Host 响应 | 结论 |
| --- | --- | --- | --- | --- |
| `remoteAccess/follow` | 是 | `{type:'baseline',owner:true}` | 完全相同 | 兼容 |
| `cuaAccess/sessionApps` | 否（本基线未订阅） | `[]` | `type:'error' code:'gateway/arguments-invalid'`（args-less 探针缺 `sessionId`；带真实 args 未测） | **不一致/未显式禁用**；blocked |
| `productAnalytics/watchPolicy` | 否 | `false` | `type:'error' code:'gateway/invocation-unavailable'`（无活跃 Remote method 导出该端点） | **以假 boolean 代替真实错误/禁用理由**；blocked |
| `pluginEvents/follow` | 是 | `{type:'baseline',graph:{rev,release:{version,commit},entries[100],batches[…]}}` | 同形 graph（当次 rev 相同、release 0.4.0-rc.2） | 字段/内容兼容 |
| `deviceHub/presence` | 是 | `{hostId:<uuid>,recognition:'browser-profile'}` | 同形，hostId 每实例不同，recognition 相同 | 兼容 |
| `account/watch` | 是 | `{type:'snapshot',state:{status:'signed-out',attempt:null,links:{usageUrl:'',topUpUrl:''}}}` | 同形，但 links 为 `https://platform.deepseek.com/usage` / `…/top_up` | 字段类型兼容；**links 内容不同**（stub 置空），未冒充相同 |
| `connectorAccounts/watch` | 是 | `{accounts:[]}` | `{accounts:[]}` | 兼容 |

`REAL_STUB_FIELD_COMPARE` 记录：5 条有真实 item 的字段覆盖 diffs `[]`；cua/productAnalytics 为真实 error 帧无 item，标为未覆盖而非“diff 通过”。`REAL_TRANSPORT_OK` 的 `stubShapeDiffs` 如实报告这两条 `no real Host item frame received…`。因此 **DSH-INT-19 仍 blocked**：两条 stub 未与真实 Host/前端语义对齐且无明确“请在 DSH 标签使用”禁用帧，真实账号/插件/连接器/CUA 页面也未逐一操作。

`__DSH_TRANSPORT__.fetch` 启动 allowlist 审计（真实记录，非源码表）：

| 分类 | 实际数量/方法 | 断言结果 |
| --- | --- | --- |
| shared 原生 DSH `/api/*` | 4：`pluginInventory/list`、`remoteConnection/status`、`settings/describe`、`web/listProviders` | 实际网络落到真实 `/api/<path>`，HTTP 200，body result.ok=true |
| 明确拒绝（无网络） | 8：`cuaAccess/animationsAvailable`、`applicationIcons`、`applications`、`previewAvailable`、`systemInputConfiguration`、`systemStatus`、`deviceHub/reportBrowserDetails`、`reportRecognition` | 返回 transport 200 + JSON `result.ok=false`，消息含“请在 DSH 标签使用…”；无 iframe `/api/<path>` 请求、无同名 `/icode/rpc` method |
| 转到 iCode worker `/icode/rpc` | 13：`agentPresets/list`、`commands/list`、`credentials/describe`、`dynamicCordisRunner/inventory`、`dynamicCordisRunner/syncInspectManifest`、`llm/listConfigurableProviders`、`llm/listProviders`、`models/catalog`、`permissionPresets/catalog`、`session/create`、`session/list`、`skills/list`、`workspace/initializeDefault` | 每个实际 `/icode/rpc` POST method 可观测且后端 `result.ok=true` 具体结果；无默认落回 DSH agent |
| iCode 自身 RPC | 真实 iframe `/icode/rpc` 方法集合观测 14 个，多出 `icode/buddy`（不来自 DSH shell fetch） | 仅记录，不混入上表 41 次 |

`REAL_TRANSPORT_ALLOWLIST_OK` exit0。**DSH-INT-34 仍 blocked**：以上仅启动操作集；合同要求的设置各分组 mutate、插件管理动作、Connectors/MCP、终端新建/重连、文件选择器、工作区 Edit/Folder、会话停止/归档等交互遍历与“升级后重跑同一操作集”未完成，不能把 41 次启动审计写成全操作集。

网络级 WS 协议拒绝实测（Node `ws` 连接真实 Host 路由）：`REAL_WS_NON_OWNER_REJECTED {status:401}`；`REAL_WS_WRONG_ROUTE_REJECTED {error:"socket hang up"}`；`REAL_WS_PROTOCOL_REJECTIONS_OK`：非法 JSON close **1007**，binary、缺 streamId、重复 streamId close **1008**；未知 `type` 被忽略且连接仍 OPEN、随后合法 open 返回 `{type:'baseline',owner:true}`；under-limit 大帧 **24,117,248 bytes** 接受且回 baseline、连接仍 OPEN；over-limit **25,166,848 bytes** 观察 close **1006**、无 item。`REAL_WS_OWNER_STUBS_OK` 七帧如 §4 表。

## 5. DSH-INT-32/33/25：私有全局故障矩阵

真实探针 `probe-real-boot-faults.mjs` 只在 fresh child document（`window!==top`）启动前注入，outer DSH 文档和用户 profile 不动；每场景新页面读取 outer `localStorage`（既有 DSH 键值前后对照，忽略 iCode 自有前缀与 `dsh-icode.active`）以及返回/存活状态：

| 目标全局/primitive | 注入/测试 | 实测结果（真实 Chrome + 真实 DSH Web/iCode） |
| --- | --- | --- |
| `fetch` | 子文档 undefined / `'not-a-function'`（真实）；VM undefined/string/42 | 修复前 pageerror；修复后 `pageErrors=[]`，iframe 移除、outer rootInert=false、DSH tab 存在/rootChildren>0、notice “DSH 客户端 fetch 接口缺失或形状不兼容；iCode 传输未启动，DSH 原标签保持可用”；外层 DSH 原有键不改 |
| `localStorage` | 真实 getter undefined、getter 抛 SecurityError、方法运行时抛错；VM 三类 + 正常前缀 | 修复后 `isIcode=true`、pageErrors/consoleErrors `[]`、恰一条 `storage` 诊断含内存/不持久化/DSH 不受影响；inner key/length/手动 roundtrip 正常；外层 DSH 既有键不变；正常基线只看得到 `dsh-icode:` 前缀的 iCode 键，outer DSH 非前缀键保留 |
| 原生 `HTMLAnchorElement.prototype.click` | 真实删除/改为 undefined、改为 throws；VM 同 | 删除：基线启动即 `download.anchor` 诊断；导出 anchor `.click()` 不抛、href 改 `…/icode/session.export?sessionId=icode-probe`、iframe `.di-notice` “原生锚点点击接口不可用…”；throws：点击捕获并新增 `download.anchor` 诊断（含 `anchor click disabled`）、通知“iCode 导出下载失败…”，无 pageError；非 export anchor 保持原生调用/异常不重写（VM） |
| 导出 fetch / markdown + 通知 | VM `icon-export` HTTP 503、markdown RPC error、成功路径 | 成功 ZIP 走 `/icode/session.export`、Markdown 走 `request('session/export')`/`icode/rpc` 返回 `text/markdown; charset=utf-8`；503 记录 `download.export` + 可见 notice；RPC error 记录 `download.markdown`、notice 并 reject 原错；普通 `/api/settings/describe` 不改道 |
| `__DSH_TRANSPORT__`（真实 own shape） | 真实基线采集；VM Desktop parent 缺失/8 种非法 shape | 基线 `{keys:[fetch,streamBaseUrl],streamBaseUrl:'http://127.0.0.1:<port>/icode/',fetch:'function'}`；VM parent missing/undefined URL/非法 URL/非 loopback/带 credentials/无端口/错误 hostname 等 `doesNotThrow`、无 `dshIcode`、`__DSH_ICODE_BOOT_PROBLEM__` 含“无法连接 DSH Desktop 本地服务”、warn `desktop.transport` |
| `__DSH_FILE_UPLOAD__` | 真实基线 shape；VM Desktop/Web boot | 基线 `{keys:[fetch],fetch:'function(AsyncFunction)'}`；**to-be-honest**：缺失/改形此输出全局的真实注入未做，只有正常 shape/上传历史 full，列 DSH-INT-32 blocked 原因 |
| `__DSH_DIRECTORY_PICKER__` / `__DSH_HOST_PATHS__` | VM Desktop parent `.pick`/`.pathFor` 非函数/missing；正常函数 | malformed：boot 不抛、不把非函数委托到 iframe、诊断 `desktop.directoryPicker`/`desktop.hostPaths`；valid：仅 `selected()` 为真时委托返回 `picked-path`/`host/sample.txt`，隐藏后分别 null/'' |
| `dshDesktop.keyboard/shortcuts` | VM Desktop `subscribe` 非函数/missing；valid；t20 `boot.js` shortcuts registry 冻结/缺形 | malformed 记录 `desktop.shortcuts`、不抛；valid verifies descriptors；t20 已证 bindShortcuts 缺/冻结诊断、有效路由、cleanup 恢复原 dispatch/invoke 函数引用；真实 Desktop 正常全流程最终回归 §8 |
| `dshIcode` | 真实 fetch 缺失导致 boot 早退无 `dshIcode`；真实正常基线 `integration()/request/panel` 等；client 工厂 `if(!window.dshIcode)return {apply(){}}`（原 QA VM/源码） | 真实 fetch 故障场景无 pageErrors，外层回 DSH；正常基线 `dshIcode.isIcode=true` 且集成诊断可读；未把缺失当正常 |
| `__ModuleLoader__` | QA `wave1-client-guards` 缺失/畸形 loader VM；本轮真实 loader 包装捕获 require + 37 代理删除 | 缺/畸形 loader 诊断不抛（既有 QA 独立测试）；真实 loader 路径加载正常、单导出删除诊断/回退/返回 DSH 成功；真实移除 loader 本身未做 |

真实基线输出 `REAL_BOOT_BASELINE_OK {transport:{keys:[fetch,streamBaseUrl],…},upload:{keys:[fetch],…},di:"object",isIcode:true,outerICodePrefixedKeys:["dsh-icode:dsh.workspace.view.v5"],integrationFeatures:[client 可选服务缺失诊断…,transport.denied…]}`；`REAL_BOOT_FAULTS_OK {node:"24.22.3",baseline:"object",scenarios:7,facts:[fetch-undefined/fetch-string/localStorage-undefined/localStorage-throws/storage-malformed/anchor-undefined/anchor-throws 全 ok]}` exit0。补充：真实基线若干可选服务（sessionPanelActivities/sidebarRightTabs/sidebarRight/commandUi/workspaceFiles/sessions/uiWorkspace）在 iframe `apply` 时被报缺失；UI 仍正常渲染/返回，属可读降级而非白屏，但不等同本轮已逐项真实模拟这些服务后续到达或 slot 改名（DSH-INT-27/32 残余）。

## 6. 单元/契约证据（纯 Node VM，默认与受支持 Node 双跑）

新增 `tests/compat/wave1-transport-faults.test.js` **10 项**：
1. 真实 `client.js` forwardRef 对象接受、真缺失/畸形对象回退且诊断只数 1/37；
2. 真实 `boot.js` Web 基线：transport/upload globals shape、localStorage 前缀隔离（outer 原键逐值不动、clear 不伤 outer）、anchor/export/markdown fetch 精确改道与普通请求不改道；
3. export HTTP 503 与 markdown RPC error 可读 notice/integration、失败不静默错路；
4. fetch undefined/string/42 早退可读 bootProblem 无 throw；
5. localStorage undefined/getter throws/runtime methods throws → 内存 Storage 诊断+roundtrip/key/length+outer 原键不动；
6. anchor 缺/抛错诊断/notice/不抛，非 export 保持原生；
7. Desktop parent transport 8 个缺失/畸形 shape 全部可读退出无 TypeError；
8. Desktop valid transport 下 malformed picker/hostPaths/subscribe 诊断且不委托；valid 函数仅选中时委托；
9. 真实 `src/index.js` Host `apply`：register/registerUpgrade missing/throws、readResource missing/throws/nonHTML 不中止、其余 route 保留、warn 可读；
10. 真实 `client.js` 每个 `ctx.slots.inject` slot 族逐一缺失/跳过只丢本族条目、无 throw、其他族保留（显式逐 slot 提示为残余 R4-GAP-27）。

默认系统 Node **v24.12.0**：`node --test --test-reporter=spec tests/compat/wave1-transport-faults.test.js` → **10/10 pass, exit0**。受支持 Node **v24.22.3**：同一命令 → **10/10 pass, exit0**。

## 7. 真实探针运行记录（均隔离 fixture/temp，不改真实用户 profile）

| 命令（受支持 Node v24.22.3 + 真实 DSH 0.4.0-rc.2/iCode0.43 + Chrome/Playwright1.66.1） | 退出 | 真实输出摘要 |
| --- | ---: | --- |
| `node tests/compat/probe-real-client-faults.mjs` | **0** | `REAL_CLIENT_BASELINE_OK` 见 §3；37 条 `REAL_PRIMITIVE_REMOVED_OK`；`REAL_CLIENT_FAULTS_OK {exported:371,required:37,singleExportRemovalsPassed:37,allReturnedToDsh:true}` |
| `node tests/compat/probe-real-boot-faults.mjs` | **0** | `REAL_BOOT_BASELINE_OK` + 7 条 `REAL_BOOT_FAULT_OK`；`REAL_BOOT_FAULTS_OK {scenarios:7, facts 全 ok}` |
| `node tests/compat/probe-real-transport.mjs` | **0** | `REAL_IFRAME_WS_OK {sent:10,received:13,autoEndpoints:[…5 shell +5 worker…]}`；`REAL_TRANSPORT_ALLOWLIST_OK {attempts:41,shared:4,denied:8,rpc:13}`；`REAL_WS_NON_OWNER_REJECTED {status:401}`；`REAL_WS_WRONG_ROUTE_REJECTED socket hang up`；`REAL_WS_OWNER_STUBS_OK`；`REAL_STUB_FIELD_COMPARE`；`REAL_WS_PROTOCOL_REJECTIONS_OK`；`REAL_TRANSPORT_OK` |
| `node --test --test-reporter=spec tests/compat/wave1-transport-faults.test.js`（系统 Node24.12 与受支持 Node24.22.3） | **0 / 0** | 两者均 10 pass / 0 fail |
| `node tests/web.js`（受支持 Node 真实 Chrome+fixture Web；最终代码） | **见 §8** | 真实显式 allow/浏览器标准回归 |
| `node tests/desktop.js`（受支持 Node 真实 Windows Desktop；最终代码） | **见 §8** | 真实 Desktop 正常回归 |

探针均为手动真机项，未加入 `npm test`/full 自动套件（避免 CI 环境无真实安装时把手动证据伪装自动通过）；真实浏览器/Desktop 自动回归仍依 `verify --suite full`/QA。

## 8. 最终代码状态与命令实测

最终实现变更路径（9，全部 in-scope；工作树未提交/未推送）：

- `src/client.js`、`src/boot.js`、`src/index.js`；
- `tests/compat/wave1-transport-faults.test.js`、`tests/compat/probe-real-client-faults.mjs`、`tests/compat/probe-real-boot-faults.mjs`、`tests/compat/probe-real-transport.mjs`、`tests/compat/snapshots/dsh-0.4.0-rc.2-primitives-exports.json`；
- `docs/compat/CLIENT-TRANSPORT-EVIDENCE.md`。

最终代码实测（系统默认 Node **v24.12.0** 仅诊断；真实探针/真实 Web/Desktop 用官方临时 **Node v24.22.3**、真实安装 DSH Desktop/bundled 0.4.0-rc.2、真实 iCode 0.43.0、Playwright-core 1.66.1、本机 Chrome；未设不支持 override；只使用临时 fixture profile）：

| 命令 | 结果 |
| --- | --- |
| `node --test --test-reporter=spec tests/compat/wave1-transport-faults.test.js` | 默认 Node 与受支持 Node 均 **10/10 pass，exit0** |
| `node --test --test-reporter=spec tests/client.test.js tests/tools.test.js tests/compat/wave1-client-guards.test.js tests/compat/wave1-evidence.test.js tests/compat/wave1-transport-faults.test.js`（默认 Node） | **44/44 pass，exit0**（既有 client/tools/QA guards13/evidence10 未改断言且无回归 + 新 10） |
| 受支持 Node `--test tests/compat/wave1-transport-faults.test.js tests/compat/wave1-client-guards.test.js tests/client.test.js` | **27/27 pass，exit0** |
| 受支持 Node `node tests/compat/probe-real-client-faults.mjs` | **exit0**，`REAL_CLIENT_FAULTS_OK {exported:371,required:37,singleExportRemovalsPassed:37,allReturnedToDsh:true}` |
| 受支持 Node `node tests/compat/probe-real-boot-faults.mjs` | **exit0**，`REAL_BOOT_FAULTS_OK {scenarios:7,facts 全 ok}` |
| 受支持 Node `node tests/compat/probe-real-transport.mjs` | **exit0**，`REAL_TRANSPORT_OK {attempts:41,shared:4,denied:8,rpc:13,stubs:7}` + 协议拒绝/owner401/七 stub 输出 |
| 受支持 Node `node tests/web.js`（最终代码，标准真实 Web） | **exit0**：`iCode can see: dsh_test_media, dsh_test_echo, dsh_test_media_offload, dsh_test_fail`（t24 fixture 新增显式 allow 在最终工作树存在）；`Workspace file tree and preview OK`、`Workspace created through DSH UI and found in iCode`、`Same plugin called via original DSH registry`、`Browser OK: tabs, DSH + iCode chat, tool approval / rejection, reload, native CLI import and continuation` |
| 受支持 Node `node tests/desktop.js`（最终代码，真实 Windows Desktop 0.4.0-rc.2） | **exit0**：`PASS first-run profile and repeatable installation`；`PASS native buddy animation, XP, response and fixed composer`；`PASS fullscreen and native Ctrl+O draft editor`；`PASS separate DSH / native iCode models, tools, streams and workspace`；`PASS Desktop native caption, concurrent chat and approved plugin tool`；`PASS reload while pending, rejection and native chat continuation`；`PASS iCode-only Start tools, side tabs and drafts`；`PASS Desktop workspace file preview`；`PASS sidebar browser on a loopback page`；`PASS Desktop-bundled PTY`；`PASS native local file selection and iCode ZIP export`；`PASS restart, history, Ctrl+N isolation, native picker and DSH Ctrl+O`；`PASS unavailable Python fallback, removal, original Desktop restart and untouched Web profile`；无 FAIL、无 SKIP；真实移除/原 Web profile 未动 |
| `npm ci --ignore-scripts --no-audit --no-fund`（默认 Node） | exit0，`added 1 package`，锁文件未变 |
| `node scripts/ci/verify.mjs --suite offline`（默认 Node，最终工作树含本报告） | **exit0，passed 8 / failed 0 / warnings 1（node-policy Node24.12 显式 WARN）/ skipped 0**；`static-js` **83**、`static-python` **33**、`package-build` **228 ZIP entries**、`package-artifacts` **227 tgz members**、两次构建 sha256 清单一致、`tests-core` **12**、`tests-ci` **9** |
| `node scripts/ci/verify.mjs --suite wave1`（默认 Node） | **exit0，passed 12 / failed 0 / warnings 1 / skipped 0**；offline 8 项；`wave1-client-guards` **13/13**、`wave1-platform-contracts` **8/8**、`wave1-icode-native` **5/5**（真实 iCode，约 33s）、`wave1-evidence` **10/10**。新 `wave1-transport-faults` 为独立运行（10/10 双 Node），本任务 in-scope 不含 `scripts/`，未改 `verify.mjs` 自动接线 |

最终工作树报告改写后再次 `node scripts/ci/verify.mjs --suite offline`：**exit0，passed 8 / failed 0 / warnings 1 / skipped 0**，计数同上（本报告已为包成员，ZIP/tgz 数不变）。本轮**未重跑** `verify --suite full` 的 13 项、完整浏览器 23/23、Node26.13.1 native full；仅重跑上述真实 Web 标准、真实 Desktop、真实探针、单元及离线/wave1。完整 Node26 绑定由独立 QA t23 在固化后的稳定 SHA 重跑，不把本轮当 Node26 native 证据。未宣称审批/附件其余残余已关闭（属其他 owner）；本报告仅关闭本任务列出的客户端/传输证据缺口或明确仍 blocked 原因。
