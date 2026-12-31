# DSH 外壳真实交互操作集 · iframe RPC/WS 白名单审计（t32 / Round 5）

日期：2027-01-01（Asia/Shanghai）。范围：只新增 `tests/compat/` 可重跑真机探针与本报告；**不改 `src/`、`backend/`、合同/矩阵/路线/README/CHANGELOG、`.github/`、其他 owner 报告或 `CLIENT-TRANSPORT-EVIDENCE.md`；不修改真实用户 profile/安装包。** 所有操作经隔离 `tests/fixture.js` 临时 profile、真实 DSH Web 0.4.0-rc.2、真实 iCode 0.43.0、真实 Chrome/Playwright-core 1.66.1 执行。

## 0. 结论

- **DSH-INT-34 仍 blocked，不能转 pass 候选。** 真实启动 41 次基线保持通过（专用 `probe-real-transport.mjs` exit0，shared4/denied8/rpc13）；本轮新增的真实 UI 15 组操作中，**可允许路径全部正常且 `silentFakeSuccess=0`**，但严格探针发现 **10 次真实违规**（5 次 `__DSH_TRANSPORT__.fetch` 落到 `/icode/rpc` worker 后报错 + 5 次 `connectors/watchServers` WebSocket 落到 worker 后报错）。此外部分已显式拒绝的操作被 DSH 原生 UI 显示为泛化“失败，请重试/无法读取”，未直接显示“请在 DSH 标签使用”。
- 违规根因是产品传输覆盖清单仍有缺口（均在 `src/`，本轮 out-of-scope 未修）：未识别的 DSH 外壳 RPC（`settings/mutate` 非 ui-theme/locale、`settings/update`、`remoteConnection/pairingRequests|loginUrl`）按 boot.js 默认分支转 `/icode/rpc`，后端以 `此功能需要切换至 DSH：<method>` 报错；Connectors 实验 bundle 的 `connectors/watchServers` 未在白名单/显式拒绝表，落到 `worker.open` 后报 `iCode 未提供此事件源：connectors/watchServers`。这些不是静默假成功，但违反“未覆盖项一律清晰请在 DSH 标签使用/禁用、不默认落 iCode worker”。
- 严格探针在本轮代码上 **exit 1 是审计出的真实产品失败**，不是探针自身错误；未来修复后重跑同一命令应以 exit0 作为 DSH-INT-34 的回归门禁。探针已写入隔离临时审计 JSON（不含秘密）。

## 1. 可重跑探针与环境 pin

新增 `tests/compat/probe-real-interactions.mjs`（手动真机合同审计，不加入平台无关 CI）：

```powershell
# 受支持 Node（^24.22.3 || >=26.13.1）在前；真实 DSH Web 0.4.0-rc.2、真实 iCode 0.43.0
PLAYWRIGHT_MODULE=<.../playwright-core> CHROME_PATH=<chrome.exe> DSH_ICODE_PYTHON=<real iCode 0.43.0 python> \
  node tests/compat/probe-real-interactions.mjs
```

- 版本 pin：DSH **0.4.0-rc.2**（bundled/real installed CLI）、iCode-TUI **0.43.0**（测试用 t26 干净 PyPI venv，Python3.14.9）、Node **v24.22.3**、Playwright-core **1.66.1**、本机 Chrome。未来升级 DSH 时直接重跑本探针，输出固定操作集/合同归属；若新增端点/失败，`INTERACTION_AUDIT_FAIL` 会逐项列出。
- 隔离：`tests/fixture.js` 在 `%TEMP%/dsh-icode-test-*` 建临时 profile/工作目录/回环模型。探针仅把该临时目录的 `dsh/profiles/web/package.json` 预置为 bundles `[dsh-base,dsh-web-app,@deepseek-ai/dsh-client-ui-connectors]` 以启用 DSH 文档化的实验性 Connectors bundle（默认 profile 下该 UI 处于实验性禁用）。真实用户 `%APPDATA%/chrys`、DSH 安装与 iCode 安装未写入；全部测试结束临时目录回收，`.local` 构建物单独清理。
- 仪表：`addInitScript` 在真实 iCode iframe 包装 `__DSH_TRANSPORT__.fetch`，逐次记录 input/status/result.ok/error code/message/value 摘要（pluginInventory 只记 entries 数量，明文凭据从未输入/记录）；CDP `Network.webSocketFrameSent/Received` 记录真实 `/icode/api/remote.mux` 开流/帧/错误；Playwright `page.on('request')` 只统计 iframe 发出的 `/api/*` 与 `/icode/rpc` POST method。UI 操作通过真实 DOM `.click()`/React 输入事件/Playwright `fill` 触发真实处理器（部分 DSH 侧栏按钮位于 iCode overlay 下被遮挡，使用元素真实 DOM 点击而非坐标鼠标；不是直接调用 RPC）。
- 可选 `DSH_ICODE_INTERACTION_OUT=<临时json>` 仅保存审计摘要供报告统计；不影响退出语义。

## 2. 启动基线（保留/复用）

- 原有专用 `tests/compat/probe-real-transport.mjs` **未改**，在当前 HEAD 上重跑 **exit0**：`REAL_TRANSPORT_ALLOWLIST_OK attempts=41 shared=4 denied=8 rpc=13`；`REAL_TRANSPORT_OK … attempts41 shared4 denied8 rpc13 stubs7`。默认 profile 启动 41 次中：4 个 shared 方法（`pluginInventory/list`、`remoteConnection/status`、`settings/describe`、`web/listProviders`）到原生 `/api/*` 200；8 个 `cuaAccess/*`/`deviceHub/report*` 被 boot 显式拒绝且无网络落错路；13 个仿制/特例方法到 `/icode/rpc` 有具体后端成功结果。
- 新交互探针每个新页面先排空真实启动流量再执行操作：第一默认启用了 Connectors 的实验 profile 页面稳定后观察到 **41 次**（逐 attempt：native-success 9 / worker-success 24 / denied-explicit 8；与专用探针按唯一方法口径 4/13/8 一致）；启动自动订阅 5 条 iCode 外壳 stub + 5 条 worker 流，共 13 item、0 错误。后续 fresh iframe 因临时 profile 状态与 CUA 启动公告时序为 30–41 次，全部仍为允许结果（仅个别允许的 `cuaAccess/sessionApps` 显式 disabled error 不记违规）。因此启动基线既保留又并入新探针健康检查。

## 3. 逐操作集真实结果（15 场景，真实 iframe/UI）

下表 `fetch` 数为该场景**操作阶段**新产生的 `__DSH_TRANSPORT__.fetch` 次数（不含页面启动基线）；`原生`=实际到 `/api/*` 成功；`显式拒绝`=boot 返回 `gateway/internal` 且消息“请在 DSH 标签使用此 DSH 功能（iCode 标签未提供）…”、无网络落错路；`worker`=实际到 `/icode/rpc` 且 `result.ok`；`worker错误`=实际到 `/icode/rpc` 且 `result.ok=false`（违规）；WS 为 `/icode/api/remote.mux` 新帧。

| # | 操作集/场景 | 真实 UI 操作与可见证据 | fetch 归属（数量） | WS 结果 | 判定 |
| --- | --- | --- | --- | --- | --- |
| 1 | 通用设置保存/改形：主题、字号、个性化推荐、代码视图 | 账号菜单→设置；点深色：`深色` selected；点增大字号：界面 `14 px→15 px`；点个性化推荐/显示代码工作视图：UI 分别/累计显示 `保存失败，请重试`（各一次） | 8 = 原生4（深色/字号各一次 `settings/mutate` + 各自伴随原生 `settings/describe` 等实际后端成功）+ worker2（成功，credentials/describe 等）+ **worker错误2**（两次 `settings/mutate` UI toggle） | 0 | 原生主题/字号真实生效；**2 项未覆盖 mutation 落 worker 失败** |
| 2 | 设置 → Agent 预设：设 Q&A Agent 为新任务默认 | 打开 Agent 预设；点 `设为新任务默认: Q&A Agent`；界面 alert 明确 `此功能需要切换至 DSH：settings/update`；预设仍默认 Code | 3 = worker成功2（agentPresets/list 等）+ **worker错误1**（`settings/update`） | 0 | 未支持更新落 worker；UI 有可读后端错误但非 boot 明确拒绝 |
| 3 | 设置 → 模型：打开添加模型提供商表单 | 点模型→添加模型提供商：真实 dialog 显示 Provider ID/显示名称/API协议/API地址/API 密钥/模型/取消/创建提供商 | 0 | 0 | 仅打开安全；**未提交 API 密钥/未创建外部提供商**（避免秘密与外部调用，不把打开当保存成功） |
| 4 | 设置 → 远程连接组 | 点远程连接：界面显示当前地址、复制链接、配对申请说明、重试；对话框/alert 出现 `无法加载申请，请重试以刷新列表`、`无法加载设备列表` | 3 = 显式拒绝1（`deviceHub/list`）+ **worker错误2**（`remoteConnection/pairingRequests`、`remoteConnection/loginUrl`） | 0 | 一项明确拒绝；两项未覆盖落 worker，UI 泛化 |
| 5 | 插件管理打开/刷新重试 | 侧栏点插件（真实 DOM click，iCode overlay 遮挡）：页面标题 插件/内置/连接器；alert `未能加载全部插件`；点重试 alert `刷新失败，请重试` | 7 = 显式拒绝2（每次 `pluginManager/listPlugins`）+ worker成功3（`pluginManager/listBundles`×2 等）+ 原生2（`pluginInventory/list`×2 等） | 打开 `connectors/watchServers`→**worker错误**（gateway/internal，`iCode 未提供此事件源：connectors/watchServers`） | `listPlugins` 被明确拒绝但 UI 只显泛化刷新失败；`listBundles` 特例/pluginInventory 正常；WS 连接器流违规 |
| 6 | 插件管理→添加插件→输入安全示例包名→安装 | 点添加插件出现真实安装 dialog；输入 `dsh-plugin-whale-pet`；点安装后 dialog + alert 明确 `无法获取插件信息：请在 DSH 标签使用此 DSH 功能（iCode 标签未提供）：pluginManager/inspect` | 7 = 显式拒绝4（`pluginManager/registries` 打开时1；`pluginManager/inspect` 输入校验/点击安装共3）+ worker成功2 + 原生1 | `connectors/watchServers`→**worker错误** | 安装未触达 `pluginManager/install`，无真实改 profile/网络安装；UI 明确拒绝可见；WS 违规 |
| 7 | 插件→连接器→官方飞书详情→安装 | 点插件后连接器组列出飞书等；点飞书显示未安装/说明/安装插件；点 `安装 飞书` 出现无法安装 dialog + alert 明确 `无法获取插件信息：请在 DSH 标签使用…pluginManager/inspect` | 6 = 显式拒绝3（`pluginManager/registries/inspect` 等）+ worker成功2 + 原生1 | `connectors/watchServers`→**worker错误** | 不进行真实安装/登录；显式拒绝 UI 可见；WS 违规 |
| 8 | Connectors→添加 MCP 服务器菜单→添加对话框 | 插件页→aria `添加 MCP 服务器` 打开 menu（添加 MCP 服务器/导入 MCP 服务器）→点添加：dialog 显示名称/连接方式/本地命令/URL/认证/请求头/保存，同时 alert `无法读取自定义服务器 重试` | 4 = 显式拒绝1（`pluginManager/listPlugins`）+ worker成功2 + 原生1；**无 connectors fetch 尝试** | `connectors/watchServers`→**worker错误** | 添加对话框表单真实渲染，但初始自定义服务器读取失败root cause为WS worker错误；无 fetch 假成功 |
| 9 | Connectors→添加 MCP 菜单→导入 MCP 服务器 | 菜单点导入：dialog 标题导入 MCP 服务器；alert/dialog 明确 `未能列出可导入的服务器：请在 DSH 标签使用此 DSH 功能（iCode 标签未提供）：connectors/scanImports` | 5 = 显式拒绝2（`connectors/scanImports` + listPlugins）+ worker成功2 + 原生1 | `connectors/watchServers`→**worker错误** | `connectors/scanImports` 显式拒绝且 UI 清楚；WS 违规 |
| 10 | 右侧栏→新建终端 | 打开右侧边栏，点 `新建终端 在会话工作区运行命令`：出现真实 `pwsh.exe` 提示符 `PS <temp工作目录>\sample>` | 3 = worker成功3（`terminal/environment`、`terminal/shells`、`terminal/create` 实际 `/icode/rpc` 成功） | 开 `terminal/retain`、`terminal/attach`，真实 PTY items 8、0错误 | 通过（终端新建、真实 PTY 流） |
| 11 | 目录选择（隔离桩）→添加工作区 | `window.__DSH_DIRECTORY_PICKER__.pick` 测试桩返回临时 `extra-folder`；点侧栏添加工作区后 UI 出现新工作区 `extra-folder` 并选中 | 5 = worker成功5（`workspace/create`、`session/create`、`agentPresets/list`、`commands/list`、`skills/list` 后端均具体成功） | 真实 `session/follow` items4 | 通过（桩对话框，非真实 OS 对话框；见限制） |
| 12 | 工作区 Edit→添加文件夹→保存 | 工作区“sample”操作菜单→编辑工作区：打开 dialog 显示目录 + 主目录（桩返回 `extra-folder`）、设为主目录/添加文件夹/取消/保存；点保存：dialog 关闭无保存失败 | 2 = worker成功2（`workspace/checkResources`、`workspace/updateEnvironment` 实际 `/icode/rpc` 返回 environment/resources 成功） | 1 item（工作区投影更新） | 通过（真实编辑/文件夹保存） |
| 13 | 工作区→归档所有会话 | 工作区菜单点归档所有会话：UI alert `已归档 1 个会话，可筛选已归档会话`；会话列表清空/选择工作区提示 | 1 = worker成功1（`workspace/archiveAllSessions`，返回 archived/newlyArchived 列表） | 1 item（状态刷新） | 通过（真实归档外壳操作） |
| 14 | 运行中会话→DSH 停止生成 | iCode 可见 composer 发送 `long-response`：运行中界面 `运行中/深度求索中`、停止按钮；点 DSH `停止生成`：最终界面 `已停止`，运行状态终止 | 7 = worker成功6（`session/prompt` accepted、`session/cancel` accepted、`sessionStatus/mark`、`agentPresets/list`、`workspace/checkResources` 等）+ 显式拒绝1（`schedule/catalog`，无网络错落） | 开 `terminal/watch`、`job/list`、`cuaAccess/sessionApps`；`cuaAccess/sessionApps` 返回 t30 显式 disabled error（code gateway/invocation-unavailable，消息“请在 DSH 标签使用…”）计允许；其余 worker items；总 items44 | 通过（启动、运行、停止、显式禁用 CUA stub） |
| 15 | 工作区 Edit→重命名保存 | 编辑工作区→在 `工作区名称` 输入 `sample-t32`（React 输入/Enter）：侧栏选中工作区变为 `sample-t32`，无保存失败 | 2 = worker成功2（`workspace/checkResources`、`workspace/rename`，后端返回 workspace.title sample-t32） | 1 item（选择/工作区更新） | 通过（真实编辑保存） |

## 4. 汇总统计与严格断言

本轮探针实际输出（受支持 Node v24.22.3 + clean PyPI iCode0.43.0 venv + 真实 DSH Web/Chrome；exit 见 §6）：

- `INTERACTION_STARTUP_BASELINE_OK`：第一页 **attempts41**，native-success9 / worker-success24 / denied-explicit8（逐次计数；唯一方法口径与专用探针4/8/13一致），wsItems13，wsErrors0。
- 15 场景，操作阶段 fetch **63 次**：原生成功 **10**、显式拒绝 **14**、worker 成功 **34**、**worker错误 5**；操作阶段 WS items 另计（终态总统计 `wsItems=246` 含各页启动自动流）。
- 全局统计（含每页启动排空）：`attempts=589, nativeSuccess=134, deniedExplicit=69, workerSuccess=381, workerError=5, nativeError=0, unknown=0, transportError=0; wsItems=246, wsDisabledExplicit=2（均为允许的 cuaAccess/sessionApps 显式禁用）, wsWorkerError=5, wsOtherError=0; silentFakeSuccess=0; violations=10`。
- 断言：每个操作的真实 UI 证据/DOM 文案、实际网络归属、`/api` 原生成功、显式拒绝无网络、worker 成功结果；未捕获 pageErrors 全为 0；**`silentFakeSuccess=0`**（boot 拒绝前缀未出现 worker ok:true，后端未知方法没有假成功）。严格断言“不允许 worker 错误/WS worker 错误”实际失败，`INTERACTION_AUDIT_FAIL … 10 unexpected iCode-worker errors; DSH-INT-34 remains blocked`，程序 **exit1**。

## 5. 真实发现（未在 t32 修改 src；交产品修复任务）

- **R5-01 high / P1 DSH-INT-34：未覆盖设置/远程 RPC 仍默认落 iCode worker**。5 次 fetch worker 错误：
  - `settings/mutate`（非 `ui-theme`/`locale` 的 UI 设置：个性化推荐、显示代码工作视图）→ `/icode/rpc` → 后端 `此功能需要切换至 DSH：settings/mutate`（gateway/internal）；UI 只显 `保存失败，请重试`。
  - `settings/update`（Agent 预设“设为新任务默认”）→ `/icode/rpc` → 同款错误；UI alert 明确显示后端消息，但路径仍错误落到 worker，未在 boot 显式拒绝。
  - `remoteConnection/pairingRequests`、`remoteConnection/loginUrl` → `/icode/rpc` 同款错误；UI 泛化 `无法加载申请，请重试以刷新列表`/`无法加载设备列表`。
  影响：功能本身合理不可用（不假成功、不执行变更），但合同要求这些 DSH-only 外壳方法在 iframe 传输层一律清晰拒绝/禁用，不默认进 worker；且 UI 未显示 DSH 标签指引。修复方向（交后续 owner）：boot.js 将上述端点加入显式拒绝并返回带“请在 DSH 标签使用”的稳定错误形状/或 DSH 前端禁用提示；后端可保留兜底，不应作为主路由。
- **R5-02 high / P1 DSH-INT-34 + DSH-INT-19 扩展：`connectors/watchServers` WebSocket 流未显式禁用**。启用实验 Connectors UI 后，打开插件工作区自动 `open` 该流；真实 `/icode/api/remote.mux` 收到 `gateway/internal` error `iCode 未提供此事件源：connectors/watchServers`（由 `worker.open` 生成，不是 stub 的显式 disabled error）。UI 显示泛化 `无法读取自定义服务器 重试`；每次打开插件页复现（5 个相关场景各1次违规）。t30 的显式禁用只覆盖 `cuaAccess/sessionApps`/`productAnalytics/watchPolicy`（本轮运行中 `cuaAccess/sessionApps` 实际收到正确 `gateway/invocation-unavailable` + 请在 DSH 标签使用，已验证正常）。修复方向：streams 壳层表增加明确 `connectors`/`connectorAccounts?`/MCP 相关不可用流显式 error 帧（`gateway/invocation-unavailable`+ends details.endpoint+message 请在 DSH 标签使用），避免落 worker.open；或传输层拒绝 upgrade端点并给 UI 可读原因。
- **R5-03 medium / P1 UI 明确性残余**：`pluginManager/listPlugins` 等已被 boot 正确显式拒绝（fetch 无网络错落、error含请在 DSH 标签使用），但 DSH 原生插件 UI 将错误转成 `未能加载全部插件`/`刷新失败，请重试`；`pluginManager/inspect` 与 `connectors/scanImports` 则在安装/导入 dialog+alert 直接显示“请在 DSH 标签使用…”（合格）。R5-01/02 的 UI 泛化加剧用户无法知道去 DSH 标签。合同验收要求“清晰提示或禁用入口”，故即便传输层修复也需 UI 可读性证据。
- 无 `silentFakeSuccess`：被拒绝的安装动作未到达 `pluginManager/install`；模型提供商表单未提交任何凭据；workspace归档/停止/重命名真实生效，不是假成功。

## 6. 实际命令、退出码与验证边界

| 命令（同一受支持环境） | 退出 | 实际输出摘要 |
| --- | ---: | --- |
| `node tests/compat/probe-real-transport.mjs`（保留专用启动基线） | **0** | `REAL_TRANSPORT_ALLOWLIST_OK attempts41 shared4 denied8 rpc13`；`REAL_TRANSPORT_OK node24.22.3 iframeSocketPath /icode/api/remote.mux attempts41 shared4 denied8 rpc13 stubs7`；stubShapeDiffs五条item均[]，两disabled为error，slot无崩溃 |
| `node tests/compat/probe-real-interactions.mjs`（本轮新增，严格） | **1（预期审计失败）** | `INTERACTION_STARTUP_BASELINE_OK attempts41 …`；15 条 `INTERACTION_CASE_OK`（每项证据见 §3）；`INTERACTION_SUMMARY node24.22.3 dshVersion0.4.0-rc.2 cases15 stats{attempts589,nativeSuccess134,deniedExplicit69,workerSuccess381,workerError5,nativeError0,unknown0,wsItems246,wsDisabledExplicit2,wsWorkerError5,wsOtherError0,violations10}`；`INTERACTION_AUDIT_FAIL … 10 unexpected iCode-worker errors; DSH-INT-34 remains blocked` |
| `node scripts/ci/verify.mjs --suite offline`（最终工作树含本报告；共享工作区另有其他成员正在修改的 `tests/web-navigation.js` 未纳入本提交） | **0** | 默认系统 Node v24.12.0 仅诊断：`passed 8 / failed 0 / warnings 1（node-policy 显式 WARN） / skipped 0`；`static-js` 88、`static-python` 35、`package-build` 243 ZIP entries、`package-artifacts` 242 tgz members、两次构建 sha256 清单一致、`tests-core` 13、`tests-ci` 9 |

**未自动化/未冒充覆盖的限制**
1. 系统原生目录选择对话框未在 headless 自动化中弹出；使用 `window.__DSH_DIRECTORY_PICKER__.pick` 隔离桩返回临时 `extra-folder`（与既有 `tests/web.js` 对宿主 picker 的桩法同类）。真实选择回调/结果验证了后续 workspace/session create 与 edit/add folder RPC；boot shared `directoryPicker/pick|list|createDirectory` 因桩拦截未在本轮触发，专用 baseline 与既有 full证据另计。
2. 设置→模型“创建提供商”未填写/提交 API 密钥，未触发外网模型发现或新提供商保存；只验证表单真实打开且无凭据/请求泄漏。凭据输入/保存及真实远程账户登录/连接器真实安装不属本轮自动化，也不得写成已验证。
3. “在文件夹显示”等会拉起外部 OS 文件管理器/默认应用的菜单项只确认菜单可见，未触发真实外部窗口；归档/停止/编辑/文件夹/重命名/终端已实际执行。
4. 仅真实 DSH **Web** iframe；未新增真实 Desktop 交互审计（Desktop 正常全场景历史在 t21/t28，不冒充本轮新测）。
5. Connectors/MCP 为 DSH 实验性 opt-in bundle，本探针在隔离临时 profile 中启用；默认用户 profile 未改，默认 profile 下该组不存在不视为漏测所有安装；启用后发现的 R5-02 是真实产品传输缺口。

## 7. 变更与提交边界

仅新增/修改（全部 in-scope）：
- `tests/compat/probe-real-interactions.mjs`（新，可重跑严格真实 UI 审计）；
- `docs/compat/DSH-INTERACTION-RPC-EVIDENCE.md`（本报告）。

未修改 `src/`/`backend/`/既有探针/既有测试断言/out-of-scope 文档或 `.github`；未改真实用户 profile；未引入秘密或日志凭据。完成后本地 commit（不 push），最终 SHA 由任务报告给出；t33/后续产品修复应针对 R5-01/R5-02/R5-03，修复后重跑本探针作为 DSH-INT-34 回归门禁，在此之前 **DSH-INT-34 仍 blocked，不可标 verified**。
