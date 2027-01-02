# dsh-icode (v2 原生融合架构)

[![Release](https://img.shields.io/github/v/release/ShawnShuoZhang/dsh-icode?label=Release)](https://github.com/ShawnShuoZhang/dsh-icode/releases)
[![CI](https://github.com/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/badge.svg)](https://github.com/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml)
![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-blue)
![iCode](https://img.shields.io/badge/iCode--TUI-0.43.0-green)

将本机 **iCode（`chrys 0.43.0`）** 作为一等公民无缝接入 **DeepSeek Harness (DSH) Desktop / Web（`0.4.0-rc.2`）**——复用 DSH 原生前端、原生会话/Agent 体系与完整生态插件，支持同一会话内随时热切 **DSH ⇄ iCode** 并自动完成双向增量上下文注入（零 iframe、零传输劫持）。

[核心特性](#核心特性) · [快速安装](#安装与更新) · [工具桥与配置](#dsh-工具桥与权限配置) · [双语支持](#双语支持) · [开发与发版](#开发测试与发版) · [文档导航](#文档导航)

---

## 核心特性

- **一等 DSH Agent Preset（`preset-icode`）与原生 `IcodeLlmAdapter`**：
  - 在 [cordis.patch.yml](cordis.patch.yml) 中直接声明 `preset-icode`，并在 `ctx.llm` 注册 `icode` Provider 适配器（[src/icode-llm-adapter.js](src/icode-llm-adapter.js)），将本机 iCode `ModelProfile` 原生暴露到 DSH 模型选择器中。
- **官方 `ReactLoopAgent` 上的 `llm/stream` 协程桥（[src/icode-turn-bridge.js](src/icode-turn-bridge.js) + [backend/native_bridge.py](backend/native_bridge.py)）**：
  - 零 iframe、零 `window.__DSH_TRANSPORT__` 劫持；所有 turn/step、消息、工具调用、用量、审批与提问全部按 DSH 标准事件落盘，标准 DSH 会话零回归。
- **随时无缝切换 `DSH ⇄ iCode` + 双向自动上下文注入 + 模型成对记忆**：
  - 左上角 `[ DSH | iCode ]` 分段开关、会话顶栏紧凑引擎胶囊、以及 `/icode-switch` 命令三处联动，支持已开始会话原地热切；自动记忆每会话的 `{ lastDshModel, lastIcodeModel }`；`iCode → DSH` 天然零损耗继承原生会话历史，`DSH → iCode` 自动增量注入 `<dsh_context_handoff>`（支持往返多次切换、零重复注入）。
- **模式 1 双引擎互补工具**：
  - **iCode 原生工具**（`read_file`/`write_file`/`edit_file`/`shell`/`grep`/`glob`/`ask_user` 等 24 个）继续由 iCode 原生执行（保留文件/容器沙箱、LLM 自动审核裁判、Hooks、Skills、`/diff` 与 `/rollback`），并通过 [src/icode-native-tools.js](src/icode-native-tools.js) 渲染 DSH 原生卡片。
  - **全部 DSH 生态插件工具**（`render_ui`、`sidebar_open`、`create_goal`、`agent_teams_*`、`mcp__*` 等）保留**无前缀原名**，通过官方 `ReactLoopAgent -> ctx.tools.execute` 在真实运行中 Agent 上下文执行，与 `dsh-genui`、`dsh-better-sidebar`、`@nanmicoder/dsh-agent-teams`、`dsh-ops` 开箱联动。
- **完整保留 iCode 特色功能与沙箱适配**：
  - 全部挂载至 DSH 官方插槽（顶栏 Agent/审批/Git/沙箱/Hooks/Diff/Btw/运行态、右侧栏 Diff & Btw、会话内轨迹与任务、消息回滚、悬浮 Buddy、侧栏底部 `iCode 面板` 含工作流/历史 iCode 会话/模型/Agent/插件/MCP/Skills/Hooks/沙箱快速启停与无需重启 DSH 的后端热重启），并提供 14 条原生 `/icode-*` 斜杠命令（[src/icode-commands.js](src/icode-commands.js)）。

![会话标签与侧栏](docs/session-tabs.png)

---

## 支持环境

| 项目 | 支持基线 |
| --- | --- |
| 操作系统 | **Windows x64**（暂不支持 macOS / Linux） |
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
3. 在 **发现** 页点击安装 **iCode 后端切换（`dsh-icode`）**（自动拉取约 430 KB 零依赖精简包）。

之后每次发布新版本，DSH **发现** 页会自动提示 **「有新版本」**，支持一键升级与失败自动回滚。

> 如之前装过旧版**本地目录插件**，请先按方式二中的清理步骤卸载并移除残留软链后再安装（不会影响已有 iCode 会话历史）。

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

从 [GitHub Releases](https://github.com/ShawnShuoZhang/dsh-icode/releases) 下载 `dsh-icode-<version>.zip`（可配合 `.sha256` 校验完整性），解压到**独立于 DSH 安装目录的固定文件夹**（源码检出请先执行 `npm ci`）。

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
npm ci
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
| `DSH_ICODE_SAFE_MODE` | 设为 `1` 进入安全模式（强制关闭 DSH 工具桥与终端依赖，保留基础对话与切换） |

</details>

---

## DSH 工具桥与权限配置

- **默认开放（Shadow Agent 上下文）**：每个 iCode 会话在 DSH Host 侧维护独立的影子 Agent 上下文，agent preset 中实际可见的 DSH 与插件工具默认对 iCode 开放，并支持 GenUI 卡片渲染（`render_ui` / `validate_dsh_ui` / `write_visual_file`）与 `sidebar_open` 侧栏打开。宿主自身不支持在非活跃 driver 下调用的工具会原样返回真实错误。
- **细粒度控制**：
  - 在聊天框输入 `/tools` 可按会话调整主会话、子 Agent 与工作流节点的工具授权范围；
  - 也可通过 DSH 插件配置或启动补丁统一限制（`deny` 始终优先于 `allow`；设 `enabled: false` 或 `allow: []` 可完全关闭）：

```yaml
- id: dsh-icode
  config:
    tools:
      enabled: true
      allow: [my_lookup, my_build]
      deny: [my_build]
```

- **安全模式**：启动前设置 `DSH_ICODE_SAFE_MODE=1` 将强制关闭 DSH 工具桥与终端依赖，并在界面给出明确诊断提示，同时保持双后端切换与 iCode 原生对话可用。

![DSH 工具面板](docs/tools.png)

---

## 双语支持

- 插件已接入 DSH 官方 Locale 机制（中英双语词典 + 后端原生本地化），自动跟随 DSH 外壳语言：`zh` 显示简体中文，`en` 及其他语言统一回退英文。
- 可通过 `/language` 切换语言；热切换时仅重建隔离 iframe，不重载外层 DSH 界面。
- 英文使用说明见 [docs/DETAIL.en.md](docs/DETAIL.en.md)。

---

## 使用边界与注意事项

- **账号与 DSH 专属能力**：DSH 登录账号、Connector、自动化任务、电脑操作等原生功能请继续在原 **DSH** 标签页使用；iCode 与 DSH 的 MCP、Hooks、技能与模型配置各自独立管理。
- **多端并发**：Desktop 与 Web 各自维护独立 DSH profile，共享本机 iCode 会话历史；两端同时打开同一会话时，请先通过「终端交接」释放写锁再续写（`view.json` 采用 last-writer-wins，不跨 Host 合并）。
- **隔离边界**：iframe 存储隔离（`dsh-icode:` 命名空间、禁用 Service Worker）属于功能隔离边界，**不是安全沙箱**；iCode 文件沙箱不约束 DSH 插件或手动终端。
- **验证状态说明**：每次提交与发布均通过 GitHub Actions 跨平台离线校验与可复现打包门禁；完整的 Windows Desktop / Web 真机验收记录、残余边界、历史验证结论及早期测试隔离事故披露请参阅 [验收记录](docs/ACCEPTANCE.md) 与 [测试隔离事故披露](docs/compat/TEST-ISOLATION-INCIDENT.md)。

---

## 开发、测试与发版

### 本地测试与打包

```powershell
npm ci
node scripts/ci/verify.mjs --suite offline --require-supported-node  # 离线静态、单元测试与两次可复现打包校验
npm test                 # 前端静态、后端与工具/兼容测试
npm run test:tui         # 本机原版 iCode 无窗口 TUI 参照
npm run test:web         # 真实 Chrome 主流程
npm run test:browser     # 真实 DSH Web + Chrome + iCode 完整浏览器套件
npm run test:desktop     # 真实 Windows Desktop 全场景
npm run package          # 生成 dist/dsh-icode-<version>.{zip,tgz,sha256}
```

> 浏览器与桌面套件需要 Playwright、Chrome、Git 与本机 DSH/iCode（可通过 `PLAYWRIGHT_MODULE`、`CHROME_PATH`、`ICODE_CLI`、`DSH_DESKTOP_EXE` 指定路径），全部在隔离临时目录与回环模型中执行。

### 自动发布流程

[.github/workflows/release.yml](.github/workflows/release.yml) 支持**推送 `v*` tag** 或在 Actions 中**手动 `workflow_dispatch`** 触发：

1. 校验 tag 与 `package.json` / `package-lock.json` 版本一致，完成 4 组合离线校验矩阵（手动触发可额外勾选 `native=true` 执行托管 Windows 真机验收）。
2. 自动生成仅含运行时文件的精简包（~357 KB）并推送至 `dist` 分支。
3. 创建 GitHub Release 并上传完整 `ZIP`、`TGZ` 与 `SHA-256` 校验清单。
4. 自动更新 `market` 分支的 DSH 官方 `format: 1` 插件索引 `index.json`（指向精简 `dist` commit，供 DSH「发现」直接检测并一键更新；手动触发亦可按需勾选 `publish_npm=true` 同步发 npm）。

---

## 文档导航

- **使用文档**：[使用说明（中文）](docs/DETAIL.md) · [User Guide (English)](docs/DETAIL.en.md) · [功能核对表](docs/COVERAGE.md) · [入口与操作核对](docs/ENTRY-AUDIT.md)
- **验收与兼容**：[验收记录](docs/ACCEPTANCE.md) · [兼容合同](docs/compat/contract.md) · [兼容矩阵](docs/compat/matrix.json) · [路线图](docs/compat/roadmap.md)
- **CI 与历史证据**：[CI 验证说明](docs/compat/CI.md) · [托管原生证据](docs/compat/NATIVE-CI-EVIDENCE.md) · [Round 2 独立验证](docs/compat/VERIFICATION-FINAL-ROUND2.md) · [测试隔离事故披露](docs/compat/TEST-ISOLATION-INCIDENT.md)
