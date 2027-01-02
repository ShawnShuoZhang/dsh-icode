# DSH / iCode 双后端 · dsh-icode 0.3.3

在 **DeepSeek Harness Desktop / Web** 中同时使用 DSH 原 Agent 与本机 **iCode** 原生后端。左上角切换后端；工作区、会话、草稿、模型与运行状态各自独立，切走时任务继续运行。

![Windows Desktop 中的双后端与伙伴](docs/desktop.png)

## 项目定位

- **iCode 标签**直接调用本机 iCode 的 `ChrysSessionHost`、工具选择、上下文、审批、持久化与工作流，不使用 ACP；DSH 标签仍由 DSH 原 Agent 处理。
- 面向本机所有者窗口的 Windows x64 插件。macOS/Linux、DSH TUI 与远程访客不在当前支持范围。

## 支持基线

| 项 | 当前基线 |
| --- | --- |
| 平台 | Windows x64 |
| DSH | Desktop/Web **0.4.0-rc.2**（bundled CLI，真实 Chrome 实测） |
| iCode | iCode-TUI **0.43.0**（Python 3.14.9；本机 uv 安装） |
| Node | `^24.22.3 || >=26.13.1`（Desktop 内置 Node 24.22.3；低于门槛仅诊断） |
| 插件 | `dsh-icode@0.3.3`，仅依赖 `ws 8.23.4`，DSH `engines.dsh=0.4.0-rc.2` |


## 功能概览

- **双后端与原生会话**：工作区、会话搜索、草稿、模型/Agent、伙伴、上下文/用量、审批、附件、终端、轨迹与导出；原生 28 条主命令、5 个别名、22 条扩展命令可从输入框或面板进入，详见 [功能核对表](docs/COVERAGE.md)。
- **扩展能力**：/workflow 七阶段校验/运行/回退/导出，/guide 中英指南，/diagram 离线 Mermaid 子集，/rsi 管理，插件/MCP/技能/Hooks、回滚、顺便问、文件差异、迁移。
- **隔离与稳健性**：配置根/原生数据分离；iframe 存储采用 dsh-icode: 命名空间、SW 注册显式拒绝；view.json 损坏有备份、安全默认与可见恢复诊断，持久恢复失败不静默。

详见 [使用说明](docs/DETAIL.md)（[English](docs/DETAIL.en.md)）与 [入口核对](docs/ENTRY-AUDIT.md)。

![会话标签与侧栏](docs/session-tabs.png)

## 安装与启动

### Windows Desktop

- **方式一（推荐，DSH「发现」安装 + 原生自动检测新版本与一键更新）**：
  1. 在 DSH Desktop 侧栏打开「插件」，启用一次实验性的 **自定义插件索引**（Custom Plugin Index）组合包。
  2. 打开「插件 → 发现 → 索引源」，添加以下任一官方索引地址：
     - HTTPS：`https://raw.githubusercontent.com/ShawnShuoZhang/dsh-icode/market/index.json`
     - Git：`git+https://github.com/ShawnShuoZhang/dsh-icode.git?ref=market`
  3. 在「发现」页点击安装 `dsh-icode`（自动拉取 `dist` 精简运行包约 357 KB，不含测试与大体积截图）。之后每次发布新版本，DSH「发现」页会自动提示 **「有新版本」** 并支持一键更新与失败回滚。
- **方式二（DSH 命令行安装，配合方式一索引同样支持原生一键更新）**：
  先从应用菜单或托盘完全退出 Desktop，在 PowerShell 中执行：

```powershell
# 如之前装过本地目录版，先卸载并清理 DSH 0.4 可能残留的 junction 与临时目录（不影响 iCode 会话历史）
dsh plugin --profile desktop remove dsh-icode
cmd /c rmdir "%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-icode" 2>$null
Remove-Item -LiteralPath "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-icode_tmp_*" -Recurse -Force -ErrorAction SilentlyContinue

# 安装 v0.3.3 精简运行包（~357 KB；后续新版本的精简 commit 见对应 GitHub Release 说明或 market/index.json）
dsh plugin --profile desktop add git+https://github.com/ShawnShuoZhang/dsh-icode.git#91141fe0e0ea0a3b1f386129876d36f85f1e8948
```

- **方式三（离线 ZIP / 本地源码）**：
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

常驻安装到 DSH Web 可直接使用精简包命令行：`dsh plugin --profile web add git+https://github.com/ShawnShuoZhang/dsh-icode.git#91141fe0e0ea0a3b1f386129876d36f85f1e8948`（或通过「发现」添加上方 `market/index.json` 安装与一键更新）。也可解压 ZIP 后双击 start.cmd（附带 ws），启动器复用现有 DSH Web 配置并在本次启动加载插件；打开本次输出的地址，默认端口占用时执行 .\start.cmd --port 0。源码启动：npm ci，然后 npm start -- --port 0。可用 DSH_CLI 指定 DSH CLI、DSH_ICODE_PYTHON 指定 iCode uv Python、DSH_ICODE_WORKDIR 指定已存在工作目录；本地目录常驻安装用 npm run install:web（重启生效）/ npm run remove:web。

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

打包与离线校验：`npm run package` / `node scripts/ci/verify.mjs --suite offline --require-supported-node`。`scripts/package.py` 对必需源码/文档/资源双重校验并生成可重现 ZIP/TGZ/SHA-256；**实际 ZIP/TGZ 条目数随仓库文档集变化，以最近一次 verify/package 输出为准**（历史 run 数字仅见 CI/证据报告，不当当前固定值）。自动发布见 `.github/workflows/release.yml`：推送 `v*` tag 或手动 `workflow_dispatch` 触发，校验 tag 与 `package.json`/`package-lock.json` 版本一致并完成 offline 矩阵（手动触发可勾选 `native=true` 先跑 Windows 原生验收）后，将仅含运行时文件的精简包推至 `dist` 分支（约 370 KB）、创建 GitHub Release（附带完整 ZIP/TGZ/SHA-256）并自动更新 `market` 分支的 DSH 官方 `format: 1` 插件索引 `index.json`（指向精简分发 commit；手动触发也可选勾选 `publish_npm=true` 同步发 npm）。
