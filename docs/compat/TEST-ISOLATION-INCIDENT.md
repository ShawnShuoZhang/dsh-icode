# 测试隔离事故披露：t49 首版探针误用真实 DSH profile

- 日期：2027-01-01（Asia/Shanghai）。
- 记录：t56 / `compat-architect`（独立记录，不改 t49 报告、用户文档、测试或产品代码）。
- 状态：**已披露 / 已最小清理 / 非验证证据**。
- 信息来源：t49 报告 [WAVE2-I18N-FRONTEND.md](WAVE2-I18N-FRONTEND.md) §6（:59-62），以及 captain 对真实 profile 的独立复核与最小清理记录；t56 另做只读存在性/命中数抽查（见 §3.2），不读取或输出凭据、token、cookie、账号等敏感值。本文只记录核查到的事实和范围，**不对未知影响作“为零”保证**。

## 0. 披露摘要

| 项目 | 记录 |
| --- | --- |
| 性质 | t49 **首版调试探针**环境变量构造错误，误启动真实用户 DSH profile；发生在开发调试阶段，**不是正式隔离验证运行**。 |
| 错误模式 | 探针使用 `{...fx.env, ...process.env}`，把 ambient `process.env` 叠在 fixture env 之后，导致 ambient `DSH_HOME` 等覆盖 fixture 隔离值，访问了真实 `%USERPROFILE%\.dsh`。 |
| 实际后果 | 读取真实 workspace/session 元数据；在真实 DSH 数据中新建测试会话 `I18N-WARM-EN-49`（`session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c`）；触发一次真实账号模型请求，返回 **HTTP 402 Insufficient Balance**，无成功用量。 |
| 修正与证据边界 | 发现后最终探针改为**只使用 `fx.env`**，不再后叠 ambient；最终所有 t49 报告证据来自隔离 fixture；该次 wet 运行数据与真实 profile 数据**未被用作验证证据**。 |
| 清理状态 | captain 已备份并最小清理：仅移除事故 session_projcache 文件及 `workspace.json` 中对应 workspace 的该事故 session 条目；原有真实会话与其它 workspaces 保留；复核扫描 0 命中。详见 §3。 |
| 文档要求 | 最终用户文档（README、ACCEPTANCE）必须链接本事故披露；任何报告不得把 t49 写成“全程未触碰真实数据”或“无任何真实数据访问”。详见 §4、§5。 |

## 1. 事实经过（t49 首版调试）

1. t49 首版 Web 调试探针构造环境为 `env: {...fx.env, ...process.env}`。由于 `process.env` 在 `fx.env` 之后展开，ambient `DSH_HOME` 等真实用户环境值覆盖了 `tests/fixture.js` 提供的临时隔离值，探针因此误启动真实用户的 DSH profile（`%USERPROFILE%\.dsh`）。这属于暂态调试配置错误，**不是** fixture 本身或最终隔离验证设计。
2. 该次误启动读取了真实 profile 的 workspace/session 元数据；在真实 DSH 数据中创建了一条仅含测试标题 `I18N-WARM-EN-49` 的会话，会话 ID 为 `session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c`。
3. 因该调试运行未绑定 fixture 模型，消息触发了一次真实账号模型请求，返回 **HTTP 402 Insufficient Balance**，无成功用量。t49 报告 §6 记录发现后已核对并仅删除其新建的会话目录（392 字节单文件）；涉及持久缓存与 workspace 索引的补清理由 captain 独立复核后完成（§3）。
4. 发现后，t49 最终探针改为只使用 `fx.env`（不再包含 `...process.env`），并重跑最终 Web/Desktop en/zh 验证；**所有写入 t49 报告的证据均来自隔离 fixture**，wet 运行/真实 profile 数据未被拿来填补或证明任何验证结论。最终隔离证据与残余见 [WAVE2-I18N-FRONTEND.md](WAVE2-I18N-FRONTEND.md) §3–§7。
5. 本文不记录也不展示任何密钥、token、cookie、账号或其他凭据值；仅记录必要的测试会话标题/ID、目标 workspace ID、路径、清理动作与命中数。

## 2. 影响范围（核查到的范围）

- **workspace 索引**：真实 profile 中 dsh-icode workspace ID `9847f6d6-f307-4d99-8725-cef3e0190a8f` 的 `sessionIds` 被追加了事故会话 `session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c`。
- **事故缓存**：真实 profile 的 `storages/session_projcache` 下新增了该事故会话的 projcache 文件（`session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c.json`）。
- **可能的时间戳/状态变化**：真实实例被误启动，可能改变部分真实 profile 状态/运行时文件时间戳；t49 报告同样说明真实 `.dsh` 运行时文件时间戳可能因该次临时 Host 启动变化。
- **已核查保留项**：原真实会话 `session-8d8512c5-4c3e-4819-bc01-d4844d41a628` 与其它 workspaces 未被删除/更替；未改动其它真实会话、凭据或 settings（见 §3）。
- **范围限制**：以上仅列已核查到的项目。t56 未做完整取证级审计，**不声称其它未知影响为零**；不对未核查的时间戳、缓存、外部服务侧状态作无影响保证。可确认的是：该次请求返回 402、无成功用量；其它未知影响不在此结论内。

## 3. 处置与最小清理（captain 独立复核/清理）

### 3.1 备份与清理动作

1. **备份（清理前旧状态）**：`C:\Users\Shawn\AppData\Local\Temp\t49-incident-backup-huqody6e`，保存旧的 `storages/workspace.json` 与事故 `session_projcache`。备份仅用于本地追溯/披露核对，**不作为产品验证证据**，不把其中真实元数据或事故内容复制进报告、截图或提交。
2. **仅删除事故 projcache**：仅移除 `storages/session_projcache/sessions/session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c.json`。
3. **仅移除事故 workspace 条目**：仅从 `storages/workspace.json` 中对应 workspace `9847f6d6-f307-4d99-8725-cef3e0190a8f` 的 `sessionIds` 移除事故 session 一行/一个条目；原有真实会话 `session-8d8512c5-4c3e-4819-bc01-d4844d41a628` 与其它 workspaces 保留。
4. **仓库本地残留**：t49 已删除其产生的仓库本地 `.local/dsh-icode.yml`（t56 未触碰当前工作区 `.local` 或其它任务文件）。
5. **清理后复核**：对真实 profile 的 `storages`、`sessions`、`logs` 扫描事故 session ID 与测试标题 `I18N-WARM-EN-49`，命中 **0**；真实 profile 的另一 projcache 无事故 ID。未改动其它真实会话/凭据/settings；本文不展示任何敏感值。

### 3.2 t56 只读抽查（2027-01-01，不输出原始 profile 内容/凭据）

为避免只沿用单方叙述，t56 以只读脚本只输出结构布尔值/计数（未打印 workspace 原始内容、会话正文或任何凭据）：
- 备份目录存在且仅含 2 个文件：`storages/workspace.json` 与事故 `session_projcache`；旧 `workspace.json` 可解析：目标 workspace ID 出现 2 次、事故 session ID 1 次、原真实会话 ID 1 次。
- 当前真实 profile 的 `storages/workspace.json` 可解析：事故 session ID **0** 次、事故标题 **0** 次、原真实会话 ID 仍出现 1 次、目标 workspace ID 仍存在。
- 当前真实 profile 下事故 projcache 文件 `session-888...json` **不存在**；`storages/session_projcache` 现有 33 个文件，文件名或内容中均无事故 session ID/`I18N-WARM-EN-49` 命中。
- 对真实 `%USERPROFILE%\.dsh` 的 `storages`、`sessions`、`logs` 三个根（存在 3/3）共 136 个文件做事故 ID 与 `I18N-WARM-EN-49` 定向扫描，命中文件 **0**。

以上为 t56 在记录时点的**抽查**，证实与 captain 报告的最小清理结果一致；不等同独立取证，也不外推未知范围为零。

## 4. 防再发与验证边界

1. **禁止 env 后叠**：所有调试探针与真实证据探针必须仅使用 fixture 环境（`tests/fixture.js` 的 `fx.env`，其已包含临时 `DSH_HOME`/APPDATA/HOME/原生 iCode 根；真实 Desktop 使用临时 Electron `userData`/`LOCALAPPDATA`）。**禁止**构造 `{...fx.env, ...process.env}`、`{...process.env, ...fx.env}` 或任何在 fixture 值之后叠加 ambient `process.env`/真实 `DSH_HOME` 的写法；真实 Web/Desktop 探针（含 `probe-real-i18n.mjs`、`probe-real-desktop-i18n.mjs`、`real-gui-harness.mjs`）在启动前必须确保隔离根解析为 fixture 临时目录而非真实 profile。
2. **wet 运行不作证据**：任何触及真实 profile/真实账号环境的 wet/debug 运行（含本次事故）**不得计入隔离验证、pass/fail 判定、覆盖矩阵或发布证据**；其数据、截图、日志与计数不得转写为产品已隔离验证的证明。t49 最终 en/zh Web/Desktop 证据均为隔离 fixture（t49 报告 §3–§6）；t52/t54 证据亦为隔离 fixture（依 captain 复核记录）。
3. **不得否认/淡化**：最终文档、README、ACCEPTANCE 及后续报告必须如实保留本事故披露，**不得声称“无任何真实数据访问”“全程未触碰真实 profile”“所有运行都隔离”或“零影响”**；准确表述应为“t49 开发调试首版探针曾误用真实 profile 并产生一条测试会话/一次 402 无成功用量请求；发现后改为仅 `fx.env`，最终验证证据来自隔离 fixture；事故已披露并最小清理、湿数据不作证据”。
4. **最终文档互链义务（t51）**：后续 t51 最终用户文档刷新时，`README.md` 与 `docs/ACCEPTANCE.md`（以及涉及测试隔离/验证状态的说明）**必须链接本文件**；可链接到本文件的 §0/§1/§4。不得只写“隔离验证通过”而不提该事故；不得删除、压缩或改写为无事故叙述。本 t56 仅新增本文件，不改用户文档；链接义务由 t51/发布负责人执行并在最终文档中体现。
5. **审查/QA 建议关注点**：
   - **hunt 残留错误模式**：QA/独立审查（后续 t55/t43 及最终审查）grep 所有真实/调试探针及 harness 的 env 构造，确认不存在 fixture env 后叠 ambient `process.env`/真实 `DSH_HOME`；特别检查真实 Web/Desktop/Chrome/Electron 探针与任何手动脚本。
   - **证据来源核对**：确认最终 en/zh Web/Desktop、t52/t54 及后续证据只来自隔离 fixture 临时目录（证据产出位于 fixture/临时路径，非真实 `%USERPROFILE%\.dsh`）；wet 运行日志/截图/数据未被纳入最终验证或发布结论。
   - **披露与链接验收**：t51 完成后核对 README、ACCEPTANCE 实际含指向 `docs/compat/TEST-ISOLATION-INCIDENT.md` 的链接及准确措辞；确认没有“无任何真实数据访问/全部隔离/零影响”肯定性声明。
   - **清理事实复核**：如需再次复核，可只读核对备份目录存在、真实 profile 事故 ID/标题命中 0、原真实会话保留；不要输出凭据/账号/token/cookie 或原始 workspace 内容。若发现与本文不一致的新事实，应追加披露并更正，不得静默删除本记录。
6. **责任表述克制**：这是首版调试探针的环境隔离配置错误及已处置事件；记录目的是保证事实透明、证据边界清晰和防再发，不用于重复指责个人或替代独立审查。不得将本事故当作所有隔离验证作废，也不得据此声称后续全部运行已绝对安全。

## 5. 相关文件

| 文件 | 关系 |
| --- | --- |
| [WAVE2-I18N-FRONTEND.md](WAVE2-I18N-FRONTEND.md) §6（:59-62） | t49 首版报告对本事故的原始披露、最终隔离证据与残余（§3–§7）。 |
| [WAVE2-I18N-BACKEND.md](WAVE2-I18N-BACKEND.md) | t50 后端本地化独立报告（隔离 fixture；与本事故分开，不替 t49 事故背书）。 |
| [WAVE2-REMAINING-EVIDENCE.md](WAVE2-REMAINING-EVIDENCE.md) | t48 隔离 fixture 真实配置页/视觉/双向资源证据报告（相关隔离口径参考）。 |
| [NATIVE-CI-EVIDENCE.md](NATIVE-CI-EVIDENCE.md) | t45 托管 native 证据记录；远端 CI 失败/历史成功与本事故无关，不得混写。 |
| [tests/fixture.js](../../tests/fixture.js) | fixture 环境来源；真实/调试探针必须仅用其 `fx.env`，禁止后叠 ambient。 |
| [tests/compat/probe-real-i18n.mjs](../../tests/compat/probe-real-i18n.mjs)、[tests/compat/probe-real-desktop-i18n.mjs](../../tests/compat/probe-real-desktop-i18n.mjs)、[tests/compat/real-gui-harness.mjs](../../tests/compat/real-gui-harness.mjs) | t49 最终 Web/Desktop 真实探针与桌面 harness；最终证据均来自隔离 fixture（见 t49 报告 §4–§6）。 |
| [README.md](../../README.md)、[ACCEPTANCE.md](../ACCEPTANCE.md) | t51 最终用户文档刷新时必须链接本文件并保留如实披露；当前尚未由 t56 修改。 |

## 6. 状态与限制

- **状态**：已披露、已最小清理、非验证证据。该事故从未计入任何隔离验证 PASS/证据；清理后残留扫描 0 命中仅指 §3.2 所列范围。
- **限制**：未对真实 profile 作逐字节完整取证；未检查或披露凭据内容；未证明未知影响为零；不将备份内容、真实会话正文、原始 workspace 数据或任何敏感值纳入仓库或证据。
- **后续**：t51 最终用户文档必须链接并按 §4.3 准确表述；QA/发布审查按 §4.5 关注；本文件为唯一 in-scope 产物，本地提交不推送。
