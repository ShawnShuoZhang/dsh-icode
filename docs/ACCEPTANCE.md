# 0.3.3 验收记录

> 版本说明：下述 t62 / t43 Round 2 / t63 历史验证均在 `0.3.0` 基线上执行；升至 `0.3.3` 及其后的代码提交尚未重新完成双 Node 独立复验与托管原生验收，以下记录如实保留历史证据，不代表 `0.3.3` 已通过 `BASE-09`。

## 当前验证状态（2027-01-02）

- **当前代码与阶段**：HEAD=`4ed6a72`（R2-01 修复，父 `fd3ec5f` t43 Round 2 报告；再父 `82bdb04` 用户文档、`38ba9e7` t62 证据 docs、`4479ba52` t59 证据 docs、`e4d00f24` t61 代码）。t43 Round 2 报告绑定的最终代码为 `e4d00f24`（t61）；R2-01 修复后**完整双 Node `full`/真实探针/独立复验 `t64` 尚未完成**，`t13` 最终独立审查、`t14` 整合追溯/就绪、`t15` 发布准备均未完成；**`BASE-09` 未通过**。不得称全部 verified、完美兼容、已发布或可发布。
- **t43 Round 2 最终独立验证：FAIL（`148 pass / 5 fail / 1 blocked`，154 项；矩阵 status 字段未改）**：验证对象 `HEAD=82bdb04`、代码内容 `e4d00f24`。P0：**23 pass / 2 fail（`BASE-01`、`DSH-OPS-04`）/ 1 blocked（`BASE-09`）**；P1：**63 / 1 fail（`IC-CAP-26`）/ 0**；P2：**62 / 2 fail（`IC-CMD-10`、`DSH-OPS-11`）/ 0**。两官方受支持 Node（24.22.3 与 26.13.1 冻结快照）完整 `full` 均 **passed 12 / failed 1**、`entry-browser` **22/23**、`surfaces` 真实失败；npm-test **114/114**、TUI、真实 Desktop 全场景、offline 9 项、wave1 15/15 及关键真机探针均通过。权威记录见 [VERIFICATION-FINAL-ROUND2.md](compat/VERIFICATION-FINAL-ROUND2.md)。
- **唯一产品阻塞 R2-01（blocker）**：真实 Web 语言切换（English→中文）并重建 iframe、访问多面板后，native workspace 未恢复主视图，composer 退为“选择工作区” inert 占位；`tests/web-surfaces.js` 等待可编辑 12s 超时，双 Node full 与安静单跑共 **3 次复现**。根因：DSH 原生异步 `restoreSelection` 尚未恢复 `uiWorkspace.mainReference` 时，插件 `open` 提前调用 `selectPanel` 中止恢复。详见 Round 2 §1 与 [WAVE2-ICODE.md](compat/WAVE2-ICODE.md) §8。
- **R2-01 修复已推送（`4ed6a72`）**：`src/panel.js` 以公开 `services.service('uiWorkspace')` 判断 `mainReference`，仅在原生 main 恢复后调用 `selectPanel`（旧/mock host 无该服务保持旧行为）；`tests/web-surfaces.js` 保持 12s 原断言并新增真实恢复状态断言，无调试残留。**本地快速验证（非完整回归）**：受支持 Node24.22.3 真实 `surfaces` **连续 3 次 exit0（28.0s / 28.0s / 28.1s）**；`tests/frontend-i18n.test.js` **6/6**；系统 Node24.12 快速 offline exit0（passed8 / warnings1，仅 node-policy 版本警告）。**未重跑双 Node 完整 full、真实 i18n/Desktop 探针与完整浏览器套件；R2-01 对应 5 项红（BASE-01、DSH-OPS-04、IC-CAP-26、IC-CMD-10、DSH-OPS-11）待 t64 重新独立复验确认，不写成已转 pass。**
- **t62 最终 hosted native（历史托管证据，代码 `e4d00f24` / run head `4479ba52`）**：手派 run `53091293554`（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>）completed/success，5 job 全 success；`verify full` **13/13 PASS**、TUI、真实 Browser **23/23**、真实 Windows Desktop 全场景、`npm test` **114/114**、offline 9 项全 PASS。按 [NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md) 记录关闭 `BASE-03`/`BASE-04` 最终 hosted native 证据缺口；**托管成功不替代本地双 Node 独立验证**，Round 2 在 t62 后仍发现 R2-01。
- **测试/打包口径**：R2-01 修复前 t43 在最终代码上实测 `npm test` 114/114；当前 `4ed6a72` 仅本地快速 surfaces/offline 验证，完整数字以 t64 为准。打包使用 `scripts/package.py` 双重校验必需资源与归档、两次摘要一致；**ZIP/TGZ 条目数随仓库文档集变化，以最近一次 `verify`/`package` 输出为准**（不写死固定值）。测试入口：`npm test`、`test:tui`、`test:web`、`test:browser`、`test:desktop`；`node scripts/ci/verify.mjs --suite offline --require-supported-node` / `full --require-supported-node`。历史 run 计数仅见 [CI.md](compat/CI.md) 与 [NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md)。

## 历史阶段摘要

| 阶段 | 对象 | 结论/要点 | 证据 |
| --- | --- | --- | --- |
| t12 首轮最终验证 | `b196abc` / `181ba3b` | FAIL；真实 `/man` 空正文、安全模式诊断、托管证据/英文 UI/存储/证据缺口 | [VERIFICATION-FINAL.md](compat/VERIFICATION-FINAL.md) |
| t42 / t49–t54 / t58 / t61 修复 | `632da51` → `e4d00f24` | `/man`、安全模式、双 GUI/配置/视觉/hooks 证据、en/zh 前后端、Node/官方 locale 竞态、hosted 默认断言与 view 恢复、retry mock/慢载等待修复 | [WAVE2-DSH.md](compat/WAVE2-DSH.md)、[WAVE2-ICODE.md](compat/WAVE2-ICODE.md)、[WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md)、[WAVE2-I18N-BACKEND.md](compat/WAVE2-I18N-BACKEND.md) |
| t45 / t55 / t59 hosted 失败 | `9d7e13e` / `c2da919` / `9c2d211` | 失败历史保留并逐项修复：t45 多类失败、t55 仅 npm 2 项、t59 仅 retry 计数与两 Browser 等待 | [NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md)、[CI.md](compat/CI.md) |
| t62 最终 hosted | run `53091293554`（head `4479ba52`，代码 `e4d00f24`） | 全绿 13/13、5 job success；关闭 BASE-03/04 最终托管证据缺口 | 同上、[WAVE2-ICODE.md](compat/WAVE2-ICODE.md) |
| t43 Round 2 独立验证 | `82bdb04` / 代码 `e4d00f24` | **FAIL 148/5/1**；发现 R2-01 surfaces 产品阻塞 | [VERIFICATION-FINAL-ROUND2.md](compat/VERIFICATION-FINAL-ROUND2.md) |
| t63 R2-01 修复 | `4ed6a72` | 本地快速 surfaces 3 次 exit0；**双 Node 完整独立复验 t64 未完成**，5 项红待确认 | [WAVE2-ICODE.md](compat/WAVE2-ICODE.md) §8 |

历史失败、中间轮次与旧计数不在此展开；权威细节保留于上述报告及 [CI.md](compat/CI.md)、[NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md)。Round 5 及更早的结论仅属当时代码时点，不再代表当前。

## 合同边界与残余（如实披露）

- **外部服务**：真实已登录 DSH 账号/Connector 动态状态、第三方远程 MCP、真实第三方插件服务、付费 RSI 优化/真实外部模型未实测；测试为本机可控/隔离场景，不承诺第三方网络或版本组合。
- **审批/超时**：生产 iCode→DSH 桥 300s 上限未端到端等满；以受控短超时（DSH Agent + fixture 250ms / iCode 1s）与取消验证，DSH 生产审批 UI 无内建超时；iCode agentless 桥遇 DSH each-ask 为 `APPROVAL_UNAVAILABLE` fail-closed、不执行 body；allowed-once 仅 DSH 自有 Agent 路径证据。Electron 冻结父桥/VM 降级与预加载 loader 缺失边界按 ROUND4 保留。
- **隔离/数据**：存储隔离（localStorage/sessionStorage/IndexedDB/cookie `dsh-icode:` 前缀、SW 注册拒绝）为同源命名空间功能边界，**不是安全沙箱**；iCode 文件沙箱不约束 DSH 插件或手动终端；`view.json` 并行 last-writer-wins 不合并旧快照已披露；iCode 原生 TUI 语言/终端配色独立由原生管理。
- **双语边界**：完整英文 UI（t46 M1–M5）由 t49/t50/t52/t54 实现并有 t54 真机证据；英文详情为浓缩改写版；显式热切换约 1600ms 去抖后仅重建隔离 iframe 一次，外层 DSH React 不重载；Desktop outer/inner 启动瞬时 official 可短暂不同；旧文档历史诊断不原地重翻。DSH 其它 locale 的插件字典回退英文；原生 TUI 语言独立。R2-01 表明语言重建后的真实可用性必须继续由独立双 Node 完整验证守住。
- **平台与证据口径**：仅 Windows x64 声明支持，macOS/Linux 不启动且不改 profile；视觉证据为真实 computed/截图/DOM 对照，非逐像素 diff/axe 全审；共享 `.agents/skills` 路径不作配置根隔离证据；DSH 0.4 无用户 hooks 文件 UI，以真实 Host 工具策略 hooks/guards 验证；真实 TUI/OS 弹窗等证据与受控边界见对应报告。

## 证据与合同入口

- 合同/矩阵/路线：[contract.md](compat/contract.md)、[matrix.json](compat/matrix.json)、[roadmap.md](compat/roadmap.md)；裁决：[ROUND4-DECISIONS.md](compat/ROUND4-DECISIONS.md)、[ROUND5-DECISIONS.md](compat/ROUND5-DECISIONS.md)。
- 最终 QA/CI：[VERIFICATION-FINAL-ROUND2.md](compat/VERIFICATION-FINAL-ROUND2.md)、[NATIVE-CI-EVIDENCE.md](compat/NATIVE-CI-EVIDENCE.md)、[CI.md](compat/CI.md)。
- 实现/真机证据：[WAVE2-ICODE.md](compat/WAVE2-ICODE.md)、[WAVE2-DSH.md](compat/WAVE2-DSH.md)、[WAVE2-I18N-FRONTEND.md](compat/WAVE2-I18N-FRONTEND.md)、[WAVE2-I18N-BACKEND.md](compat/WAVE2-I18N-BACKEND.md)、[WAVE2-DSH-REAL-GUI.md](compat/WAVE2-DSH-REAL-GUI.md)、[WAVE2-REMAINING-EVIDENCE.md](compat/WAVE2-REMAINING-EVIDENCE.md)（截图/JSON 在 [screens](compat/screens/)）。
- Provenance：[icode-gap-analysis.md](compat/icode-gap-analysis.md)、[dsh-ecosystem-gap-analysis.md](compat/dsh-ecosystem-gap-analysis.md)、[dsh-latest-baseline-delta.md](compat/dsh-latest-baseline-delta.md)。

## 测试隔离事故披露

t49 早期调试探针曾误以 `{...fx.env, ...process.env}` 叠 ambient，启动真实 `%USERPROFILE%\.dsh`、新建测试会话并发起一次真实请求（HTTP 402 Insufficient Balance，无成功用量）。发现后最终探针改为仅 `fx.env`；t49 最终及 t52/t54/t58/t61 本地证据来自隔离 fixture，t62 为托管一次性 runner；**wet/真实 profile 数据从未用作验证证据**。captain 已备份并最小清理事故 projcache 与 workspace 中对应条目，保留原真实会话与其它 workspaces，复核（复扫）事故 ID 与标题 0 命中，未动其它真实会话/凭据/settings；影响仅列核查范围，不声称未知影响为零。完整原文与防再发要求见 [TEST-ISOLATION-INCIDENT.md](compat/TEST-ISOLATION-INCIDENT.md)。不得称“无任何真实数据访问”“全程未触碰真实 profile”“所有运行都隔离”或“零影响”。

## 历史说明

本页已由 2027-01-02 文档整理压缩为当前事实与关键历史索引；更早轮次的完整过程/旧计数保留于上列证据报告（含 t12、t43 Round 2、CI/NATIVE 历史与各 Wave 2 报告），不在用户页重复铺陈。总结：**当前独立验证仍为 Round 2 FAIL（148/5/1）；R2-01 已修复并本地快速通过 3 次 surfaces，但完整双 Node 独立复验 t64 未完成，BASE-09 未通过；t62 hosted 全绿仅证明该代码的托管全量通过；不得称全部 verified/完美兼容/已发布/可发布。**
