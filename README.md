# dsh-icode

[![Release](https://img.shields.io/github/v/release/ShawnShuoZhang/dsh-icode?label=Release)](https://github.com/ShawnShuoZhang/dsh-icode/releases)
[![CI](https://github.com/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/badge.svg)](https://github.com/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4)
![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-blue)
![iCode](https://img.shields.io/badge/iCode--TUI-0.43.0-green)
![Dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen)

**v2 原生融合架构**：将本机 **iCode（`chrys 0.43.0`）** 作为一等公民无缝接入 **DeepSeek Harness (DSH) Desktop / Web（`0.4.0-rc.2`）**——零 iframe、零传输劫持、零第三方 npm 运行依赖，直接复用 DSH 原生前端、会话体系与完整插件生态，支持同一会话内随时无损热切 **DSH ⇄ iCode** 并自动双向同步上下文。

[核心特性](#核心特性) · [安装与更新](#安装与更新) · [斜杠命令](#斜杠命令) · [工具权限与配置](#dsh-生态工具与权限配置) · [双语与皮肤](#双语与皮肤适配) · [开发与发版](#开发测试与发版) · [文档导航](#文档导航)

---

## 核心特性

- **一等原生集成（零 iframe、零传输劫持）**：
  - 在 [cordis.patch.yml](cordis.patch.yml) 中直接声明一等 Agent Preset（`preset-icode`），通过 [src/icode-llm-adapter.js](src/icode-llm-adapter.js) 注册 `icode` Provider，将本机 iCode `ModelProfile` 原生暴露到 DSH 模型选择器；
  - 基于官方 `ReactLoopAgent` 的 `llm/stream` 协程桥（[src/icode-turn-bridge.js](src/icode-turn-bridge.js) + [backend/native_bridge.py](backend/native_bridge.py)）驱动对话，所有消息、工具调用、用量、审批与提问全部按 DSH 原生事件落盘。
- **随时热切 `DSH ⇄ iCode` + 双向自动上下文注入 + 模型成对记忆**：
  - 统一为官方 `ui.Pill` 引擎胶囊：新建空白会话时挂载在官方 `conversation.hero.options`（创建会话一键选后端），开始对话后自然承接到会话顶栏 `conversation.session.header.actions`，同时随时支持 `/icode-switch` 命令；
  - 会话级持久化记忆 `{ lastDshModel, lastIcodeModel }`，切引擎自动还原对应模型；
  - `iCode → DSH` 零损耗继承 DSH 原生会话历史；`DSH → iCode` 按消息水位线自动增量注入 `<dsh_context_handoff>`，支持反复来回切换且不重复注入。
- **双引擎互补工具 + 全生态开箱联动**：
  - **iCode 原生编程引擎**：文件读写/编辑、命令执行、检索、提问等 23 个核心原生工具（外加通用兜底）继续由本机 iCode 原生执行，完整保留文件/容器沙箱、LLM 自动审核裁判、Hooks、Skills、`/icode-diff` 与 `/icode-rollback`，并通过 [src/icode-native-tools.js](src/icode-native-tools.js) 渲染 DSH 原生卡片；
  - **无前缀 DSH 生态工具**：全部 DSH 内置与第三方插件工具（`dsh-genui`、`dsh-better-sidebar`、`@nanmicoder/dsh-agent-teams` 蜂群、`dsh-ops`、MCP 等）保留原名，直接在真实运行中 Agent 上下文执行。
- **全功能原生插槽与沙箱控制**：
  - 顶栏采用官方 `ui.Button + ui.Menu` 与四档自适应溢出折叠（Agent / 审批模式 / Git / 沙箱 / Hooks / Diff / Btw / 运行态），配合右侧栏 `Diff` & `顺便问 (Btw)`、会话内 `iCode 轨迹` & `iCode 任务`、消息回滚、智能避让 GenUI 的悬浮 Buddy、左下角 `iCode 面板`（工作流、历史 iCode 会话、模型、Agent、插件、MCP、Skills、Hooks、`process` / `jiuwenbox` 沙箱快速启停与无需重启 DSH 的后端热重启），并提供 14 条原生 `/icode-*` 斜杠命令（[src/icode-commands.js](src/icode-commands.js)）。
- **零依赖轻量分发与原生一键更新**：
  - 运行期**零第三方 npm 依赖**，独立维护约 **435 KB** 的精简运行分支（`dist`）与符合 DSH 规范的插件索引（`market`），支持命令行秒装或在 DSH「发现」中自动检测新版本并一键升级。

---

## 支持环境

| 项目 | 支持基线 |
| --- | --- |
| 操作系统 | **Windows x64**（生产启动器暂不支持 macOS / Linux） |
| DeepSeek Harness | Desktop / Web **`0.4.0-rc.2`**（`engines.dsh` 精确锁定） |
| iCode | **iCode-TUI `0.43.0`**（Python 3.14，本机 `uv` 安装） |
| Node.js | `^24.22.3 \|\| >=26.13.1`（DSH Desktop 已内置 Node `24.22.3`） |
| 插件版本 | `dsh-icode@0.4.0`（零第三方 npm 运行依赖） |

> 面向本机所有者窗口；DSH TUI 与远程访客场景不在当前支持范围内。

---

## 安装与更新

### 前置准备

1. 安装 [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md)，**首次打开完成初始化后从应用菜单/托盘彻底退出一次**。
2. 确保本机已通过 `uv` 安装 `icode-tui`（`0.43.0`）。

### 方式一：DSH「发现」安装（推荐，支持自动检测新版本与一键更新）

1. 打开 DSH Desktop，进入侧栏 **插件** → 展开 **实验性插件** → 开启 **自定义插件索引**（Custom Plugin Index）。
2. 切到插件页顶部的 **发现** → **索引源**，添加以下任一官方索引地址：
   - **HTTPS**：`https://raw.githubusercontent.com/ShawnShuoZhang/dsh-icode/market/index.json`
   - **Git**（适合走本机 Git 代理）：`git+https://github.com/ShawnShuoZhang/dsh-icode.git?ref=market`
3. 在 **发现** 页点击安装 **iCode 后端切换（`dsh-icode`）**（自动拉取约 435 KB 零依赖精简包）。

之后每次发布新版本，DSH **发现** 页会自动提示 **「有新版本」**，支持一键升级与失败自动回滚。

> 如之前装过旧版**本地目录插件**，请先按方式二中的卸载清理步骤移除残留软链后再安装（不会影响已有 iCode 会话历史）。

### 方式二：PowerShell 命令行快速安装

先从应用菜单或托盘**彻底退出 DeepSeek Harness Desktop**，在 PowerShell 中执行：

```powershell
# 1. 如之前装过旧版/本地目录版，先卸载并清理 DSH 0.4 可能残留的 junction 与临时目录（不动 iCode 会话历史）
dsh plugin --profile desktop remove dsh-icode
cmd /c rmdir "%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-icode" 2>$null
Remove-Item -LiteralPath "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-icode_tmp_*" -Recurse -Force -ErrorAction SilentlyContinue

# 2. 安装最新精简运行包（零依赖 ~435 KB）
dsh plugin --profile desktop add github:ShawnShuoZhang/dsh-icode#dist
```

- **后续更新方式**：用 `#dist` 安装时，后续升级只需卸载清理后重跑上述命令即可；若希望命令行安装后也能在 DSH **发现** 页自动检测新版本并一键升级，可改用对应 Release 附带的 40 位精简 commit SHA（`github:ShawnShuoZhang/dsh-icode#<slim_commit_sha>`），并按方式一添加 `market/index.json` 索引源。
- **DSH Web 常驻安装**：将上述命令中的 `--profile desktop` 改为 `--profile web` 即可。

### 方式三：离线 ZIP / 本地源码启动

从 [GitHub Releases](https://github.com/ShawnShuoZhang/dsh-icode/releases) 下载 `dsh-icode-<version>.zip`（可配合 `.sha256` 校验完整性），解压到**独立于 DSH 安装目录的固定文件夹**（零外部 npm 依赖，解压或检出源码即可直接使用）。

**Desktop 操作命令（执行前请彻底退出 Desktop）：**

| 操作 | ZIP 启动器 | 源码命令 |
| --- | --- | --- |
| 安装 / 升级并打开 | `.\start-desktop.cmd` | `npm run start:desktop` |
| 仅安装 / 更新目录 | `.\start-desktop.cmd install` | `npm run install:desktop` |
| 移除插件 | `.\start-desktop.cmd remove` | `npm run remove:desktop` |

**Web 启动命令：**

```powershell
# ZIP 解压目录（零外部依赖，端口冲突时加 --port 0）
.\start.cmd --port 0

# 源码目录
npm start -- --port 0

# 本地目录常驻安装 / 移除（重启 DSH Web 后生效）
npm run install:web
npm run remove:web
```

<details>
<summary>常用环境变量</summary>

| 环境变量 | 作用 |
| --- | --- |
| `DSH_DESKTOP_EXE` | 自定义 `DeepSeek Harness.exe` 完整路径（如 `D:\Apps\DeepSeek Harness\DeepSeek Harness.exe`） |
| `DSH_CLI` | 指定 DSH CLI 入口（`@deepseek-ai/dsh/lib/bin.js` 或 Desktop 内置 `dsh.cmd`） |
| `DSH_ICODE_PYTHON` | 指定本机 `icode-tui` 的 Python 解释器路径 |
| `DSH_ICODE_WORKDIR` | 指定启动时的默认工作目录（目录须已存在，不会静默新建） |
| `DSH_ICODE_SAFE_MODE` | 设为 `1` 进入安全模式（关闭 DSH 生态工具暴露，保留核心引擎切换与对话） |
| `DSH_ICODE_DEBUG` | 设为 `1` 输出详细桥接调试日志 |

</details>

---

## 斜杠命令

插件在 DSH 原生命令系统注册了 14 条 `/icode-*` 斜杠命令（不与 DSH 内置命令冲突）：

| 类别 | 命令 | 说明 |
| --- | --- | --- |
| 切换与上下文 | `/icode-switch [icode\|dsh]`、`/icode-context` | 随时在 DSH 与 iCode 间热切引擎；查看当前会话绑定与上下文同步状态 |
| 沙箱与策略 | `/icode-sandbox`、`/icode-approval`、`/icode-agent`、`/icode-models` | 查看/启停 `process` 或 `jiuwenbox` 沙箱与授权、切换审批模式与 Agent、管理 iCode 模型档案（会话模型与推理等级切换请直接使用 DSH 原生模型选择器） |
| 变更与问答 | `/icode-diff`、`/icode-rollback`、`/icode-btw` | 查看文件变更、按轮次回退与文件恢复、顺便问（不污染主对话） |
| 工作流与运行态 | `/icode-workflow`、`/icode-usage`、`/icode-buddy`、`/icode-access`、`/icode-runtime` | 管理工作流、用量统计、iCode 伙伴、文件访问权限与后端运行态/热重启 |

---

## DSH 生态工具与权限配置

- **原生直通（`native-open`）**：在 `preset-icode` 会话中，DSH 生态与第三方插件工具直接通过当前运行中的 `ReactLoopAgent` 执行（无需影子 Agent），保留原始工具名并兼容 GenUI 渲染、侧栏联动、蜂群编排与审批流程。
- **细粒度收敛**：
  - 可在 DSH **插件设置页**（基于原生 Schemastery `Config` 表单）或左下角 **iCode 面板 → DSH 工具** 中可视化开关与查看当前生效工具；
  - 也可在 DSH 插件配置中统一配置 `tools` 规则（`deny` 始终优先于 `allow`；设 `enabled: false` 或 `allow: []` 可完全关闭 DSH 生态工具暴露）：

```yaml
- id: dsh-icode
  config:
    tools:
      enabled: true
      allow: [render_ui, sidebar_open]
      deny: [sidebar_open]
```

- **安全模式**：启动前设置 `DSH_ICODE_SAFE_MODE=1` 将强制关闭 DSH 生态工具暴露并记录诊断告警，同时保持双引擎切换与 iCode 原生对话可用。

---

## 双语与皮肤适配

- **动态中英双语**：接入 DSH 官方 Locale 机制（1,793 条中英对称词条 + 后端本地化），所有面板与设置项按需动态读取词条，自动跟随 DSH 外壳语言（`zh` 显示简体中文，`en` 及其他语言回退英文），语言热切换即时生效。
- **全量皮肤与原语统一**：界面组件全面采用 DSH 官方 UI 原语与 `--dsw-*` 语义 Token（314 处引用，零裸色/硬编码字体/原生下拉框），完整适配浅色、深色主题以及 `@linxin666/dsh-client-ui-skin-center` 等自定义皮肤插件。
- 英文使用说明见 [docs/DETAIL.en.md](docs/DETAIL.en.md)。

---

## 使用边界与注意事项

- **平台与配置归属**：桌面/Web 启动器仅声明支持 Windows x64（非 Windows 平台由启动门禁显式拒绝；Linux 仅用于隔离自动化测试）。iCode 的模型档案、MCP、Hooks、Skills 与沙箱由本机 iCode 持久化，DSH 的账号、连接器与插件配置由 DSH 自身管理，互不覆盖。
- **多端并发**：Desktop 与 Web 各自维护独立 DSH profile，共享本机 iCode 会话历史；视图状态（`view.json`）具备跨进程写锁（[backend/viewlock.py](backend/viewlock.py)），避免双端并发写损坏。
- **权限边界**：`/icode/rpc`、`/icode/events`、`/icode/session.export` 等路由严格校验 `owner` 本机所有者权限；iCode 文件/容器沙箱作用于 iCode 原生工具，不约束 DSH 生态插件工具。
- **验证状态说明**：
  - 每次提交与发布均通过 GitHub Actions 4 组合离线校验门禁（12/12 检查，覆盖静态/安全/文档链接/双重可复现打包/精简包独立冒烟导入/104 项离线测试）。
  - v2 新架构隔离五维功能、视觉与多皮肤全生态验收记录见 [tests/qa/VERSION-LOG.md](tests/qa/VERSION-LOG.md)；早期经典架构 Windows 真机验收与测试隔离事故披露请参阅 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) 与 [docs/compat/TEST-ISOLATION-INCIDENT.md](docs/compat/TEST-ISOLATION-INCIDENT.md)。

---

## 开发、测试与发版

### 本地验证与隔离 QA 套件

```powershell
# 12 项离线门禁（静态解析、仓库安全/链接卫生、双重可复现打包、精简包冒烟导入、104 项离线单测与契约测试）
node scripts/ci/verify.mjs --suite offline --require-supported-node

# 完整原生单测与各专项测试（需本机 iCode / DSH / Playwright）
npm test
npm run test:tui
npm run test:browser
npm run test:desktop
npm run package          # 生成 dist/dsh-icode-<version>.{zip,tgz,sha256}
```

仓库内置隔离自动化测试与五维生态验收套件（[tests/qa/README.md](tests/qa/README.md)），不污染本机 `~/.dsh` 与 `~/.chrys`：

```bash
node tests/qa/run.mjs doctor            # 环境同步与健康检查
node tests/qa/run.mjs offline           # 12 项离线门禁
node tests/qa/run.mjs unit              # 全量真实单测（含 native-bridge）
node tests/qa/run.mjs accept-new-arch   # v2 五维 15 项真机功能 + 视觉换肤 + 五大生态（含蜂群）验收
node tests/qa/run.mjs package           # 发布包 ZIP 真机实装冒烟
```

### 自动发布流程

[.github/workflows/release.yml](.github/workflows/release.yml) 支持**推送 `v*` tag** 或在 Actions 中**手动 `workflow_dispatch`** 触发：

1. 校验 tag 与 `package.json` / `package-lock.json` 版本一致并提前拦截重复 Release（含 draft），完成 4 组合 12 项离线校验与双重可复现打包（手动触发可额外勾选 `native=true` 执行托管 Windows 真机验收）。
2. 自动生成仅含运行时文件的零依赖精简包（~435 KB），校验 ESM 导入闭包与体积预算后推送至 `dist` 分支。
3. 创建 GitHub Release 并上传通过 ZIP CRC 与 SHA-256 复验的 `ZIP`、`TGZ` 与校验清单。
4. 正式版自动更新 `market` 分支的 DSH 官方 `format: 1` 插件索引 `index.json`（预发布 tag 默认跳过以保护稳定用户；手动触发亦可按需勾选 `publish_npm=true` 同步发 npm）。

---

## 文档导航

- **使用与功能**：[使用说明（中文）](docs/DETAIL.md) · [User Guide (English)](docs/DETAIL.en.md) · [功能核对表](docs/COVERAGE.md) · [入口与操作核对](docs/ENTRY-AUDIT.md)
- **v2 隔离测试与验收台账**：[隔离自动化测试套件说明](tests/qa/README.md) · [版本测试与验收台账](tests/qa/VERSION-LOG.md)
- **兼容合同与历史验收**：[验收记录](docs/ACCEPTANCE.md) · [兼容合同](docs/compat/contract.md) · [兼容矩阵](docs/compat/matrix.json) · [路线图](docs/compat/roadmap.md)
- **CI 与历史证据**：[CI 验证说明](docs/compat/CI.md) · [托管原生证据](docs/compat/NATIVE-CI-EVIDENCE.md) · [Round 2 独立验证](docs/compat/VERIFICATION-FINAL-ROUND2.md) · [测试隔离事故披露](docs/compat/TEST-ISOLATION-INCIDENT.md)
