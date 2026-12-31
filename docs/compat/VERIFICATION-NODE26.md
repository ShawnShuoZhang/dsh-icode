# Node 26.13.1 原生全量门禁验证（t23）

日期：2027-01-01 00:41–01:40（Asia/Shanghai）。目标：补齐 t21 Round3 残余 `BASE-05` / `DSH-INT-06` 的 **Node 26.13.1 原生 full** 证据，使用官方 win-x64 Node/npm 临时二进制与真实 iCode 0.43.0、真实 bundled DSH 0.4.0-rc.2、真实 Playwright/Chrome/Windows Desktop。只新增本文档；未修改产品源码、测试断言、验证器、依赖、合同/矩阵/路线或其他报告。

## 0. 结论

在最终稳定产品提交 **`d3d19ae4df9b6b40f863079fd88525a34fbb5776`** 的干净独立快照上，官方 **Node v26.13.1 / npm 11.20.0** 实际执行 `npm ci --ignore-scripts --no-audit --no-fund` 与 `node scripts/ci/verify.mjs --suite full --require-supported-node`：

- `npm ci` 退出 **0**，added 1 package（ws），**无 EBADENGINE/SKIP**（仅用户 npmrc 的未知配置键通用警告）。
- 严格 native full 退出 **0**，`Result: PASS`；**passed 13, failed 0, warnings 0, skipped/blocked 0**；所有真实原生入口均执行并通过，无跳过替代。
- 完整真实 node 测试 **79/79 pass**（含真实 PTY），真实 TUI PASS，真实 Chrome+bundled DSH Web **23/23** PASS，真实 `DSH Desktop 0.4.0-rc.2` 全场景 PASS。

**`BASE-05` 与 `DSH-INT-06` 的 Node 26 native full 证据缺口已补齐，可据此从 blocked 转 pass**（结合 t21 在官方 Node 24.22.3 上的独立 full exit0 13/13、两个受支持版本严格 offline 全绿、Node 24.12.0 产品入口明确拒绝且 engines 未降低；本轮 Node26 `npm ci` 也无 EBADENGINE）。矩阵状态实际改写由后续整合 owner 执行，本任务不改 matrix.json。其它 P0/P1 残余证据缺口不在 t23 范围，不因 Node26 full 绿而自动转 pass。

## 1. 精确运行时与前提

| 项目 | 实测值 |
| --- | --- |
| OS/架构 | Windows x64（win32/x64；工作目录原 `D:\dsh-icode`） |
| 测试快照（产品/测试字节） | commit **`d3d19ae4df9b6b40f863079fd88525a34fbb5776`**（`fix: 完善 DSH 真实 primitive/故障降级并补客户端传输证据`，父 `ba41b02`/`19bb6d6`）；QA用 `git archive d3d19ae` 冻结该提交全部产品/测试/文档字节 |
| 报告收尾时仓库 HEAD/origin | `76d78ea…`（t26 `ci: 托管 native 准备 iCode 与 pnpm 入口`，在 d3d19ae 之上只新增 `scripts/ci/prepare-native-hosted.ps1` 23行）；`git diff --name-only d3d19ae..76d78ea` 仅此1文件，`src/ backend/ tests/ package*.json scripts/dsh.js scripts/ci/verify.mjs` 等均无差异，因此不改变本次Node26 full证据绑定。报告提交仅在76d78ea之上新增本文档 |
| Node | **v26.13.1**，win32 x64；`process.versions.modules=147`、`v8=14.6.202.34-node.40`、`openssl=3.5.9`；`isSupportedNode('26.13.1') === true` |
| npm | **11.20.0**，由同一官方 Node26 解包目录的 `npm.cmd` 提供（PATH 前置，`which npm` 指向该临时目录） |
| 官方归档 | <https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip>；zip SHA-256 `e2edda75bfb089654705cf65a13b58933bfd5f57148e8ebda916f58a2474f1f7`；修复解包 `node.exe` SHA-256 `f5109dc868ec38703ad8f305e0aceece717cb60d4889873f434017af4e96cccb` |
| 临时路径 | `C:\Users\Shawn\AppData\Local\Temp\t4\node2613-full\node-v26.13.1-win-x64\`（仓库外，PowerShell `Expand-Archive -Force` 完整解包）；证据快照 `…\Temp\t23-wt-d3d19ae`（`git archive d3d19ae | tar -x` 独立副本，无并发修改） |
| 系统标准 Python（验证器打包/AST） | Python 3.12.2（`python`） |
| 真实 iCode | uv `icode-tui` 的 Python `…\Roaming\uv\tools\icode-tui\Scripts\python.exe`，Python **3.14.9**，`iCode-TUI` 元数据 **0.43.0**；`pythonPath()` 实读该路径 |
| 真实 DSH CLI | `findCliInfo()` → bundled `…\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`，version **0.4.0-rc.2**；`findDesktop()` 找到真实 `DeepSeek Harness.exe` + wrapper；`testedVersion=0.4.0-rc.2` |
| 真实 Desktop | 测试真实启动并日志打印 `DSH Desktop 0.4.0-rc.2`；隔离 `--user-data-dir`/DSH_HOME/native iCode 目录 |
| Playwright/Chrome | `PLAYWRIGHT_MODULE=C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core`（1.66.1，chromium+_electron）；`CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe` |
| 诊断 override | **未设置** `DSH_ICODE_ALLOW_UNSUPPORTED_NODE`；Node26 本身满足 engines，运行中无 runtime warning |

## 2. 命令

```powershell
$env:PATH = '<…\Temp\t4\node2613-full\node-v26.13.1-win-x64>;' + $env:PATH
$env:PLAYWRIGHT_MODULE = 'C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core'
$env:CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
# 独立干净快照（避免其他队友并发写工作树）：
#   git archive d3d19ae4df9b6b40f863079fd88525a34fbb5776 | tar -x -C <…\Temp\t23-wt-d3d19ae>
#   cd <…\Temp\t23-wt-d3d19ae>
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite full --require-supported-node
```

输出实时日志包含：

```
dsh-icode verify — suite full
root C:\Users\Shawn\AppData\Local\Temp\t23-wt-d3d19ae; win32 x64; Node v26.13.1; engines ^24.22.3 || >=26.13.1
```

### 2.1 npm ci 精确观测

在最终干净快照 `t23-wt-d3d19ae` 内执行官方 Node26/npm11.20.0 的 `npm ci --ignore-scripts --no-audit --no-fund`：退出 **0**，`added 1 package in 455ms`，`node_modules/ws/package.json` 存在；stdout仅有 npm 对用户级 `home`/未知 registry 键的通用 `Unknown user config` 警告，stderr同类；**无 EBADENGINE、无 lifecycle script、无 audit/fund 网络调用、无 lockfile 改动**。未改 package.json/lock。

### 2.2 环境修整记录（非产品阻塞）

1. 之前 t4/t8 用 `unzip -q -o node.zip` 留下的旧临时解包 `…\Temp\t4\node2613\node-v26.13.1-win-x64` 只解出 npm `lib/commands` 4个文件（npm包应有70个命令模块；`unzip -Z1`官方zip完整、`unzip -t` exit0 "No errors detected"）。首次 `npm ci` 因此报 `MODULE_NOT_FOUND ./commands/ci`，属**旧临时解包不完整的环境问题**，不是 Node/npm官方发行或产品失败。随后用 PowerShell `Expand-Archive -Force` 将同一官方 zip 完整解到新目录 `node2613-full`（含 `commands/ci.js`、`test.js`、`run.js` 等），npm ci即 exit0。原失败不作为产品/Node证据。
2. t24/t25 并行实现期间工作树被真实修改；首轮 00:43–00:59 的 Node26 full（exit0 13/13）横跨并发修改，**不作为绑定证据**，仅记录工程观察。待 captain 固化最终 commit `d3d19ae`、工作树干净后，QA用 `git archive d3d19ae` 冻结独立副本并重新完整运行；本报告所有通过数据均来自该干净最终副本 `t23-wt-d3d19ae`。本轮不复用旧快照/被终止的中途 ba41 运行数据。

## 3. 最终 d3d19ae 快照的完整结果

**退出码 0；`passed 13, failed 0, warnings 0, skipped/blocked 0`；`Result: PASS`。**

| 检查 id | 状态 | 实测结果 | 耗时（check ms） |
| --- | --- | --- | ---: |
| node-policy | PASS | Node v26.13.1 satisfies engines `^24.22.3 \|\| >=26.13.1` | 0 |
| static-manifest | PASS | dsh-icode@0.3.0、engines.dsh/node、lock/ws/exports/locale/patch一致 | 0 |
| static-js | PASS | 83 JS文件（d3d新增probes/tests；Node26 `--check --input-type=module`经stdin） | 7049 |
| static-python | PASS | 33 Python文件；系统Python3.12.2 | 272 |
| package-build | PASS | `package.py verified 228 ZIP entries`，tgz/zip/sha256生成 | 1534 |
| package-artifacts | PASS | 227 tgz成员安全、核心和CI文件齐；ZIP头/2摘要/package.py ZIP校验 | 39 |
| package-reproducible | PASS | 第二次build仍228 ZIP/227 tgz，两次 `sha256` 清单逐字节相同 | 1459 |
| tests-core | PASS | 12项纯Node（client4+tools7+compat1） | 229 |
| tests-ci | PASS | 9项验证器自测 | 1015 |
| npm-test | **PASS** | `tests 79, pass 79, fail 0, skipped 0, cancelled 0, todo 0`；Node `duration_ms 222880.0605` | 223280 |
| entry-tui | **PASS** | 真实 iCode0.43 TUI 退出0，输出 `TUI reference complete` | 11441 |
| entry-browser | **PASS** | 真实 bundled DSH Web0.4.0-rc.2+Chrome+iCode0.43，`Browser suites passed 23/23`，退出0 | 541393 |
| entry-desktop | **PASS** | 真实 `DSH Desktop 0.4.0-rc.2` 全场景退出0，`errors []` | 81106 |

完整 Summary 原文关键行：

```
  PASS  npm-test  npm test exit 0: tests 79, pass 79, fail 0, skipped 0
  PASS  entry-tui  real iCode TUI reference exited 0 and reported TUI reference complete
  PASS  entry-browser  all existing browser acceptance suites exited 0
  PASS  entry-desktop  real Windows Desktop acceptance exited 0
  passed 13, failed 0, warnings 0, skipped/blocked 0
Result: PASS (warnings do not force failure)
EXIT:0
```

可见 full 的所有检查成功且无 skipped；这不是 offline-only 或旧 Node 结论复用。Node26 full 自身先执行的 offline 9项也全 PASS，随后真实 npm test、TUI、浏览器、Desktop全部亲自在 Node26 上跑完。

## 4. 与 Node 24.22.3 的差异

### 4.1 对照口径

Node24对照为 t21 QA在官方临时 Node **v24.22.3**/npm **11.19.1** 上对产品 `0ff57d5`（当时 HEAD 加报告提交；核心产品代码）独立完整 full：exit0、13/13、`npm-test79/79`、TUI、23/23、Desktop全场景。Node26为本次最终 `d3d19ae`（含 t24 env-gated tools trace/tests、t25 boot/client/index修复与 probes/证据；功能代码在 Node26 上经 QA 重新完整验证）。两份快照文档/探针数量不同，因此打包成员数、static JS数不同，不直接比较总条目；以下比较运行时行为、耗时、ABI。

### 4.2 关键差异表

| 维度 | Node 24.22.3（t21） | Node 26.13.1（本次最终 d3d19ae） | 结论 |
| --- | --- | --- | --- |
| ABI `process.versions.modules` | 137 | 147 | 终端 asar缓存按ABI-keyed，Node26走独立缓存，真实PTY通过 |
| V8 | 13.6.233.17-node.63 | 14.6.202.34-node.40 | 无测试兼容差异 |
| npm | 11.19.1（临时完整归档缺部分命令，verify用等价 `npm run test`） | 11.20.0（完整解包，npm ci/npm run均可用） | Node26本轮直接 npm ci exit0、无EBADENGINE |
| node-policy | PASS | PASS | 两个受支持精确下限均接受 |
| 完整 node tests | 79/79 | **79/79 PASS**（Node26报告`duration_ms 222880.0605`） | 同口径全过，无超时/失败 |
| npm-test 时间 | 208209ms（Node报告207772.6202ms） | **223280ms**（Node报告222880.0605ms） | Node26约慢15.1秒（+7.3%）；测试结果全过 |
| TUI | PASS 10445ms | **PASS 11441ms** | 同真实iCode对照，约慢1秒 |
| 真实浏览器 | 23/23 PASS 533181ms | **23/23 PASS 541393ms** | 约慢8.2秒（+1.5%），无组失败 |
| 真实Desktop | 全场景 PASS 85567ms | **全场景 PASS 81106ms** | Node26最快约4.5秒，无失败 |
| full Summary | 13 pass/0 fail/0 warn/0 skip | **13 pass/0 fail/0 warn/0 skip，exit0** | 均无SKIP，Node26证据补齐 |

耗时差异只用于复现信息，不用于通过判定；Node26相较Node24 npm tests略慢（环境负载与V8/Node版本差异），但所有断言/入口仍通过。Node26 full 报告加入前快照为 **83 JS/33 Python/228 ZIP entries/227 tgz members**；本轮只新增本文档，不改变产品/测试，最终产物计数随文档自然增加，以当次命令输出为准。

## 5. 原生证据明细（实际日志）

### 5.1 Node26 `npm-test` 真实79项

- 通过 `npm run test` 执行同一 package script `node --test --test-concurrency=3 tests/*.test.js`；日志头 `> dsh-icode@0.3.0 test`。
- 汇总原文：`ℹ tests 79 / ℹ suites 0 / ℹ pass 79 / ℹ fail 0 / ℹ cancelled 0 / ℹ skipped 0 / ℹ todo 0 / ℹ duration_ms 222880.0605`；`[PASS] npm-test (223280ms)`。
- 包括真实iCode0.43后端/子Agent/审批、原生Desktop适配器夹具、真实PTY、真实默认工具/策略/附件/终端依赖单测、workflow/ownership/native/configuration等所有79项，无核心测试被减少；Node24历史79项同口径。
- 关键Node26实测耗时示例：`settings persistence…` 3995.9ms；`private iCode API compatibility probes…` 4729.5ms；`real iCode workspace PTY…` 6092.6ms；`workflow agent review decisions…` 11781ms；全部✔ exit0。

### 5.2 真实 TUI（entry-tui）

- 实际执行原 `tests/tui.js`，Node26进程退出0，verify记录 `entry-tui PASS 11441ms`、`real iCode TUI reference exited 0 and reported TUI reference complete`；真实已安装iCode-TUI0.43.0+Python3.14.9+回环模型，不是mock。

### 5.3 真实浏览器 23/23（entry-browser）

真实 bundled DSH Web CLI0.4.0-rc.2 + Chrome + Playwright-core1.66.1 + iCode0.43；每组都子进程真实启动/关闭（隔离DSH_HOME/fixture）。Node26逐组：

```
standard 29s, installed 32s, missing-icode 8s, extended 27s, admin 43s,
blank 16s, media 17s, activity 24s, surfaces 23s, navigation 28s,
reports 39s, tools 15s, support 26s, editor 21s, review 18s, queue 23s,
commands 28s, handoff 24s, layout 18s, entries 18s, side 21s,
icons 20s, tabs 23s
```

`Browser suites passed 23/23`；`[PASS] entry-browser (541393ms)`。包含真实标准聊天/工具审批拒绝/重载/原生CLI导入、缺失iCode回退、extended/admin管理、附件/视觉/编辑器/review/queue/commands/handoff/layout/entries/side/icons/tabs等；非SKIP。

### 5.4 真实 Windows Desktop（entry-desktop）

`tests/desktop.js` 在隔离 `--user-data-dir`/DSH_HOME/native iCode目录真实启动已安装 `DSH Desktop 0.4.0-rc.2` 多次；Node26日志：

```
DSH Desktop 0.4.0-rc.2
PASS first-run profile and repeatable installation
PASS native buddy animation, XP, response and fixed composer
PASS fullscreen and native Ctrl+O draft editor
PASS separate DSH / native iCode models, tools, streams and workspace
PASS Desktop native caption, concurrent chat and approved plugin tool
PASS reload while pending, rejection and native chat continuation
PASS iCode-only Start tools, side tabs and drafts
PASS Desktop workspace file preview
PASS sidebar browser on a loopback page
PASS Desktop-bundled PTY
PASS native local file selection and iCode ZIP export
PASS restart, history, Ctrl+N isolation, native picker and DSH Ctrl+O
PASS unavailable Python fallback, removal, original Desktop restart and untouched Web profile
```

`[PASS] entry-desktop (81106ms): real Windows Desktop acceptance exited 0`。真实PTY、ZIP导出、文件选择、重启恢复、卸载/恢复原Desktop、原始DSH标签均过，无failure截图/错误输出；未把Desktop降级为mock。

### 5.5 真实打包/摘要

Node26 full内原 `npm run package` 成功报告228 ZIP entries、227 tgz成员；第二次构建摘要清单逐字节一致；verify独立校验ZIP签名、2条SHA-256与实际字节、tar成员安全与核心文件。该快照在报告加入前，故报告新增一文件后最终offline成员数自然+1，属预期文档变更，不改变已观察的原生产品结果。

## 6. 临时环境与用户 profile 保护

- 测试均用仓库/快照外临时目录：iCode fixture 在 `%TEMP%\dsh-icode-test-*`；Desktop 用隔离 `--user-data-dir`、临时 `DSH_HOME`、iCode 临时 APPDATA/CHRYS 路径；Playwright/Chrome使用已安装公开资源，不改用户 profile。
- 在 Node26运行前后只读记录用户现有 profile 文件 SHA-256/大小/mtime：`~/.dsh/profiles/web/package.json`、`~/.dsh/profiles/desktop/package.json`、desktop/web `cordis.patch.yml` 四项**前后逐字节一致**（diff exit0，哈希/时间戳未变）；桌面实际安装 junction `~/.dsh-plugins/dsh-icode` 未被测试改写。
- Node26终端 asar缓存仅写系统临时目录 `%TEMP%\dsh-icode-terminal-deps\<ABI-key>`；记录证据后已删除本轮新建的 Node26 ABI缓存目录（`aab5505f9538edb8e44078a0`），保留既有Node24缓存；临时二进制/缓存均不进入仓库或用户profile。测试 fixture/临时 userData正常清理；被终止的旧隔离副本、超集临时目录与本次两个 `%TEMP%\t23-wt-*` 快照副本已全部移除，不污染工作树/用户profile。
- 最终仓库工作区 `git status --porcelain` 只有本报告新增；产品 commit `d3d19ae` 未被本任务更改。官方 Node26二进制留在OS临时目录以便复跑、未入库；`dist/`由验证器重建且被 `.gitignore` 忽略。

## 7. 对 BASE-05 / DSH-INT-06 的判定与残余

### 7.1 BASE-05 — 可转 pass

合同验收回顾：官方 Node24.22.3 与26.13.1下严格 offline exit0（已有本轮Node26 full内offline9项全PASS；Node24 t21 full内offline全PASS）；同两版本 Windows native full全绿并留日志（Node24 t21 full exit0 13/13；Node26本报告最终d3d full exit0 13/13）；系统 Node24.12.0产品入口明确拒绝且 engines.node 未降低（独立 QA COMPAT-NODE-GATE-01实际通过）。现两受支持最低版本的 **native full** 均有实际日志，不再只有 offline；可转 pass。矩阵更新由整合 owner执行。

### 7.2 DSH-INT-06 — 可转 pass

`engines.node='^24.22.3 || >=26.13.1'`、`ws@8.23.4` 依赖/锁未改；两个受支持版本严格 offline全绿；native full两版本全绿；Node24.12.0诊断拒绝通过；受支持环境 npm ci：Node26本报告本轮 exit0且无 EBADENGINE，Node24.22.3在远端托管 CI run52998693663/最新run（check `Install locked dependencies` success）真实完成npm ci。故可转 pass。注意这不代表其他P0/P1证据缺口关闭。

### 7.3 本任务未关闭/仍 blocked（不因Node26 pass转）

`BASE-02/03/04/09`、`DSH-INT-07/25/32/33` 等旧/未来加载、远端native自托管日志、发布文档/最终门禁、真实iframe单导出与逐全局故障注入仍归其他证据任务；`IC-CAP-10/EXT-05/DSH-INT-11/13/24/ECO-02`真实审批guard/hook/附件等、`DSH-INT-14/15/19/34`逐RPC/stub等仍待相应任务；Node26通过只关闭版本运行时维度，不声称Wave1全部verified或可发布。

## 8. 复核命令速查

```powershell
# 取得同一官方Node26并完整解包（避免旧不完整临时解包）
Invoke-WebRequest https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip -OutFile node.zip
Expand-Archive -LiteralPath node.zip -DestinationPath C:\Temp\node26 -Force
$env:PATH = 'C:\Temp\node26\node-v26.13.1-win-x64;' + $env:PATH
node --version   # v26.13.1
npm --version    # 11.20.0
$env:PLAYWRIGHT_MODULE = 'C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core'
$env:CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
git archive d3d19ae4df9b6b40f863079fd88525a34fbb5776 | tar -x -C C:\Temp\t23-wt-d3d19ae
Set-Location C:\Temp\t23-wt-d3d19ae
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite full --require-supported-node
```

实际临时路径、精确输出/耗时见 §1–§5。
