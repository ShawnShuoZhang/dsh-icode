# CI 与离线验证底座（CI）

本文说明 2026-12-31 在 `dsh-icode` fork 上新增的验证入口、GitHub Actions 离线矩阵、真实原生入口的受控运行方式，以及本机基线实测结果。除本文列出的新文件外，本任务没有修改业务源码、既有测试、`package.json` 或 `package-lock.json`、`cordis.patch.yml`。

版本口径以用户要求的当前最新版为准：Captain 在运行中的宿主通过 `cordis_inspect` 的 `Runtime.getVersion` 实测 **DSH 0.4.0-rc.2**；本机实际安装的原生 **iCode-TUI 为 0.43.0**。本文测试分层与失败记录均针对这两个最新运行版本，不把旧版 DSH 0.3.0-rc.1 或旧参考验收的 iCode 0.42.0 当作最终基线。仓库 `scripts/dsh.js` 自带的 CLI 目标常量/错误文案仍写 `0.4.0-rc.1`（不在本任务修改范围），这是当前 CLI 定位缺口的一部分，不能据此把实际运行 DSH 误写为 0.4.0-rc.1。

## 1. 文件与入口

| 文件 | 作用 |
| --- | --- |
| `scripts/ci/verify.mjs` | 唯一验证入口；实现 `--suite offline`、`--suite full`、分项状态、退出码和失败注入。 |
| `tests/ci/verify.test.js` | 辅助测试（9 项）：参数/退出码、Node 引擎边界、manifest 漂移、静态发现、语法失败、tar/SHA-256 篡改、摘要解析。不会被现有 `npm test` 的 `tests/*.test.js` glob 收集，也不递归调用离线套件。 |
| `.github/workflows/ci.yml` | 托管 runner 的离线矩阵，以及仅手动触发的自托管 Windows 原生验收 job。 |
| `docs/compat/CI.md` | 本文。 |

后续实现任务统一调用：

```bash
node scripts/ci/verify.mjs --suite offline
```

本地完整基线：

```bash
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node scripts/ci/verify.mjs --suite full
```

CI 的离线步骤等价于先执行 `npm ci --ignore-scripts --no-audit --no-fund`，再执行：

```bash
node scripts/ci/verify.mjs --suite offline --require-supported-node
```

`--suite offline` 不自行安装依赖；它假定锁定的 `node_modules` 已由 `npm ci` 或 `npm install` 安装。未安装时 `tests-core` 会因缺少 `ws` 等依赖失败，这是明确的非零失败，不会跳过。

## 2. verify 固定接口与退出语义

```
node scripts/ci/verify.mjs --suite offline|full [选项]
```

| 参数 | 说明 |
| --- | --- |
| `--suite offline` / `--suite=offline` | 必填。离线核心验证；不启动 DSH、iCode、Desktop、浏览器，不需要秘密或外部服务。 |
| `--suite full` / `--suite=full` | 先执行全部离线检查，再执行现有完整 `npm test` 及原生入口可用性检查；耗时长。 |
| `--require-supported-node` | 可选。仅影响 `node-policy`：Node 不满足 `engines.node` 时由警告改为失败。CI 使用它固定受支持运行时；本地验收离线可用不带此参数以观察警告下的真实结果。 |
| `--inject-failure=<checkId>` | 仅诊断。强制所选 suite 中计划执行的某个 check 为 `FAIL`，用于验证非零传播；它只能制造失败，没有任何强制通过开关。未知或不在该 suite 的 id 以用法错误退出。 |
| `-h`, `--help` | 打印用法并以 0 退出，不运行检查。 |

退出码：`0` 表示所有选中检查均 `PASS`（允许 `WARN`，如本地 Node 低于 engines 时的显式警告）；`1` 表示存在 `FAIL`，或 full 中存在 `SKIP` 环境阻塞（整体不完整）；`2` 表示参数/用法错误。`SKIP` 从不计为通过，full 中任何 `SKIP` 都使整体退出码非零。检查项 id 与后续新增参数应保持旧调用兼容；当前没有额外 suite。

输出先逐项 `[PASS|FAIL|WARN|SKIP] id (ms): detail`，再在 `Summary (<suite>)` 重列每项及计数 `passed / failed / warnings / skipped-blocked`，最后 `Result: PASS|FAIL`。full 的 `npm test` 与已具备前置条件的原生入口输出实时透传。

## 3. 离线套件边界（`--suite offline`）

离线套件是刻意最小化后**可稳定通过**的集合，不等于产品全能力通过。它不调用 `findCli()`、`pythonPath()`、`findDesktop()` 或 Playwright 来运行产品，也不读取用户 profile。

| 检查 id | 内容 | 当前结果 |
| --- | --- | --- |
| `node-policy` | 用内置 semver 范围求值核对 `package.json engines.node`；默认不支持版本为 `WARN`，`--require-supported-node` 下为 `FAIL`。 | 本机 Node 24.12.0：`WARN`；严格模式 `FAIL`。 |
| `static-manifest` | `package.json` 名称/版本、`package-lock.json` 名称/版本/根依赖/ws 条目一致；`engines.node` 可解析；`exports` 目标存在（含 locale glob）；bundle patch 文件与 dsh-icode 声明；locale JSON 可解析且非空。 | `PASS`。 |
| `static-js` | 发现 src、scripts（含 scripts/ci）、tests 与 fixtures 下全部 `.js/.mjs/.cjs`，排除 `node_modules`、`dist` 等；逐文件经 stdin 以 `node --check --input-type=module`（`.cjs` 用 commonjs）解析。 | `PASS`，本次 69 个 JS 文件。 |
| `static-python` | 需要系统标准 Python 3（`PYTHON`、`python` 或 `python3`）；仅 `ast.parse` backend、scripts、tests/fixtures 的 `.py`，不导入 iCode 或运行后端。 | `PASS`，31 个 Python 文件，解释器 Python 3.12.2。 |
| `tests-core` | 现有 71 项中不依赖 iCode/DSH 的两个文件：`tests/client.test.js`（2 项 VM/宿主注入与安全响应）和 `tests/tools.test.js`（4 项工具与文件作用域）。只加 `--test-reporter=spec` 运行原文件，未改断言。 | `PASS`，6/6。 |
| `tests-ci` | 运行 `tests/ci/*.test.js` 辅助测试，校验验证器本身能识别非法参数、运行时边界、manifest 漂移、语法失败、归档篡改，以及故障返回非零的用法路径。 | `PASS`，9/9。 |
| `package-build` | 运行原 `npm run --silent package`（`python -I -X utf8 scripts/package.py`），由 package.py `npm pack` 后校验 ZIP 内容并写 tgz/zip/sha256。 | `PASS`，package.py 报告已验证 ZIP 条目。 |
| `package-artifacts` | 独立读 `dist/dsh-icode-<version>.sha256`，核对两个 64 位小写十六进制摘要与实际 zip/tgz 字节；检查 ZIP 本地文件头；自行解 gzip/ustar，校验每个 tar 头 checksum、仅普通文件、`package/` 前缀、无路径穿越或重复、禁止 `.local/__pycache__/dist/*.pyc/*.log`、bundled `node_modules` 仅 ws，并核对核心产物清单（含新 CI 文件）。 | `PASS`。 |
| `package-reproducible` | 第二次执行 `npm run --silent package`，要求 `.sha256` 清单与第一次逐字节相同，并对第二次产物重验摘要与 tgz。 | `PASS`。 |

离线套件不运行 `npm test` 全量、不启动真实 iCode Python、不启动 DSH CLI/Web/Desktop、不运行 TUI 或浏览器，因此**离线通过不代表任何原生集成、Desktop 或浏览器场景已通过**。它也不下载网络内容；`npm ci` 的依赖下载属于调用前准备，打包只读本地 npm 缓存/工作区并写被忽略的 `dist/`，测试只使用系统临时目录。`--suite offline` 在当前机器每次输出相同分项；两次打包得到的摘要清单一致。

## 4. 完整套件边界（`--suite full`）

full 先执行上述 9 个离线检查，然后打印原生环境诊断并执行：

| 检查 id | 行为 | 环境缺失时 |
| --- | --- | --- |
| `npm-test` | 原样执行 `npm test`（`node --test --test-concurrency=3 tests/test... tests/*.test.js`），不裁剪用例、不改断言，实时输出；解析 `tests/pass/fail/skipped`。退出码非零、fail>0 或通过数不等于总数均为 `FAIL`。 | 真实 iCode/DSH 缺失会表现为用例自身失败或超时，仍记 `FAIL`。 |
| `entry-tui` | 若 `pythonPath()` 找到已安装 iCode Python，运行原 `tests/tui.js`，要求退出 0 且输出 `TUI reference complete`。 | 标记 `SKIP`（未运行），整体非零。 |
| `entry-browser` | 检查 Playwright、`findCli()` 可用 DSH CLI、已安装 iCode Python；全部具备才执行原 `npm run test:browser`（23 组串行），退出 0 才 `PASS`。 | 任一缺失即 `SKIP` 并列出缺失项，整体非零。 |
| `entry-desktop` | 检查 Windows、Playwright（Electron）、`findDesktop()` 找到已安装 DSH Desktop、已安装 iCode Python；全部具备才执行原 `npm run test:desktop`。 | 任一缺失即 `SKIP` 并列出缺失项，整体非零。 |

full 只报告，不把环境缺失或 `npm test` 失败伪装成成功。当前机器实际执行 `node scripts/ci/verify.mjs --suite full`：退出 **1**；离线 9 项中 `node-policy WARN`、其余 8 项 `PASS`；`npm-test FAIL`（`tests 71, pass 58, fail 13, skipped 0`，本次 Node 报告 `duration_ms 342665.5642`，约 5 分 43 秒）；`entry-tui PASS`（真实 TUI，36.1 秒）；`entry-browser SKIP`（缺 Playwright 与可解析 DSH CLI）；`entry-desktop SKIP`（缺 Playwright）。完整 Summary 为 `passed 9, failed 1, warnings 1, skipped/blocked 2`、`Result: FAIL`。本次 full 的 13 个失败名与首轮基线完全相同。当前 full 是**红/RED**（见第 7、8 节），这是如实结果；CI 默认离线矩阵不调用 full。需要真实原生环境的受控运行见第 8 节。

## 5. Node 版本政策与实测证据

`package.json engines.node` 为 `^24.22.3 || >=26.13.1`。因此 Node 24 线最低 24.22.3，Node 26 线最低 26.13.1；低于任一线最低补丁的 Node 24.12.0 不在声明支持范围。`verify` 内置的小型范围求值只支持 engines 使用的比较符（`||`、`^`、`~`、`>=`、`>`、`<=`、`<`、`=`），不联网、不依赖 semver 包；不支持表达式会显式失败。

CI 矩阵固定 `ubuntu-latest`、`windows-latest` 与 Node `24.22.3`、`26.13.1`（四个组合），并传 `--require-supported-node`，用 `actions/setup-node@v4` 的 `check-latest: false` 与 `actions/setup-python@v5`（3.12）提供可复现运行时。**这些远端 job 尚未在 GitHub 上实际执行，不能声称远端 CI 已通过。**

本地实际运行（Windows x64，同一次 2026-12-31 验证）：

| Node | 来源 | 命令 | 实际结果 |
| --- | --- | --- | --- |
| v24.12.0（本机默认，低于 engines） | 本机已安装 | `node scripts/ci/verify.mjs --suite offline` | 退出 0；`passed 8, failed 0, warnings 1`，`node-policy` 显式 `WARN`，顶部有 Runtime warning。 |
| v24.12.0 | 本机 | `node scripts/ci/verify.mjs --suite offline --require-supported-node` | 退出 1；仅 `node-policy` 因 engines 失败，其他 8 项仍执行并通过。 |
| v24.22.3 | 从 nodejs.org 官方 win-x64 ZIP 解到临时目录，仅用于验证且未入库 | 在该 Node/npm PATH 下 `node scripts/ci/verify.mjs --suite offline --require-supported-node` | 退出 0；`passed 9, failed 0, warnings 0`。 |
| v26.13.1 | 同上，官方 win-x64 ZIP 临时目录 | 同上 | 退出 0；`passed 9, failed 0, warnings 0`。 |

区分结论：

- **运行时限制**：24.12.0 低于声明下限，`npm ci` 也给出 `EBADENGINE` 警告（退出仍为 0，只安装 ws）。本机离线通过是“验证器在该运行时实际可执行”，不是产品支持 24.12.0；发布与 CI 仍以 engines 为准。两个受支持最低版本在临时官方二进制上严格离线全绿。
- **既有测试在低版本上的实际表现**：24.12.0 上真实 `npm test` 运行了 71 项，58 通过、13 失败，说明大部分 native 测试在该运行时能启动并完成。13 项失败的堆栈分别是 DSH CLI 未解析、Python 模块/签名不兼容、真实行为断言/超时，并非 Node 语法或模块加载错误。因此不能把 13 项失败归咎于 Node 版本，也不能因 58 项通过而宣称 24.12.0 受支持。
- **测试自身/环境假设**：见第 7 节按组区分缺失的 DSH CLI、与当前 iCode 版本不符的 API 假设、以及行为断言/超时。它们需要后续实现或环境对齐关闭，不在离线套件中删除或改断言。

另：Node 24.12.0 上 `node --check path.js` 对未闭合表达式实测会静默退出 0，而 stdin 模块检查正确报错；因此 `static-js` 使用 `--check --input-type=module` 经 stdin 解析，不依赖该有缺陷的文件参数路径。这也是不把“命令退出 0”当作语法正确证据的一个实例。

## 6. 现有 71 项与入口的依赖分层（实测）

本机实测环境（2026-12-31，Asia/Shanghai）：

- Windows x64；本机默认 Node v24.12.0、npm 11.6.2（低于 engines）；系统标准 Python 3.12.2。
- `pythonPath()` 自动找到已安装 `uv` 工具 `icode-tui` 的 Python；`uv tool list` 显示 **icode-tui v0.43.0**（`iCode-TUI` 发行元数据 0.43.0），即当前最新版真实 iCode。仓库既有 `README.md`/`docs/ACCEPTANCE.md` 记录的参考验收 iCode 0.42.0 是上游旧基线，不是本次最终基准。
- Captain 通过运行中宿主 `cordis_inspect` 的 `Runtime.getVersion` 实测 **DSH 0.4.0-rc.2** 为当前最新运行版本。`findCli()` 在本机仍**未解析到**其内置目标 `@deepseek-ai/dsh@0.4.0-rc.1/lib/bin.js`（未设置 `DSH_CLI`，npm 前缀/全局/npx 缓存中未找到）；错误里的 `0.4.0-rc.1` 是 `scripts/dsh.js` 的期望/文案，不是实际运行版本。`findDesktop()` 能找到本机已安装的 `DeepSeek Harness.exe` 及其随附 `resources/runtime/cli/bin/dsh.cmd`，但这不是 `findCli()` 期望的 JS 入口。
- `PLAYWRIGHT_MODULE` 未设置，`playwright` 从仓库 `require.resolve` 为 `MODULE_NOT_FOUND`；仓库依赖只有 `ws`，没有 Playwright、Chromium、node-pty、`@xterm/headless` 等可选验收依赖。
- 先执行 `npm ci --ignore-scripts --no-audit --no-fund`：退出 0，added 1 package（ws），有 `EBADENGINE` 警告；`node_modules/ws/package.json` 存在且被 git 忽略。

既有 14 个 `tests/*.test.js` 的真实 `npm test` 基线（修改任何文件前执行；输出保留在验证日志中）：

| 文件 | 用例数 | 真实依赖分层 | 实测 通过/失败 |
| --- | ---: | --- | ---: |
| `tests/client.test.js` | 2 | 纯 Node VM/模块导入；导入 `src/index.js` 需已装 ws；不启动 iCode/DSH | 2 / 0 |
| `tests/tools.test.js` | 4 | 纯 Node 内存 mock；不启动 iCode/DSH | 4 / 0 |
| `tests/launcher.test.js` | 2 | 需 `findCli()` 解析到兼容 DSH CLI；也创建本地模型 fixture，但当前在 `findCli()` 即失败 | 0 / 2 |
| `tests/terminal.test.js` | 1 | 需 `findCli()` 的 DSH CLI 及相对它可解析的 `node-pty`、`@xterm/headless`、`@xterm/addon-serialize`，另需真实 iCode Python 与 PTY 会话；当前在 `findCli()` 即失败 | 0 / 1 |
| `tests/activity.test.js` | 10 | 真实 iCode Python 后端 + 本机回环模型 + DSH 工具/审批桥 | 8 / 2 |
| `tests/backend.test.js` | 1 | 真实 iCode Python 原生会话、磁盘回放 + 回环模型 | 1 / 0 |
| `tests/configuration.test.js` | 8 | 真实 iCode 配置/Agent/MCP/插件/管理接口 + 本机 stdio MCP 等 | 8 / 0 |
| `tests/native.test.js` | 7 | 真实 iCode 会话、回放、文件恢复/回滚、工作区/工具/视觉 | 4 / 3 |
| `tests/ownership.test.js` | 5 | 真实 iCode 交接/两宿主、DSH 工具委派、Windows 沙盒回退 | 3 / 2 |
| `tests/refinements.test.js` | 9 | 真实 iCode Python 及 `tests/fixtures/desktop.py`/`migration.py`/`sleep.py` 原生模块检查；其余原生行为 | 9 / 0 |
| `tests/review.test.js` | 4 | 真实 iCode 自动/人工审批与 judge 回环模型 | 3 / 1 |
| `tests/search.test.js` | 4 | 真实 iCode 搜索/压缩/队列/分页 | 4 / 0 |
| `tests/support.test.js` | 5 | 真实 iCode 主题/设置/通知/日志/历史/转移 | 5 / 0 |
| `tests/workflow.test.js` | 9 | 真实 iCode 工作流、审批、嵌套子 Agent、DSH 工具、回环模型 | 7 / 2 |
| **合计** | **71** | 6 项纯 Node；其余需要真实 iCode Python，其中 launcher/terminal 还需兼容 DSH CLI/PTY 模块 | **58 / 13** |

首轮基线真实 `npm test` 退出码 1，`tests 71, pass 58, fail 13, skipped 0, todo 0`，Node 报告 `duration_ms 725144.9814`（约 12 分 5 秒）。随后用新 `--suite full` 复核，在同一 Node 24.12.0、同一最新版真实 iCode 0.43.0 上仍是完全相同的 13 个失败名，`npm test` 报告 `duration_ms 342665.5642`（约 5 分 43 秒）。按文件合计通过 58、失败 13。

因此，**不安装本机 iCode/DSH 时现有测试里真实可离线通过的只有 `client.test.js`（2 项）与 `tools.test.js`（4 项）共 6 项**；其余 65 项不能冒充为离线。TUI 是独立原生入口，不属于这 71 项。

这些 native 测试并不需要真实外部模型凭据：`tests/fixture.js` + `tests/fixture-model.js` 启动仅监听 `127.0.0.1` 的回环 OpenAI 兼容模型，使用临时 iCode 配置中的本地占位 key，并使用临时 `APPDATA`/`HOME`/`DSH_HOME`/`CHRYS_SESSION_ROOT_DIR` 等；测试需要的是真实安装的 iCode Python（当前 v0.43.0）及可选的真实 DSH/Desktop/Playwright。没有发现测试要求真实 API token、密码或远程 MCP 服务。

## 7. 当前已知环境失败（未掩盖、未修复）

以下 13 项来自基线 `npm test` 的真实输出；本任务不改业务源码或既有测试断言，因此保留为已知 native 失败。`node scripts/ci/verify.mjs --suite full` 会原样重跑并实时输出这些失败，不用离线结果替代它们。

### A. 缺少可解析的 DSH CLI/PTY 环境（3 项，`FAIL`）

| 文件:行 | 用例 | 实测错误 |
| --- | --- | --- |
| `tests/launcher.test.js:11` | launcher resolves DSH Web and creates only a temporary overlay in a fresh profile | `未找到 DSH。请设置 DSH_CLI 为 dsh/lib/bin.js 的路径，或安装 @deepseek-ai/dsh@0.4.0-rc.1` |
| `tests/launcher.test.js:28` | Desktop uses only the bundled CLI, respects DSH_HOME and leaves the Web profile alone | 同上，在 `findCli()` 失败 |
| `tests/terminal.test.js:7` | real iCode workspace PTY input, output, retention and cleanup | 同上，在用例开头 `findCli()` 失败；即使解析到 CLI，还需其 `node-pty`/xterm 模块可解析 |

这是当前机器未解析到兼容 npm DSH CLI 的环境缺口，不是离线验证器跳过。错误文本里的 `0.4.0-rc.1` 只是仓库当前期望常量；实际运行中的 DSH 已是最新 0.4.0-rc.2（Captain 实测），两者不一致本身需要后续实现对齐。修复/环境补齐时可安装并让 `findCli()` 或 `DSH_CLI` 指向实际兼容版本的 `lib/bin.js`，并确保终端模块可解析，然后重跑；本机 Desktop 自带的 `dsh.cmd` 只是 Electron wrapper，本任务未声称把它设为 `DSH_CLI` 就能通过，也未修改 `scripts/dsh.js`。

### B. 真实 iCode Python API/模块与当前安装版本不兼容（6 项，`FAIL`）

| 文件:行 | 用例 | 实测错误 |
| --- | --- | --- |
| `tests/native.test.js:43` | rollback can save the original file through native recovery without changing the workspace | `cannot import name '_entries_for_target' from 'chrys.app.tui.screens.diff.rollback_modal'` |
| `tests/native.test.js:70` | native fork, confirmed rollback with a real tool edit, branch independence, retry guard, clear | `cannot import name 'load_diff_entries_by_period' from 'chrys.app.tui.screens.diff'` |
| `tests/native.test.js:147` | workspace roots, switching live agents, approval modes, reload and moving a chat retain its context | `SetApprovalMode.__init__() got an unexpected keyword argument 'persist'` |
| `tests/ownership.test.js:61` | two independent hosts release and resume the same native session without losing turns | `SetApprovalMode.__init__() got an unexpected keyword argument 'persist'` |
| `tests/review.test.js:63` | show while judging allows a human to decline before an automatic verdict | `SetApprovalMode.__init__() got an unexpected keyword argument 'persist'` |
| `tests/workflow.test.js:168` | native agent workflow asks for approval, writes a file, exports traces and restores files by run | `cannot import name 'load_diff_entries_by_period' from 'chrys.app.tui.screens.diff'` |

这些都是真实 iCode-TUI 0.43.0 抛出的 Python ImportError/TypeError，属于产品源码/测试假设与已安装原生版本的兼容性缺口，不是 Node 运行时错误，也非缺失凭据。请以后续任务修复后的回归为准。

### C. 真实 iCode 行为断言失败/超时（4 项，`FAIL`）

| 文件:行 | 用例 | 实测错误 |
| --- | --- | --- |
| `tests/activity.test.js:119` | live to-do list, native subagent and user interrupt of sleep | `state.events.some(e => ... InvocationStarted ... origin==='sub_agent' && tool==='explore_agent')` 为假值 |
| `tests/activity.test.js:142` | rate limit skip and child invocation failure decisions execute through iCode | `Timed out waiting for child pause`（用例实际约 41.6s） |
| `tests/ownership.test.js:104` | DSH tool selection is per chat and nested sharing expires on release | `Timed out waiting for sub-agent approval` |
| `tests/workflow.test.js:209` | workflow agent review decisions and opt-in DSH tools in a nested native sub-agent | 断言实际 `undefined`，期望 `'dsh_test_echo'` |

这些是真实后端事件/子 Agent 行为与测试期望不一致，或等待条件超时；在当前 iCode 0.43.0 基线实测失败，需要后续兼容性任务定位并修复。离线套件不包含这些用例，故离线通过不能覆盖它们。

## 8. 其他原生入口与受控运行方式

入口均不属于 `npm test` 的 71 项，依赖真实程序，不能用离线矩阵替代：

| 入口 | 实测（2026-12-31，本机） | 真实依赖与边界 |
| --- | --- | --- |
| `npm run test:tui` → `node tests/tui.js` | **实际退出 0**。输出包括 `TUI: 28 species, native idle, blink and petting frames`、`TUI: real chat, approval selector, composer, model, agent, tools, undo and function keys`、`TUI: workspace, conversation outline, tabs...`、`TUI reference complete: workflow, slash list, six settings tabs, queue, interrupt and continue`。 | 真实已安装 iCode Python 的 Textual 无窗口 TUI 与本机回环模型；本机 v0.43.0 可完成该参考入口。full 的 `entry-tui` 在找到 iCode Python 时实跑并报告通过。 |
| `npm run test:browser -- standard` → `node tests/run-web.js standard`，再 spawn `tests/web.js` | **实际退出 1**，`Error: Cannot find module 'playwright'`（从 `tests/web.js`），`Browser suites passed 0/1`。尚未进入任何浏览器步骤。 | 需要 Playwright 模块（`PLAYWRIGHT_MODULE` 可指定）、Chromium/Chrome（或 `CHROME_PATH`）、`findCli()` 可用且兼容的 DSH、真实 iCode、Git（README 说明）。`npm run test:browser` 全量串行 23 组；`npm run test:web` 是直接 `tests/web.js` 的 standard 入口，同样先 require Playwright（本任务未单独运行 `test:web` 命令）。 |
| `npm run test:desktop` → `node tests/desktop.js` | **实际退出 1**，`Error: Cannot find module 'playwright'` 从 `tests/desktop.js`，在任何 Electron 启动前失败。`findDesktop()` 已找到已安装 Desktop，但桌面验收本身未执行，不能声称通过。 | 仅 Windows；需要 Playwright 的 Electron 支持、真实已安装 DSH Desktop（签名应用，本机 `findDesktop()` 找到其 exe 与随附 wrapper）、真实 iCode Python、回环模型。测试会使用独立 `--user-data-dir`、临时 `DSH_HOME`/native iCode 目录，并检查注册表协议未被意外改变；不会用离线 mock 冒充。 |

**受控原生 job**：`.github/workflows/ci.yml` 的 `native-windows` 只在 GitHub 手动 `workflow_dispatch` 且输入 `native: true` 时运行，使用专用可信自托管 runner 标签 `[self-hosted, windows, icode-native]`，执行 `npm ci --ignore-scripts --no-audit --no-fund` 与 `node scripts/ci/verify.mjs --suite full --require-supported-node`。该 runner 需预先具备：已安装可用的 iCode Python（uv 的 `icode-tui` 或 `DSH_ICODE_PYTHON`），与源码/测试兼容的真实 iCode 版本；可解析的真实 npm DSH CLI（`findCli()` 或 `DSH_CLI`）；已安装的真实 DSH Desktop；支持 Electron 的 Playwright（`PLAYWRIGHT_MODULE`）与浏览器验收所需 Chromium、Git；Windows 终端所需 node-pty/xterm 随 CLI 可用。自托管 runner 不在本仓库配置，未提供时手动触发该 job 会等待/无法执行，绝不是通过；push/PR/默认 dispatch 会跳过它，跳过也不代表原生验收通过。不要把不可信 PR 代码路由到私有 runner；仅由可写成员手动触发，必要时用受保护 Environment 进一步审批。full 在当前基线本就会因第 7 节真实失败而非零，待后续实现关闭差距后才可能全绿。

## 9. GitHub Actions 工作流

`.github/workflows/ci.yml`：

- 触发：push 到 `main`、`pull_request`、手动 `workflow_dispatch`（可选布尔 `native`，默认 false）。权限仅 `contents: read`，checkout `persist-credentials: false`。无秘密引用、无令牌、无私人机器路径、无用户 profile、无缓存注入。
- `offline` job：`fail-fast: false`，矩阵 `{ubuntu-latest, windows-latest} × {24.22.3, 26.13.1}`；依次 checkout、setup-node（精确版本、不自动追 latest）、setup-python 3.12、`npm ci --ignore-scripts --no-audit --no-fund`、`node scripts/ci/verify.mjs --suite offline --require-supported-node`。verify 离线内部执行两次 `npm run --silent package` 并核对摘要与归档，因此每个矩阵 job 都包含可重复打包/产物校验。超时 20 分钟。
- `native-windows` job：条件 `github.event_name == 'workflow_dispatch' && inputs.native == true`，标签 `self-hosted/windows/icode-native`，Node 24.22.3，同样 `npm ci ...`，再 `node scripts/ci/verify.mjs --suite full --require-supported-node`。这是明确的受控原生 job，不做 GitHub 托管 runner 上的假原生通过。

**已做的 YAML 校验**：用临时安装的 `yaml@2.8.1`（仓库外）以 `parseDocument(..., {strict: true, uniqueKeys: true})` 解析并 `toJS()`，无 errors；结构断言包括：顶层含 `name/on/permissions/concurrency/jobs`，`on` 为 push/pull_request/workflow_dispatch，离线矩阵含两个 OS 与两个受支持精确版本，步骤命令精确包含 `npm ci --ignore-scripts --no-audit --no-fund` 与 `node scripts/ci/verify.mjs --suite offline --require-supported-node`，native job 条件与标签如设计，全文无 `secrets.`/`GITHUB_TOKEN` 引用。**仅本地解析与静态结构校验；未向 GitHub 推送该 workflow，未实际触发远端 Actions，因此不声称任何远端 CI 结果。**

## 10. 复现的打包与产物观测

在最终文件集（含 `scripts/ci/verify.mjs`、`tests/ci/verify.test.js`、本文）上，离线 verify 的 `package-build` → `package-artifacts` → `package-reproducible` 在同一工作区快照连续构建两次，`dist/dsh-icode-0.3.0.sha256` 两次逐字节相同，sha256 清单与 zip/tgz 实际摘要匹配，tar 成员全部安全且核心文件存在。最终实测两次均报告 package.py `Verified 199 ZIP entries`、tgz `198` 个安全且包含核心文件的成员；摘要值以每次 `dist/dsh-icode-0.3.0.sha256` 和 verify 输出为准，不在会随打包变化的本文里写死。加入文档或实现会自然增加打包条目数，因此不要固定条目数；harness 不硬编码总数。

基线改动前（仅上游 + 既有文档）`npm run package` 报告 195 个 ZIP 条目、194 个 tgz 成员；加入本任务脚本、自测、审计文档和本文后条目数按实际文件增加，harness 只核对必需成员、安全规则与摘要绑定，不硬编码总数。

## 11. 失败排查

| 现象 | 排查/处理 |
| --- | --- |
| 退出 2，`verify: unknown suite/argument/...` | 检查拼写；只接受 `offline`、`full`，`--suite` 必须恰好一次；`--inject-failure` 只能指当前 suite 会执行的 id。 |
| `node-policy FAIL` | Node 不在 `^24.22.3 || >=26.13.1`。CI/native 必须用受支持版本（如官方 24.22.3、26.13.1）；不要移除 `--require-supported-node` 或改 engines 来制造绿。本地不带严格参数仅显示 `WARN`，仍是未受支持运行时。 |
| `node-policy WARN` | 预期于本机 24.12.0。离线其余项仍真实执行；发布/远端门禁以受支持 Node 为准。 |
| `tests-core` 报找不到 `ws`/模块 | 先 `npm ci --ignore-scripts --no-audit --no-fund`；确认 `node_modules/ws/package.json`；不要改锁文件。 |
| `static-js` 失败 | 读取失败行给出的文件与语法诊断；用受支持 Node 复核。24.12 文件参数 `--check` 有假绿缺陷，harness 已用 stdin。 |
| `static-python` 或 `package-build` 报无 Python | 安装标准 Python 3 或设 `PYTHON`/CI setup-python；`package-build` 还需 npm 在 PATH、Python 能执行 `scripts/package.py`。 |
| `static-manifest` 失败 | 通常 `package.json` 与 `package-lock.json` 版本/依赖漂移或 exports/patch/locale 缺文件；按错误修源，不绕校验。 |
| `package-artifacts` / `package-reproducible` 失败 | 不要使用旧 `dist/` 结果；确认两次 `npm run --silent package` 都退出 0 且输出 `Verified N ZIP entries`，检查摘要清单两行与实际字节、tar 成员安全规则。并行修改工作区会导致两次快照不同，应在稳定快照重跑。 |
| `tests-ci` 失败 | 读具体分项；自测含临时 tar/SHA 篡改与非法 CLI 调用，不依赖网络/iCode。若改动验证器参数或输出格式，同步更新自测和本文。 |
| 输出 `injected failure via --inject-failure=...` 且退出 1 | 预期诊断结果，证明故障非零传播；查看 `underlying` 可知被注入项本身当时是否通过。正常验证不要带该参数。 |
| full 退出 1，`npm-test FAIL` | 读实时 `npm test` 输出与 Summary；当前 13 项已知失败见第 7 节。本任务不改断言、不把 fail 记 skip；由后续产品/兼容修复关闭。 |
| full 退出 1，`entry-browser`/`entry-desktop SKIP` | 报告环境缺失：先补 Playwright（可设 `PLAYWRIGHT_MODULE`）、受支持且可解析的 DSH CLI、Desktop、iCode、Chromium；或只在专用 runner 走 `native-windows`。`SKIP` 是未运行，不计通过；full 整体非零是诚实结果。 |
| 远端 Actions 失败/未运行 | 远端尚未验证；先在本地按矩阵版本用 `--require-supported-node` 复跑离线，再检查 Actions setup-node/setup-python 日志。不要用本机 24.12 的结果推断某个远端矩阵已绿。 |
| native 失败指向 iCode 导入/参数错误 | 先记录当前 iCode 版本（本机 0.43.0）与错误堆栈；这是真实 API 漂移，不应通过 mock 后端或跳过测试宣称通过。 |

## 12. 本任务未做/不声称

- 未改 `src/`、`backend/`、`scripts/dsh.js`、`scripts/desktop.js`、`scripts/package.py`、`tests/*.test.js`、`package.json`、`cordis.patch.yml`；未修第 7 节任何既有失败。
- 未安装 Playwright/Chromium，也未把可选验收依赖加入项目依赖或锁文件；Desktop 未实际启动验证，浏览器未进入执行；仅如实记录缺失模块的非零基线。
- 未推送/触发 GitHub Actions；远端矩阵与自托管 native job 只是已解析校验的配置。未声称远端 CI、Desktop、浏览器通过。离线套件在当前机器与官方 Node 24.22.3、26.13.1 本地实际通过，故障注入与严格引擎失败返回非零。
