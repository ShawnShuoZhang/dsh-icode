# GitHub Actions 托管原生验收证据（NATIVE-CI-EVIDENCE）

记录日期：2027-01-01（Asia/Shanghai）。本文件只报告本轮真实 `workflow_dispatch` 的 GitHub 服务端事实与日志结论，不修改产品代码、不改既有测试断言、不降低 `verify.mjs` 的门禁，也不把部分通过或 `SKIP` 写成 native full 通过。

## 1. 结论摘要

- **已落地**：公开仓库上的手动原生验收现在默认在临时的 GitHub 托管 `windows-latest` runner 上运行；不再依赖尚未注册的自托管 runner。托管 runner 上真实安装并核验了 **iCode-TUI 0.43.0（Python 3.14.9）**、**DSH CLI 0.4.0-rc.2（npm）**、**DSH Desktop 0.4.0-rc.2（官方签名安装包）**、**Playwright Core 1.66.1**、**系统 Chrome 159.0.8154.59**、真实 PTY 模块与 `pnpm 11.28.5`。
- **已实际执行**：两次手动派发都让 native job 在 GitHub 托管 runner 上真实运行并产生完整准备/验收日志，不再是 `skipped`。两次的四个托管 `offline` job 也全部 `success`。
- **未达到 native full**：两次 native job 的结论都是 **`failure`**；`verify --suite full` 均为 `passed 11, failed 2, warnings 0, skipped/blocked 0`。没有环境缺失型 `SKIP`，但真实失败仍未清零。
- **最终第二轮实测**：真实 iCode TUI 参考入口 **PASS**；真实 Windows Desktop 全场景 **PASS**；原 `npm test` 79 项中 **70 通过、9 失败**；真实浏览器 23 组中 **20 通过、3 失败**。所有残余失败均集中在 iCode 原生 workflow 来源发现/校验路径，报错 `工作流已移动或更新，请重新读取源码。`。
- **因此**：`BASE-03/BASE-04` 不能由本任务宣称关闭；它们从“只有本地证据、远端 native 为 skipped 且无日志”推进为“有真实托管端原生执行日志，但 native full 仍红”。是否接受为补充证据、以及如何关闭剩余 workflow 失败，交由 captain 决策（见 §8）。本任务未创建 Release、标签、自托管 runner 或任何秘密。

## 2. 起始缺口与安全边界

本任务开始时只读检查到的既有状态：

- `.github/workflows/ci.yml` 的 `native-windows` 仅在 `workflow_dispatch && inputs.native == true` 时运行，固定标签 `[self-hosted, windows, icode-native]`，执行 `verify.mjs --suite full`。
- GitHub API `GET /repos/ShawnShuoZhang/dsh-icode/actions/runners` 返回 `total_count: 0`；没有 `icode-native` 或其它自托管 runner。
- `docs/compat/VERIFICATION-WAVE1-ROUND3.md` §8 记录的 run `52998693663`：offline 四 job `success`，`Native acceptance (manual, self-hosted Windows only)` 为 `skipped`、runner 为空。
- 本任务开始时最新成功 push run `53001542695`（head `9d1c46b02585`）同样是 offline 4/4 `success`、native `skipped`。这证明既有 offline 证据真实，但也确认 native 缺口仅靠自托管入口无法在现有账户下闭合。
- `docs/compat/CI.md` 部分段落仍停留在早期“未推送/未触发远端、native 只支持自托管”的口径；它在本次 in-scope 之外，未修改。本轮服务端事实以本文为准，`CI.md` 的同步更新应另列任务。

安全边界：

- 这是 public 仓库。公开仓库挂载个人自托管 runner 会让不可信 PR/分支代码在私人机器上执行，本任务没有注册、启动或推荐这样做。
- 托管 runtime 是一次性的 GitHub 托管镜像，`permissions` 仍仅 `contents: read`，checkout `persist-credentials: false`，steps 不引用 `secrets.*`、`GITHUB_TOKEN` 或用户 profile。
- 新增准备脚本 `scripts/ci/prepare-native-hosted.ps1` 在实际执行前硬性要求 `GITHUB_ACTIONS=true` 且 `RUNNER_ENVIRONMENT=github-hosted`；在开发机或自托管 runner 上只会拒绝（仅 `-DryRun` 可打印 pins，不下载不安装）。
- 安装位置仅为 runner 自己的 `RUNNER_TEMP\dsh-native-hosted` 与官方 Desktop 默认的当前用户程序目录，不写产品源码、`package.json`、锁文件或仓库依赖。
- 原自托管入口保留为显式选择 `native_runner=self-hosted`，仍要求运维另行提供可信专用 runner；本任务未触发该入口，也未创建任何 runner。

## 3. 本轮改动（仅 CI 配置、CI 脚本、证据文档）

### `.github/workflows/ci.yml`

- `offline` job 与其 `ubuntu-latest/windows-latest × Node 24.22.3/26.13.1` 矩阵、步骤、超时、`verify.mjs --suite offline --require-supported-node` 完全保留。
- `workflow_dispatch` 原有布尔输入 `native` 保留；新增可选 `native_runner` choice，默认 `hosted`，可选 `self-hosted`。
- `native-windows` 仍只在手动 `native=true` 时运行，但 `runs-on` 现在由 `native_runner` 决定：默认 `windows-latest`（GitHub Actions 托管）；显式 `self-hosted` 时返回原 `[self-hosted, windows, icode-native]` 标签数组。
- 托管路径在既有 Node 24.22.3、`npm ci --ignore-scripts --no-audit --no-fund` 之后，增加 `actions/setup-python@v5` 固定 Python **3.14.9 x64**、`prepare-native-hosted.ps1` 准备真实依赖，然后原样执行 `node scripts/ci/verify.mjs --suite full --require-supported-node`。自托管路径不运行 Python/下载准备步骤，保持原运行方式。

### `scripts/ci/prepare-native-hosted.ps1`

脚本固定版本/产物并逐项验证，所有安装都在 checkout 外：

- Node 必须为 `v24.22.3`；Python 必须为 `Python 3.14.9`。
- 在 runner 临时 venv 用 `python -m pip install icode-tui==0.43.0` 安装真实 iCode，验证 `iCode-TUI` 版本 0.43.0、Python 3.14.9、`icode.exe --version => 0.43.0`。
- 用 npm 在 runner 临时前缀安装 `@deepseek-ai/dsh@0.4.0-rc.2`、`pnpm@11.28.5`、`node-pty@1.2.0-beta.15`、`@xterm/headless@6.0.0`、`@xterm/addon-serialize@0.14.0`；读回 `@deepseek-ai/dsh` 包版本，`pnpm --version => 11.28.5`，并从 DSH CLI 的 `lib/bin.js` 用 `createRequire` 实际解析并加载三个终端模块。
- 在 runner 临时前缀安装 `playwright-core@1.66.1`，实际 `require` 并确认 `chromium.launch` 与 `_electron.launch` 均为 function；定位托管镜像已有的系统 Chrome 并记录文件版本。
- 从官方固定下载地址下载 `deepseek-harness-0.4.0-rc.2-win-x64.exe`，校验精确字节数 313306880 与 SHA-512（见 §4/§5），记录 Authenticode，随后 `/S` 静默安装，要求 installer exit 0，并以项目自己的 `findDesktop()` 找回归档的 exe 与 bundled CLI，要求 exe `FileVersion=0.4.0-rc.2`。
- 把非秘密工具路径导出到 `GITHUB_ENV`（`DSH_ICODE_PYTHON`、`DSH_CLI`、`PLAYWRIGHT_MODULE`、`CHROME_PATH`、`DSH_DESKTOP_EXE` 等），并把 `icode-venv\Scripts` 与 `dsh-cli\node_modules\.bin` 加入 `GITHUB_PATH`，让后续真实测试能 `spawn icode` 与调用 pnpm。

脚本本地检查：PowerShell AST parser 0 错误；`-DryRun` 正常列出 pins；非 GitHub-hosted 环境实际执行被拒绝（exit 1，输出 refusal）。更新后的 workflow 通过临时 `yaml@2.8.1` `parseDocument(..., {strict:true, uniqueKeys:true})` + 结构断言，无秘密引用。

## 4. 两轮实际运行与结果

两次均通过 GitHub REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches` 派发，HTTP 204；输入 `ref=main`、`native=true`、`native_runner=hosted`。日志由 Actions API `GET /repos/ShawnShuoZhang/dsh-icode/actions/jobs/{job_id}/logs` 下载后读取。

### 4.1 第一轮：run `53002992041`

- Run URL：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53002992041>；event `workflow_dispatch`；head `19bb6d6da961b137e8c11ebe66eb472c309a67e1`（本任务第一个 CI 提交）；run 结论 **`failure`**。
- Native job `164113605809`：`Native acceptance (manual, hosted windows-latest or trusted self-hosted)`，runner **`GitHub Actions 1000000880`**，started 2026-12-31 16:50:58Z，completed 17:13:01Z，结论 **`failure`**；准备步骤 `success`，真实 `verify full` 步骤 `failure`。
- 同 run offline 四 job 全部 `success`：`Offline (ubuntu-latest, Node 24.22.3)` job 164113606076；`Offline (ubuntu-latest, Node 26.13.1)` 164113606148；`Offline (windows-latest, Node 24.22.3)` 164113606232；`Offline (windows-latest, Node 26.13.1)` 164113606266。
- 同 HEAD 的 push run `53002971022` 也 `completed/success`：offline 4/4 `success`；native 因非手动默认 `skipped`（设计如此）。
- 准备日志证明真实安装成功：Node `v24.22.3`、npm `11.19.1`、Python `3.14.9`、iCode-TUI `0.43.0`、`@deepseek-ai/dsh@0.4.0-rc.2`、node-pty/xterm 加载为 object、playwright-core 加载 function/function、Chrome `159.0.8154.59`、官方 Desktop 安装包 SHA-512 匹配、Authenticode `Valid`、静默安装 exit 0（30.1s）、安装后 exe FileVersion `0.4.0-rc.2`。
- `verify full` 实际：`passed 11, failed 2, warnings 0, skipped/blocked 0`，`Result: FAIL`。
  - 离线 9 项全 PASS（含 Node policy、静态 JS/Python、两次可复现打包、tests-core、tests-ci）。
  - `npm-test` **FAIL**：`tests 79, pass 69, fail 10, skipped 0`；`entry-tui` **PASS**（真实 iCode TUI 参考，12679ms）；`entry-browser` **FAIL**：23 组中 `Browser suites passed 16/23`；`entry-desktop` **PASS**（真实 Windows Desktop，91147ms，日志显示 `DSH Desktop 0.4.0-rc.2` 与各场景 PASS）。
- 第一轮暴露的明确环境缺口：
  - 浏览器 `standard` 在真实页面交互末尾 `spawn icode ENOENT`（`icode.exe` 只在新建 venv 的 `Scripts`，未进 PATH）。
  - 浏览器 `installed` 在 `start.js --install-web` 时 DSH 插件命令报 `'pnpm' is not recognized...`（npm DSH CLI 本身不自带 Desktop 的 pnpm，而托管镜像 PATH 无 pnpm）。
  - 多组浏览器与 9 个 npm workflow 测试同时出现 iCode 原生 workflow 错误；第一轮 npm 还有第 10 个失败 `workspace roots, switching live agents...`（读回 `appdata\chrys\workspaces.json` 失败）。

### 4.2 修复 PATH/pnpm 后第二轮：run `53007443281`

第一轮后追加提交 `76d78ea98cd0139eb1407710c3f0cf165e5b73b1`：准备脚本安装并验证 `pnpm 11.28.5`，验证 `icode.exe --version`，导出两个 PATH 目录。随后重新派发。

- Run URL：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53007443281>；event `workflow_dispatch`；head **`76d78ea98cd0139eb1407710c3f0cf165e5b73b1`**；run 结论 **`failure`**。
- Native job **`164128569512`**：runner **`GitHub Actions 1000000897`**，started 2026-12-31 17:21:18Z，completed 17:40:55Z，结论 **`failure`**；准备步骤再次 `success`，真实 `verify full` `failure`。
- 同 run offline 四 job 全部 `success`：`Offline (ubuntu-latest, Node 24.22.3)` 164128569891；`Offline (ubuntu-latest, Node 26.13.1)` 164128569991；`Offline (windows-latest, Node 26.13.1)` 164128569984；`Offline (windows-latest, Node 24.22.3)` 164128570086。
- 同 HEAD 的 push run `53007431764` `completed/success`：offline 4/4 `success`，native 非手动 `skipped`。之后其它团队成员继续推送的 run（例如 head `5a03e48` 的 `53008976949`）仍 offline 4/4 `success`，说明本 workflow 改动未破坏默认离线矩阵。
- 第二轮准备日志新增确认：`icode --version => 0.43.0 exe=D:\a\_temp\dsh-native-hosted\icode-venv\Scripts\icode.exe`；`pnpm verified: version=11.28.5 shim=D:\a\_temp\dsh-native-hosted\dsh-cli\node_modules\.bin\pnpm.cmd`；`PATH additions for later steps: D:\a\_temp\dsh-native-hosted\icode-venv\Scripts; D:\a\_temp\dsh-native-hosted\dsh-cli\node_modules\.bin`。其余真实版本/哈希/签名/安装结果与第一轮一致（installer exit 0，24.1s；Desktop exe FileVersion 0.4.0-rc.2）。

第二轮 `verify full` 明细（最终权威结果）：

| verify 检查 | 结果 | 服务端日志实测 |
| --- | --- | --- |
| offline 9 项 | 全部 PASS | 含 `node-policy` Node v24.22.3 满足 engines、`static-js` 83 文件、`static-python` 33 文件 Python 3.14.9、两次打包摘要一致、`tests-core` 12、`tests-ci` 9 |
| `npm-test` | **FAIL** | `npm test exited 1: tests 79, pass 70, fail 9, skipped 0`；真实 iCode/DSH 原生 Node 测试实际跑完 |
| `entry-tui` | **PASS** | `real iCode TUI reference exited 0 and reported TUI reference complete`，11304ms |
| `entry-browser` | **FAIL** | `npm run test:browser exited 1`；`Browser suites passed 20/23`；真实 Chrome + 真实 DSH npm CLI Web + 真实 iCode |
| `entry-desktop` | **PASS** | `real Windows Desktop acceptance exited 0`，76864ms；日志显示 `DSH Desktop 0.4.0-rc.2`、首次安装/重启/卸载、DSH+iCode 聊天与工具审批、PTY、文件/剪贴板/导出/回退等 PASS |
| 汇总 | **FAIL** | `passed 11, failed 2, warnings 0, skipped/blocked 0`；`Result: FAIL`；step exit 1 |

第二轮相对第一轮的真实改善：

- 浏览器 `standard`、`installed`、`navigation`、`support` 由 FAIL 变 **PASS**；`installed` 实际完成安装 Web 插件；`standard` 实际 spawn 到已安装 `icode` CLI。浏览器由 16/23 提升到 **20/23**。
- `npm-test` 由 69/79 提升到 **70/79**；第一轮的 `workspace roots...` 失败消失（该文件其余用例通过）。

第二轮全部残余失败：

- `npm-test` 的 9 个失败全部来自 `tests/workflow.test.js`：`native workflow validation reports stages and diagnostics before starting a session`；`global workflow directory selection is independent, pinned, and rejects a different local definition`；`package inspection is scoped to the reviewed source and never imports an extra file`；`preview follows model and profile changes, immediate cancellation leaves the host usable`；`workflow trust, stale preview rejection, questions, replay from disk, model change, cancel, history removal`；`native agent workflow asks for approval, writes a file, exports traces and restores files by run`；`workflow DSH tools are opt-in, approved by iCode and scoped to one run`；`workflow agent review decisions and opt-in DSH tools in a nested native sub-agent`；`interactive workflow retry, builtin workflow graph, execution and outputs`。错误均为 `Error: 工作流已移动或更新，请重新读取源码。`（由 `src/worker.js` 转发原生后端错误）。其余测试文件（包括真实 iCode 后端、原生会话、工具/审批、PTY terminal 等）未列为失败。
- 浏览器仅 `extended`、`review`、`handoff` 三组 FAIL，均先出现 `error workflow/inspect 工作流已移动或更新，请重新读取源码。`，随后对应 workflow UI 定位超时（`extended` at `tests/web-extended.js:219`、`review` at `tests/web-review.js:16`、`handoff` at `tests/web-handoff.js:74`）。其余 `admin/blank/media/activity/surfaces/reports/tools/editor/queue/commands/layout/entries/side/icons/tabs` 等全部 PASS。

## 5. 实际安装/探测日志事实表（两次一致部分以第二轮为准）

| 组件 | 托管 runner 上实际观测 |
| --- | --- |
| Runner 镜像 | job 日志：Microsoft Windows Server 2025 Datacenter，runner image `windows-2025-vs2026` version `20261213.340.1`，runner agent `2.338.2`，region centralus；`runner_name=GitHub Actions 1000000897`（第二轮） |
| Node / npm | `node --version => v24.22.3`，`npm --version => 11.19.1`（由 `actions/setup-node@v4` 精确安装，`--require-supported-node` PASS） |
| Python | `actions/setup-python@v5` 3.14.9 x64；`C:\hostedtoolcache\windows\Python\3.14.9\x64\python.exe`；`Python 3.14.9` |
| iCode | PyPI `iCode-TUI==0.43.0`（PyPI JSON：`requires_python>=3.14`，wheel `icode_tui-0.43.0-py3-none-any.whl` 17,497,646 bytes，SHA-256 `01e835d6a58998eb8d6369f0d0c7c9f0ef1a7b60b58edda2576522ff417eeafd`）安装进 runner 临时 venv；读回 `iCode-TUI 0.43.0` / Python 3.14.9；`icode --version => 0.43.0`；真实 `entry-tui` PASS |
| DSH CLI | npm registry `@deepseek-ai/dsh@0.4.0-rc.2`（dist-tag latest，tarball `https://registry.npmjs.org/@deepseek-ai/dsh/-/dsh-0.4.0-rc.2.tgz`）；脚本读回包名/版本，入口 runner temp `...\dsh-cli\node_modules\@deepseek-ai\dsh\lib\bin.js`；`verify` 识别为真实 `DSH CLI` |
| PTY 栈 | npm `node-pty@1.2.0-beta.15`、`@xterm/headless@6.0.0`、`@xterm/addon-serialize@0.14.0`；从 CLI 入口 `createRequire` 均实际解析且 `loaded=object`；原 npm-test 的 terminal 项未失败；Desktop 验收日志 `PASS Desktop-bundled PTY` |
| pnpm | npm `pnpm@11.28.5`（engines `>=22.13`）；`pnpm --version => 11.28.5`；供 DSH npm CLI 的真实 `plugin`/安装流程使用；`installed` 浏览器组 PASS |
| Playwright | npm `playwright-core@1.66.1`（dist-tag latest）；require 后 `chromium.launch=function`、`_electron.launch=function`；由 `PLAYWRIGHT_MODULE` 指向 runner temp 模块目录 |
| Chrome | 镜像自带 `C:\Program Files\Google\Chrome\Application\chrome.exe`，文件版本 `159.0.8154.59`；经 `CHROME_PATH` 由 Playwright 启动，真实浏览器组 20/23 PASS |
| DSH Desktop 产物 | 官方更新清单 `https://download.deepseek.com/dsh-desk/feeds/win-x64/stable.yml` 声明 `version: 0.4.0-rc.2`，文件 URL `https://download.deepseek.com/dsh-desk/bin/win-x64/stable/deepseek-harness-0.4.0-rc.2-win-x64.exe`，size `313306880`；固定下载 `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe` HEAD 亦返回 200、同长度、文件名 `deepseek-harness-0.4.0-rc.2-win-x64.exe` |
| Desktop 完整性 | 实际下载 313,306,880 bytes（第一轮 5.0s）；脚本重算 SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154` 与清单 Base64 解码一致；`Get-AuthenticodeSignature` → `status=Valid`，signer `CN="Hangzhou DeepSeek Artificial Intelligence Co., Ltd."` |
| Desktop 安装/版本 | 官方安装器静默 `/S` exit 0（第一轮 30.1s，第二轮 24.1s）；`findDesktop()` 返回 `C:\Users\runneradmin\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe`，`FileVersion=0.4.0-rc.2`，bundled CLI `...\resources\runtime\cli\bin\dsh.cmd`；真实 `entry-desktop` 日志 `DSH Desktop 0.4.0-rc.2` 且 PASS |
| GitHub 官方 release | `deepseek-ai/deepseek-harness` 的 `dsh-v0.4.0-rc.2` release 与 tag 存在但 **assets=0**；npm 无 `@deepseek-ai/dsh-desktop` 包。因此 Desktop 使用官方更新清单指向的签名 exe，而非 GitHub Release 附件 |

以上所有版本均为托管 runner 当次日志实测，不是照抄本地环境或仅查 registry。两次准备步骤均 exit 0：第一轮 16:51:56Z→16:54:42Z（166s），第二轮 17:22:17Z→17:24:33Z（136s）；对应真实 `verify full` 步骤分别运行 1089s、974s 后以 exit 1 结束。两轮耗时差异不改变结论，核心区别在测试结果改善与残余范围缩小。

## 6. 残余根因边界（已验证事实与未证实假设）

已由日志确认：

1. 托管 runner 并非缺少真实条件：真实 iCode Python/CLI/TUI、DSH npm CLI、PTY 模块、Playwright/Chrome、官方签名 DSH Desktop 都实际安装成功并被测试使用；没有 `SKIP`。
2. 残余不是测试被跳过、不是凭据/API key 缺失、不是 Playwright 或 Desktop 缺失。真实 Desktop 全部已执行场景 PASS，TUI PASS，多数真实 iCode 后端与浏览器组 PASS。
3. 残余的 9 个 npm 失败与 3 个浏览器组都指向同一个产品/原生环境交互：iCode 0.43.0 的原生 workflow 目录发现没有把运行期在临时工作目录创建的 workflow 来源交给上层；`backend/flows.py:61-65` 的 `get_source()` 在 `catalog.discover().find(req.workflow)` 为空或 digest 不一致时统一抛 `工作流已移动或更新，请重新读取源码。`。浏览器 UI 由 `/workflow/inspect` 的该错误引起后续等待超时，并非独立 3 个 UI 缺陷。
4. PATH/pnpm 修复是有效的 CI 环境修复：标准/安装/导航/支持浏览器组与一个 npm 失败已经消失，不能把此前所有失败统称为“产品失败”。

对照实验（只读、不提交产品改动）：

- 在开发机上新建隔离的 Python 3.14.9 venv，用与托管 runner 相同的公开 PyPI 包 `pip install icode-tui==0.43.0`（显式官方 `https://pypi.org/simple`）安装；从 git 提交 `19bb6d6` 导出干净源码到系统临时目录；设置 `DSH_ICODE_PYTHON` 指向该新建 venv 后执行 `node --test --test-reporter=spec tests/workflow.test.js`：**exit 0，9/9 通过，74.1s**。
- 这证明同一源码提交与同一 PyPI 发布版本在普通开发机可全过该文件；失败不是该提交的确定性逻辑错误，也不是 PyPI 包本身损坏。差异来自 GitHub-hosted 运行环境与本地环境的某些条件。

未完全证实的可能机制（不当作结论）：

- 已读 iCode 0.43.0 安装源码：`chrys/service/workflows/discovery.py` 的 `read_entry_bytes` 对用户 workflow 使用 `secure_open_owner_verified_binary`，其 Windows 实现会比较当前进程 token 的用户 SID 与文件 owner SID；不可读候选会被记入 `Discovery.skipped`，随后上层 `find()` 为空并显示上面的通用错误。GitHub 托管 Windows runner 以管理员/高权限上下文运行，运行期由 Node 测试写入的临时 workflow 文件可能因默认 owner（如 Administrators 组）与该检查期望的当前用户不一致而被跳过。此机制与“浏览器/Node 写文件、iCode Python 读取”的现象吻合，但本轮 Actions 日志只暴露了上层通用错误，未直接打印 `discovery.skipped` 的底层原因；因此需产品/测试负责人进一步复现确认。
- 按要求，本任务没有修改 `backend/`、`src/`、`tests/`，没有放宽或绕过 iCode 的 owner 验证，也没有用模拟后端替代真实 workflow 用例。这是产品代码/测试与真实托管环境之间的兼容问题，超出仅改 CI 配置/脚本可安全修复的范围。

## 7. 对 BASE-03/BASE-04 与 Round3 残余的影响

- `BASE-03`（原先“本地受支持 Node full 13/13 PASS，但远端 native skipped 无日志”）：现在已有两次真实托管 runner 上执行 native 的 URL/run/job/日志，证明真实环境可安装并能运行大量原生场景；但 native full 仍红，**不能标为 pass/closed**。建议至少标记为“托管 native 部分证据已补齐；workflow 残余待修复”。
- `BASE-04`（远端 offline 四 job success 有 URL，但 native skipped）：offline 四 job 在两次手动派发 run 及本任务两个 push run 均保持 success；native 从“skipped 无日志”提升为“真实执行但 failure”。公开仓库安全基线保持，未挂自托管。是否将 offline 部分与 native 残余分别记账由 captain/QA 决定。
- `Node 26.13.1` 的 native full 仍没有在本任务证据中执行（本任务只固定 Node 24.22.3 托管 native；Node26 仅在 offline 矩阵 success）。不将 Node26 native 计为通过。
- 既有 Round3/离线证据没有被覆盖或删除；本任务没有新的 Release 或 tag。

## 8. 交给 captain 的决策与可行替代

1. **接受当前为补充证据并保持 BASE-03/04 未关闭**：引用上述两个 run URL 与 §4 结果，不把部分通过写成全绿。这是不修产品前提下的诚实结论。
2. **由产品/测试负责人关闭 workflow 宿主残余**：以最小复现定位托管环境下 iCode `discover_workflows` 被跳过/来源 digest 的具体原因（若确认是 owner SID，则应在产品/测试层处理合法的运行期生成文件，而不是删断言或 mock）。修复进入 main 后，再手动派发 `native=true, native_runner=hosted`；只有 `verify --suite full` exit 0、摘要 `failed 0 / skipped 0` 且全部真实检查 PASS，才能关闭 native full。
3. **受控自托管 runner（可选、需 captain 明确批准）**：仅作为额外受信路径。必须有独立可信运维、专用标签 `icode-native`、不与公开 PR/不可信代码共用、无个人日常资料、最好一次性或强隔离；只在可写成员手动 `native=true, native_runner=self-hosted` 触发并考虑受保护 Environment 审批。普通开发机有完整本地 full 证据，但本任务没有在共享开发机上挂 runner；即使自托管通过，也需与托管路径分别记录环境条件。
4. **`CI.md` 等旧文档口径**：`docs/compat/CI.md` 仍把 native 描述为仅自托管并称远端未触发；`docs/compat/VERIFICATION-*` 与 `matrix/roadmap/contract` 不在本任务范围。建议另开小任务用实际 run 链接更新文档状态，或让 QA 在下一轮直接引用本文作为 CI 证据，不修改旧证据文件掩盖历史。

复跑方式（由有写权限的维护者手动执行；不要求或记录任何 token）：

```powershell
gh workflow run ci.yml --ref main -f native=true -f native_runner=hosted
# 或 GitHub UI Actions → CI → Run workflow: native 勾选, native_runner=hosted
```

查看结果：

```powershell
gh run list --workflow ci.yml --limit 5
gh run view <run-id> --log
```

若后续需要本任务的证据对象：第一轮 run `53002992041` / native job `164113605809`；第二轮 run `53007443281` / native job `164128569512`；对应 push run `53002971022` 与 `53007431764`。原始日志未提交进仓库，仅保留在 GitHub Actions 服务端，凭 run/job ID 可复核。
