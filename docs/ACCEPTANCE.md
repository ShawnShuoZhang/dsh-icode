# 0.3.0 验收记录

## 当前验证状态（t12 最终验证 FAIL → t42 修复待独立复验，2027-01-01；t44 刷新）

- **t12 最终判定（Wave 2 `b196abc`；报告提交 `181ba3b`）为 FAIL，不得进入发布/BASE-09，不得称完美兼容/可发布**：全矩阵逐项判定 **135 pass / 7 fail / 12 blocked（154）**——P0 23 pass / 0 fail / 3 blocked（`BASE-03`、`BASE-04`、`BASE-09`）；P1 60 / 2 fail（`IC-CAP-02`、`IC-CMD-28`）/ 2 blocked（`DSH-OPS-02`、`DSH-OPS-08`）；P2 52 / 5 fail（`IC-CMD-10`、`IC-ENV-01`、`DSH-INT-39`、`DSH-OPS-09`、`DSH-OPS-11`）/ 7 blocked（`IC-ARCH-07`、`DSH-INT-09/35/36`、`DSH-ECO-04`、`DSH-OPS-07/10`）。t12 的矩阵 `status` 字段仍为实现前计数 `verified33/partial65/gap49/unverified7`，不自动转 verified；逐项证据见 [t12 最终验证报告](compat/VERIFICATION-FINAL.md)。
- **t12 本地实测与真实产品失败**：官方 Node 24.22.3 与 26.13.1 在 `b196` 产品/实现者测试字节上实跑 `full --require-supported-node` 均 exit0 13/13 PASS（`npm test` **104/104**、真实 TUI、真实 Chrome + bundled DSH Web **23/23**、真实 Windows Desktop 0.4.0-rc.2 全场景与 PTY 通过）；多数真实探针 exit0。但真实 iCode 0.43 的 `/man workflow`、`/man help` 正文仅换行（F-01 high，旧 `assert.ok(c.body)` 对空白假绿；QA 独立回归 10 项 9 pass/1 fail、`verify --suite wave1` exit1）；安全模式主路径可用但 `session/tools` 后 bridge 诊断被清空/误归因（F-05 medium，QA 真实安全模式探针 exit1）。另有 F-02（P0 最终托管证据与门禁缺口：b196 push run 四离线 job success、native job 164279685514 skipped；最终托管 native 成功结果只有历史 `0c3c8cc` run 53028922738）、F-03（P1 OPS-02/08 证据未闭合）、F-04（英文全 UI 未实现；用户文档仍停在 Round5 82 项/85 静态及旧包计数；t46 已裁决完整英文 UI 是必须实现合同，详见 [ROUND5-DECISIONS.md](compat/ROUND5-DECISIONS.md)）、F-06（t12 时非 localStorage 隔离未实现）、F-07（证据缺口，非已证产品失败）。本地全绿不能覆盖 F-01/F-05 真实缺陷。
- **t12 最终文件集计数（时点 `b196` + QA 文件）**：报告写入后 offline **262 ZIP / 261 tgz**（两次 SHA-256 一致；passed8 failed0 warnings1 仅 Node24.12 诊断 WARN）、static-js **95**、static-python **40**、tests-core **16/16**、tests-ci **9/9**；产品/实现者 `npm test` 实测 **104/104**（双 Node）。旧 Round 5（`0c3c8cc`/`24f8e41`）的 npm 82/82、托管 native success 等为历史，不能用于当前 t42 口径。
- **t42 修复进展（提交 `632da51`；t42 自测，仍待 t43 独立复验，不写成最终通过）**：F-01 已修——`backend/commands.py` 对原生 `man_page` 为空（`workflow`/`help`）生成可读本地化 fallback，保留其余 26 条原生正文与 `options_help`；`tests/activity.test.js` 改为非空白强断言并实测 10/10；QA `tests/compat/wave2-final-regression.test.js` 的 `FINAL-W2-Manual` 1/1 pass；`verify --suite wave1` 由 exit1 恢复 exit0。F-05 已修——`src/tools.js`/`src/index.js` 安全模式强制保留 `safeMode`、`mode=safe-mode`、`problem` 与可读 summary，`catalog()` 不清诊断；tools 9/9、真实 `probe-real-safe-mode.mjs` 由 exit1 恢复 exit0（工具零泄漏、终端可读拒绝、DSH/iCode 原生对话可用）。F-03 补真实探针：`probe-real-profile-upgrade.mjs` 验证隔离旧目录 link→真实 `scripts/desktop.js install` 升级当前目录、lock/patch/native 数据检查、`remove` 清理 junction 残留与幂等（OPS-02 脚本级闭环）；`probe-real-multiclient.mjs` 验证两个独立 OS backend 进程真实 `inUse` 拒绝/并发模型 0/`session/release` 后第二进程继续、view 并行写有效 JSON（last-writer-wins 覆盖丢失为受控限制）；**未启动真实 Desktop+Web 双 GUI Host**，DSH-OPS-08 完整 GUI 残余由 QA/t14/t15 判定。F-06 已实现——`src/boot.js` 给 sessionStorage/IndexedDB/cookie 加 `dsh-icode:` 命名空间隔离，iframe 内 SW 注册显式 `NotSupportedError` 可读拒绝；真实 Chrome/DSH Web/iCode 探针 `REAL_STORAGE_ISOLATION_OK` exit0，`tests/web.js` standard exit0；**属同源命名空间功能隔离，不是安全沙箱**（恶意外层同源脚本仍可直接操作原生 API/带前缀数据）。详见 [WAVE2-DSH.md](compat/WAVE2-DSH.md) §11。
- **t42 实际计数与验证范围**：最终提交 clean detached worktree（系统 Node24.12 诊断）offline **passed8 / failed0 / warnings1（node-policy 显式 WARN）/ skipped0**：static-js **98**、static-python **40**、package-build **265 ZIP / 264 tgz**、两次 `.sha256` 清单一致、tests-core **17/17**、tests-ci **9/9**；同一 clean worktree 官方 Node24.22.3 `wave1 --require-supported-node` **passed15 / failed0 / warnings0 / skipped/blocked0**（offline 9 项全 PASS；client-guards13、platform8、真实 icode-native5、evidence10、transport-faults18、QA `wave2-final-regression` 10/10）；定向真实复跑 activity 10/10、tools 9/9、transport 18/18、真实 Web standard exit0、safe-mode/profile-upgrade/multiclient/storage-isolation 探针 exit0。**t42 未重跑完整 `full`、完整 23 组浏览器、真实 Desktop E2E、Node26.13.1 full 或托管 CI；其自测结果不等同 t43 独立复验通过，t12 FAIL 未被本任务写成关闭。**
- **测试计数（实测与当前静态）**：当前 t42 `632da51` 的 `npm test` 静态测试定义为 **106 项**（19 个 `tests/*.test.js`：`tests/tools.test.js` 8→9、`tests/wave2-dsh.test.js` 10→11 各 +1；`tests/activity.test.js` 仍 10 项但强化非空白断言；对照 t12 `b196` 静态/实测 104 项）。**t12 在 `b196` 上实测 `npm test` 104/104**；t42 未重跑全量 `npm test`，完整 106 项实跑待 t43 复验，不能把 104 写成 t42 实测或把 106 写成已通过（t42 定向实测计数见上条）。更早计数（Round 5 82/82、t39 85、Round 3 79）为历史口径。
- **托管 native 与 BASE-09（未闭合）**：最终 hosted native 成功结果只有历史 Round 5 `0c3c8cc` 的 workflow_dispatch run **53028922738**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>，native job success）；它早于 Wave 2/t42，**不能重标为 `a550`/`b196`/`632da51` 的证据**。`a5506a4`（run 53051076325）、`b196abc`（push run 53053022968，仅四离线 job success；native job 164279685514 skipped）、t42 `632da51` 均无 hosted native 成功结果（push 工作流 native 按设计 manual/skipped）；**`t45` 最终 hosted native 尚待运行**。`BASE-03/04` 的最终托管证据、`BASE-09` 最终发布门禁、`t43` 最终复验与发布准备均未完成；**不得称“全部已验证/完美兼容/已发布/所有 P0 pass”。**
- **英文 UI / i18n（F-04，未关闭）**：当前仅 `locale/en.json` 的英文元数据（标题/描述英文；`meta.detail=docs/DETAIL.md` 仍中文、`fallback=zh-Hans`）；插件自有面板/按钮/错误/对话框/设置/帮助/通知大量硬编码中文（t12 扫描 `src/*.js` 约 13,398 汉字），无 `ctx.locale.register`/`bind`/`resolveText` 字典，后端多处固定 `Localizer('zh-Hans')`（configuration/draft_keys/reports）且 `commands.py` 用 `format_message` 绕过 locale，`/language` 仅持久化 `ui.locale`。t42 **未实现完整英文 UI**。t46 只读实测真实 iCode 0.43 原生有完整 en + zh-Hans 资源（约 2041 个带英语 fallback 的 msg 定义、zh-Hans MO 3376 条/295,589B、guides en 39 + zh-Hans 39、Localizer 双语有效无 warning），DSH 0.4.0-rc.2 `@deepseek-ai/dsh-client-locale` 支持 8 发行 locale 与插件 `ctx.locale.register(ns,{zh,en})`/`bind`/`resolveText`；据此裁定**完整英文 UI 可达且必须实现**，`zh-Hans` 显式回退只是未实现前的诚实临时受控残余，**不是已接受边界、不是验收完成**，不得称“英文 UI 已完成/已支持/已通过”。最小实现面 M1–M5、矩阵收紧与后续路线 `RM-F04-I18N-01` 见 [ROUND5-DECISIONS.md](compat/ROUND5-DECISIONS.md)、[contract §7 #26–#27](compat/contract.md) 与 [roadmap §2.2](compat/roadmap.md)；t49（前端/DSH locale）与 t50（后端）在队列中待完成，完成并经独立复验前 `DSH-OPS-11`/`IC-CMD-10` 保持未 pass；若 t15 发布前未完成，F-04 继续阻塞最终发布门禁。
- **非 localStorage 存储隔离（F-06/DSH-INT-39）**：t12 时未实现；t42 已实现 sessionStorage/IndexedDB/cookie 的 `dsh-icode:` 前缀命名空间隔离、iCode iframe 内 Service Worker 注册显式拒绝并给可读说明，真实 Chrome/DSH Web/iCode 跨写探针 exit0、outer DSH 原 API 未改；同源命名空间功能边界，**非安全隔离**，t42 自测通过仍待 t43 独立复验（不能写成安全沙箱或最终通过）。
- **其他残余/开放项**：F-07 证据缺口（OS 系统弹窗/TUI 交接实机、真实 Cordis `Config.listConfigs`/配置页、浅/深×字号×宽度完整视觉矩阵、真实 DSH hooks/skills 与 iCode 双向资源对照、双窗口恢复/发送前草稿/sessionStorage 迁移探针）仍归后续专门任务，不写成已通过；F-03 的 DSH-OPS-08 真实两 OS backend 进程证据未替代真实 Desktop+Web 双 GUI Host；生产 300s 审批超时未端到端等满、受控短超时/取消、agentless each-ask fail-closed、Electron 冻结父桥/VM 边界等按合同与 ROUND4 裁决保留。`IC-ENV-01` 的文档/计数过期部分由本次 t44 四文档刷新修正，是否最终关闭仍由 t43 独立复验/审查判定，本任务不自行标 verified。

## 历史验证记录：Round 5 + t39（产品/测试代码 `0c3c8cc` / HEAD `24f8e41` → `4876fbd`；已被 Wave 2 与 t12/t42 取代，仅作溯源，不是当前状态）

> 以下 Round 5 + t39 的 82/85 项、PASS、托管 run 等仅绑定当时 `0c3c8cc`/`24f8e41`/`4876fbd`；已被 Wave 2（`a5506a4`/`b196abc`）与 t12 最终 FAIL、t42 修复取代。当前状态见上方，不再以本段旧口径作当前验证结论。

- **Round 5 结论（产品/测试代码 `0c3c8cc`，HEAD `24f8e41`，详见 [Round 5 报告](compat/VERIFICATION-WAVE1-ROUND5.md)）**：Wave 1 合同门禁 **PASS**——Wave 1 适用 P0 25/25（不含最终发布门禁 `BASE-09`）、Wave 1 必达 P1 56/56，均 0 fail/0 blocked；全部 26 个 P0 为 25 pass / 0 fail / 1 blocked（仅 `BASE-09` 最终发布门禁，尚未到）。这不是全矩阵/发布通过：Wave 2 的 8 个 P1（`BASE-07`、`IC-CAP-18/24`、`IC-EXT-11`、`IC-ARCH-02`、`DSH-OPS-02/03/08`）与剩余 P2/中低项待后续，t12 最终验证、t13 最终独立审查、t14 整合追溯、t15 发布尚未完成；**不得称“全部已验证/完美兼容/已发布/所有 P0 pass”。**
- **真实环境与测试**：Windows x64、DSH Desktop/Web 0.4.0-rc.2、iCode-TUI 0.43.0、受支持 Node `^24.22.3 || >=26.13.1`、Chrome + Playwright-core 1.66.1。Round 5 在官方 Node **24.22.3** 与 **26.13.1** 上双版本实跑 `node scripts/ci/verify.mjs --suite full --require-supported-node` 均 **13/13 PASS、0 FAIL、0 SKIP**；`npm test` **82/82**、`npm run test:tui` PASS、`npm run test:browser` 真实 Chrome + bundled DSH Web **23/23**、`npm run test:desktop` 真实 Windows Desktop 0.4.0-rc.2 全场景与 PTY PASS；离线 9 项双 Node 全 PASS、两次打包摘要一致。
- **托管 CI**：GitHub Actions 手动 native run **53028922738**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>，head `0c3c8cc`，workflow_dispatch）conclusion **success**；托管 `windows-latest` native job `164200243139` 全步骤 success，verify full exit0 13/13、无 FAIL/WARN/SKIP；托管 offline 四 job 与最终文档 push run `53032443102` 亦 success（push run 的 native 按设计 skipped，不混作 native 证据）。
- **审查与 t39 后续（当时口径）**：t9 独立审查（`d2d4791`）verdict 为 **needs_revision**；t39 `4876fbd` 已实现并自测 W1-R-01..13（其中 **W1-R-03 由 t41 用户文档更新关闭**）并新增回归测试：受支持 Node 自测 `offline --require-supported-node` exit0 passed9、`wave1` exit0 passed14（`wave1-transport-faults` 17/17）、真实 transport/interactions/default-tools/host-evidence/each-ask 探针 exit0；但 **t39 未重跑完整 full、真实 Desktop E2E、Node26.13.1 full 或托管 CI**。当时 HEAD 为 `4876fbd`，其 `npm test` 测试定义静态计数为 **85 项**（t39 在 `tests/refinements.test.js` 增 1、`tests/review-fixes.test.js` 增 2；Round 5 在 `0c3c8cc` 实测 82/82），后续最终 HEAD 的计数、完整复验与审查由 t40/t12 接力。
- **透明残余（不阻塞 Round 5 的 Wave 1 判定，不得写成全部实测）**：生产 300s 审批超时未端到端等满，接受同代码路径受控短超时（DSH Agent + fixture 250ms / iCode 1s）与取消验证，DSH 生产审批 UI 无内建超时、fixture 非生产 UI；iCode agentless 桥对 DSH each-ask fail closed（`APPROVAL_UNAVAILABLE` 无 body、`/tools`/trace 可见），allowed-once 仅 DSH 自有 Agent 路径；Electron 冻结父桥（picker/hostPaths/dshDesktop）由真实形状/受阻证据+VM 降级分支覆盖，预加载 loader 真实缺失仅 VM/晚移除边界；真实 Desktop 健康基线约 20 条迟到 `slot.*` 警告为 UI noise 残余（t39 已做延迟 settle 降噪自测，最终 Desktop 复验以 t40/t12 为准）；未知第三方工具经显式 `allow` 授权风险及付费 RSI/外部模型/真实登录账号等边界沿用合同声明。
- **工具默认策略（当时口径）**：Round 5 在 `0c3c8cc` 上真机默认探针零 `dsh_*`（当时为 independent 元数据+状态族排除）；t39 `4876fbd` 进一步收紧为 **`default-closed`**：无显式 `allow` 时不暴露任何 DSH 工具，仅显式 `allow` 可授权（`deny` 优先），t39 真实默认探针自测 exit0；其后由 t40/t12 复核。

> **历史验证记录（Round 3，产品 `0ff57d5`；其后依次由 Round 5（`0c3c8cc`/`24f8e41`）及 t12/t42 取代，仅作溯源，不是当前状态）**：以下 Round 3 段落中的 79 项、Wave 1 FAIL、Node 26.13.1 原生 full 未跑（待 t23）、自托管 native job skipped、8 项 P0/15 项 P1 证据缺口等均为当时事实；后续 Round 5 曾以 82/82、双 Node full 13/13、托管 native run 53028922738 success、Wave 1 PASS 关闭当时缺口，而 Round 5 本身现亦为历史（被 Wave 2/t12/t42 取代）。保留历史原文供追溯。

历史 Round 3 口径（产品 `0ff57d5`，已被后续 Round 5 及 t12/t42 取代，仅作溯源）：Windows x64、DeepSeek Harness Desktop/Web 0.4.0-rc.2、iCode-TUI 0.43.0、受支持 Node `^24.22.3 || >=26.13.1`、真实 Chrome + Playwright-core 1.66.1。当时官方 Node 24.22.3 完成 `full` 13/13 PASS（`npm test` 79/79、TUI、Web 23/23、真实 Windows Desktop PASS）；当时 Node 26.13.1 仅历史严格 offline 已证、原生 `full` 未运行（后由 Round 5 双 Node 实跑关闭）；系统 Node 24.12.0 仅诊断、不受支持；当时托管 offline 四 job 已绿、native job skipped（后由 Round 5 托管 native run 53028922738 success 关闭）。当时 Round 3 总体结论为 FAIL（Wave 1 未闭合）：8 项 P0 与 15 项 Wave 1 P1 为证据缺口（见 [Round 3 报告](compat/VERIFICATION-WAVE1-ROUND3.md)）。更旧文档的 2026-12-31、DSH Web 0.4.0-rc.1、Node 26.13.1、iCode 0.42.0、Chrome 158 为历史口径，不作为当前已验证证据。

## 验收范围

- 测试计数与当前证据：**t12 在 Wave 2 最终提交 `b196abc` 上实测 `npm test` 104/104**（官方 Node 24.22.3 与 26.13.1 双版本 full、真实 iCode 驱动；`test:browser` 真实 Chrome + bundled DSH Web **23/23**、`test:desktop` 真实 Windows Desktop 0.4.0-rc.2 全场景 PASS、`test:tui` PASS）；但 t12 独立最终判定为 **FAIL**（F-01/F-05 真实缺陷与 F-02/F-03/F-04/F-06/F-07 见顶部及 [t12 报告](compat/VERIFICATION-FINAL.md)）。当前 t42 `632da51` 静态测试定义为 **106 项**（19 个 `tests/*.test.js`；t42 在 `tests/tools.test.js` 8→9、`tests/wave2-dsh.test.js` 10→11 各 +1，`tests/activity.test.js` 强化断言仍 10 项），t42 未重跑全量 `npm test`/full；完整 106 项与 t42 修复仍待 t43 独立复验。t42 clean 快照 offline **passed8/warnings1(node-policy 诊断)**、static-js **98**、static-python **40**、package **265 ZIP / 264 tgz**、tests-core **17/17**、tests-ci **9/9**；官方 Node24.22.3 `wave1 --require-supported-node` **passed15/15**；t42 未重跑完整 full/完整 Web 23 组/Desktop E2E/Node26 full/托管 CI。最终 hosted native 仅历史 Round 5 `0c3c8cc` 的 run 53028922738 success；`b196`/`632da51` 尚无 hosted native（t45 待跑），`BASE-09` 最终发布门禁未到；**不能写成全部已验证/完美兼容/可发布**。更早计数（Round 5 82/82、t39 85 等）为历史口径。`npm run test:browser` 共 23 组（t12 在 b196 双 Node 真实 Chrome + bundled DSH Web 23/23）；`npm run package` 复验与打包校验记录见 [t12 报告](compat/VERIFICATION-FINAL.md)、[t42 WAVE2-DSH §11](compat/WAVE2-DSH.md) 与 [CI 文档](compat/CI.md)；当前 `npm run package` 只生成 ZIP、TGZ 与 SHA-256，`dist/` 不包含历史 `dsh-icode-0.3.0.tests.md`。
- `npm run package` 生成 ZIP、npm TGZ 和 SHA-256，ZIP 文件列表和内容逐项校验通过。
- 浏览器测试覆盖 DSH 原标签、iCode 标签、同一个 DSH 插件工具、审批、附件、图片、UTF-16 任务文件导入、文件引用、会话引用、工作流、终端交接和原生 CLI 续写。

## 0.3.0 桌面端

[Windows 桌面截图](desktop.png)来自真实应用窗口，示例回答由本机回环模型提供。验收使用签名安装包中原样解出的 DeepSeek Harness.exe、Electron 44.11.5、自带的 Node 24.22.3 和 pnpm 11.28.5。测试设置独立的 Electron 用户数据目录、DSH_HOME 与 iCode 配置，结束后核对 Windows 协议注册状态。

| 场景 | 核对内容 |
| --- | --- |
| 安装和卸载 | 先让正式客户端初始化 desktop 配置，再用内置命令装入插件。重复安装只有一项。卸载后原应用重新打开，原有 bundle 和用户设置保留，没有创建 web 配置。 |
| 启动与切换 | DSH 和原生 iCode 分别向不同测试模型发消息。iCode 工作目录独立于应用配置目录，WebSocket 连到桌面程序本次启动的本机端口。缺少 iCode Python 时仍可使用 DSH。 |
| 审批与恢复 | iCode 调用独立注册的 DSH 插件工具。等待审批时切回 DSH 发消息，允许后只执行一次。第二次审批中刷新窗口并拒绝，没有额外执行。退出并重启客户端后恢复 iCode 和原生历史。 |
| 窗口与按键 | 收放侧栏后标题栏按钮与原生菜单保持间距。进入并退出全屏。通过 Electron 发送原生按键，核对 Ctrl+N 不改变后台会话，Ctrl+O 在 iCode 编辑草稿，在 DSH 打开工作区选择器。 |
| 侧栏与文件 | 只在 iCode 的「开始」提供顺便问与文件变更。核对草稿隔离、文件预览、本机网页、会话 ZIP 以及实际文件选择。原生目录选择经过 Desktop 主进程，在系统对话框处由测试返回指定目录。 |
| 终端与伙伴 | 调用 Desktop 内置 PTY 运行命令并核对回显。伙伴孵化、等级、四项属性、抚摸动画、经验及回应可用，输入框不移位。 |

桌面验收范围为 Windows x64。没有执行 macOS 或 Linux 的桌面验收。嵌入式浏览器验证了本机测试页，未逐站验证第三方网站的嵌入策略。其他 Web 详细场景在下面单独记录。

## 0.2.6 右侧「开始」页

- `side` 核对[「开始」](side-start.png)的原生卡片顺序和图标。点「顺便问」输入草稿，在新标签页用键盘打开「文件变更」，再从「开始」回到已有的「顺便问」。检查没有重复标签，两份草稿都保留，提问前没有额外模型调用。切回 DSH 后，确认原生「开始」页没有 iCode 卡片。
- 在 390 像素宽度下，从全屏「开始」打开「顺便问」并核对追问草稿。检查「更多操作」没有重复入口。输入 `/btw` 和 `/diff` 也能各自打开对应的侧边弹窗。

## 0.2.5 会话导航

- `tabs` 核对[桌面主界面](session-tabs.png)上「对话」「执行轨迹」「运行状态」三个标签的顺序，确认 DSH 自身标签不变。使用两个会话、多次后端切换和整页刷新，检查标签选择、草稿、输入框和[并排侧栏](tabs-side.png)。
- 检查[执行轨迹](analysis.png)的[明细](trace-details.png)与[导出](trace-export.png)，打开原生 DSH 轨迹，验证五种下载的文件名和文件内容。保持记录展开时完成新一轮，确认记录未收起，再点击提示刷新。核对聊天宽度调节柄不会挡住报告控件。
- 在[运行状态](run-status.png)切换关键事件和全部事件。点标题旁工具数、输入框下的[上下文](context-pill.png)和[用量](usage-pill.png)，确认摘要、详情和关闭后返回位置。检查 390 和 320 像素宽度下的标签收纳、菜单、对话框和横向滚动。
- 在隔离的 DSH「通用设置」里关掉再开启「显示代码工作视图」，切换「性能与用量」的简洁与详细模式。返回 iCode 时检查[DSH 轨迹](dsh-trajectory-entry.png)和用量入口跟随变化，保留草稿。模拟上下文指示器缺失时验证备用入口，恢复后检查菜单没有重复项。
- `reports` 检查对话、执行轨迹和运行状态中[浮动伙伴](buddy-animation.gif)的实际图像帧发生变化，验证头像可点击、输入框尺寸不变、切换标签不会额外调用模型。
- 拦住抚摸请求，确认[点击时](buddy-pat.gif)动作已经开始。等待回复期间重复点击不再计数，头像与浮动伙伴同步。开启「减少动态效果」，确认三种抚摸姿势都有实际像素变化，动作结束后恢复待机。达到抚摸上限后显示本次经验和待计次数。
- `refinements` 使用独立存档及同一个本地回环模型，逐一对比 [28 种伙伴](buddy-species.gif)的原生回复和 Web 请求，核对模型、消息、思考提示和返回文字。测试抚摸达到上限后，下一轮完成时自动补计。

## 0.2.4 图标和交互

- 在[顺便问](btw.png)中，`icons` 确认复制、引用、追问、提问和取消均使用 DSH 图标，能解析到当前文档的主题图形，且有实际绘制面积。验证了悬停提示、复制后显示对勾、选中部分回答再引用、键盘追问、中文输入法确认、换行及空白禁止提交。
- 对比主聊天和顺便问的消息气泡、发送键尺寸、圆角、颜色和可用状态。检查深浅主题下的图标。保持主聊天草稿，发出一个持续响应的问题，点对应的停止按钮并等到 iCode 返回「已取消」。
- 同时打开顺便问和[文件变更](diff.png)，改变视口宽度和对话字号，检查活动标签的图标和完整标题避开关闭键。`side` 另在 390 像素宽度检查两个抽屉的标题图标和关闭键。
- `icons` 等 iCode 接收提问后暂缓传回结果，在此期间切换标签。分别检查回执到达前后返回「顺便问」的情况，确认已发送的问题不会恢复为草稿，新写的内容也不会被旧回执清除。
- `layout`、`entries`、`support` 和 `side` 覆盖菜单和模型选项、设置分类与外观、暂停和继续、统一和并排视图切换、下载、会话操作及复制反馈。切回 DSH 后不显示 iCode 的图标按钮。

## 一级界面复验

- `npm run test:tui` 启动本机 iCode 的 Textual 无窗口界面，实际跑两次本地请求。核对聊天和工作流、侧栏七页、审批选择、输入提示、功能键、命令菜单、设置分组，以及中断后的继续操作。逐一对比 28 个物种跨两个周期的待机、眨眼和抚摸帧。
- `layout` 对比 DSH 和 iCode 设置弹窗的位置和大小，检查全部设置键、三种搜索方式、深色模式、语言、字号、取消未保存修改、收起侧栏和 390 × 844 的手机布局。启动还在连接时切回 DSH，晚到的响应不会再次切换后端。
- `layout` 还在点击 DSH 的同一次浏览器事件中聚焦原生输入框，立即写入中文，检查两个后端的草稿相互独立且均未发送。
- `layout` 也核对「更多」菜单、模型显示名和实际模型 ID，覆盖默认、当前聊天和角色模型跟随关系，以及换模型后保存的配置 ID。
- `reports` 在 320、390、640、768、900、1024、1380 像素宽度检查伙伴与输入框、模型和发送按钮的位置。对比孵化前后及拖动时的输入框边界，验证鼠标拖动、刷新记忆、恢复默认、触屏多行草稿与轻点。检查等级和四项属性，开启系统「减少动态效果」后仍能播放原生待机和抚摸动作。另用独立进程修改 iCode 伙伴静音状态，切回网页核对同步。静音时点详情头像，确认动画播放后恢复待机、经验增加、模型请求数不变。
- `entries` 确认会话标题和「更多操作」没有重复的「顺便问」和「文件变更」。通过模型菜单、会话菜单和消息操作打开模型及 Agent 编辑器、交接和逐轮撤回。验证钩子、调试弹窗保留草稿，暂停筛选时不混入新事件，继续更新后显示新增事件。
- `activity` 核对待办随会话切换，左侧不增加任务入口。点击运行状态里的「跳过休眠」，核对按钮消失和原生工具返回的跳过结果。另用真实 iCode 事件总线重现首次点击早于监听注册的时序，确认只跳过目标调用、拒绝已结束的调用。在 iCode 中执行本地命令并转到后台，使用 DSH 原生任务卡读取输出、确认停止。`admin` 执行测试钩子，核对文件内容并从「更多」打开钩子详情。
- `commands` 通过 DSH 输入框逐条验证 55 个固定命令名。`queue` 检查排队时的续发、草稿对发送按钮的影响、失败后刷新并点击 DSH 原生「继续生成」，以及原轮重试后不会重复显示提问。

## 既有功能回归

- `side` 打开会话记录，核对轮数、磁盘用量、模型、复制的原生 ID 和路径、清除自定义标题，检查标题旁的沙箱入口。保持搜索时等运行完成，确认交接按钮随状态更新。跨后端和两个会话切换右侧标签页，验证输入独立、问答不重放及 390 像素宽度的会话对话框和侧边弹窗。
- `extended` 从回答中选取部分文字再引用追问，切换到文件变更并返回，保留未发送的追问。`support` 在真实差异中选择一行，切换轮次、对比模式和侧栏标签，再把保留的评论追加到草稿。差异变化后旧评论可以复制，不能直接追加。检查反向差异和文件副本选项，取消回滚后仍能发送原评论。
- `support` 用含中文的路径迁移会话。`refinements` 验证只重试 Windows 临时目录改名失败的条目，保留其他结果并限制次数。
- `native` 用真实写文件工具修改临时工作区，分别检查恢复文件和另存操作。直接读取 iCode 恢复目录验证副本字节，同时检查工作区文件内容。拒绝未确认、预览过期、超出预览范围的操作。
- `reports` 检查摸摸后模型回复、按周趋势、日历周合计、跨年首尾不完整周、关键路径跳转以及搜索完整存档。`refinements` 比对原生轨迹 JSON 的响应与计算关键路径，验证 64 KiB 边界的 UTF-8 搜索、跨会话拒绝和存档版本变化。
- `refinements` 同时保留两个会话，验证伙伴模型选择、当前会话片段隔离、释放写锁后的历史、静音、连续点击和模型失败回退。`activity` 检查只读提问历史不占用会话，追问时能重新连接。
- `admin` 检查钩子运行指示和记录去重。钩子和后台命令分别隐藏再恢复，日志仍可读取。
- `editor` 操作标准、Emacs、Vim 三种键位，覆盖 F3、剪切、粘贴、撤销、删行、插入、普通模式光标、中文和表情，以及 `:wq` 只更新草稿。后端另测引用标记的移动和不同会话的键位状态隔离。

## 功能范围

- 28 条 iCode 主命令、5 个别名和 22 条扩展命令已注册到 DSH 输入框。
- iCode 0.43.0 的设置面板按本机定义生成，当前精确锁定 **85 个可持久化字段**（`tests/configuration.test.js` 精确键集合与浏览器字段集合一致；旧 0.42.0 的 83 项为历史口径）。
- iCode 原生 `ChrysSessionHost`、状态存储、上下文压缩、审批、MCP、插件、技能、Hook、工作流和 RSI 管理由插件后端直接调用。
- DSH 工具按会话、子 Agent 和工作流节点显式授权给 iCode。**当前默认策略为 `default-closed`**：未显式配置 `allow` 时不暴露任何 DSH 工具（t12 于 `b196` 真机默认探针确认 `items:[]`、`mode:"default-closed"`、`allow:null`、runtime/模型零 `dsh_*`；t39 `4876fbd` 起取消对自报 `host:'independent'` 的未知/第三方工具的默认信任，仅显式 `allow` 可授权，`deny` 优先，`enabled:false`/unload/abort 语义不变）；未知第三方经显式授权后的风险仍属合同边界。`/tools` 默认空态明确提示不能在面板内自助开启，需管理员在 `tools.yml`/DSH 配置补丁中显式 `tools.allow` 后刷新/重启（W2-R-01）；显式 allow 后按会话/子 Agent/工作流控制共享。t12 独立重跑真实 host 探针覆盖批准一次/拒绝 Host0、guard/hook、agentless each-ask fail-closed（`APPROVAL_UNAVAILABLE` 无 body、`/tools` 与 trace 可见）、真实附件/offload 回传；allowed-once 仅 DSH 自有 Agent 路径正向证据，iCode agentless 桥不要求伪造批准；超时以受控短超时（DSH Agent + fixture 250ms / iCode 1s）与取消验证，生产 300s 未端到端等满、DSH 生产审批 UI 无内建超时须如实保留。安全模式 `DSH_ICODE_SAFE_MODE=1` 强制关闭工具桥并保留可读诊断与终端拒绝；t12 发现 safe-mode 诊断清空/误归因（F-05），t42 已修复并自测真实安全模式探针 exit0（工具零泄漏、终端可读拒绝、DSH/iCode 原生对话可用），仍待 t43 独立复验。不得把这些写成“统一审批/全部已验证”。
- iCode 标签由原生 iCode 后端处理对话，避开 DSH Agent 框架和 iCode ACP。DSH 标签仍使用原有后端。Web 所有者连接向 DSH 插件发送请求，插件通过本机管道与 iCode 通信。

## 适配边界

测试使用真实 DSH、iCode、Chrome 和本机回环模型，数据、工具及配置在测试目录内独立创建。文件夹选择和系统通知在浏览器接口处模拟。新终端和文件管理器测试在 Windows 系统调用前拦截，检查了真实 iCode 生成的恢复参数、工作目录和存档路径，没有弹出实际窗口。外部模型、远程 MCP 和付费 RSI 的实际可用性取决于本机配置，未逐个联机验证。

本机 Windows 上 iCode 0.43.0 缺少可用的原生文件沙箱。测试覆盖了强制启用时拒绝启动和允许降级时发出提示。DSH 的账号、自动化及电脑操作留在原标签。使用说明中的 Web 界面限本机所有者窗口。

具体操作和与终端的差异见 [入口核对表](ENTRY-AUDIT.md) 与 [功能核对表](COVERAGE.md)。启动方式见 [README](../README.md)。
