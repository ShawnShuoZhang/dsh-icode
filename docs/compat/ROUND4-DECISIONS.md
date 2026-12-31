# Round4 验收语义裁决记录（t34 / 合同 owner）

- 日期：2027-01-01（Asia/Shanghai）；执行：`compat-architect`（兼容性合同 owner）；任务：`t34`。
- 裁决依据：独立 Round4 报告与 t24/t30/t31 真实证据，不替代 QA `t33` 的独立复验，不把任何 matrix 行 status 改为 `verified`。
- 证据输入：
  - `docs/compat/VERIFICATION-WAVE1-ROUND4.md`（QA t27，验证对象 HEAD `7cad3c0`；**早于 t30/t31**，其中 DSH-INT-19/27 为 fail，DSH-INT-24/ECO-02/DSH-INT-32 为 blocked）。
  - `docs/compat/WAVE1-DSH-REALEVIDENCE.md`（t24：真实 Host pipeline/guard/hook/批准拒绝/附件证据；:56-74、:91-101）。
  - `docs/compat/DSH-STUB-SLOT-FIX.md`（t30 提交 `34ab697`：7 stub 语义与逐 slot 诊断修复；:12-31、:47-53）。
  - `docs/compat/DSH-FAULTS-TIMEOUT-EVIDENCE.md`（t31 提交 `3d79871`，父含 `904ae3e`：真实 Desktop 私有全局故障矩阵、输出桥修复、agentless each-ask、超时/取消；:15-19、:27-63、:65-83、:108-113）。
  - `docs/compat/contract.md` §7 #22–#25；`docs/compat/matrix.json` 的 DSH-INT-24、DSH-ECO-02、DSH-INT-32、DSH-INT-19、DSH-INT-27；`docs/compat/roadmap.md` §2.1。
- 本次只做合同/矩阵/路线澄清：不改首要支持基线（Windows x64 + DSH Desktop/Web 0.4.0-rc.2 + iCode 0.43.0 + 受支持 Node），不改 154 行/ID 顺序/counts/priority/status，不删除或放宽任何硬门禁，不改业务源码/测试/README。整体门禁仍以 QA/最终验证为准；本裁决**不宣布任何条目 pass 或全部门禁通过**。

## 0. 裁决摘要（原措辞 → 裁决 → 状态影响）

| 决策 | 涉及矩阵/缺口 | 原验收内在问题 | 裁决要点 | status 影响 |
| --- | --- | --- | --- | --- |
| **D1** | DSH-ECO-02、DSH-INT-24（及参照 DSH-INT-11/13、IC-CAP-10/IC-EXT-05） | 原措辞被理解为“iCode 桥必须完成 DSH each-ask allowed-once / 观察 DSH 审批挂起后执行一次”，但 iCode 桥无 Agent，真实 Host 返回 `APPROVAL_UNAVAILABLE`；Round4 因此把已证实的真实审批/guard/hook/附件证据仍列 blocked | iCode agentless 桥主契约=**显式说明 + 安全拒绝（fail closed）**；allowed-once 仅作 **DSH 自有 Agent 路径**正向证据，不要求 iCode 无 Agent 时伪造批准/成功执行；iCode 原生审批仍是桥唯一批准入口 | 无；DSH-ECO-02 保持 `unverified`、DSH-INT-24 保持 `gap`，由 QA t33/t14 判定 |
| **D2** | DSH-INT-24、DSH-ECO-02 | 原验收要求“超时”实测但未说明可接受的验证方式；生产桥调用 300s 常量未等满，DSH 生产审批 UI 无内建超时 | 接受 t31 **受控短超时配置**（DSH Agent each-ask + fixture `timeout:250`；iCode `CHRYS_APPROVAL_TIMEOUT_SECONDS=1`）与 iCode 原生 `session/cancel` 作为超时/取消语义实际验证；不要求真等满 300s；必须诚实写明生产 300s 未端到端实测、凭据为配置/短超时同代码路径、fixture 非生产 UI 超时 | 无 |
| **D3** | DSH-INT-32（参照 VM 边界行 DSH-INT-05/31/14 等） | 原验收要求“模拟逐项移除/改形→降级”，但 Electron contextBridge 暴露的父桥（`__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`dshDesktop`）为 `configurable:false/writable:false` 且冻结，真实 renderer 无法移除/改形，解释器层面不可注入 | 接受**真实可测故障集**（parent transport 移除/改形、缺 `dshIcode.shortcutConfig`、输出桥写入拦截修复/冻结、不可配占用退避、发布后篡改阻断、晚移除 loader）+ **冻结父桥真实形状/冻结/delete/assign/define 受阻证据** + **基于真实源码 VM 夹具对缺/畸形父桥降级分支的覆盖**；VM 不记真实注入；真实预加载 loader 移除/畸形仍残余；若父桥未来不再冻结须重跑真实注入 | 无；DSH-INT-32 保持 `gap`，不直接 `verified`，由 QA t33/t14 判定 |
| **D4** | DSH-INT-19、DSH-INT-27；t31 late-slot 警告 | Round4 对 19/27 判 fail；t30 已修根因；t31 健康 Desktop 仍出现 20 条迟到 `slot.*` 警告后清除 | 19/27 **原 acceptanceTest 不放宽、不删除**，t30 修复后由 QA t33 按原验收独立复验，状态留 QA/t14，t34 不宣布通过；20 条迟到警告仅记**残余 UI noise** 交后续（建议 t30 follow-up），不纳入本裁决放行、不作为 DSH-INT-27 通过条件 | 无；19/27 保持 `partial` |

## 1. D1 — Agentless each-ask：显式说明 + fail closed 主契约；allowed-once 仅 DSH Agent 路径正向证据

### 1.1 原措辞（冻结于 t5，本次不改 targetBehavior，只在 acceptanceTest/notes 澄清执行语义）

- **DSH-ECO-02** original target（节选）：“iCode 调用共享 DSH 工具时 DSH 策略语义有明确且经实测的行为：要么在 iCode 展示并执行 DSH each-ask/guard 结果，要么明确禁止会依赖 Agent/ask 的工具并说明；拒绝/guard 拒绝时 Host 工具不执行；hook 观察记录可见；iCode 沙箱不约束 DSH 工具的边界在 UI/文档明示。” original acceptance：“隔离真实 profile 设 each-ask，从 iCode 调用要求 approval 的工具，观察 DSH 审批/挂起/是否执行一次/guard 拒绝/hook 日志；切换 iCode 拒绝后确认 Host 未执行；越界路径读写测试核对 iCode 沙箱边界与提示；将实测行为写入合同与 UI 诊断。”
- **DSH-INT-24** original target（节选）：“iCode 审批批准后 DSH 工具恰好执行一次，拒绝不执行；结果/错误/图片/文件回传；release 后失效；300s 超时不悬挂 worker；DSH 策略/hook/guard 语义有据；默认不泄漏状态工具。” original acceptance：“真实 profile 批准/拒绝/release/超时/附件回传/多定义冲突测试；记录 DSH each-ask/guard/hook 日志与执行次数；IC-CAP-10 与 IC-EXT-05 场景通过。”
- Round4（HEAD `7cad3c0`，已含 t24/t25 证据、早于 t30/t31）原判：DSH-INT-24 / ECO-02 仍 blocked，原因包括“each-ask allowed-once 在无 Agent 桥不可达；超时/取消未实测；实测 agentless 语义尚未写入合同/UI 诊断”（`VERIFICATION-WAVE1-ROUND4.md:99-104,168,174`）。

### 1.2 真实证据（安装真实 DSH 0.4.0-rc.2 Host + 真实 iCode 0.43.0，非 mock 响应）

1. **真实 Host 语义固定（t24/t31）**：DSH 0.4.0-rc.2 `tools` 服务在 `exec.agent === void 0` 时，`serviceAsk` 在 `approval.request` 之前直接返回 `APPROVAL_UNAVAILABLE`，消息 `tool "…" requires approval, but the call has no agent to route it through`，不运行 guard/execute wrapper/body（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:17`；`WAVE1-DSH-REALEVIDENCE.md:68,74`）。iCode 桥 `DshTools.execute` 调 `ctx.tools.execute({calls, signal})` 不传 Agent，因此 **DSH each-ask allowed-once 分支在 iCode agentless 桥不可达**。
2. **DSH 自有 Agent 路径真实可达（正向证据）**：真实外层审批 UI 点“允许一次” → audit `pre-execute → guard → execute-wrapper-before → body → execute-wrapper-after → result(isError:false)`，body=1、receipt 恰 1；点“拒绝” → audit `pre-execute → result`，`APPROVAL_REJECTED`，无 guard/wrapper/body、body=0、receipts=0（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:71-72`；`WAVE1-DSH-REALEVIDENCE.md:64-68`）。
3. **iCode 桥真实主流程**：iCode 原生审批“允许一次”后 `test_echo` 经真实 Host 全 pipeline 各一次，body=1、receipt=1；iCode“拒绝”发生在送入 Host 之前，Host audit=0/trace=0/receipts=0；iCode 先批准但 DSH pre-execute deny 或 guard deny → 无 wrapper/body、返回 `AUDIT_DENY`/`AUDIT_GUARD` 可读错误；body throw → 可读 `ToolFailure` 到桥；真实附件 readImage/fileHostPath/offload 摘要/readFileStream 17B 等保持（`WAVE1-DSH-REALEVIDENCE.md:64-73`；`DSH-FAULTS-TIMEOUT-EVIDENCE.md:74-78`；Round4 QA 独立复跑 `VERIFICATION-WAVE1-ROUND4.md:74-75,156-158`）。
4. **agentless each-ask 可见化（t31 修复 `3d79871`）**：真实 iCode 桥调用触发 DSH hook each-ask → Host audit `pre-execute → result`，result `isError:true, code:'APPROVAL_UNAVAILABLE'`，无 guard/wrapper/body，body=0/receipts=0；`/tools` 页面真实 DOM 可见“无 Agent 时不支持 DSH each-ask”“APPROVAL_UNAVAILABLE”“请在 DSH 原标签”；bridge `status().approval={agentless:true, eachAsk:'unsupported-without-agent', code:'APPROVAL_UNAVAILABLE'}`；Host logger 记一次警告；`DSH_ICODE_BRIDGE_TRACE` 追加 `agentless-ask` 事件并保留 DSH 原错误；iCode 0.43 模型可见消息为 `Error: Function failed.`（详细中文指引在 `/tools` 面板、trace、Host 诊断，**不声称模型可见全文**）（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:15-19,67-78`；`DSH-FAULTS-TIMEOUT-EVIDENCE.md:108-112`）。
5. **安全/不执行证明**：iCode 审批挂起时 `session/cancel` → RPC `{accepted:true}`、Host audit=0/trace=0/receipts=0，1.8s 后继续发送到模型并成功，worker 不悬挂（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:77`）。

### 1.3 裁决 D1

1. **DSH-ECO-02 的主契约**：对 iCode agentless 桥，接受“**显式说明 + 安全拒绝（fail-closed）**”作为合同要求的“明确禁止会依赖 Agent/ask 的工具并说明”分支：Host 返回 `APPROVAL_UNAVAILABLE` 时不执行 body、不产生收据，插件必须使该边界在 `/tools` 面板、bridge status、Host logger 与 bridge trace 可见；DSH 自有 Agent 路径的 allowed-once/rejected 仅作正向对照证据，**不要求 iCode 桥在无 Agent 时展示或执行 DSH approval UI**。
2. **DSH-INT-24 的 allowed-once 语义**：iCode 桥上的“批准后恰好执行一次”指 **iCode 原生审批** 批准后进入 DSH `tools` pipeline 执行一次（guard/hook/pre-execute 仍可拒绝，DSH own each-ask 仍 fail closed）；DSH each-ask 的 allowed-once 仅由 DSH 自有 Agent 路径验证，**不得要求 iCode 桥伪造成功或改由 iCode 审批绕过 DSH 策略**。
3. **UI/诊断**：`/tools` 可见说明与 `status().approval` 字段、logger、trace 是合同要求的可见诊断；模型消息仅 `Error: Function failed.` 属于 iCode 0.43 的包装事实，记录为残余展示限制而非伪造。
4. **保留的边界**：iCode 审批不等于 DSH 统一审批；DSH 工具以 Host 进程权限运行、受 DSH pre-execute/guard/hook 策略约束，但 iCode 文件沙箱不约束它；用户误以为统一防护的风险继续在 UI/文档明示。

### 1.4 为什么没有降低安全或扩大承诺

- 安全：agentless each-ask 仍是 **fail closed**（无批准、不执行 body、无收据）；iCode 桥批准后仍经 DSH 全部可拒绝策略；没有引入自动批准或绕过 DSH guard/hook/ask 的路径。allowed-once 只在真实 DSH Agent 承载审批时执行，仍要求用户真实选择。
- 承诺：没有把 iCode 桥写成能执行 DSH each-ask；没有把真实 each-ask 的 blocked 语义写成全绿；反向更准确地限定为“iCode 审批 + DSH 策略/安全拒绝”，不放宽原来“拒绝/guard 不执行、hook 可见、数据与边界明示”的硬要求。
- 证据：D1 依据真实 Host 审计/trace/body/receipt、真实 `/tools` DOM、真实审批 UI，不是 mock/文档推断；论证“不可达是产品边界而非缺陷”后，将原来不可能同时满足的条款改为可达分支，并保留可执行验收。

### 1.5 残余

- iCode 0.43 模型工具消息只显示 `Error: Function failed.`，详细中文指引在 `/tools`、trace、Host 日志；若未来要求模型可见完整原因，需另立产品项，不属本轮合同放行。
- iCode 桥无法在 iframe 内展示 DSH 原生 each-ask 审批 UI（无 Agent 承载）；若未来要支持，需另立“agent-bound bridge”产品需求与真实证据，不在当前合同承诺内。
- 未知第三方 `host:'independent'` 且内部写共享状态工具仍可能绕过默认白名单/黑名单（R3-F01 残余，沿用原记录；不由 D1 放行）。

## 2. D2 — 超时/取消：接受受控短超时配置与原生取消作为语义验证；生产 300s 未端到端等满须如实写明

### 2.1 原措辞与 Round4 状态

- DSH-INT-24 original acceptance 要求“真实 profile 批准/拒绝/release/**超时**/附件回传/多定义冲突测试”；DSH-ECO-02 要求观察 each-ask 语义与挂起/拒绝/执行一次。
- Round4（`7cad3c0`，早于 t31）：把“超时/取消未实测”列为 blocked（`VERIFICATION-WAVE1-ROUND4.md:99-104,168,174`）；当时 DSH-INT-24/ECO-02 仍含 300s 超时与 each-ask 未闭合。
- 生产事实：DSH 真实生产审批 UI/服务**没有内建超时**，等待由 answerer 直到返回、`req.signal` abort 或受控 fixture；iCode 侧短超时来自 `CHRYS_APPROVAL_TIMEOUT_SECONDS`；iCode→DSH 桥调用 300s 上限常量在 `backend/tools_bridge.py`，未改（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:17,82-83,111`）。

### 2.2 真实证据（t31 两个真实探针，非 mock 响应；`DSH-FAULTS-TIMEOUT-EVIDENCE.md:79-83,93`）

1. **DSH 自有 Agent each-ask + 受控测试 answerer `timeout:250`**：真实外层 DSH Agent 触发 `test_echo(POLICY_ASK)`；Host 真实 `approval.request` 记录 `approval-request {tool:'test_echo', agentPresent:true, mode:'timeout:250'}`；answerer 259ms 后返回 `cancelled`；Host audit `pre-execute → approval-request → approval-answer → result`，`approval-answer {outcome:'cancelled', elapsedMs:259, why:'controlled-fixture-timeout'}`，result `isError:true, code:'APPROVAL_CANCELLED'`，无 guard/wrapper/body、receipts=0；outer `TOOL-FINISHED` 可见，总耗时约 1346ms；`DSH_HOST_EACH_ASK_TIMEOUT_OK`。
2. **iCode 原生审批超时 + DSH 工具桥**：`CHRYS_APPROVAL_TIMEOUT_SECONDS=1`；iCode 发起 `dsh_test_echo(TIMEOUT-731)`，真实审批按钮“允许一次”出现后未点，约 1s 到期自动消失（总观测 2228ms）；Host audit=0（未进入 pre-execute/pipeline）、bridge trace=0、receipts=0；iCode 模型工具消息 `Error: Human approval request timed out.`（含 timeout、无收据）；清除后发送 `T31-POST-TIMEOUT` 到模型成功，worker 不悬挂，`pageErrors=[]`；`ICODE_APPROVAL_TIMEOUT_NO_HOST_OK`。
3. **iCode 原生审批取消 + DSH 工具桥**：`session/cancel` RPC `{accepted:true}`、approval pill 消失、Host audit=0/trace=0/receipts=0；1.8s 后继续发送成功、worker 继续（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:77`）。

### 2.3 裁决 D2

1. 接受上述**受控短超时配置**（t31 250ms fixture、iCode 1s）与 **iCode 原生取消**作为 DSH-INT-24 / DSH-ECO-02 的**超时/取消语义实际验证**；不要求 QA 或实现者真等满生产 300s 才允许判 pass。
2. 验收必须同时核对的语义（仍在硬要求内，不放宽）：超时/取消时无 Host body 执行、无收据/错误可读、worker 不悬挂且后续请求可继续；DSH Agent each-ask 返回 `APPROVAL_CANCELLED` 且无 body；iCode 原生超时/取消发生在进入 Host 之前，Host audit/trace/receipt 为 0。
3. **诚实标注（强制写入 notes/报告，不得省略）**：生产 300s 桥调用上限**未端到端等满实测**；现有凭据是同一代码路径上的受控短超时/配置验证；DSH 生产审批 UI/服务无内建超时，`timeout:250` 的 answerer 是**受控测试 fixture**，不是生产超时功能，不得写成“真实 UI 超时”；300s 常量仍在 `backend/tools_bridge.py` 未改。
4. 不把受控 fixture 实跑升格为“生产 300s 已验证”；若未来要声称生产级 300s 超时行为，需另立真实长等待/慢工具取消证据，不属本轮合同放行。

### 2.4 为什么没有降低安全或扩大承诺

- 安全：受控超时与取消均验证了“等待期间不执行 Host body、无收据、不悬挂、后续可继续”；没有把超时改成自动批准或跳过审批；iCode 原生超时/取消发生在 Host 之前，不会绕过 DSH guard/hook；DSH answerer cancelled 仍是 `APPROVAL_CANCELLED` 拒绝。
- 承诺：仅接受与真实代码路径一致的短超时/取消实测，并在合同中明确生产 300s 未等满与 fixture 非生产 UI 超时；没有把生产 300s 写成已端到端验证，也没有把超时语义从硬要求中删除。

### 2.5 残余

- 生产 300s 常量未真等满；未测真实“慢工具运行超过 300s 后桥放弃等待但 native 操作继续”的端到端场景（现有 300s 常量与取消语义同代码路径，但证据等级为受控短超时推断+配置验证，须在 notes/发布中保持该限定）。
- 未测生产环境真实 DSH 审批 UI 的长时间挂起（生产 UI 无内建超时，按设计由用户操作/取消）；t31 controlled answerer 只验证 Host 取消语义，不冒充生产 UI 超时。
- t31 的 `timeout:250` / `1s` 是测试 fixtures/配置，不改变 LATEST 生产默认设置。

## 3. D3 — DSH-INT-32：Electron contextBridge 冻结父桥不可在解释器层移除/改形；接受真实可测故障 + 冻结证据 + VM 边界覆盖

### 3.1 原措辞

- **DSH-INT-32** original target（节选）：“对每个私有全局读写做存在性/形状探测与版本适配；缺失时 iCode 对应能力（fetch 桥、上传、目录选择、宿主路径、Desktop 快捷键、模块加载）可见降级并提示，不白屏、不抛未捕获错误、不破坏 DSH 外壳；0.4.0-rc.2 下真实形状与不变量经实测固定。” original acceptance：“真实 Desktop/Web iframe 启动、上传图片/文件、目录选择、下载、宿主路径获取、快捷键转发全流程通过并记录全局形状；模拟逐项移除/改形 → 对应功能禁用或无副作用降级、无 white screen、DSH 原标签正常、诊断可见；静态审计每个访问点有守卫。”
- Round4（`7cad3c0`）判定：真实无故障基线形状已固定，但“真实 Desktop 进程内逐项移除/改形 parent 桥、真实 iframe 移除/改形 `__DSH_FILE_UPLOAD__` 与自身 `transport.fetch` 的可见降级/上传未做，`__ModuleLoader__` 真实移除未做”，故仍 blocked（`VERIFICATION-WAVE1-ROUND4.md:101,136`）。

### 3.2 真实证据（t31 `3d79871`，真实打包 Windows Desktop 0.4.0-rc.2、Electron 44.11.5、Playwright `_electron`、隔离 fixture profile、`pageErrors=[]`；`DSH-FAULTS-TIMEOUT-EVIDENCE.md:27-63,91`）

**A. 真实基线形状/descriptor（固定）**
- 外层 `__DSH_TRANSPORT__` 存在、`configurable:true,writable:true,frozen:false`、keys `[ownsHost, streamBaseUrl]`、`ownsHost:true`、`streamBaseUrl:'http://127.0.0.1:<port>'`；外层 `dshIcode` 可配可写、`activate/shortcutConfig` 为 function。
- 外层 `__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`dshDesktop` **均存在、`configurable:false,writable:false`、对象 `Object.isFrozen()===true`、sealed/non-extensible**；iframe 子文档最早 init 即看到父对象已冻结（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:35-37`）。
- iframe 输出 `__DSH_TRANSPORT__` 发布后 keys `[fetch,streamBaseUrl]`、`fetch:function`、descriptor `configurable:false,writable:false`、frozen；`__DSH_FILE_UPLOAD__` keys `[fetch]`、fetch AsyncFunction、只读不可配、frozen（`:39-40`）。

**B. 真实可注入故障（实际执行并通过）**
1. 外层 `parent.__DSH_TRANSPORT__` 移除 → 新开 iCode 时 iframe boot 早退、无 `#dsh-icode-view`、外层 notice `无法连接 DSH Desktop 本地服务…已返回 DSH 原标签`、唯一 `desktop.transport` console 警告、DSH 原 Agent 继续成功、`pageErrors=[]`；两种改形（非 loopback / 缺 ownsHost）同样可读早退并回 DSH（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:49-51`）。
2. 真实缺 `parent.dshIcode.shortcutConfig` → iframe 仍 `isIcode:true`、`window.dshDesktop` 为 undefined（不造假桥）、`integration` 恰一条 `desktop.shortcuts` 诊断、console 警告一次；iCode 发送成功、内层 DSH tab 返回外层可用、外层 DSH Agent 发送成功、`pageErrors=[]`（`:53`）。
3. 真实 iframe 输出 `__DSH_FILE_UPLOAD__` / `__DSH_TRANSPORT__` 写入被可重定义拦截为 missing/string/`{}`（5 形态）→ boot `publishOutput` 修复并冻结；真实上传文件 chip 出现、真实发送到模型成功、无假降级/无 pageErrors（`:54-56`）。
4. 输出被不可配畸形全局占用（upload/transport 2 形态）→ boot 返回、外层移走 iframe、notice 可读、唯一对应 `upload.bridge`/`transport.bridge` 警告、DSH 原 Agent 发送成功、`pageErrors=[]`（`:57`）。
5. 发布后真实 iframe 篡改删除/赋值/define/嵌套 fetch 全部被阻断（descriptor 仍只读不可配/frozen/keys 不变），随后真实上传/发送继续成功（`:58`）。
6. 外层晚移除 `__ModuleLoader__`（模块已加载后）无副作用，新开真实 iCode iframe 正常（**:59 明确仅证明外层晚移除**）。

**C. Electron 冻结父桥边界（真实不可注入 + VM 替代覆盖）**
- 真实 Desktop renderer 对 `__DSH_DIRECTORY_PICKER__`/`__DSH_HOST_PATHS__`/`dshDesktop` 的 `delete` 返回 false 且仍在；赋值 no-throw 但对象/引用不变；`Object.defineProperty` 抛 `TypeError: Cannot redefine property`；嵌套函数赋值/删除不改变（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:52`）。即 **Electron contextBridge 把父桥暴露为冻结对象，页面解释器层面不可测移除/改形**。
- 对应 boot 降级分支（缺/畸形父桥形状）由基于真实 `src/boot.js` 的 VM 夹具 `wave1-transport-faults` 覆盖：缺 `.pick`/`.pathFor`/`subscribe`、缺整个 `dshDesktop` 等 → 对应功能禁用/可读诊断、不委托、不崩；该 VM 证据级别为**边界覆盖，不是真实注入**（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:52,25,99`；`DSH-STUB-SLOT-FIX.md:30,52` 亦记录 VM 边界限制）。
- 预加载 `__ModuleLoader__` 缺失/畸形：真实移除会先打断 DSH 自身内层壳，t31 仅做了外层晚移除；iCode 客户端加载前的 loader 缺失/畸形降级仅由 VM `wave1-client-guards` 覆盖（`DSH-FAULTS-TIMEOUT-EVIDENCE.md:59,110`）。

### 3.3 裁决 D3

1. **接受作为 DSH-INT-32 验收的证据组合**：
   - (A) 真实 Desktop/Web 全流程正常基线 + 真实全局形状/descriptor 记录；
   - (B) 真实可注入故障集（上文 B1–B6）全部实际执行通过：可读 notice/console 诊断、回 DSH、DSH 原 Agent 可用、修复/冻结或安全退避、无白屏、`pageErrors=[]`；
   - (C) 对 Electron contextBridge 冻结父桥（`__DSH_DIRECTORY_PICKER__`、`__DSH_HOST_PATHS__`、`dshDesktop`）：**真实形状/冻结/delete/assign/define 阻碍证据**证明页面无法破坏/改形这些对象，作为“不可注入”的实测事实；对应的缺/畸形 boot 降级分支由**基于真实源码的 VM 夹具**覆盖；VM 只记边界覆盖（F 级），**不冒充真实注入**；
   - (D) 明确残余：真实插件加载前 `__ModuleLoader__` 移除/畸形未实测（仅 VM）；父桥缺失/畸形在真实 Desktop 不可注入（仅 VM 降级分支）；若未来 Electron/DSH 版本不再冻结父桥、暴露可配对象或形状变化，**必须重跑真实注入**，本裁决仅绑定当前 0.4.0-rc.2/Electron 44.11.5 实测形状。
2. **不把 DSH-INT-32 直接改 `verified`**：本轮仅澄清 acceptance 语义；status 仍 `gap`，由 QA `t33` 按此验收独立复验、t14 统一更新。
3. **原要求“逐项移除/改形→降级”的边界解释**：对页面可改写的私有全局（parent transport、输出桥、shortcutConfig、dshIcode 等）要求真实故障注入；对 Electron contextBridge 冻结对象，要求真实不可破坏证据+VM 降级分支覆盖；两类证据都不可缺。若真实可注入的私有全局未来新增，须逐项真实注入，不可只以 VM 代替。

### 3.4 为什么没有降低安全或扩大承诺

- 没有把“需要真实注入的故障”用 VM 冒充：真实可注入的 parent transport、输出桥、shortcutConfig 等全部实际执行；VM 只覆盖解释器层面不可注入的冻结父桥/预加载 loader 分支，并明确标注证据等级与残余。
- 冻结对象不可移除本身是 Electron/DSH 的真实安全属性；t31 还验证了输出桥被故意锁定（发布后篡改失败），页面不能破坏 DSH 内层消费的桥；同时真实可控故障验证了可读退避、回 DSH、DSH 原标签可用、无 white screen。
- 未放宽“不白屏、不抛未捕获错误、不破坏 DSH 外壳、DSH 原标签/数据不受损”等原要求；仅对不可注入边界明确验收方式，并保留未来版本变化需重跑真实注入的条件。

### 3.5 仍需/残余

- 真实插件加载前 `__ModuleLoader__` 移除/畸形未实测（会先破坏 DSH 内层壳）；仅外层晚移除真实 + VM 覆盖；若要闭合，需可隔离的 DSH 内层壳/官方支持的加载器缺失实验，或接受当前边界并如实写入最终验证报告。
- 真实冻结父桥缺失/畸形无真实渲染证据（不可注入）；当前依赖 VM 降级分支；若追求真实证据，需要 Electron/DSH 提供可控注入点或模拟不可配父桥的测试构建，当前不可得。
- 其他私有全局/内部对象逐项完整故障矩阵仍有 VM 边界范围（如 `__DSH_BOOT__`、`__ModuleLoader__` 预加载、更多内部字段），本裁决只覆盖 DSH-INT-32 所列/实测范围，不外推“全部私有全局真实注入完成”。
- 真实 Desktop 健康基线观察到 20 条迟到 `slot.*` 警告（t31，见 D4/§4），与本项输出桥故障无关，仅作残余 UI noise。

## 4. D4 — DSH-INT-19 / DSH-INT-27 与 t31 迟到 slot 警告

### 4.1 原措辞/状态与 t30 修复

- **DSH-INT-19** original target/acceptance 要求 7 个壳层 stub 返回与 0.4 兼容的帧或对不支持项显式禁用提示；“真实 iframe 打开设置/账号/插件/连接器/CUA 等外壳页，记录请求与流帧、UI 结果；与 stub 对照，不支持项显示明确提示”。Round4（`7cad3c0`）判 **fail**：`cuaAccess/sessionApps` stub 回 `[]` 而真实 Host args-less 回 `gateway/arguments-invalid`；`productAnalytics/watchPolicy` stub 回 `false` 而真实 Host 回 `gateway/invocation-unavailable`；`account/watch` links 为空字符串而真实 Host 为平台 URL（`VERIFICATION-WAVE1-ROUND4.md:91-93,163`）。
- **DSH-INT-27** original acceptance 要求真实 iframe 全 slot 渲染 + “模拟每个 slot 不存在/改名 → 该项 UI 跳过且有诊断、核心功能不受影响”。Round4 判 **fail**：逐 slot 缺失静默跳过无 `reportCapability`/warning（`VERIFICATION-WAVE1-ROUND4.md:95-97,170`）。
- **t30 修复（`34ab697`，`DSH-STUB-SLOT-FIX.md:12-31,49-53`）**：
  - 两条不可真实提供的 endpoint 改为显式 `{type:'error', error:{code:'gateway/invocation-unavailable', message:'请在 DSH 标签使用 …', details:{endpoint}}}` 帧，不再假 `[]`/`false`；`account/watch` 保持真实 Host 默认 platformOrigin 的 signed-out 快照，links 使用真实平台 URL（`https://platform.deepseek.com/usage` / `…/top_up`）；5 条真实可消费 stub 字段 diff=[]；真实 owner WS 协议级验证 + 真实 Web/Desktop 回归 exit0；真实 Host ground truth error codes 记录（`cuaAccess/sessionApps` args-less `gateway/arguments-invalid`、`productAnalytics/watchPolicy` `gateway/invocation-unavailable`）。
  - `src/client.js` 新增 `injectSlot`/`slotLabels`，14 处 slot inject 逐族缺失/改名时以 `reportCapability('slot.<name>')` 报可读诊断，回调到达时 `clearCapability('slot.<name>')` 撤回；VM 每族缺失恰一条诊断、仅丢本族、其他族保留；真实健康 transport `slotDiagnostics0/slotCrashes0/pageErrors=[]`，真实 Web/Desktop 回归 exit0。
- 这些是 t30 实现者自测与真实探针（尚未由 QA t33 独立复验）；Round4 QA 报告早于 t30/t31。合同 owner 不代 QA 升级状态。

### 4.2 裁决 D4

1. **DSH-INT-19 / DSH-INT-27 的 acceptanceTest 不放宽、不删除**：t30 修复后由 QA `t33` 按原验收独立复验（包括真实 owner WS 帧、真实 iframe/外壳页行为或明确禁用提示、逐 slot 缺失/改名诊断与真实 UI 行为等），再由 QA/t14 决定是否转 `verified`；t34 保持 `partial`，不宣布通过。
2. **t31 迟到 slot 警告**：`DSH-FAULTS-TIMEOUT-EVIDENCE.md:63` 记录健康真实 Desktop 打开 iCode 前后出现 **20 条** `[dsh-icode] slot.* … 缺失或已改名` 控制台警告，随后由 `clearCapability` 从 `integration` 清除；该现象是 t30 逐 slot 诊断的迟到声明时序残余（UI noise），**仅记录给后续**（建议 t30 follow-up 消除瞬时假告警，例如避免在声明尚未到达前提前报缺失），**不纳入本裁决放行**，也不作为 DSH-INT-27 的通过或失败条件；最终 `slot.* integration=0` 不能掩盖这 20 条瞬时控制台噪音，QA/发布须如实记录。
3. 不因 t30 修复而降低对 19/27 的任何原要求；t30 已修复部分仅作为待 QA 复验的现状说明写入 matrix notes（不改 acceptanceTest/status）。

### 4.3 为什么没有降低安全或扩大承诺

- DSH-INT-19 从“假数据伪装兼容”改为“显式 gateway error + 请在 DSH 标签使用”更符合安全/诚实原则；原验收“真实兼容或显式禁用”未放宽，仅记录 t30 修复待 QA 按原条款复验。
- DSH-INT-27 的逐 slot 诊断是原验收本来就要求的可见降级；t30 修复后仍需 QA 验证真实渲染/缺失/改名行为；迟到警告只是 UI 时序噪音，不被当成放行理由或新增硬门禁。

## 5. 本次裁决的矩阵变更台账（仅 acceptanceTest/notes，status 全部保持原值）

| ID | 变更字段 | 原值（摘要） | 裁决后（摘要） | status 前后 | 依据 |
| --- | --- | --- | --- | --- | --- |
| DSH-INT-24 | acceptanceTest、notes | 要求“DSH each-ask/guard/hook 日志与执行次数/超时”，未区分 agentless each-ask 不可达，300s 未说明受控验证 | D1/D2：iCode 桥主流程+agentless fail closed 可见诊断；allowed-once 仅 DSH Agent 路径；接受 250ms/1s 受控短超时/取消，诚实标注 300s 未等满/fixture 非生产 UI 超时 | `gap` → `gap`（未改） | t24/t31 真实探针；contract §7 #22/#23 |
| DSH-ECO-02 | acceptanceTest、notes | 要求“观察 DSH 审批/挂起/是否执行一次”，被理解为 iCode agentless 桥须走 DSH each-ask | iCode agentless 桥主契约=显式说明+安全拒绝；DSH Agent 路径 allowed-once/reject/timeout 仅正向证据；超时按受控短配置+诚实标注 | `unverified` → `unverified`（未改） | t24/t31；DSH Host 语义；contract §7 #22/#23 |
| DSH-INT-32 | acceptanceTest、notes | 要求“模拟逐项移除/改形→降级”，未区分 Electron 冻结父桥不可注入 | D3：(A) 真实基线形状 + (B) 真实可注入故障集全部通过 + (C) 冻结父桥真实形状/受阻证据 + VM 缺/畸形降级分支边界覆盖（不冒充真实）；(D) 明确预加载 loader/父桥残余与未来重跑条件；不升 status | `gap` → `gap`（未改） | t31 真实 Desktop 故障矩阵；contract §7 #24 |
| DSH-INT-19 | notes（acceptanceTest 不变） | notes 旧“帧 schema 未逐字段验证、假值可能误导” | 追加 t30 修复现状（显式 gateway error/真实 links/VM+真实 transport），原 acceptanceTest 不放宽，待 QA t33 复验，status 不改 | `partial` → `partial`（未改） | t30 DSH-STUB-SLOT-FIX；Round4 R4-02；contract §7 #25 |
| DSH-INT-27 | notes（acceptanceTest 不变） | notes 旧“其余 14 类仅名称存在、未实测渲染” | 追加 t30 逐 slot 诊断现状与 VM/真实 transport 证据；原 acceptanceTest 不放宽，待 QA t33；20 条迟到警告为残余 UI noise 不纳入放行/通过条件 | `partial` → `partial`（未改） | t30 DSH-STUB-SLOT-FIX；t31 late-slot 观察；Round4 R4-03；contract §7 #25 |

- `matrix.json` 总 items=154、ID 顺序/计数/优先级/status/targetBehavior/source/title/ownerRole 全部不变；`counts`（verified33/partial65/unverified7/gap49；P0 26/P1 64/P2 64）不变；仅上述 5 行的 `acceptanceTest`/`notes` 字段变化（DSH-INT-19/27 仅 notes）。
- `contract.md` 仅 §7 追加 #22–#25 四个裁决条目；不改首要基线/§4 硬门禁/§5 原则/§9；`roadmap.md` 仅新增 §2.1 三项执行标注，不改路线项/波次/依赖/退出条件。

## 6. 本次不改变/不声称

- **不改 status、不预先 `verified`**：上述 5 行均保持原 status；其余 149 行完全未动；不宣布 DSH-INT-24/ECO-02/DSH-INT-32/19/27 或任何 Wave 1 行通过；最终 pass 由 QA `t33` 与 t14 依据完整证据判定。
- **不冒充全部门禁通过**：Round4 报告自身结论仍是 FAIL（当时 P0 22 pass/2 fail/2 blocked、Wave1 P1 51 pass/2 fail/3 blocked）；t30/t31 修复后的完整 QA 复验尚未发生；BASE-03/04/09、DSH-INT-34 等残余不由本裁决关闭；整体仍不得称“完美兼容/全部已验证/可发布”。
- **不放宽安全/审批/数据边界**：D1 fail-closed、D2 超时/取消不执行与不悬挂、D3 不白屏/DSH 原标签可用/可读诊断、D4 原 19/27 验收均不降低；旧版/未来版前向兼容原则仍不是当前支持（沿用 t17/#21）。
- **不修改**：业务源码/测试/README/CI/首要支持基线/154 行其他字段/任何 status。t34 仅修改 `docs/compat/contract.md`、`docs/compat/matrix.json`、`docs/compat/roadmap.md` 并新增本文件；未提交/未推送。

## 7. 复核命令（只读）

```powershell
cd D:\dsh-icode
node -e "const m=require('./docs/compat/matrix.json');console.log(m.items.length, JSON.stringify(m.counts.byStatus), JSON.stringify(m.counts.byPriority)); for(const id of ['DSH-INT-24','DSH-ECO-02','DSH-INT-32','DSH-INT-19','DSH-INT-27']){const x=m.items.find(i=>i.id===id); console.log(id, x.priority, x.status)}"
git show HEAD:docs/compat/matrix.json > $env:TEMP\matrix-before.json  # 对比仅 acceptanceTest/notes 变化、ID/顺序/counts/status 不变
git diff -- docs/compat/contract.md docs/compat/roadmap.md
node tests/compat/probe-real-host-eachask.mjs        # 受支持 Node + 真实 DSH/iCode+Chrome 环境
node tests/compat/probe-real-host-approval-timeout.mjs
node tests/compat/probe-real-desktop-faults.mjs
```
