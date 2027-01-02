# DSH × iCode 原生融合架构 · dsh-icode 0.3.0

将本机 **iCode（`chrys 0.43.0`）** 作为一等公民无缝接入 **DeepSeek Harness Desktop / Web（`0.4.0-rc.2`）**——复用 DSH 原生前端、原生会话/Agent 体系与完整插件生态，并原生保留全部 iCode 特色能力（零 iframe、零传输劫持）。

## 新架构总览（方案 B + 模式 1 + iCode 特色功能优先）

- **一等 DSH Agent Preset（`preset-icode` / `id: icode`）与原生 `IcodeLlmAdapter`**：
  - 在 [cordis.patch.yml](cordis.patch.yml) 中直接声明 `preset-icode`，用户可在 DSH 原生新建页、Composer 预设选择器或通用设置中直接选用 **iCode** 预设；同时在 `ctx.llm` 注册 `icode` Provider 适配器（[src/icode-llm-adapter.js](src/icode-llm-adapter.js)），将本机 iCode `ModelProfile` 直接暴露到 DSH 原生模型选择器并支持纯 LLM 流式透传。
- **官方 `ReactLoopAgent` 上的 `llm/stream` 协程桥（[src/icode-turn-bridge.js](src/icode-turn-bridge.js) + [backend/native_bridge.py](backend/native_bridge.py)）**：
  - 不替换 `ReactLoopAgent`、不劫持 `window.__DSH_TRANSPORT__` 或创建隔离 iframe；仅在当前 Agent 处于 `icode` 预设（且非 `purpose` 辅助请求）时由协程桥接管 `llm/stream`，所有 turn/step、消息、工具调用、用量统计、审批与提问全部按 DSH 标准事件落盘。
- **模式 1 双引擎互补工具**：
  - **iCode 原生内置工具**（`read_file`、`edit_file`、`write_file`、`glob`、`grep`、`bash`/`zsh`/`pwsh`/`git_bash`、`todo_write`、`ask_user`、`sub_agent`、`view_image` 等 24 个）继续由 iCode 原生执行（保留文件沙箱、LLM 自动审核裁判、Hooks、Skills、`/diff` 快照与 `/rollback`），并通过 [src/icode-native-tools.js](src/icode-native-tools.js) 作为一等 DSH 工具镜像渲染原生 Terminal/Diff/Read/Search 卡片。
  - **全部 DSH 生态与插件工具**（`render_ui`、`sidebar_open`、`create_goal`/`get_goal`/`update_goal`、`agent_teams_*`、`team_task_*`、`mover_*`、`timeline_*`、`session_*`、`mcp__*` 等）保留**原始无前缀名**（仅实际冲突时消歧），通过官方 `ReactLoopAgent -> ctx.tools.execute` 在真实运行中 Agent 与 `ToolStep` 上下文内原生执行，`dsh-genui`、`dsh-better-sidebar`、`dsh-goal-round-driver`、`@nanmicoder/dsh-agent-teams` 与 `dsh-ops` 守卫全部开箱即用；策略后错误经 `ModelVisibleToolError` 透出。
- **iCode 特色功能优先（原生 DSH Client Slots + 11 条原生斜杠命令）**：
  - 无缝挂载至 DSH 官方插槽（[src/client.js](src/client.js)、[src/icode-bridge-client.js](src/icode-bridge-client.js)）：会话顶栏（iCode Agent/审批模式切换、Git/沙箱/Hooks、快捷 Diff/Btw/运行状态）、右侧栏（顺便问 `/btw`、改动审阅 `/diff`）、会话视图（执行轨迹、任务）、用户消息回滚（`/rollback`）、悬浮伙伴（`/buddy`）、模型菜单入口（`/models`、`/agents`）、右键菜单（终端交接 `/access`、用量、压缩历史）、侧栏底部入口（`/workflow`、`/plugins`、`/settings`、`/hookLog`、`/diagnostics`），并提供 11 条原生 `/icode-*` 斜杠命令（[src/icode-commands.js](src/icode-commands.js)）。
  - Host 仅暴露所有者鉴权的 `/icode/rpc`、SSE `/icode/events` 与 `/icode/session.export`（无 `/dsh-icode-view`、无假 WebSocket 网关）。

## 支持基线

| 项 | 当前基线 |
| --- | --- |
| DSH | Desktop/Web **0.4.0-rc.2**（真实 CLI & Cordis 端到端实测） |
| iCode | iCode-TUI **0.43.0**（Python 3.14；本机 uv / venv） |
| Node | `^24.22.3 || >=26.13.1` |
| 插件 | `dsh-icode@0.3.0`，`engines.dsh=0.4.0-rc.2` |

## 安装与启动

### Windows Desktop

1. 安装 [DSH Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md) 与本机 iCode；保留原安装目录，将本插件 ZIP 解压到另一个固定目录（源码检出先 npm ci）。
2. 若 Desktop 正在运行，从应用菜单或托盘完全退出；双击 start-desktop.cmd 或执行 npm run start:desktop。
3. 首次使用 Desktop 先完成初始化并退出一次；之后直接打开，应用记住上次后端。iCode 设置/模型在左下角「更多」→「iCode 设置」。

| 操作 | ZIP 启动器 | 源码命令 |
| --- | --- | --- |
| 安装/升级并打开 | `.\start-desktop.cmd` | `npm run start:desktop` |
| 仅安装/更新目录 | `.\start-desktop.cmd install` | `npm run install:desktop` |
| 仅移除插件 | `.\start-desktop.cmd remove` | `npm run remove:desktop` |

自定义路径设置 DSH_DESKTOP_EXE（例如 D:\Apps\DeepSeek Harness\DeepSeek Harness.exe）。安装/升级/卸载前请完全退出 Desktop；Desktop 与 Web 各自管理 profile、共享本机 iCode 历史，两端同时打开时先交还会话再续写（view.json 为 last-writer-wins，不提供跨 Host 合并事务）。

### Web

解压 ZIP 后双击 start.cmd（附带 ws），启动器复用现有 DSH Web 配置并在本次启动加载插件；打开本次输出的地址，默认端口占用时执行 .\start.cmd --port 0。源码启动：npm ci，然后 npm start -- --port 0。可用 DSH_CLI 指定 DSH CLI、DSH_ICODE_PYTHON 指定 iCode uv Python、DSH_ICODE_WORKDIR 指定已存在工作目录；常驻安装用 npm run install:web（重启生效）/ npm run remove:web。

## 工具桥（默认开放）

- **`default-open`**：默认以每个 iCode 会话的真实 DSH Host 影子 Agent 作用域为准——agent preset 实际可见的工具默认开放（包括 `read`/`glob`/`grep`/`bash`/`pwsh`/`edit` 以及已加载的 `timeline_*`/`session_*`/`team_task_*` 等宿主工具），不再按名称前缀整类隐藏；工具目录来自 `ctx.tools.getAll(agent)`，执行走真实 `ctx.tools.execute({calls,signal,agent})`。仍可失败的是宿主自身要求活 driver 或未接入 UI 服务的工具（例如 goal/提问等具体执行语义），由真实 Host 返回其错误而不是 iCode 伪造“可用”。无 HostRuntime 的旧回退路径继续保守只开放独立安全子集。`render_ui`、`validate_dsh_ui`、`write_visual_file` 与 `sidebar_open` 保留 iCode 适配（GenUI `meta` 经 journal 写入 `tool/result.meta` 并由面板自动展开；sidebar 由当前 cwd 解析并打开 better-sidebar/浏览器）。`deny` 始终优先；`allow: []`/`enabled:false` 关闭；安全模式强制关闭桥接。
- 显式 `allow` 或 `deny` 可在 `/tools` 按会话控制主会话/子 Agent 共享范围；工作流节点按次授权。未知第三方工具默认按可独立规则开放，其风险属合同边界，可用 `allow`/`deny` 收紧。
- **DSH Host 执行上下文**：每个 iCode 会话在 DSH Host 侧建立一个 idle 影子 Agent（标准 preset mount、真实 sessionId/cwd）；agent-scoped 工具目录和原生宿主工具执行统一走这个真实上下文，执行在 `agents.withInitiator` 作用域下携带捕获的 `toolStep`（匹配 dsh-ops 动态工具/官方工具替换守卫及 initiator 读取），替代旧的 agentless 裸调；DSH 策略后可见的工具错误经 `ModelVisibleToolError` 原样透出给 iCode 模型与工具卡片（避免被 iCode 泛化为 `Error: Function failed.`），而未标记的内部宿主异常仍保持屏蔽。
- 配置示例（存为 `tools.yml` 后 `npm start -- --patch .\tools.yml`，或写入 DSH profile 的插件配置）：

```yaml
- id: dsh-icode
  config:
    tools:
      enabled: true
      allow: [my_lookup, my_build]
      deny: [my_build]
```

- **安全模式**：`DSH_ICODE_SAFE_MODE=1` 强制关闭 DSH 工具桥与终端依赖，保留可读诊断；iCode/DSH 原生聊天与双后端切换仍可用。真实 Host 审批/拒绝、guard/hook、附件回传有真机证据；iCode agentless 桥遇 DSH each-ask 为 `APPROVAL_UNAVAILABLE` fail-closed，不执行 body；only DSH 自有 Agent 路径有 allowed-once 证据。

![DSH 工具面板](docs/tools.png)

## 双语（en / zh-Hans）

- DSH 官方 Locale 注册插件字典（1746 个 zh/en 键）与 bind 驱动；英文元数据与真实英文详情 [DETAIL.en.md](docs/DETAIL.en.md) 可读；后端命令/手册/指南/设置标签/错误按当前 locale 使用原生 Localizer。
- /language 先持久化 iCode ui.locale 再调用 DSH setLocale，与外壳一致但不改写外壳；DSH zh 对应 zh-Hans，en 与其他 DSH locale（ja/es/fr/de/ru/pt/自定义）插件回退英文、不回落中文。
- 边界：英文详情为浓缩改写版；显式热切换约 1600ms 去抖后仅重建隔离 iframe 一次以刷新模块常量，外层 DSH React 不重载；Desktop outer/inner 启动瞬时 official 可短暂不同；旧文档历史诊断不原地重翻而新文档按收敛语言生成。中文基线不回归。

## 自测

```powershell
npm test          # 前端静态、后端与工具/兼容测试
npm run test:tui  # 本机原版 iCode 无窗口 TUI 入口
npm run test:web  # 真实 Chrome 主流程
npm run test:browser  # 真实 DSH Web + Chrome + iCode 全浏览器套件
npm run test:desktop  # 真实 Windows Desktop 全场景
```

需要 Playwright、Chrome、Git 与可用 DSH/iCode；可用 PLAYWRIGHT_MODULE、CHROME_PATH、ICODE_CLI、DSH_DESKTOP_EXE 指定路径。测试使用隔离临时目录与回环模型；探针只用 fixture env（禁止后叠 ambient process.env）。结果与计数见下文及 [验收记录](docs/ACCEPTANCE.md)。

## 当前验证状态（2027-01-02）

- **t62 最终 hosted native 全绿（历史最后托管证据）**：手派 GitHub workflow_dispatch run `53091293554`，head `4479ba52`（含 t59 docs，代码内容 `t61 e4d00f24`）completed/success，5 job 全 success；`verify full` **13/13 PASS**、真实 TUI、Browser **23/23**、真实 Windows Desktop 全场景、`npm test` **114/114**、offline 9 项全 PASS。按 NATIVE 记录关闭 `BASE-03`/`BASE-04` 最终 hosted native 证据缺口。
- **t43 Round 2 独立最终验证仍为 FAIL（148 pass / 5 fail / 1 blocked，154 项）**：在 HEAD `82bdb04` / 代码 `e4d00f24` 上，官方 Node 24.22.3 与 Node 26.13.1 完整 `full` 均 **passed 12 / failed 1**、Browser **22/23**；`surfaces` 真实失败（语言重建后 composer inert，R2-01 blocker，3 次复现），对应 5 项红：`BASE-01`、`DSH-OPS-04`、`IC-CAP-26`、`IC-CMD-10`、`DSH-OPS-11`。矩阵 `status` 字段未改。详见 [Round 2 报告](docs/compat/VERIFICATION-FINAL-ROUND2.md)。
- **R2-01 已修复并已推（`4ed6a72`，父 `fd3ec5f`）**：`src/panel.js` 等待 DSH 原生 `uiWorkspace.mainReference` 恢复后再 `selectPanel`，不再中止原生恢复；`tests/web-surfaces.js` 保持 12s 断言并新增真实恢复断言。本地快速验证（非完整回归）：受支持 Node 24.22.3 真实 `surfaces` **连续 3 次 exit0（28.0s / 28.0s / 28.1s）**、`tests/frontend-i18n.test.js` **6/6**、快速 offline exit0（Node24.12 诊断 WARN 仅 node-policy）；**双 Node 完整 `full` 与真实探针的独立复验 `t64` 未完成**，R2-01 对应的 5 项红待 t64 重新独立确认。详见 [WAVE2-ICODE.md](docs/compat/WAVE2-ICODE.md) §8。
- **未完成门禁**：`t64` 双 Node 完整独立复验、`t43` 最终结论更新、`t13` 最终独立审查、`t14` 整合追溯/就绪、`t15` 发布准备均未完成；**`BASE-09` 未通过**。**不得称全部 verified、完美兼容、已发布或可发布**；矩阵未因本轮文档清理改变 154 项/优先级/status/ID/counts。

## 边界与残余（如实披露）

- **外部服务边界**：真实已登录 DSH 账号/Connector 动态、第三方远程 MCP/真实第三方插件服务、付费真实 RSI 优化/真实外部模型未实测；只验证本机可控/隔离场景。DSH 账号、自动化、电脑操作等继续在原标签使用。
- **审批/超时**：生产 iCode→DSH 桥 300s 上限未端到端等满；以受控短超时（DSH Agent + fixture 250ms / iCode 1s）与取消验证，DSH 生产审批 UI 无内建超时；agentless each-ask 为 fail-closed；Electron 冻结父桥与 VM 形态降级、真实预加载 loader 缺失边界按 ROUND4 保留。
- **隔离边界**：存储隔离是同源命名空间功能边界，**不是安全沙箱**；iCode 文件沙箱不约束 DSH 插件或手动终端；本机 Windows 上 iCode 0.43 无可用原生沙箱，仅验证拒绝启动/降级提示。iCode 原生 TUI 语言/终端配色由原生自身管理。
- **平台/兼容**：仅 Windows x64；macOS/Linux 不启动、不改 profile；版本按支持基线与能力探测，未逐个联机验证所有外部模型/第三方插件组合。
- **证据口径**：视觉证据是真实 computed 样式/截图/DOM 对照，非逐像素 diff/axe 全审；共享 `.agents/skills` 不作配置根隔离证据；view.json 并行 last-writer-wins 不合并。旧失败/修复历史见 [CI.md](docs/compat/CI.md)、[NATIVE-CI-EVIDENCE.md](docs/compat/NATIVE-CI-EVIDENCE.md)、[WAVE2-ICODE.md](docs/compat/WAVE2-ICODE.md)、[Round 2](docs/compat/VERIFICATION-FINAL-ROUND2.md)。

## 测试隔离事故披露（t49）

t49 早期调试探针曾以 `{...fx.env, ...process.env}` 误叠 ambient，启动真实 `%USERPROFILE%\.dsh`、创建一条测试会话并发起一次真实请求（HTTP 402 Insufficient Balance，无成功用量）。发现后最终探针改为仅使用 `fx.env`；该次 wet/真实 profile 数据**未用于验证证据**。captain 已备份并最小清理事故 projcache 与 workspace 中对应条目，保留原真实会话与其它 workspaces，复核（复扫）事故 ID 与标题 0 命中；影响仅列核查范围，不声称未知影响为零。完整事实、只读抽查与防再发要求见 [TEST-ISOLATION-INCIDENT.md](docs/compat/TEST-ISOLATION-INCIDENT.md)；所有正式证据来自隔离 fixture 或托管一次性 runner。

## 目录与文档导航

- [使用说明](docs/DETAIL.md)（[English](docs/DETAIL.en.md)）、[功能核对表](docs/COVERAGE.md)、[入口核对](docs/ENTRY-AUDIT.md)、[验收记录](docs/ACCEPTANCE.md)。
- [兼容合同](docs/compat/contract.md)、[154 项矩阵](docs/compat/matrix.json)、[路线](docs/compat/roadmap.md)；[CI 验证入口](docs/compat/CI.md)、[托管原生证据](docs/compat/NATIVE-CI-EVIDENCE.md)、[Round 2 最终独立验证](docs/compat/VERIFICATION-FINAL-ROUND2.md)。
- [WAVE2-ICODE](docs/compat/WAVE2-ICODE.md)、[WAVE2-DSH](docs/compat/WAVE2-DSH.md)、[双语前端](docs/compat/WAVE2-I18N-FRONTEND.md)、[双语后端](docs/compat/WAVE2-I18N-BACKEND.md)、[真实 GUI 证据](docs/compat/WAVE2-DSH-REAL-GUI.md)、[配置/视觉/hooks-skills 证据](docs/compat/WAVE2-REMAINING-EVIDENCE.md)及 [screens](docs/compat/screens/)。
- [ROUND4 裁决](docs/compat/ROUND4-DECISIONS.md)、[ROUND5 裁决](docs/compat/ROUND5-DECISIONS.md)、[测试隔离事故披露](docs/compat/TEST-ISOLATION-INCIDENT.md)。
- Provenance 审计：[iCode 差距](docs/compat/icode-gap-analysis.md)、[DSH 生态差距](docs/compat/dsh-ecosystem-gap-analysis.md)、[最新基线差异](docs/compat/dsh-latest-baseline-delta.md)。

打包与离线校验：`npm run package` / `node scripts/ci/verify.mjs --suite offline --require-supported-node`。`scripts/package.py` 对必需源码/文档/资源双重校验并生成可重现 ZIP/TGZ/SHA-256；**实际 ZIP/TGZ 条目数随仓库文档集变化，以最近一次 verify/package 输出为准**（历史 run 数字仅见 CI/证据报告，不当当前固定值）。
