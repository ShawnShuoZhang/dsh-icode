# dsh-icode 兼容性迭代路线图（Roadmap v1.0）

- 版本 `1.0`；日期 2026-12-31；输入：`docs/compat/contract.md`（判定规则/支持边界）与 `docs/compat/matrix.json`（154 行唯一 ID 的状态/优先级/验收/负责人）。缺口编号来自 t2 `icode-gap-analysis.md`、t3 `dsh-ecosystem-gap-analysis.md`、t16 `dsh-latest-baseline-delta.md` 与 `CI.md`。
- 顺序与后续任务边界：**Wave 1A DSH/运行时硬化（t6）→ Wave 1B iCode 全能力补齐（t7）→ Wave 1 独立 QA 矩阵验证（t8）→ Wave 1 独立审查（t9）→ Wave 2A iCode 残余 P1/P2（t10）→ Wave 2B DSH 残余 P1/P2（t11）→ 最终独立验证（t12）→ 最终独立审查（t13）→ 整合就绪与追溯（t14）→ 发布准备（t15）**。与团队任务依赖一致：t6 依赖 t4/t5；t7 依赖 t6；t8 依赖 t7；t9 依赖 t8；t10 依赖 t6/t7/t9；t11 依赖 t6/t7/t10；t12 依赖 t8/t11；t13 依赖 t11/t12；t14 依赖 t11/t12/t13；t15 依赖 t6/t7/t10/t11/t14。

## 1. 执行与门禁原则

1. **先关闭 P0，再谈全能力**：Wave 1 必须关闭全部 P0（26 个 P0 行中除最终发布门禁 BASE-09 外的 25 行均转 verified；BASE-09 只在最终门禁判定）；Wave 1 不通过，不进入 Wave 2、不发布、不对外称“已兼容”。
2. **先 DSH/运行时硬化，再 iCode 补齐**：t7 依赖 t6，因为 iCode 的原生测试/真实 E2E 需要可解析的兼容 DSH CLI、受支持 Node、降级后的 Host/Client 结构、正确的工具过滤与真实 iframe 传输；避免在环境/架构未硬化时把失败误归因于 iCode。
3. **证据驱动，不由实现者自评**：每个路线项都必须有可执行验收证据（命令、测试 ID、真机场景、日志/截图、HEAD SHA、DSH/iCode/Node/OS 版本）；`SKIP`、离线 PASS、桩测试 PASS 均不能当原生验收通过；t8/t12 独立验证、t9/t13 独立审查 verdict=pass 才放行下一阶段。
4. **一次只认当前 HEAD 与最新实际安装**：DSH 0.4.0-rc.2、iCode 0.43.0、Windows x64、受支持 Node 24.22.3/26.13.1（`engines.node`）；系统 Node 24.12.0 只作诊断。旧 DSH 0.3.0-rc.1/iCode 0.42.0/Web 0.4.0-rc.1 声明只作历史，不作验收输入。
5. **降级可解释、原生数据不损坏**：任何修复/硬化不得以“删失败测试、跳过、mock 后端、强行通过”达成；缺依赖按合同 §5 只关闭对应能力并给可见诊断；验收需含数据前后对比。
6. **发现即回流**：Wave 2/最终门禁若发现新 P0 或 P1 架构缺陷，重开 Wave 1 对应项并把新矩阵 ID/证据写入 matrix；t9 的 findings 可追加 Wave 2 项/调整验收，但不改变波次顺序与“P0 优先”。
7. **未来前向兼容原则（非当前承诺、不增加当前工作量）**：保留版本/能力探测与适配层边界，不把实现写死为“仅最新版可用”，也不把版本号当作唯一加载开关；未来如需把往前若干代旧版纳入支持，须另立任务、新增独立矩阵条目（新 ID，不得改名/降级现有 154 行）并具备审计证据、隔离环境/接口夹具与真实旧版安装（如可得）验证、独立审查后如实发布；在正式纳入前旧版一律未验证、不冒充支持、不计入当前完美兼容/发布声明。当前路线工作量、P0/P1 与退出条件只覆盖 154 行 LATEST 合同。

## 2. 阶段与任务边界总览

| 阶段 | 任务/执行者 | 范围 | 进入条件（依赖） | 退出门禁 |
| --- | --- | --- | --- | --- |
| Wave 1A：DSH 生态与运行时硬化 | t6 → `dsh-specialist` | DSH-GAP-P0-01/02/03/04、DOM-01、P1-01/02/03/04/08 与 RM-W1-DSH-E2E；含 engines.dsh/CLI/primitives/内部适配/工具过滤/传输/终端/Node 门禁 | t5 合同冻结（本三文档）；t4 CI 底座 | 本阶段 11 项退出条件全部满足；P0-02 使 CLI/launcher/terminal 可用；受支持 Node 下基本真实环境可运行；交给 t7 |
| Wave 1B：iCode 全能力补齐 | t7 → `icode-specialist` | IC-GAP-P0-01/02、P1-03/04/08 与 RM-W1-ICODE-E2E（含 IC-CAP-26 的 23 组浏览器 + 真实 Desktop） | t6 完成 | 本阶段 6 项退出条件全部满足；13 项真实 `npm test` 失败全部消除（71/71）；iCode P0/P1 阻断项与 UI E2E 全部通过；交给 t8 |
| Wave 1 验证/审查门 | t8 → `qa-engineer`；t9 → `adversarial-reviewer` | DSH-GAP-P0-05、RM-V1-01、RM-R1-01、RM-REG-01 | t6、t7 完成 | full 退出 0 且无 SKIP；Wave 1 范围 P0 0 开放、P1 全部 verified；既有 verified 行（RM-REG-01 的 32 行 + IC-EXT-01）无回归；远端 offline 四 job 与 native job 绿；t9 verdict=pass 无 blocker/high；否则 t8/t9 failed，禁止进入 Wave 2 |
| Wave 2A：iCode 残余 P1/P2 | t10 → `icode-specialist`（qa 协同 P2-17） | IC-GAP-P1-05/09/10、P2-12..21、RM-W2A-POLISH | t6、t7、t9（含审查发现分配） | 本阶段 14 项退出条件全部满足；iCode 侧无开放 P1/P2 gap；/diagram 等 unverified 转 verified 或明示边界；t9 medium/low 分配项关闭 |
| Wave 2B：DSH 残余 P1/P2 | t11 → `dsh-specialist`（release-ops/compat 协同） | DSH-GAP-P1-05/06/07、P2-01..07、RM-W2B-BOUNDARY | t6、t7、t10、t9 | 本阶段 11 项退出条件全部满足；DSH 侧无开放 P1/P2 gap；平台边界准确；打包校验完整且最终产物重建；交给 t12 |
| 最终验证 | t12 → `qa-engineer` | RM-V2-01：全 154 行逐行验证 + 全量回归 + 最终 HEAD 构建 | t8、t11（及 t10） | 全部 P0/P1 verified；P2 无 gap；full 退出 0 无 SKIP；证据绑定 HEAD；任一失败 t12 failed，不进入审查 |
| 最终审查 | t13 → `adversarial-reviewer` | RM-R2-01：最终 diff/证据/文档/发布说明独立审查 | t11、t12 | verdict=pass；无 blocker/high；findings 全关闭或有记录的可接受残余且不影响 P0/P1 |
| 整合就绪与追溯 | t14 → `compat-architect` | RM-INT-01：矩阵状态/证据更新、三文档一致性、100% 行追溯 | t11、t12、t13 | 154 行 100% 有验收证据或 N/A；P0/P1 0 开放；matrix/contract/roadmap 一致；不改业务源码 |
| 发布准备 | t15 → `release-ops` | RM-REL-01：版本、文档、打包校验、推送 fork | t6、t7、t10、t11、t14 | 发布清单完成；产物重建且摘要/成员一致；推送后远端 HEAD/CI 可查；无未验证支持声明；不绕过 t13 |

> 范围说明（2026-12-31 澄清）：本表及全部波次、项数、依赖与退出门禁只覆盖当前 154 行 LATEST 合同（DSH 0.4.0-rc.2 + iCode 0.43.0 + 受支持 Node / Windows x64）；未新增旧版矩阵条目、旧版适配/回归路线项或验收目标。§1 第 7 条与 §11 第 8 条仅为未来前向兼容架构原则，不构成当前 P0/P1 或验收门禁。

### 2.1 Round4 验收语义裁决执行标注（2027-01-01，t34；不改当前门禁/状态）

> 以下路线项按 `contract.md` §7 #22–#25 与 `ROUND4-DECISIONS.md` 裁决执行；matrix 的 154 行、ID/顺序/计数/优先级、status、P0/P1 指标与硬门禁均不变，最终 pass 仍由 QA t33/t14 判定，本裁决不宣布任何条目通过。

- **DSH-GAP-P1-02（DSH-INT-24、DSH-ECO-02）**：验收按 D1/D2 执行——iCode agentless 桥对 DSH each-ask 以“显式说明 + fail closed（APPROVAL_UNAVAILABLE，不执行 body，/tools、bridge status、Host logger、trace `agentless-ask` 可见）”为主契约；allowed-once 仅作 DSH 自有 Agent 路径正向证据，不要求 iCode 桥伪造；超时/取消接受 t31 受控短超时（DSH Agent + fixture `timeout:250`；iCode `CHRYS_APPROVAL_TIMEOUT_SECONDS=1`）与 iCode `session/cancel` 作为实际验证，不强制真等满生产 300s，但 notes/报告须写明生产 300s 未端到端实测、fixture 非生产 UI 超时。
- **DSH-GAP-P0-04（DSH-INT-32）**：验收按 D3 执行——真实可注入故障（parent `__DSH_TRANSPORT__` 移除/改形、缺 `dshIcode.shortcutConfig`、输出桥写入拦截修复/冻结、不可配占用退避、发布后篡改阻断、晚移除 loader）+ Electron 冻结父桥（picker/hostPaths/dshDesktop）真实形状/冻结/受阻证据 + 基于真实源码 VM 的缺/畸形降级分支覆盖；VM 只记边界覆盖、不冒充真实注入；真实预加载 loader 移除/畸形仍为残余，若父桥未来不再冻结须重跑真实注入；不得据此直接升 status。
- **DSH-GAP-P1-03 / RM-W1-DSH-E2E（DSH-INT-19、DSH-INT-27）**：原 acceptanceTest 不放宽；t30 修复后由 QA t33 按原验收独立复验，t34 不宣布通过；t31 观察到的 20 条迟到 `slot.*` 警告仅为残余 UI noise 记录给后续（建议 t30 follow-up 消除瞬时假告警），不纳入本裁决放行，也不作为 DSH-INT-27 通过条件。

### 2.2 Round5 F-04 英文 UI/i18n 裁决执行标注（2027-01-01，t46；不改 154 项/status）

> 按 `contract.md` §7 #26–#27 与 `ROUND5-DECISIONS.md`：只读实测真实 iCode 0.43 原生具备 en/zh-Hans i18n、DSH 0.4.0-rc.2 Locale 支持插件 zh/en 字典，故**完整英文 UI 是可达且必须实现的合同能力**；**不接受仅 zh-Hans 回退为完成**。当前 DSH-OPS-11（gap）/IC-CMD-10（partial）保持未 pass/不预升 verified；`IC-ENV-01` 文档计数由 t44 刷新，不与本裁决混同；核心功能/安全/审批/数据边界不因 i18n 降低或放宽。

- **既有路线项收紧执行**：`DSH-GAP-P2-03`（DSH-OPS-11、DSH-INT-02）与 `RM-W2A-POLISH`（IC-CMD-10）的已报告实现只保留为当前实现事实（en 元数据 title/description/fallback 声明；`/language` 面板/持久化 A），**不再以 zh-Hans 回退视为完整英文 UI 完成**；t12 F-04 fail 保持，相关行在完整英文 UI 实现并独立复验前不得判 pass/verified。
- **新增后续路线项 `RM-F04-I18N-01`（P2/F-04 后续；不改 154 项/ID/优先级/status；由 captain 在最终发布前派发；owner `dsh-specialist` + `icode-specialist`；QA 独立复验）**：按 ROUND5-DECISIONS §2 最小必须实现面落地英文 UI/i18n 并以真实 Desktop/Web E2E 验收——(1) en.meta.detail 指向实际英文详情资源，Plugin Manager en 页无中文正文；(2) DSH 外显面（切换入口/菜单/按钮/aria/tooltips、Config schema 描述/校验错误、启动/安全模式/能力探测诊断）英文完整无中文泄漏；(3) 插件 Web UI 全部用户可见文案（标题/按钮/菜单/面板/对话框/设置/帮助/指南/通知/错误）接入完整 zh/en 字典（DSH `ctx.locale.register`/bind 或等价）并由 DSH locale 驱动；(4) 后端移除硬编码 `Localizer('zh-Hans')` 与 `format_message` 绕过，iCode 原生消息/man/guide/错误按所选 locale 用原生 Localizer 输出；(5) `/language` 与 DSH 活动 locale 一致且不强行改写 DSH 外壳，刷新/重启保持；zh-Hans 不回归；(6) 静态扫描+单元+真实 Desktop/Web E2E 证据与日志。**完成并经 QA 独立复验前 DSH-OPS-11/IC-CMD-10 保持未关闭，不得以“回退已声明”替代实现；若 t15 发布前未完成，则 F-04 继续阻塞最终发布门禁（BASE-09 不通过），不得声称可发布/完美兼容。**
- **IC-ENV-01 文档计数（t44/最终发布准备）**：按最终真实数字刷新用户文档并保留旧 Round5 段落为历史（t12 full 记录 npm 104/104；最终文件集离线 262 ZIP/261 tgz、static-js 95、static-python 40、tests-core 16 等；以 t44 最终复核为准）；未刷新前 IC-ENV-01 不 pass，本裁决不修改其 status。

## 3. Wave 1A — DSH 生态与运行时硬化（t6，`dsh-specialist`）

| 路线项 | 标题 | 任务 / 负责人 | 覆盖矩阵 ID | 依赖 | 验收证据（可执行） | 退出条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **DSH-GAP-P0-01** | 版本护栏、engines.dsh、testedVersion 对齐与激活前能力探测（P0-01） | t6 / `dsh-specialist` | `BASE-02`、`BASE-06`、`DSH-INT-07` | t5 合同生效（本文件与 matrix.json） | COMPAT-DSH-VERSION-01：package.json 出现 engines.dsh（范围只含已验证版本且含 0.4.0-rc.2）；scripts/dsh.js:6 的 testedVersion 与文档/运行版一致；真实 0.4.0-rc.2 在范围内加载通过；模拟越界版本（0.4.0-rc.1、0.3.0-rc.1、未来版本）与缺失必需服务 → 得到 DSH incompatible-version 拒绝或插件可见降级；DSH 原标签可用；DSH 原生会话/profile 数据哈希不变。 | 版本范围只声明已实测通过的精确版本；0.4.0-rc.2 正常加载；越界/缺能力不白屏、不破坏 DSH、有可读诊断；文档/脚本/运行时版本三方一致；任何 DSH/iCode 升级重开本项。 |
| **DSH-GAP-P0-02** | CLI 发现（findCli/DSH_CLI/npm/bundled）与 Web 形态真实可用（P0-02） | t6 / `dsh-specialist` | `DSH-OPS-04` | DSH-GAP-P0-01 | COMPAT-DSH-CLI-01 + COMPAT-LATEST-COMBO-01：`node --test tests/launcher.test.js tests/terminal.test.js` 通过；`npm start -- --port 0` 输出可打开的所有者 URL；浏览器/桌面入口不再因 CLI 前置被阻断；DSH_CLI 错路径/版本不匹配/只有 bundled CLI 场景逐一给出可操作诊断；记录真实安装的 CLI 版本与形态。浏览器 23 组与真实 Desktop 全绿在 t7 完成后的 t8 联合验收（entry-browser/entry-desktop 无 SKIP）。 | 不再硬编码过期常量；发现 CLI 后做版本/能力校验；声明支持的 Web 形态在受支持 Node 上 install/start/remove/终端与浏览器前置可执行；不支持的形态（如未验收的 bundled-only）明确拒绝且不误判；日志含形态/版本；23 组浏览器真实全过由 t8 在 t6+t7 完成后判定。 |
| **DSH-GAP-P0-03** | 直接 require primitives 的移除/适配层与逐导出探测（P0-03） | t6 / `dsh-specialist` | `DSH-INT-25`、`DSH-INT-05` | DSH-GAP-P0-01 | COMPAT-CLIENT-PRIMITIVES-01：对 0.4.0-rc.2 运行导出快照 diff 为空；隔离 profile 模拟移除任一被用导出 → 打开 iCode iframe 无 `slot entry crashed`，受影响控件降级为自带控件/备用 SVG/禁用提示，DSH 外壳其他 slot 正常；真实 iframe console 无崩溃并完成核心渲染；外层与 iframe 工厂真实执行（COMPAT-DSH-INTERNALS-01 的 loader 部分）。 | 直接 require 被自建控件替换，或集中于一个 ui 适配器并对每个导出做存在性探测+fallback；slot 不白屏；若短期保留直接 require，必须精确版本锁定并在升级前以 37 项导出快照门禁验证（diff 为空），同时写入已知风险；真实 iframe 验证通过。 |
| **DSH-GAP-P0-04** | 私有全局/内部服务/猴补丁的版本适配与防宿主破坏（P0-04） | t6 / `dsh-specialist` | `DSH-INT-28`、`DSH-INT-29`、`DSH-INT-30`、`DSH-INT-31`、`DSH-INT-32`、`DSH-INT-33` | DSH-GAP-P0-01 | COMPAT-DSH-INTERNALS-01：逐私有访问点（slots.entriesOfSlot/entries/label、uiWorkspace.forkSession、layout.panelInfo、uiWorkspace.selection、sessions.retainAgentScope/binding().session.projections.clear/resync、binding().ctx/conversation.input.for、shortcuts.registry.dispatch/invoke/config.getSnapshot、__DSH_TRANSPORT__/__DSH_FILE_UPLOAD__/__DSH_DIRECTORY_PICKER__/__DSH_HOST_PATHS__/dshDesktop/__ModuleLoader__、fetch/anchor/localStorage 改写）做存在性/形状/可扩展性探测与版本分支；真实 Desktop/Web 验证快捷键、fork/panelInfo/selection、会话投影/历史重置、下载/上传/存储隔离、全局桥；逐项缺失/冻结模拟 → 无未捕获异常/白屏、对应功能降级且诊断可见、DSH 原标签可用、退出恢复原方法。 | 静态审计每个私有访问点均有守卫/版本分支；P0-04 全部真实路径通过；无未处理内部依赖；升级指南逐项核对记录归档；缺失/形状变化时降级可见且不破坏 DSH 会话/设置数据。 |
| **DSH-GAP-DOM-01** | GAP-DOM-01：data-windows-menu 死依赖修正与内部 DOM 标记扫描（P2，随 P0-04 在 Wave 1 关闭） | t6 / `dsh-specialist` | `DSH-INT-35`、`DSH-OPS-12` | DSH-GAP-P0-01 | COMPAT-DOM-MARKERS-01：静态扫描 iCode 引用的内部 DOM 属性/CSS 变量在 0.4 产物中的存在性并输出差异；真实 Windows Desktop 0.4.0-rc.2 切换 iCode、展开/收起侧栏、进入/退出全屏，断言 DSH 菜单元素实际属性与 boundingRect 相对 --di-caption-start 对齐、无重叠、notice 按 --dsh-windows-titlebar-height 偏移；浅/深主题截图。 | src/style.css:19 的 [data-windows-menu] 依赖改为 0.4 当前实际锚点/主题令牌或删除；真实 Windows 标题栏无重叠/错位且几何/截图断言通过；DOM 标记扫描纳入合同回归，后续升级差异非空即失败。 |
| **DSH-GAP-P1-01** | Host 硬依赖拆分与可选 Client 服务逐项可见降级（P1-01） | t6 / `dsh-specialist` | `DSH-INT-10`、`DSH-INT-26` | DSH-GAP-P0-01 | COMPAT-HOST-INJECT-01：隔离 profile/harness 分别缺 tools、attachments、clientModules 与 shortcuts/configForms/sessionPanelActivities/contextMenus/sidebarRightTabs/sidebarRight/commandUi/remote:workspaceFiles/conversation 等 → 插件仍激活、iCode 原生对话/切换/设置可用、对应功能关闭且 UI/日志有诊断、DSH 原标签正常；真实 0.4.0-rc.2 全服务时无回归；commandUi 由 dsh-client-commands 提供满足并经真实 iframe 验证。 | Host inject 仅保留传输必需；可选 Host/Client 能力逐项列出“缺失时关闭什么 + 显示什么诊断”；缺任一可选能力不整行失活、不静默消失；模拟与真实环境均通过。 |
| **DSH-GAP-P1-02** | DSH 工具共享：保守过滤、真实审批/guard/hook、回传与超时（P1-02，优先修） | t6 / `dsh-specialist` | `DSH-INT-12`、`DSH-INT-24`、`DSH-ECO-02`、`IC-CAP-10`、`IC-EXT-05` | DSH-GAP-P1-01 | COMPAT-TOOLS-BRIDGE-01 + COMPAT-LATEST-COMBO-01：真实 profile 下 iCode /tools 默认清单与 DSH Tool.listTools 对照，agent_teams_*、session_search*、terminal_*、bash/write/edit/apply_patch、cua_run_code、ops_*、remote_ssh_*、skill 等状态工具 0 泄漏；显式 allow/deny 生效；真实测试工具在 0.43 sub_agent 形态下的批准/拒绝/release/超时/图片/文件回传断言（可用新测试独立验收，或与 t7 的 IC-GAP-P1-03 联调）；DSH each-ask/guard/hook 日志与执行次数记录；`tests/tools.test.js` 增加真实 registry 合同。旧夹具造成的 `tests/ownership.test.js:104` 与 `tests/workflow.test.js:209` 由 IC-GAP-P1-03 迁移后在 t8 联合复验，不作为 t6 单独退出的前置。 | 默认过滤改为显式/保守白名单或工具元数据分类，不再靠名称正则猜测；状态/依赖 Agent 的工具 0 泄漏；批准恰好一次、拒绝/guard 不执行、release 失效、超时 worker 不悬挂；策略语义写入合同/UI；t6 范围内的真实与自动化测试覆盖通过（旧夹具 2 项由 t7 迁移、t8 联合复验）。 |
| **DSH-GAP-P1-03** | iframe RPC 白名单、7 个 stub 流、私有路由真实契约（P1-03） | t6 / `dsh-specialist` | `DSH-INT-34`、`DSH-INT-19`、`DSH-INT-14`、`DSH-INT-15`、`DSH-INT-16`、`DSH-INT-18` | DSH-GAP-P1-01 | COMPAT-TRANSPORT-ALLOWLIST-01：真实 iframe 遍历 DSH 外壳操作集（设置各分组、账号、插件管理、Connectors/MCP、终端新建/重连、文件选择器、导出、工作区 Edit/Folder flow、会话停止/归档），每个 RPC 有预期结果或明确“请在 DSH 标签使用”/禁用入口，无意外转 iCode；7 个 stub 帧与 0.4 前端逐字段对照或禁用；私有 WS/RPC 的 owner 鉴权、24MiB 边界、multipart 二进制、ZIP 导出真实通过；index-inject 对 owner/非 owner 页面行为核对。 | 共享/仿制/禁用 RPC 清单版本化；未覆盖项显示可读提示或禁用入口；新增/改名 RPC 由契约测试发现；真实 iframe 操作集无静默错路/崩溃/白屏；私有协议失败不破坏 worker 或 DSH 外壳。 |
| **DSH-GAP-P1-04** | 终端依赖解析、ABI 探测与真实 PTY（P1-04） | t6 / `dsh-specialist` | `DSH-INT-21`、`DSH-INT-22`、`IC-CAP-15` | DSH-GAP-P0-02 | COMPAT-TERMINAL-DEPS-01 + IC-TERMINAL-REAL：Desktop 与受支持 Web 真实创建 PTY、中文输入、缩放、退出码、清理；node-pty/@xterm/@xterm/addon-serialize 解析与 ABI 记录；缺模块 → iCode 终端入口隐藏/提示、原生对话与其他功能正常、DSH 原终端不受影响；真实 TUI 交接与系统动作（launch_new_chrys_window/openFolder/openTerminal）归 IC-ARCH-07（Wave 2A）；本项只验收终端依赖解析/ABI、协议 PTY、handBack 与 /clear /delete 清理。 | 两种声明形态真实 PTY 通过（或明确不支持并隐藏入口）；终端协议/handBack 实测；缺依赖/ABI 不匹配可见降级；不因 DSH 升级 Node/Electron 或拆包而静默断裂。 |
| **DSH-GAP-P1-08** | Node 运行时产品门禁与受支持 Node 全量验证（P1-08 / IC-GAP-P1-07） | t6 / `dsh-specialist` | `BASE-05`、`DSH-INT-06` | DSH-GAP-P0-01 | COMPAT-NODE-GATE-01：官方 Node 24.22.3 与 26.13.1 下 `verify --suite offline --require-supported-node` 退出 0；同两版本下 Windows native full 退出 0 并留日志；系统 Node 24.12.0 运行 start/desktop 等产品入口得到明确的不支持诊断（非静默继续）；engines.node 未降低；README 列出受支持运行时与验证路径。 | 产品入口启动前检查 Node 并明确拒绝/警告；两个受支持版本完整验收通过；24.12.0 仅作诊断运行、不再作为支持证据；CI/native 日志记录实际 Node 版本。 |
| **RM-W1-DSH-E2E** | Wave 1 真实集成路径与 iframe 全流程验证（DSH 侧） | t6（与 t8 联动） / `dsh-specialist` | `DSH-OPS-01`、`DSH-INT-11`、`DSH-INT-13`、`DSH-INT-17`、`DSH-INT-20`、`DSH-INT-27`、`DSH-INT-37`、`DSH-ECO-01` | DSH-GAP-P0-02；DSH-GAP-P0-03；DSH-GAP-P0-04；DSH-GAP-P1-01；DSH-GAP-P1-03 | 真实 Windows Desktop 0.4.0-rc.2 重装/加载与被测源一致的插件版本；真实 iframe：workspaceFiles 本地读写/搜索/stat/readBytes/changes；attachments 真实图片/文件回传；session.export 真实 ZIP 下载；约 15 类 slot 渲染；主题/语言/字号双向同步与刷新保持；DSH 原生标签在 iCode 活动/崩溃时仍可用且数据不变；记录版本/日志/截图。 | 上述行全部由 partial 转 verified（失败项修复后复验）；安装副本与被测 HEAD/构建一致；真实 E2E 日志/截图/版本归档；无 SKIP。 |

## 4. Wave 1B — iCode 全能力兼容缺口修复（t7，`icode-specialist`）

| 路线项 | 标题 | 任务 / 负责人 | 覆盖矩阵 ID | 依赖 | 验收证据（可执行） | 退出条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **IC-GAP-P0-01** | iCode 0.43 diff/rollback 私有模块迁移与 /fork atSeq、工作流恢复（GAP-P0-01） | t7 / `icode-specialist` | `IC-CAP-04`、`IC-CAP-05`、`IC-CAP-14`、`IC-CMD-05`、`IC-CMD-15`、`IC-CMD-16`、`IC-CMD-26` | t6 完成（受支持 Node / 可解析 CLI 的测试环境） | IC-DIFF-ROLLBACK-043 场景 1-4：/diff 轮次文件/patch/quote/越界错误；rollbackPlan 反向差异/token 过期/篡改/备份缺失/跨范围拒绝/恢复所选并保留未选/saveCopies/revert:false；/fork atSeq 只裁新分支、原会话/工作树不变、无快照拒绝、失败清理子会话；workflow rollback+diff 同结果；复核 widgets.diff_view.* 子助手；`node --test tests/native.test.js tests/workflow.test.js` 中 :43/:70/:168 通过。 | 按 0.43 真实模块位置导入并保留旧版回退；四个验收场景真实执行全通过；/diff /rollback /fork atSeq /工作流恢复不再抛原始 ImportError；相关失败消除且其余既有断言保持。 |
| **IC-GAP-P0-02** | iCode 0.43 SetApprovalMode 签名与审批模式/持久语义（GAP-P0-02） | t7 / `icode-specialist` | `IC-CAP-11`、`IC-CAP-20`、`IC-CAP-12`、`IC-CAP-25`、`IC-CMD-17`、`IC-CMD-24`、`IC-EXT-06`、`IC-CMD-11`、`IC-CMD-12`、`IC-CMD-20` | t6 完成；IC-GAP-P1-08（签名/契约探测基础设施） | IC-APPROVAL-MODE-043 场景 1-4：先完成一轮使 host 存活，session/approval manual→auto→bypass→manual 全部成功并同步 monitor.mode、permissions.currentValue、host.engine.approval_mode；permissionPresets/set 五种输入映射正确；auto 自动执行一次/不再出现人工卡、judging 人工早拒最终不执行、人工超时拒绝；bypass 写文件不弹审批并生效且不误写 iCode 默认配置；`node --test tests/native.test.js tests/ownership.test.js tests/review.test.js` 的 persist 用例（native:147、ownership:61、review:63）通过；工作区/Agent/Settings 即时项复验。 | 构造 SetApprovalMode 不再传 0.43 不支持的 persist；按签名/版本探测兼容；会话级与默认持久语义与原生一致且不误写；三个 P0 失败用例转绿；相关工作区/设置热更新断言通过。 |
| **IC-GAP-P1-03** | 子 Agent 夹具迁移到 0.43 统一 sub_agent 并补完整状态机断言（GAP-P1-03） | t7 / `icode-specialist` | `IC-CAP-16`、`IC-CAP-10`、`IC-CAP-14`、`IC-CMD-26` | IC-GAP-P0-02；DSH-GAP-P1-02 | IC-SUBAGENT-043 场景 1-4：父模型 sub_agent(action=start, profile=explore_agent\|general_agent)；monitor.events 出现 InvocationStarted origin=sub_agent、tool_name/agent_name 与子 InvocationToolCallStart；/tasks 树含子调用；子 400/429 paused→retryAgent/abortAgent 清空；嵌套 DSH 工具批准/拒绝/release/新会话与工作流 dshTools+dshChildren 仅执行一次；`node --test tests/activity.test.js tests/ownership.test.js tests/workflow.test.js` 的 :119/:142/:104/:209 通过。 | 夹具按 0.43 sub_agent 生成 tool_call（保留旧回放兼容）；4 项失败转绿；等待/断言真实覆盖异步子 Agent 状态机而非只换工具名；文档 0.42 结论改标历史并在 0.43 复验后重写。 |
| **IC-GAP-P1-04** | fork × 工作区编辑锁顺序反转死锁修复（GAP-P1-04） | t7 / `icode-specialist` | `IC-ARCH-04` | IC-GAP-P0-02 | IC-CONC-FORK-WS：临时 worker 先完成两轮使 fork 有内容；Promise.all 并发 session/fork（含 atSeq）与 workspace/updateEnvironment\|rename\|delete，正反顺序各测、5 秒内两者均 resolve 且数据一致、20 次压力无永久 pending；检查 chat.lock/creation.locked() 无泄漏，后端存活；修复后 `tests/native.test.js:70` 等相关项保持绿。 | refresh 不在持 chat.lock 时申请 creation（或 workspace 编辑不再嵌套等 chat.lock）；并发场景全通过、无死锁/锁泄漏；锁状态可诊断；未引入新的顺序反转。 |
| **IC-GAP-P1-08** | iCode 私有导入/签名契约冒烟与 backend/info 兼容状态（GAP-P1-08） | t7 / `icode-specialist` | `IC-ARCH-01` | IC-GAP-P0-01；IC-GAP-P0-02 | IC-PRIVATE-API-CONTRACT：186 条 from chrys... import 逐名 + 关键构造/字段（含 SetApprovalMode 签名、ApprovalRequest 字段、widgets.diff_view.* 子助手）+ 核心路径三层探针全部 green；模拟缺模块/属性、签名变化、返回类型变化 → 明确不兼容诊断、不执行半途写入、DSH 原标签可用；backend/info 返回探针 {name, ok, expectedVersion}；每项私有调用至少 1 个真实版本测试。 | 探针覆盖 186 条导入及运行期才触发的子助手；真实 0.43.0 全 green；漂移在首用前/首用时有可读提示而非原始 Python 异常；未来 N+1 未验证前不加载/降级；支持版本写入文档/合同。 |
| **RM-W1-ICODE-E2E** | Wave 1 iCode 全能力真实 E2E 与 UI 覆盖（含 IC-CAP-26 23 组 + Desktop） | t7（与 t8 联动） / `icode-specialist` | `IC-CAP-01`、`IC-CAP-03`、`IC-CAP-08`、`IC-CAP-09`、`IC-CAP-13`、`IC-CAP-15`、`IC-CAP-26`、`IC-DETAIL-01`、`IC-DETAIL-02`、`IC-CMD-02`、`IC-CMD-03`、`IC-CMD-08`、`IC-CMD-14`、`IC-CMD-18`、`IC-CMD-28`、`DSH-INT-23` | IC-GAP-P0-01；IC-GAP-P0-02；IC-GAP-P1-03；DSH-GAP-P0-02；DSH-GAP-P0-03；DSH-GAP-P1-01 | entry-browser 23 组与 entry-desktop 全绿；真实 Desktop/Web 覆盖切后端/恢复/异常回退、/clear /exit /sessions /chdir /fold /models /agents /help /man、附件上传/引用/评分/刷新 receipt、编辑键位与草稿、终端交接与 PTY 基础（系统动作/WindowsApps 归 IC-ARCH-07，Wave 2A）、worker 启动/退出/重连；IC-CAP-26 的布局/主题/图标/弹窗/菜单/焦点/快捷键/窄屏场景；截图/日志/版本归档。 | 上述行由 partial/unverified 全部转 verified（失败修复后复验）；Web/Desktop UI 零复现空洞关闭；23 组+Desktop 无 SKIP；DSH-INT-23 worker 生命周期/崩溃可恢复；真实测试发现的问题关闭。 |

## 5. Wave 1 验证与审查门（t8 `qa-engineer` / t9 `adversarial-reviewer`）

| 路线项 | 标题 | 任务 / 负责人 | 覆盖矩阵 ID | 依赖 | 验收证据（可执行） | 退出条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **DSH-GAP-P0-05** | CI 证据链闭环：远端离线矩阵、受控 native runner、日志与文档计数（P0-05） | t8（qa；release-ops 协作文档） / `qa-engineer` | `BASE-04`、`IC-ENV-01` | t6 全部 Wave 1A 项；t7 全部 Wave 1B 项 | GitHub Actions offline 四矩阵（ubuntu/windows × 24.22.3/26.13.1）成功 run URL/日志；自托管 Windows native-windows 手动 job 成功日志含真实 DSH 0.4.0-rc.2、iCode 0.43.0、受支持 Node、隔离 DSH_HOME/userData 与 full 退出 0；README/COVERAGE/ACCEPTANCE/ENTRY-AUDIT 版本与计数修正（iCode 0.43.0、DSH 0.4.0-rc.2、71 项、85 字段），旧 0.42.0/0.4.0-rc.1 结论加历史/未验证限定；桩测试标注单元回归。 | 远端 offline 四 job 全绿且可查；native job 全绿、退出 0、无 SKIP；文档无过时版本/计数当作当前通过声明；CI 日志/URL 归档并绑定 HEAD；离线 PASS 不外推为原生通过。 |
| **RM-V1-01** | Wave 1 独立兼容性矩阵验证（t8） | t8 / `qa-engineer` | `BASE-01`、`BASE-03` | t6 全部 Wave 1A 项；t7 全部 Wave 1B 项；DSH-GAP-P0-05 的执行 | 以 matrix.json 为测试映射，在受支持 Node 24.22.3/26.13.1 的 Windows 专用 runner 上对 t6/t7 完成后的 HEAD 运行 `node scripts/ci/verify.mjs --suite full --require-supported-node`（真实 DSH Desktop 0.4.0-rc.2 + 真实 iCode 0.43.0 + Playwright/Chromium + 隔离 DSH_HOME/userData）；输出逐矩阵 ID 的结果/命令/版本/日志；Wave 1 全部 P0 行（除最终发布门禁 BASE-09）与 Wave 1 范围内 P1 行无 partial/gap/unverified；重跑远端离线矩阵并归档。 | full 退出 0 且无 SKIP；npm test 71/71、TUI PASS、browser 23/23、desktop PASS；Wave 1 范围 P0 0 开放、Wave 1 范围 P1 全部通过；延后到 Wave 2 的 P1/P2 已注明分配且不属于 Wave 1 门禁；证据绑定 HEAD SHA；任一失败即 t8 failed，不进入 Wave 2。 |
| **RM-REG-01** | 既有 verified 行回归保持（防实现回退） | t8 与 t12 / `qa-engineer` | `BASE-08`、`IC-CAP-02`、`IC-NATIVE-TUI-01`、`IC-CMD-01`、`IC-CMD-04`、`IC-CMD-06`、`IC-CMD-07`、`IC-CMD-09`、`IC-CMD-13`、`IC-CMD-19`、`IC-CMD-21`、`IC-CMD-22`、`IC-CMD-25`、`IC-ALIAS-01`、`IC-EXT-02`、`IC-EXT-03`、`IC-EXT-07`、`IC-EXT-08`、`IC-EXT-09`、`IC-EXT-10`、`IC-EXT-13`、`IC-EXT-14`、`IC-EXT-15`、`IC-EXT-16`、`IC-EXT-17`、`IC-EXT-18`、`IC-EXT-19`、`IC-EXT-20`、`IC-EXT-21`、`DSH-INT-01`、`DSH-INT-03`、`DSH-INT-04` | 无（可与前置并行，但不得跳过门禁） | 回归门禁：t8 与 t12 每次全量执行都保留这些当前 verified 行全绿（离线静态/打包事实、iCode 后端命令语义、原生 TUI 参照、DSH 加载/模块声明/包身份）；对应测试文件、静态校验或真实运行日志与 HEAD 绑定；任何实现改动导致回退即记 FAIL。 | 列出的 32 行在 t8 与 t12 中全部保持 verified；无回归失败；若有实现改动导致回退，修复并复验后才可通过门禁；本项不新增范围，仅防止已验证能力被硬化/补齐改动破坏。 |
| **RM-R1-01** | Wave 1 独立审查（t9） | t9 / `adversarial-reviewer` | （门禁项，不直接绑定行；审查全部证据） | RM-V1-01 | 独立审查 t6/t7/t8 的 diff、测试、证据日志与 matrix 状态变更：是否存在假绿、SKIP 冒充通过、桩测试冒充真实 DSH、未验证项升级为 verified、P0 仅表面修复、私有适配遗漏、降级不可解释或破坏 DSH/iCode 原生数据；逐项输出 findings（id/severity/file/line/requiredFix）与 verdict。 | verdict=pass；无 blocker/high 开放；medium/low findings 要么修复并复验、要么明确分配 Wave 2 路线项并回写 roadmap；不得由实现者自审通过；审查报告归档。 |

> `RM-REG-01` 的 32 行是当前已 `verified` 的行（包身份/模块声明/patch、iCode 后端命令语义、原生 TUI 参照等）；另有 1 个 verified 行 IC-EXT-01（/retry）由 IC-GAP-P2-20 一并复核。本项不新增范围，但 t8/t12 必须在受支持 Node 下保持全绿；任一回归即门禁失败。Wave 1 允许延后到 Wave 2 的仅是明确列入 Wave 2A/2B 的 P1/P2 项；P0 不允许延后（BASE-09 发布门禁除外）。

## 6. Wave 2A — iCode 残余 P1/P2 与细节全量打磨（t10，`icode-specialist`）

| 路线项 | 标题 | 任务 / 负责人 | 覆盖矩阵 ID | 依赖 | 验收证据（可执行） | 退出条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **IC-GAP-P1-05** | 编辑器键位状态空闲过期、缓冲淘汰与 IME 修复（GAP-P1-05） | t10 / `icode-specialist` | `IC-CAP-18`、`IC-EXT-11` | RM-R1-01（含审查发现的分配） | IC-EDITOR-IDLE-STATE 场景 1-4：Vim 普通模式停 >2s 后同一 token 发 x 删字符并保持 vim；插入模式停顿后继续输入不丢字，:wq 只更新草稿不发模型；17 个编辑器并存被淘汰者下次按键可恢复且不影响其他会话；浏览器停顿 2.5s 键盘输入无报错/无模式回退；`node --test tests/refinements.test.js` 编辑器断言保持通过。 | Vim/Emacs 停顿 >2s 不丢键、不强制回 standard；容量淘汰可恢复且不跨会话破坏；IME/组合字符输入有测试；后端与浏览器 E2E 通过。 |
| **IC-GAP-P1-09** | 长任务后台句柄、超时/取消与无孤儿写入（GAP-P1-09） | t10 / `icode-specialist` | `IC-CAP-24`、`IC-EXT-22` | IC-GAP-P1-04 | IC-MANAGE-LONGTASK：桩子进程 sleep >120s，manage/run 前台调用超时前返回 job 或可查询状态；poll/cancel 有效；cancel 后进程退出且无文件变更；覆盖 manage/plugin 确认、rsi optimize、config/checkConnection；discoverModels 总超时上限；断开重连后 jobs 可列/可取消或服务重启明确清理。 | 所有可能超过阈值的操作获得 job 句柄；超时 UI 可 poll/cancel 而非不可追踪；取消终止子进程且无孤儿写入；job 表清理/持久化/重连策略明确并测试。 |
| **IC-GAP-P1-10** | 审批/提问两条答复路径统一校验（GAP-P1-10） | t10 / `icode-specialist` | `IC-ARCH-02` | IC-GAP-P0-02 | IC-ANSWER-VALIDATE：合法单选（标签→values）、多选、自定义经 $events/result 与 session/respond 两路径均通过且结果一致；非法单选多值、未知选项、缺答、空自定义、多余 id、kind!=result 在两条路径均被拒绝或同规则规范化且 pending 不丢失；跨会话 pending 回答被拒绝；拒绝后 icode/pending 与 requests 状态正确且不可重复回答；新增两路径对等自动化测试。 | $events/result 与 session/respond 共用原生/等价校验；非法输入结果一致；合法单选/多选/自定义通过；pending 状态正确；真实 iCode 0.43.0 测试覆盖。 |
| **IC-GAP-P2-12** | 工作区路径身份 realpath 与链接/别名去重（P2-12） | t10 / `icode-specialist` | `IC-ARCH-05` | Wave 1 完成（IC-GAP-P0-02、IC-GAP-P1-04） | IC-WORKSPACE-IDENTITY：Windows junction、SUBST、8.3 短路径与不同目标目录；主工作区切换、attach folders、MRU/refresh 后不产生重复条目、不误合并不同目标；`node --test tests/native.test.js` 工作区项保持通过。 | identity 解析真实路径并对别名/链接有自动化测试；同目录别名合并且不同目标不误合；Windows 实测记录。 |
| **IC-GAP-P2-13** | view.json 损坏恢复与旧 schema/类型容错（P2-13） | t10 / `icode-specialist` | `IC-CAP-24` | IC-GAP-P1-09 | IC-VIEWSTORE-RECOVERY：截断、坏 JSON、旧 schema、state 子键类型错误时启动给出告警、备份坏文件并继续只读/重置视图数据；iCode 原生历史与配置不被破坏；`tests/support.test.js`/refinements 保持通过。 | Backend.load 不因 view.json 损坏退出；备份/告警/恢复路径有测试；原生会话历史保持；不静默丢用户视图数据。 |
| **IC-GAP-P2-14** | UTF-8 截断、Windows 保留设备名与组合字符边界（P2-14） | t10 / `icode-specialist` | `IC-CAP-23` | Wave 1 完成 | IC-UNICODE-EDGE：64KiB 引用预算两端中文/4 字节 emoji、搜索摘录高亮、附件名 CON.png/aux.txt/名称尾点空格、技能/快捷资源名、组合 emoji（VS16/ZWJ）在 Vim/IME 输入；不抛未捕获错误、不丢可见字符或给可理解提示。 | 各边界有自动化断言与可理解错误；Windows 保留名被处理；组合 emoji 输入可用；引用截断不静默切半字符。 |
| **IC-GAP-P2-15** | 工作流/发布小边缘：/man 新命令、rename 空标题、非法模型、timeout 参数（P2-15） | t10 / `icode-specialist` | `IC-ARCH-03` | IC-GAP-P0-01 | IC-WORKFLOW-EDGE：模拟新增第 29 条主命令时 /man 不 KeyError；工作流 rename 空标题恢复自动；非法模型 ID 返回可读校验错误而非原始 KeyError；timeout bool/float(inf) 明确拒绝或规范化；相关单测新增。 | 边缘行为与 Chat/原生一致并有单测；不返回原始 Python/KeyError 字符串；/man 对未来新增命令稳健。 |
| **IC-GAP-P2-16** | 可访问性与本地化细节（P2-16） | t10 / `icode-specialist` | `IC-CAP-23` | Wave 1 真实 E2E 环境可用 | IC-A11Y-SMOKE：仅用 Tab/Enter/Esc 完成切后端、开面板、关弹窗、恢复焦点；读屏名称中英一致且中文界面不混英文；320×568 与 390×844 无水平溢出、主题对比与图标真实绘制；非仅视觉截图。 | 键盘/焦点/读屏/窄屏自动断言通过；aria-label 不再中英混用；无 axe 严重项；真实浏览器记录。 |
| **IC-GAP-P2-17** | 测试反假绿与证据密封（P2-17） | t10（qa-engineer 协同） / `icode-specialist` | `BASE-04`、`IC-EXT-12` | DSH-GAP-P0-05 | IC-TEST-HERMETIC：配置断言锁定 0.43 的 85 字段精确集合（不再是 >=83）；tools 增加真实 registry 合同测试；命令测试增加参数/执行结果断言而非只到面板；client/tools 桩标注为单元回归；CI 提供固定 DSH/Chrome/iCode 版本目录或官方 CLI 安装；文档 23 组/桌面结果可由仓内命令复现并绑定版本。 | 桩测试与真实合同测试分层清晰；无“面板可达=行为正确”的假绿断言；离线/原生证据可由仓内命令复现并绑定版本；CI 保留真实日志。 |
| **IC-GAP-P2-18** | 真实 Web 终端与系统动作风险（P2-18） | t10 / `icode-specialist` | `IC-ARCH-07` | DSH-GAP-P1-04 | IC-TERMINAL-REAL：真实 DSH Web+Windows 创建/输入中文/缩放/多写者只读/退出码/保留 scrollback/关闭/会话删除清理；WindowsApps 的 pwsh/powershell/cmd 别名可实际启动；release/后端切换 PTY 保留策略明确；真实 TUI 交接、launch_new_chrys_window、openFolder/openTerminal 实际弹出与关闭。 | Web/Desktop 终端与系统动作真实执行通过或有明确禁用提示；PTY 生命周期/交接/清理边界文档化并测试；不再仅参数拦截或文档声明。 |
| **IC-GAP-P2-19** | worker 崩溃恢复、内存上限与待处理工具失败（P2-19） | t10 / `icode-specialist` | `IC-CAP-24` | IC-GAP-P1-09 | IC-WORKER-CRASH-RECOVERY：worker 中途崩溃/重启 → 前端 stream 结束、待处理工具调用快速失败不悬挂（不等 300s）、重连后会话可用、提供重试/返回 DSH；seen/staged/jobs 有上限或清理；长宿主多轮内存压力扫描。 | 崩溃/重启路径真实测试通过；pending 有界失败；内存/资源清理策略落地；前端可恢复操作。 |
| **IC-GAP-P2-20** | “继续生成”按钮乐观显示（P2-20） | t10 / `icode-specialist` | `IC-CAP-24`、`IC-EXT-01` | IC-GAP-P0-02 | IC-CONTINUATION-AFFORDANCE：恢复/释放后最后为 error/aborted 的会话不显示可重试按钮（或点击给出准确原因）；可重试会话按钮正常；恢复/释放/错误/中断场景测试覆盖。 | continuation 判定基于宿主/真实可重试状态；无一次错误往返；相关 UI 状态与后端一致。 |
| **IC-GAP-P2-21** | 工作区编辑/释放对审批模式的副作用（P2-21） | t10 / `icode-specialist` | `IC-ARCH-06` | IC-GAP-P0-02 | IC-WORKSPACE-RELEASE-MODE：产品书面决定保留已确认模式或在 UI 明示安全重置；仅重命名工作区不改审批模式（或按决策提示）；改附加目录/删除/释放时行为与决策一致；测试覆盖 auto/bypass 会话。 | 产品语义写入合同/文档；实现与测试一致；不静默重置用户已确认模式（除非 UI 明示安全默认并获确认）。 |
| **RM-W2A-POLISH** | iCode 残余 P2 面板/能力全量打磨与真实 E2E（含 /diagram 离线渲染） | t10 / `icode-specialist` | `IC-CAP-06`、`IC-CAP-07`、`IC-CAP-17`、`IC-CAP-19`、`IC-CAP-21`、`IC-CAP-22`、`IC-CAP-23`、`IC-CMD-10`、`IC-CMD-23`、`IC-CMD-27`、`IC-EXT-04`、`IC-EXT-12`、`IC-EXT-22` | Wave 1 完成；RM-R1-01 findings 分配 | 逐行真实 Web/Desktop E2E：/btw、/usage（days 过滤/周趋势）、/buddy 动画、任务文件 UTF-16 导入、/skills /shortcuts /hooks /mcp /plugins /rsi 管理面板、通知/调试隐私、/language 视觉切换、/tasks 树、/help 内容；/diagram 新增离线 Mermaid 子集单测（支持类型/边界/错误不崩/无网络）+ 浏览器 E2E；/rsi 真实付费优化保持明示边界；后端断言保持。 | 上述行全部 verified；/diagram 离线渲染有单测+E2E；真实付费 RSI/远程 MCP/第三方插件作为明示边界不纳入通过判定；iCode 侧无开放 P2 gap。 |

## 7. Wave 2B — DSH 生态残余 P1/P2 与兼容细节全量打磨（t11，`dsh-specialist`）

| 路线项 | 标题 | 任务 / 负责人 | 覆盖矩阵 ID | 依赖 | 验收证据（可执行） | 退出条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **DSH-GAP-P1-05** | Desktop/Web 安装、升级、卸载语义与 profile 残留（P1-05） | t11 / `dsh-specialist` | `DSH-OPS-02`、`DSH-OPS-03` | DSH-GAP-P0-02 | COMPAT-PROFILE-OPS-01：隔离 DSH_HOME + 独立 Electron userData：旧目录→新目录升级成功、remove、重装幂等；bundle/junction/pnpm-lock/patch 残留清单；desktop/web 双 profile 操作互不写入；iCode 原生历史保留；错误映射可操作；真实脚本/日志留档。 | 升级不因 already-installed 失败（显式 remove→add 或官方升级路径）；remove 后无错误 link 残留；双 profile 隔离；错误可读；自动化脚本可重复执行。 |
| **DSH-GAP-P1-06** | 多客户端/多窗口并发与共享 iCode 状态约束（P1-06） | t11 / `dsh-specialist` | `DSH-OPS-08` | DSH-GAP-P0-02；DSH-GAP-P1-05 | COMPAT-MULTICLIENT-01：隔离目录同时启动 Desktop 与 Web（或同 Web 两浏览器上下文），对同一 iCode 会话并发发送/切换/终端操作；inUse 拒绝/只读占用提示；view.json 锁/版本或确定性最后写胜者且无损坏；终端列表/队列不串话；压力与恢复；文档写明单写者/交接限制；DSH 原生标签数据不受影响。 | 并发有确定锁/拒绝且无数据损坏；双 Host/多标签真实测试通过；限制写入合同/UI；恢复/重连可预测。 |
| **DSH-GAP-P1-07** | 跨平台边界与离线/原生声明分离（P1-07） | t11 / `dsh-specialist` | `BASE-07` | DSH-GAP-P0-05 | COMPAT-PLATFORM-MACOS-01 / COMPAT-PLATFORM-LINUX-01：README/发布说明/合同只声明 Windows x64 实测；macOS/Linux 明确未验证/不支持；ubuntu 远端 offline job 只记离线静态/打包候选，不称 Linux 原生；无 mac/Linux 通过声明；若未来声明支持则附真实平台安装/启动/remove/smoke/离线记录。 | 边界写入文档/发布说明并与合同一致；CI job 标签与证据不误导；未新增平台支持声明（或新增则附真实平台证据）；BASE-07 按“边界成立”转 verified。 |
| **DSH-GAP-P2-01** | Config schema 导出与 tools 等配置校验（P2-01） | t11 / `dsh-specialist` | `DSH-INT-09` | DSH-GAP-P0-01 | COMPAT-CONFIG-SCHEMA-01：cordis_inspect Config.listConfigs 对 dsh-icode 显示 schema；合法/非法 tools.*（如 allow 为字符串）被校验并给可读错误；DSH 配置页可见/可改；iCode /tools 显示生效值/来源；`static-manifest` 保持 PASS。 | export const Config 就位并声明 tools.enabled/allow/deny 及未来键；非法配置被拒绝且诊断；DSH 配置页与 iCode /tools 一致；测试覆盖。 |
| **DSH-GAP-P2-02** | 主题令牌、字号、视觉回归与 iCode 面板渲染（P2-02） | t11 / `dsh-specialist` | `DSH-OPS-10`、`DSH-INT-36`、`DSH-INT-38` | DSH-GAP-P0-04；DSH-GAP-DOM-01 | COMPAT-THEME-TOKENS-01 + COMPAT-DOM-MARKERS-01：静态扫描 iCode 使用的私有令牌/变量/选择器在 0.4 产物的存在性并出差异报告（无未处理缺失）；真实 Desktop/Web 浅/深×字号两档×320/390/1380 宽度截图/样式断言；iCode 面板/Aside/轨迹/设置/弹窗渲染、焦点、可访问性；无偏色/裁切/对比度/滚动定位回归。 | iCode 仅依赖公开令牌或自有 fallback；非公开变量/选择器有替代/删除；视觉回归通过并留截图；iCode 面板不污染 DSH 主文档根；无外观回归。 |
| **DSH-GAP-P2-03** | 中英 i18n 与插件英文详情（P2-03） | t11 / `dsh-specialist` | `DSH-OPS-11`、`DSH-INT-02` | DSH-GAP-P0-04 | COMPAT-I18N-01：真实 Desktop/Web 切 en/zh，逐页检查 iCode 标题/按钮/错误/对话框/设置/帮助/Plugin Manager 详情；文案覆盖静态检查；locale/en.json 增 meta.detail 或明确英文回退；DSH 外壳与 iCode 语言选择一致；中文不回归。 | iCode 可见文案/错误接入中英字典与 locale；英文 DSH locale 下界面/错误/详情可读完整；中文无回归；自动化文案覆盖检查；iCode 终端 locale 独立边界文档化。 |
| **DSH-GAP-P2-04** | 打包校验补全（package.py required）与最终产物重建（P2-04） | t11（release-ops 协同） / `dsh-specialist` | `DSH-OPS-06`、`DSH-INT-08` | DSH-GAP-P0-05；IC-ENV-01 | COMPAT-PACK-ARTIFACT-01：package.py required 覆盖 locale/*.json、icon.svg、cordis.patch.yml、README.md、docs/**/*.md（含 compat）、scripts/src 全量；故意缺任一关键资源时打包失败；正常两次构建摘要清单一致；独立重算 ZIP/TGZ/sha256；解包成员含新增合同/路线图并 smoke 启动；记录最终摘要（不硬编码条目数）。 | package.py 内置 required 与 verify 外部校验双重完整；dist 在最终文档集上重建、清单/摘要与实际一致；解压可启动；发布准备可直接引用产物与摘要。 |
| **DSH-GAP-P2-05** | DSH_PROFILE/自定义 profile、特殊路径与默认 cwd 语义（P2-05） | t11 / `dsh-specialist` | `DSH-OPS-05` | DSH-GAP-P0-02 | COMPAT-PROFILE-PATH-01：隔离 DSH_HOME 下 DSH_PROFILE=desktop/web/custom、含空格/&/!/中文/只读/同步盘路径、Web/Desktop 默认 cwd、DSH_ICODE_WORKDIR、避免静默 mkdir；诊断可操作；文档一致。 | profile 解析支持 DSH_PROFILE/自定义或明确拒绝并文档化；特殊路径有测试/可操作错误；Web/Desktop cwd 规则一致或明确文档；不误写用户目录。 |
| **DSH-GAP-P2-06** | 重启恢复、偏好存储与草稿隔离（P2-06） | t11 / `dsh-specialist` | `DSH-OPS-07`、`DSH-INT-39` | DSH-GAP-P0-04；DSH-GAP-P1-05 | COMPAT-RESTORE-PREF-01：隔离 profile 下多次重启 Desktop、两窗口不同后端恢复；刷新主草稿与侧草稿；杀 worker 后 UI 返回 DSH/重试；sessionStorage/IndexedDB/cookie/Service Worker 隔离探针；DSH 原始键（除设计共享 dsh-icode.active）不被 iCode 改写；多窗口规则文档化。 | 恢复/偏好/草稿行为与文档一致并有真实测试；崩溃可返回 DSH/重试且外层可操作；存储隔离范围明确（功能边界、非安全边界）；多窗口规则文档化。 |
| **DSH-GAP-P2-07** | 能力自检、可见降级与安全模式（P2-07） | t11 / `dsh-specialist` | `DSH-OPS-09` | DSH-GAP-P1-01；DSH-GAP-P0-01 | COMPAT-ERROR-DIAG-01：模拟 DSH_ICODE_PYTHON 错解释器、禁用 workspaceFiles、移除 primitives 导出、杀 worker、移除终端模块；UI 与日志显示可操作中英诊断；安全模式保留切换+iCode 原生对话、关闭 DSH 依赖工具/终端/快捷键；关键失败不再静默 catch；/diagnostics 含集成自检项。 | 启动/运行时能力自检面板可见；关键失败不静默；安全模式可用且 DSH 原标签正常；诊断可读；/diagnostics 不再仅 iCode 模块日志。 |
| **RM-W2B-BOUNDARY** | 生态共享/独立边界真实对照与合同固化（MCP/hooks/技能/模型账号/RSI 工作流） | t11（compat-architect 协同） / `dsh-specialist` | `DSH-ECO-03`、`DSH-ECO-04`、`DSH-ECO-05`、`DSH-ECO-06` | DSH-GAP-P0-03；DSH-GAP-P0-04 | 真实 Desktop/Web 对照 DSH 与 iCode 的 MCP/connectors、hooks/skills、模型/账号、workflow/RSI/automations 列表与触发；断言互不出现/不混用；signed-out/仅 DSH 标签提示明确；DSH 0.4 已删 workflow/Ralph 无残留依赖；contract/README/UI 表述一致。 | 边界行全部 verified；用户可见说明无误导；文档与实测一致；若新增桥接则另立合同行与真实测试，不在本项内默认承诺。 |

## 8. 最终验证、审查、整合与发布（t12–t15）

| 路线项 | 标题 | 任务 / 负责人 | 覆盖矩阵 ID | 依赖 | 验收证据（可执行） | 退出条件 |
| --- | --- | --- | --- | --- | --- | --- |
| **RM-V2-01** | 最终独立兼容性矩阵验证与全量回归（t12） | t12 / `qa-engineer` | `BASE-09` | RM-V1-01；RM-W2A-POLISH；IC-GAP-P1-05；IC-GAP-P1-09；IC-GAP-P1-10；IC-GAP-P2-12；IC-GAP-P2-13；IC-GAP-P2-14；IC-GAP-P2-15；IC-GAP-P2-16；IC-GAP-P2-17；IC-GAP-P2-18；IC-GAP-P2-19；IC-GAP-P2-20；IC-GAP-P2-21；DSH-GAP-P1-05；DSH-GAP-P1-06；DSH-GAP-P1-07；DSH-GAP-P2-01；DSH-GAP-P2-02；DSH-GAP-P2-03；DSH-GAP-P2-04；DSH-GAP-P2-05；DSH-GAP-P2-06；DSH-GAP-P2-07；RM-W2B-BOUNDARY | 最终 HEAD 上对 matrix.json 全部 154 行逐行验证并出测试映射清单：受支持 Node 24.22.3/26.13.1 下 offline 严格全绿；Windows native full 全绿（71/71、TUI、browser 23/23、desktop）；所有 P0/P1 行 verified；P2 行无 gap（允许合同明示边界/不适用）；打包用最终文档集重建且摘要/成员一致；远端 offline 矩阵与 native job 全绿；日志/截图/版本绑定 HEAD。 | 0 个 P0/P1 开放；P2 无 gap；full 退出 0 且无 SKIP；离线/原生/远端 CI 证据可复现；输出 final verification report（逐矩阵 ID 结果 + 命令 + 版本 + 证据路径）并归档；任一失败即 t12 failed，不进入审查。 |
| **RM-R2-01** | 最终独立审查：整合后的 iCode 与 DSH 全能力兼容（t13） | t13 / `adversarial-reviewer` | （门禁项，不直接绑定行；审查全部证据） | RM-V2-01 | 审查最终 diff、测试/证据、matrix 状态、contract/roadmap/发布说明一致性：无假绿/无 SKIP 冒充/无桩冒充真实/无未验证升级为 verified；私有适配/降级/数据保护/平台声明/边界声明准确；逐 findings 结构化输出（id/severity/file/line/requiredFix）与 verdict。 | verdict=pass；无 blocker/high 开放；所有 findings 关闭或明确可接受残余且不影响 P0/P1；不得由实现者自审通过；审查报告归档。 |
| **RM-INT-01** | 整合就绪评估与合同到证据的最终追溯（t14） | t14 / `compat-architect` | `BASE-09` | RM-R2-01 | 以 t12 最终验证报告与 t13 审查为输入，更新 matrix.json 的 status/notes/source（append-only 证据注记）、contract.md、roadmap.md；脚本校验 matrix 可解析、ID 唯一、必需字段、来源文档/行存在；逐行追溯矩阵 ID → 测试/命令/日志 → 状态；P0/P1=0 开放；三文档计数/状态/波次一致。 | 154 行 100% 有验收证据或合同明示不适用；无 P0/P1 开放；matrix/contract/roadmap 一致（ID 全覆盖、counts 一致、无矛盾）；输出整合就绪报告；未验证项不得静默升级为 verified；不改业务源码。 |
| **RM-REL-01** | 发布准备：版本、文档、打包校验并推送 fork（t15） | t15 / `release-ops` | `BASE-09`、`IC-ENV-01` | RM-INT-01 | 版本号/package.json/package-lock/README/COMPAT 文档与基线一致；README/ACCEPTANCE/COVERAGE/ENTRY-AUDIT 的版本与计数更新（iCode 0.43.0、DSH 0.4.0-rc.2、71 项、85 字段）；dist 用最终文档集重建、sha256 独立核对、成员含 docs/compat 三文档；full 最终复跑；git status 干净；提交并推送 origin/main；发布说明列出精确已验证组合（Windows x64 + DSH 0.4.0-rc.2 + iCode 0.43.0 + 受支持 Node）与未验证边界（macOS/Linux 等）。 | 发布清单全部勾选；推送后远端 HEAD 与证据绑定 SHA 一致、远端 CI 绿可查；构建产物可下载且摘要一致；无未验证平台/版本的支持声明；发布准备不替代也不绕过 t13 独立审查。 |

## 9. 缺口 → 路线项覆盖总表（全部审计缺口均已安排波次）

| 缺口 ID | 审计级别 | 审计证据（文档:行） | 摘要 | 主要矩阵行 | 主验收测试 ID | 路线项 / 波次 |
| --- | --- | --- | --- | --- | --- | --- |
| **BLOCK-ENV-01** | P0 | [icode-gap-analysis.md:21,53-62](icode-gap-analysis.md) | 文档验收版本与本机实际错位（iCode 0.42 vs 0.43、DSH Web 0.4.0-rc.1、Node 26.13.1） | `IC-ENV-01` | `IC-ENV-MATRIX-01`、`IC-DOCS-COUNTS` | DSH-GAP-P0-05 / Wave 1 门禁 |
| **GAP-P0-01** | P0 | [icode-gap-analysis.md:214-227](icode-gap-analysis.md) | iCode 0.43 diff/回滚私有模块迁移 → /diff、/rollback、/fork atSeq、工作流恢复不可用 | `IC-CAP-04`、`IC-CAP-05`、`IC-CAP-14`、`IC-CMD-05`、`IC-CMD-15`、`IC-CMD-16`、`IC-CMD-26` | `IC-DIFF-ROLLBACK-043` | IC-GAP-P0-01 / Wave 1B |
| **GAP-P0-02** | P0 | [icode-gap-analysis.md:229-239](icode-gap-analysis.md) | 活动宿主切换审批模式在 iCode 0.43 抛 TypeError（SetApprovalMode 无 persist） | `IC-CAP-11`、`IC-CAP-20`、`IC-CAP-12`、`IC-CAP-25`、`IC-CMD-17`、`IC-CMD-24`、`IC-EXT-06`、`IC-CMD-11`、`IC-CMD-12`、`IC-CMD-20` | `IC-APPROVAL-MODE-043` | IC-GAP-P0-02 / Wave 1B |
| **GAP-P1-03** | P1 | [icode-gap-analysis.md:241-250](icode-gap-analysis.md) | 子 Agent 测试夹具/文档仍用 0.42 的 explore_agent/general_agent，0.43 统一为 sub_agent | `IC-CAP-16`、`IC-CAP-10`、`IC-CAP-14`、`IC-CMD-26` | `IC-SUBAGENT-043` | IC-GAP-P1-03 / Wave 1B |
| **GAP-P1-04** | P1 | [icode-gap-analysis.md:252-257](icode-gap-analysis.md) | /fork 与工作区编辑的锁顺序反转（静态可证，需并发复现） | `IC-ARCH-04` | `IC-CONC-FORK-WS` | IC-GAP-P1-04 / Wave 1B |
| **GAP-P1-05** | P1 | [icode-gap-analysis.md:259-268](icode-gap-analysis.md) | 键位编辑器 1.8s 空闲丢状态并强制回标准；16 缓冲淘汰跨会话 | `IC-CAP-18`、`IC-EXT-11` | `IC-EDITOR-IDLE-STATE` | IC-GAP-P1-05 / Wave 2A |
| **GAP-P1-06** | P1 | [icode-gap-analysis.md:270-274](icode-gap-analysis.md) | 文档要求的 Web 无法定位；findCli 精确锁定旧版本（与 DSH P0-02 同一根因） | `DSH-OPS-04` | `IC-LAUNCH-REAL-INSTALL`、`COMPAT-DSH-CLI-01` | DSH-GAP-P0-02 / Wave 1A |
| **GAP-P1-07** | P1 | [icode-gap-analysis.md:276-279](icode-gap-analysis.md) | Node engines 不满足且受支持版本未验证（与 DSH P1-08 合并） | `BASE-05`、`DSH-INT-06` | `IC-ENGINE-NODE`、`COMPAT-NODE-GATE-01` | DSH-GAP-P1-08 / Wave 1A |
| **GAP-P1-08** | P1 | [icode-gap-analysis.md:281-285](icode-gap-analysis.md) | 186 条私有导入、无版本门禁/能力探测；漂移以原始 Python 异常暴露 | `IC-ARCH-01` | `IC-PRIVATE-API-CONTRACT` | IC-GAP-P1-08 / Wave 1B |
| **GAP-P1-09** | P1 | [icode-gap-analysis.md:287-292](icode-gap-analysis.md) | 长任务超时只停止等待，原生写入无 job 句柄/取消 | `IC-CAP-24`、`IC-EXT-22` | `IC-MANAGE-LONGTASK` | IC-GAP-P1-09 / Wave 2A |
| **GAP-P1-10** | P1 | [icode-gap-analysis.md:294-298](icode-gap-analysis.md) | DSH 原生提问答复路径 $events/result 绕过 iCode 校验 | `IC-ARCH-02` | `IC-ANSWER-VALIDATE` | IC-GAP-P1-10 / Wave 2A |
| **GAP-P2-11** | P2 | [icode-gap-analysis.md:302](icode-gap-analysis.md) | 文档数字/版本与实现脱节（69 vs 71、83 vs 85、0.42/0.4.0-rc.1 旧声明） | `IC-ENV-01` | `IC-DOCS-COUNTS` | DSH-GAP-P0-05 / Wave 1 门禁 |
| **GAP-P2-12** | P2 | [icode-gap-analysis.md:303](icode-gap-analysis.md) | 工作区路径身份不做 realpath（junction/SUBST/短路径） | `IC-ARCH-05` | `IC-WORKSPACE-IDENTITY` | IC-GAP-P2-12 / Wave 2A |
| **GAP-P2-13** | P2 | [icode-gap-analysis.md:304](icode-gap-analysis.md) | view.json 损坏无恢复 | `IC-CAP-24` | `IC-VIEWSTORE-RECOVERY` | IC-GAP-P2-13 / Wave 2A |
| **GAP-P2-14** | P2 | [icode-gap-analysis.md:305](icode-gap-analysis.md) | UTF-8 截断、Windows 保留名、组合 emoji | `IC-CAP-23` | `IC-UNICODE-EDGE` | IC-GAP-P2-14 / Wave 2A |
| **GAP-P2-15** | P2 | [icode-gap-analysis.md:306](icode-gap-analysis.md) | 发布/工作流小边缘：/man 新命令 KeyError、rename 空标题、非法模型 ID、timeout 参数 | `IC-ARCH-03` | `IC-WORKFLOW-EDGE` | IC-GAP-P2-15 / Wave 2A |
| **GAP-P2-16** | P2 | [icode-gap-analysis.md:307](icode-gap-analysis.md) | 可访问性/本地化细节（aria-label 英文混用、缺 axe/焦点断言） | `IC-CAP-23` | `IC-A11Y-SMOKE` | IC-GAP-P2-16 / Wave 2A |
| **GAP-P2-17** | P2 | [icode-gap-analysis.md:308](icode-gap-analysis.md) | 测试假绿/离线可复现性（>=83、面板可达、假 registry） | `BASE-04`、`IC-EXT-12` | `IC-TEST-HERMETIC` | IC-GAP-P2-17 / Wave 2A |
| **GAP-P2-18** | P2 | [icode-gap-analysis.md:309](icode-gap-analysis.md) | Web 终端与系统动作风险（findCli、WindowsApps 别名、PTY 清理/交接） | `IC-ARCH-07` | `IC-TERMINAL-REAL` | IC-GAP-P2-18 / Wave 2A |
| **GAP-P2-19** | P2 | [icode-gap-analysis.md:310](icode-gap-analysis.md) | 内存与崩溃路径（worker 崩溃时工具桥悬挂至 300s、映射无界增长） | `IC-CAP-24` | `IC-WORKER-CRASH-RECOVERY` | IC-GAP-P2-19 / Wave 2A |
| **GAP-P2-20** | P2 | [icode-gap-analysis.md:311](icode-gap-analysis.md) | “继续生成”空闲乐观显示 | `IC-CAP-24`、`IC-EXT-01` | `IC-CONTINUATION-AFFORDANCE` | IC-GAP-P2-20 / Wave 2A |
| **GAP-P2-21** | P2 | [icode-gap-analysis.md:312](icode-gap-analysis.md) | 工作区编辑/释放把空闲宿主审批模式静默重置 manual（需产品确认） | `IC-ARCH-06` | `IC-WORKSPACE-RELEASE-MODE` | IC-GAP-P2-21 / Wave 2A |
| **P0-01** | P0 | [dsh-ecosystem-gap-analysis.md:147-157](dsh-ecosystem-gap-analysis.md) | 版本基线不一致且无 engines.dsh/能力探测（t16 更正为运行 0.4.0-rc.2、仍无护栏） | `BASE-02`、`BASE-06`、`DSH-INT-07` | `COMPAT-DSH-VERSION-01` | DSH-GAP-P0-01 / Wave 1A |
| **P0-02** | P0 | [dsh-ecosystem-gap-analysis.md:159-170](dsh-ecosystem-gap-analysis.md) | findCli 不识别 bundled CLI 且常量过时；Web 安装/启动/相关测试失效 | `DSH-OPS-04` | `COMPAT-DSH-CLI-01` | DSH-GAP-P0-02 / Wave 1A |
| **P0-03** | P0 | [dsh-ecosystem-gap-analysis.md:172-181](dsh-ecosystem-gap-analysis.md) | 直接 require DSH Client primitives（当前 37/37 仍在，仍禁直接 require 且无导出探测） | `DSH-INT-25`、`DSH-INT-05`、`DSH-INT-38` | `COMPAT-CLIENT-PRIMITIVES-01` | DSH-GAP-P0-03 / Wave 1A |
| **P0-04** | P0 | [dsh-ecosystem-gap-analysis.md:183-197](dsh-ecosystem-gap-analysis.md) | 私有全局/内部服务对象/猴补丁 + 新增 data-windows-menu 漂移 GAP-DOM-01 | `DSH-INT-28`、`DSH-INT-29`、`DSH-INT-30`、`DSH-INT-31`、`DSH-INT-32`、`DSH-INT-33` | `COMPAT-DSH-INTERNALS-01` | DSH-GAP-P0-04 / Wave 1A |
| **P0-05** | P0 | [dsh-ecosystem-gap-analysis.md:199-208](dsh-ecosystem-gap-analysis.md) | 验收证据/CI/假绿（t16 更正为 CI 已落地、离线可复现，但 full 红、远端未确认、native 无 runner） | `BASE-04`、`IC-ENV-01` | `COMPAT-EVIDENCE-CI-01` | DSH-GAP-P0-05 / Wave 1 门禁 |
| **GAP-LATEST-01** | P0 | [dsh-latest-baseline-delta.md:213-222](dsh-latest-baseline-delta.md) | 新增：最新真实组合 DSH 0.4.0-rc.2 + iCode 0.43.0 原生验收仍为红（58/71、full 退出 1、browser/desktop SKIP） | `BASE-01`、`BASE-03` | `COMPAT-LATEST-COMBO-01` | RM-V1-01 / Wave 1 门禁 |
| **P1-01** | P1 | [dsh-ecosystem-gap-analysis.md:212-217](dsh-ecosystem-gap-analysis.md) | Host 5 服务硬 inject、可选功能静默缺失 | `DSH-INT-10`、`DSH-INT-26` | `COMPAT-HOST-INJECT-01` | DSH-GAP-P1-01 / Wave 1A |
| **P1-02** | P1 | [dsh-ecosystem-gap-analysis.md:219-231](dsh-ecosystem-gap-analysis.md) | 工具过滤、审批/guard/hook、沙箱边界（87 名中 73 通过、agent_teams_* 漏网、共享测试失败） | `DSH-INT-12`、`DSH-INT-24`、`DSH-ECO-02`、`IC-CAP-10`、`IC-EXT-05` | `COMPAT-TOOLS-BRIDGE-01` | DSH-GAP-P1-02 / Wave 1A |
| **P1-03** | P1 | [dsh-ecosystem-gap-analysis.md:233-238](dsh-ecosystem-gap-analysis.md) | iframe RPC 白名单/假流（反向白名单，新 DSH RPC 默认错路） | `DSH-INT-34`、`DSH-INT-19`、`DSH-INT-14`、`DSH-INT-15`、`DSH-INT-16`、`DSH-INT-18` | `COMPAT-TRANSPORT-ALLOWLIST-01` | DSH-GAP-P1-03 / Wave 1A |
| **P1-04** | P1 | [dsh-ecosystem-gap-analysis.md:240-245](dsh-ecosystem-gap-analysis.md) | 终端依赖 DSH 打包内部模块，Web 形态与升级脆弱 | `DSH-INT-21`、`DSH-INT-22`、`IC-CAP-15` | `COMPAT-TERMINAL-DEPS-01` | DSH-GAP-P1-04 / Wave 1A |
| **P1-05** | P1 | [dsh-ecosystem-gap-analysis.md:247-255](dsh-ecosystem-gap-analysis.md) | Desktop 升级/卸载 profile 语义与残留未验证 | `DSH-OPS-02`、`DSH-OPS-03` | `COMPAT-PROFILE-OPS-01` | DSH-GAP-P1-05 / Wave 2B |
| **P1-06** | P1 | [dsh-ecosystem-gap-analysis.md:257-262](dsh-ecosystem-gap-analysis.md) | 多客户端/多窗口并发与共享 iCode 状态缺跨 Host 约束 | `DSH-OPS-08` | `COMPAT-MULTICLIENT-01` | DSH-GAP-P1-06 / Wave 2B |
| **P1-07** | P1 | [dsh-ecosystem-gap-analysis.md:264-269](dsh-ecosystem-gap-analysis.md) | macOS/Linux 与 Windows 的启动、路径、权限均未验证 | `BASE-07` | `COMPAT-PLATFORM-MACOS-01`、`COMPAT-PLATFORM-LINUX-01` | DSH-GAP-P1-07 / Wave 2B |
| **P1-08** | P1 | [dsh-ecosystem-gap-analysis.md:271-276](dsh-ecosystem-gap-analysis.md) | engines.node 门槛与用户实际 Node/npm 行为脱节，无运行时拦截 | `BASE-05`、`DSH-INT-06` | `COMPAT-NODE-GATE-01` | DSH-GAP-P1-08 / Wave 1A |
| **P2-01** | P2 | [dsh-ecosystem-gap-analysis.md:280-285](dsh-ecosystem-gap-analysis.md) | 未导出 Config，tools.allow/deny 设置无 schema 校验与配置页 | `DSH-INT-09` | `COMPAT-CONFIG-SCHEMA-01` | DSH-GAP-P2-01 / Wave 2B |
| **P2-02** | P2 | [dsh-ecosystem-gap-analysis.md:287-292](dsh-ecosystem-gap-analysis.md) | 主题令牌/内部 CSS 变量依赖未公开项，仅靠 fallback（DOM 标记漂移另列 GAP-DOM-01） | `DSH-OPS-10`、`DSH-INT-36`、`DSH-INT-38` | `COMPAT-THEME-TOKENS-01`、`COMPAT-DOM-MARKERS-01` | DSH-GAP-P2-02 / Wave 2B |
| **P2-03** | P2 | [dsh-ecosystem-gap-analysis.md:294-299](dsh-ecosystem-gap-analysis.md) | 界面文案/ locale 几乎全中文，英文 DSH locale 体验不一致 | `DSH-OPS-11`、`DSH-INT-02` | `COMPAT-I18N-01` | DSH-GAP-P2-03 / Wave 2B |
| **P2-04** | P2 | [dsh-ecosystem-gap-analysis.md:301-310](dsh-ecosystem-gap-analysis.md) | 打包校验遗漏资源、归档/可复现/哈希（产物与摘要已有证据，required 缺口未改、需重建） | `DSH-OPS-06`、`DSH-INT-08` | `COMPAT-PACK-ARTIFACT-01` | DSH-GAP-P2-04 / Wave 2B |
| **P2-05** | P2 | [dsh-ecosystem-gap-analysis.md:312-317](dsh-ecosystem-gap-analysis.md) | 路径与安装目录语义漂移：profile 硬编码、默认 cwd 随形态变化 | `DSH-OPS-05` | `COMPAT-PROFILE-PATH-01` | DSH-GAP-P2-05 / Wave 2B |
| **P2-06** | P2 | [dsh-ecosystem-gap-analysis.md:319-327](dsh-ecosystem-gap-analysis.md) | 重启恢复、偏好存储与草稿隔离只对单窗口/Desktop 有声明，未验证 | `DSH-OPS-07`、`DSH-INT-39` | `COMPAT-RESTORE-PREF-01` | DSH-GAP-P2-06 / Wave 2B |
| **P2-07** | P2 | [dsh-ecosystem-gap-analysis.md:329-334](dsh-ecosystem-gap-analysis.md) | 错误提示层级有限：关键失败静默/仅日志，用户无法判断 DSH 能力降级 | `DSH-OPS-09` | `COMPAT-ERROR-DIAG-01` | DSH-GAP-P2-07 / Wave 2B |
| **GAP-DOM-01** | P2 | [dsh-latest-baseline-delta.md:224-231](dsh-latest-baseline-delta.md) | 新增：data-windows-menu 在 0.4 产物消失，src/style.css:19 仍引用（随 P0-04 在 Wave 1 关闭） | `DSH-OPS-12`、`DSH-INT-35` | `COMPAT-DOM-MARKERS-01` | DSH-GAP-DOM-01 / Wave 1A |

> 审计级别沿用审计原级别；矩阵行优先级按行自身风险定级（如文档口径行 IC-ENV-01 为 P2，但为关闭 P0-05 证据链安排在 Wave 1 门禁）。一个缺口可影响多行，主矩阵行为主要追踪点，完整覆盖见 §10。

## 10. 矩阵覆盖索引（每个 matrix ID 对应波次与路线项）

| 矩阵 ID | 标题（简） | 优先级 | 当前状态 | 覆盖路线项（波次） | 最终复核 |
| --- | --- | --- | --- | --- | --- |
| **BASE-01** | 首要支持基线：Windows x64 Desktop + DSH 0.4.0-rc.2 + … | P0 | `partial` | RM-V1-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **BASE-02** | DSH 版本声明、加载护栏与能力探测（engines.dsh / testedVersion… | P0 | `gap` | DSH-GAP-P0-01（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **BASE-03** | 最新组合原生验收门禁（GAP-LATEST-01 / COMPAT-LATEST-COMBO… | P0 | `gap` | RM-V1-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **BASE-04** | CI 证据链、远端结果与反假绿（P0-05 / COMPAT-EVIDENCE-CI-01） | P0 | `partial` | DSH-GAP-P0-05（Wave 1 门禁）；IC-GAP-P2-17（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **BASE-05** | Node 运行时门槛与受支持版本验证（P1-08 / GAP-P1-07 / COMPAT-… | P1 | `gap` | DSH-GAP-P1-08（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **BASE-06** | 其它/旧/未来版本的能力探测与优雅降级（前向兼容边界） | P1 | `unverified` | DSH-GAP-P0-01（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **BASE-07** | 平台边界：Windows x64 已实测；macOS/Linux 不声明支持（P1-07） | P1 | `gap` | DSH-GAP-P1-07（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **BASE-08** | 不适用范围：DSH TUI、远程访客/非 owner、DSH 原生功能替代 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **BASE-09** | “完美兼容”发布门禁与最终验收（release gate） | P0 | `partial` | RM-V2-01（最终门禁）；RM-INT-01（最终门禁）；RM-REL-01（最终门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-01** | 一级入口与双后端切换（DSH↔iCode、状态隔离、失败回退） | P0 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-02** | 主命令/别名/扩展命令/斜杠目录、/man、提示快捷方式/技能/插件命令动态清单 | P1 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-03** | 会话生命周期（新建/清除/退出/恢复/重命名/归档/删除/列表） | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-04** | 分支 /fork（当前轮/指定较早轮次/留在原会话或新终端） | P0 | `gap` | IC-GAP-P0-01（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-05** | 回滚 /rollback、消息撤回、反向差异、恢复文件/另存副本/排除项/过期确认 | P0 | `partial` | IC-GAP-P0-01（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-06** | 顺便问 /btw（独立保存、复制/引用/追问/取消/历史/侧栏并存） | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-07** | 上下文/压缩/用量（压力、Token 投影、/usage、/fold history） | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-08** | 轨迹/分析/导出（/trajectory /export /logs、session.jso… | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-09** | 模型与 Agent 配置（/models /agents /reload、发现/测试/复制/… | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-10** | 工具桥（DSH 全局工具 → iCode：按会话主/子/工作流授权、文本/图片/文件/错误） | P1 | `gap` | DSH-GAP-P1-02（Wave 1A）；IC-GAP-P1-03（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-11** | 审批与沙箱（/approval /permission /sandbox /judging … | P0 | `gap` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-12** | 工作区（/workspace /chdir、附加目录、MRU、注册表、保留文件） | P1 | `partial` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-13** | 附件与视觉（上传 16MiB、图片校验/压缩、@file、回放、引用） | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-14** | 工作流 /workflow（发现、校验、预览、运行、审批、重试、取消、历史、文件恢复、DSH… | P0 | `partial` | IC-GAP-P0-01（Wave 1B）；IC-GAP-P1-03（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-15** | 终端交接与工作区 PTY（空闲/确认/未变 owner 交接、!、/term） | P1 | `partial` | DSH-GAP-P1-04（Wave 1A）；RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-16** | 后台任务、待办、钩子、睡眠、子 Agent（/tasks /inject /steer /r… | P1 | `gap` | IC-GAP-P1-03（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-17** | 伙伴 /buddy（28 物种、孵化、XP、抚摸、静音、角色模型、动画） | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-18** | 编辑器键位与草稿（Ctrl+O /editor、标准/Emacs/Vim、F3、@ 引用、保… | P1 | `gap` | IC-GAP-P1-05（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-19** | 任务文件与编码（≤1MiB、UTF-8/UTF-16 检测、二进制拒绝） | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-20** | 设置、主题与语言（/settings /theme /language、0.43 实测 85… | P1 | `gap` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-21** | 插件/MCP/技能/快捷提示/RSI/管理命令（/plugins /mcp /skills … | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-22** | 通知/诊断/日志隐私 | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-23** | 可访问性、窄屏、多语言与特殊字符 | P2 | `partial` | IC-GAP-P2-14（Wave 2A）；IC-GAP-P2-16（Wave 2A）；RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-24** | 并发、错误路径、超时、降级、升级韧性 | P1 | `gap` | IC-GAP-P1-09（Wave 2A）；IC-GAP-P2-13（Wave 2A）；IC-GAP-P2-19（Wave 2A）；IC-GAP-P2-20（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-25** | 数据归属、迁移与原生所有权交接 | P1 | `partial` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CAP-26** | 桌面/Web 外观、主题图标、设置弹窗几何、菜单、焦点、快捷键 | P1 | `unverified` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-DETAIL-01** | 输入框/侧栏操作（附件、@ 引用、会话/插件引用、评分/反馈、工具图片/文件） | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-DETAIL-02** | 快捷键（原生 TUI F 键、插件内 F1…F12、F3 编辑器） | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-NATIVE-TUI-01** | 原生 iCode TUI 参照对照（真实 0.43.0 无窗口应用） | P1 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-ENV-01** | 文档版本口径、测试计数与设置字段数对齐（BLOCK-ENV-01 / GAP-P2-11） | P2 | `gap` | DSH-GAP-P0-05（Wave 1 门禁）；RM-REL-01（最终门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-01** | /new — 新建会话 | P1 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-02** | /clear — 清除当前会话 | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-03** | /exit — 退出 iCode 回到 DSH | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-04** | /resume — 恢复会话 | P1 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-05** | /fork — 分支会话 | P0 | `gap` | IC-GAP-P0-01（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-06** | /btw — 顺便问 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-07** | /rename — 重命名会话 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-08** | /sessions — 会话列表/恢复 | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-09** | /theme — 主题面板 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-10** | /language — 语言切换 | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-11** | /workspace — 工作区面板 | P1 | `partial` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-12** | /chdir — 切换工作目录 | P1 | `partial` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-13** | /copy — 复制文本 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-14** | /fold — 折叠面板与 /fold history 压缩历史 | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-15** | /diff — 查看差异 | P0 | `gap` | IC-GAP-P0-01（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-16** | /rollback — 回滚文件/会话 | P0 | `partial` | IC-GAP-P0-01（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-17** | /approval — 审批模式面板 | P0 | `gap` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-18** | /models — 模型面板/直接选择 | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-19** | /buddy — 伙伴面板 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-20** | /agents — Agent 面板/直接切换 | P1 | `partial` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-21** | /reload — 重载配置/技能/插件目录 | P1 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-22** | /runtime — 运行环境面板 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-23** | /usage — 用量面板 | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-24** | /settings — 设置面板 | P1 | `gap` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-25** | /plugins — 插件管理面板 | P1 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-26** | /workflow — 工作流面板/命令 | P0 | `partial` | IC-GAP-P0-01（Wave 1B）；IC-GAP-P1-03（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-27** | /help — 帮助面板 | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-CMD-28** | /man — 手册 | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-ALIAS-01** | 5 个别名：quit→exit、cd→chdir、config→agents、agent→a… | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-01** | /retry — 重试失败请求 | P2 | `verified` | IC-GAP-P2-20（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-02** | /inject — 向运行中任务注入调整 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-03** | /steer — 引导运行中任务 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-04** | /tasks — 后台任务/子 Agent/待办面板 | P2 | `partial` | RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-05** | /tools — DSH 工具共享面板 | P1 | `gap` | DSH-GAP-P1-02（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-06** | /permission — 权限预设 | P0 | `gap` | IC-GAP-P0-02（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-07** | /trajectory — 轨迹分析/导出 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-08** | /export — 导出会话/轨迹 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-09** | /logs — 日志查看 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-10** | /history — 历史开关 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-11** | /editor — 键位编辑器 | P1 | `gap` | IC-GAP-P1-05（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-12** | /diagram — 离线 Mermaid 子集渲染 | P2 | `unverified` | IC-GAP-P2-17（Wave 2A）；RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-13** | /guide — 本机指南 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-14** | /diagnostics — iCode 模块日志/诊断 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-15** | /migrate — 原生迁移 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-16** | /skills — 技能管理 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-17** | /shortcuts — 快捷提示管理 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-18** | /hooks — 钩子管理 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-19** | /mcp — MCP 管理/连接 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-20** | /sandbox — 沙箱管理 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-21** | /grants — 可复用授权 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **IC-EXT-22** | /rsi — RSI 生命周期 | P2 | `partial` | IC-GAP-P1-09（Wave 2A）；RM-W2A-POLISH（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-01** | 私有 iCode 导入/签名的版本契约、能力探测与可读诊断（GAP-P1-08） | P1 | `gap` | IC-GAP-P1-08（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-02** | 审批/提问两条答复路径的校验一致性（GAP-P1-10） | P1 | `gap` | IC-GAP-P1-10（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-03** | 工作流/手册边缘校验：新增主命令 /man、rename 空标题、非法模型 ID、timeo… | P2 | `gap` | IC-GAP-P2-15（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-04** | fork × 工作区编辑/删除的锁顺序反转死锁（GAP-P1-04） | P1 | `gap` | IC-GAP-P1-04（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-05** | 工作区路径身份 realpath 与链接/别名去重（GAP-P2-12） | P2 | `gap` | IC-GAP-P2-12（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-06** | 工作区编辑/释放对审批模式的副作用（GAP-P2-21，需产品确认） | P2 | `gap` | IC-GAP-P2-21（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **IC-ARCH-07** | 真实 Web/Desktop 终端系统动作与 PTY 边界（GAP-P2-18） | P2 | `gap` | IC-GAP-P2-18（Wave 2A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-01** | 包身份 dsh-icode@0.3.0 private ESM 与 profile 本地 l… | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-02** | exports 与 locale/icon/detail 资源 | P2 | `partial` | DSH-GAP-P2-03（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-03** | dsh.bundle.patch → cordis.patch.yml 加载合成 | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-04** | dsh.client：platform web / immediately / inject… | P2 | `verified` | RM-REG-01（Wave 1 门禁） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-05** | 手写 window.__ModuleLoader__.load 工厂（外层/iframe） | P1 | `partial` | DSH-GAP-P0-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-06** | engines.node 与 ws 8.23.4 依赖 | P1 | `partial` | DSH-GAP-P1-08（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-07** | 缺失 engines.dsh / peer / 版本能力声明（P0-01） | P0 | `gap` | DSH-GAP-P0-01（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-08** | files / pack 校验遗漏资源 | P2 | `gap` | DSH-GAP-P2-04（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-09** | 无 Config 导出（schema 缺失，P2-01） | P2 | `gap` | DSH-GAP-P2-01（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-10** | Host 5 个硬 inject 依赖、可选能力静默缺失（P1-01） | P1 | `gap` | DSH-GAP-P1-01（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-11** | ctx.tools getAll / get / execute 契约 | P1 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-12** | 静态正则工具过滤（默认泄漏，P1-02） | P1 | `gap` | DSH-GAP-P1-02（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-13** | ctx.attachments 回传（文本/图片/文件） | P1 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-14** | webServer 路由 /dsh-icode-view 与 readResource 文档 | P1 | `partial` | DSH-GAP-P1-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-15** | registerUpgrade /icode/api/remote.mux 私有 WS 协议 | P1 | `partial` | DSH-GAP-P1-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-16** | /icode/rpc 私有协议（24MiB、owner、multipart 二进制） | P1 | `partial` | DSH-GAP-P1-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-17** | /icode/session.export 与 sessionId 正则 | P2 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-18** | webserver/index-inject 仅 owner 注入全部 CSS/JS | P1 | `partial` | DSH-GAP-P1-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-19** | 7 个壳层流 stub（remoteAccess/cua/analytics/pluginE… | P1 | `partial` | DSH-GAP-P1-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-20** | workspaceFiles 0.4 新契约（roots/WorkspaceLocation… | P1 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-21** | 终端 node-pty / @xterm 从 Host/CLI 锚点解析 | P1 | `partial` | DSH-GAP-P1-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-22** | 自建终端协议 terminal/*、handBack unavailable | P1 | `unverified` | DSH-GAP-P1-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-23** | Python worker 独立子进程、环境清理、路径规则 | P1 | `partial` | RM-W1-ICODE-E2E（Wave 1B） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-24** | DSH↔iCode 工具回环（dsh_ 命名、300s、审批/策略） | P1 | `gap` | DSH-GAP-P1-02（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-25** | 客户端直接 require @deepseek-ai/dsh-client-ui-primi… | P0 | `gap` | DSH-GAP-P0-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-26** | 可选 ctx.inject([...]) 服务点缺失静默 | P1 | `gap` | DSH-GAP-P1-01（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-27** | ~15 类 ctx.slots.inject/register 渲染 | P1 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-28** | 读/改 slot 内部 entries（entriesOfSlot/entries、opti… | P0 | `gap` | DSH-GAP-P0-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-29** | 猴补丁 uiWorkspace.forkSession / layout.panelInfo… | P0 | `gap` | DSH-GAP-P0-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-30** | sessions retainAgentScope / projections.clear/… | P0 | `partial` | DSH-GAP-P0-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-31** | shortcuts.registry.dispatch/invoke 猴补丁与 config… | P0 | `gap` | DSH-GAP-P0-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-32** | 私有全局桥 __DSH_TRANSPORT__ / __DSH_FILE_UPLOAD__ … | P0 | `gap` | DSH-GAP-P0-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-33** | 改写 window.fetch / HTMLAnchorElement.click / lo… | P0 | `gap` | DSH-GAP-P0-04（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-34** | iframe 传输白名单（shared 7 项 + 特例）与反向路由 | P1 | `gap` | DSH-GAP-P1-03（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-35** | Desktop 专用适配（dshDesktop protocolVersion/键盘快捷键、… | P2 | `gap` | DSH-GAP-DOM-01（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-36** | DOM/CSS 选择器与内部变量（dockkit/xterm/sidebar/compose… | P2 | `gap` | DSH-GAP-P2-02（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-37** | 宿主语言/主题/设置桥（configForms、theme/locale、command/e… | P1 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-38** | iCode 自有面板/弹窗混用 primitives 与原生 DOM | P2 | `partial` | DSH-GAP-P2-02（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-INT-39** | 双后端隔离（iframe realm、localStorage 前缀、root.inert、… | P2 | `partial` | DSH-GAP-P2-06（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-ECO-01** | DSH 原生会话/Agent 循环/审批/计划任务/Teams 仅 DSH 标签，iCode… | P1 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-ECO-02** | DSH 审批 UI / tools/pre-execute / guards / hooks… | P1 | `unverified` | DSH-GAP-P1-02（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-ECO-03** | 两套 MCP 独立：DSH mcpManager/connectors 不进入 iCode … | P2 | `partial` | RM-W2B-BOUNDARY（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-ECO-04** | 两套 hooks / 技能独立：DSH hooks/skills 与 iCode /hook… | P2 | `partial` | RM-W2B-BOUNDARY（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-ECO-05** | DSH 模型/账号/模型选择器：部分 UI 共享、数据不共享，账号 stub 需防误导 | P2 | `partial` | RM-W2B-BOUNDARY（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-ECO-06** | DSH RSI/工作流/automations/schedule 与 iCode 自有 RS… | P2 | `partial` | RM-W2B-BOUNDARY（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-01** | Windows Desktop 0.4.0-rc.2 真实安装加载（profile junc… | P0 | `partial` | RM-W1-DSH-E2E（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-02** | Desktop 安装/升级/卸载语义与 profile 残留（P1-05） | P1 | `gap` | DSH-GAP-P1-05（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-03** | profile 隔离：desktop 与 web 各不写入、iCode 历史共享按设计声明 | P1 | `partial` | DSH-GAP-P1-05（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-04** | Web 形态与 CLI 入口（findCli / npm CLI / bundled CLI… | P0 | `gap` | DSH-GAP-P0-02（Wave 1A） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-05** | 路径 / profile / 默认 cwd 语义（P2-05） | P2 | `gap` | DSH-GAP-P2-05（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-06** | 打包产物 ZIP/TGZ/SHA-256 可复现与独立核对（P2-04） | P2 | `partial` | DSH-GAP-P2-04（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-07** | 重启恢复、偏好存储与草稿隔离（P2-06） | P2 | `unverified` | DSH-GAP-P2-06（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-08** | 多客户端/多窗口并发与共享 iCode 状态约束（P1-06） | P1 | `unverified` | DSH-GAP-P1-06（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-09** | 错误诊断、能力自检与安全模式（P2-07） | P2 | `gap` | DSH-GAP-P2-07（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-10** | 主题令牌、字号与视觉回归（P2-02） | P2 | `gap` | DSH-GAP-P2-02（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-11** | 中文硬编码与 i18n（P2-03） | P2 | `gap` | DSH-GAP-P2-03（Wave 2B） | RM-V2-01 / RM-INT-01 |
| **DSH-OPS-12** | DOM 标记漂移 GAP-DOM-01：data-windows-menu 消失与 Wind… | P2 | `gap` | DSH-GAP-DOM-01（Wave 1A） | RM-V2-01 / RM-INT-01 |

> 说明：一个矩阵行可由多个路线项引用（例如 IC-CAP-24 横跨长任务、view.json 恢复、崩溃恢复；IC-CAP-14 同时被 P0-01 与子 Agent 迁移引用）；覆盖索引列出全部引用项并取最早波次。`RM-REG-01` 为既有 verified 行的回归保持项。最终门禁 `RM-V2-01` / `RM-INT-01` 对全部 154 行生效（不逐行重复列在索引的“覆盖路线项”中，索引中标注“最终复核”）。

## 11. 变更控制、重排与暂停规则

1. **路线项 ID 稳定**：路线项使用 `IC-GAP-*`/`DSH-GAP-*`（对应审计缺口）与 `RM-*`（验证/审查/整合/发布/回归门禁）；不改名、不复用。新增缺口追加新项并写入 matrix 与 §9；不得删除仍开放的缺口项。
2. **波次不可跳跃**：P0 项不得从 Wave 1 挪到 Wave 2；Wave 1 门禁未通过（t8/t9 任一 failed）时不得开始 Wave 2 或发布；t9 findings 中 blocker/high 必须修复并复验；medium/low 可分配到 Wave 2 但须在对应路线项/矩阵 notes 记录并在 t13 复核关闭。
3. **依赖真实执行**：t7 的验收环境以 t6 产出的 CLI/Node/降级结构为准；若 t6 未能让受支持 Node 上的真实环境可用，t7 不得用 24.12.0 的结果冒充受支持运行时验收。t10 在 t9 通过后启动；t11 在 t10 后启动，避免两 specialists 同时改交叉文件（工具桥/终端/i18n）产生写冲突。
4. **证据归档**：每项完成的证据（命令输出、日志/截图路径、HEAD SHA、精确版本、隔离 DSH_HOME/userData 路径）附在任务报告/验证报告中；t14 将其写入矩阵 notes/追溯报告。不得把“文档声称/上游声明/离线通过/SKIP”作为完成证据。
5. **状态更新节奏**：实现期间可在任务报告中记录建议状态，但 matrix/contract/roadmap 的最终状态更新由 t14 依据 t12 验证报告与 t13 审查统一完成；t8 可先出具逐 ID 验证报告但不改合同基线；任何时点的 matrix 状态不得高于其证据。
6. **发布边界**：t15 只做发布准备（版本、文档、打包校验、推送 fork）；`完美兼容` 表述仅在 BASE-09 全部 6 条成立（t12 全绿、t13 pass、t14 100% 追溯、t15 产物/发布说明一致）后使用；macOS/Linux、旧版/未来版、外部付费/远程服务仍按合同明示边界。
7. **退出即停**：t8/t9/t12/t13 任一返回 failed/needs_revision/reject 时，下游任务不得开始；由 captain 根据 findings 重排修复（P0 回流 Wave 1，P1/P2 回流对应 Wave 2 项），修复后从失败门禁重新验证。
8. **未来旧版支持扩展控制（前向兼容原则，非当前范围）**：未来若要支持往前若干代旧版，必须另立任务与路线项、新增独立矩阵条目与证据（不得复用/改名/降级现有 154 行），并区分隔离真实安装验证与接口夹具/模拟证据；正式纳入前旧版未验证不得冒充支持，当前发布声明只覆盖最新版合同范围；旧版纳入不得降低 LATEST 行为、安全/审批门槛与门禁，也不得作为当前 P0/P1 的前置。当前 t6–t15 工作量不因此增加。
