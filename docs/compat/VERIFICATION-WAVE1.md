# Wave 1 独立兼容性矩阵验证（t8）

> **Round 2 更新（t19）**：本文件保留 t8 首轮历史证据与当轮 FAIL 结论。t18 修复后的独立复验、逐行状态更新与残余证据缺口见 [VERIFICATION-WAVE1-ROUND2.md](VERIFICATION-WAVE1-ROUND2.md)。

日期：2026-12-31（Asia/Shanghai）。验证对象：Wave 1A（t6）与 Wave 1B（t7）落地后的最新工作区，产品代码基线提交 `a5b5e84`（`feat: 完成 Wave 1 iCode 0.43 全能力兼容修复`，包含 t6 的 `a79d31e`）。本任务只新增 `tests/compat/`、扩展 `scripts/ci/verify.mjs` 的分类与本报告；未修任何业务代码、既有测试断言、合同/矩阵/路线、依赖或配置。独立测试与脚本改动由本任务提交，提交 SHA 见最终报告交付消息。

## 0. 结论（先读）

**独立验证结论：FAIL（未通过），Wave 1 门禁不成立，不进入“已兼容”或发布口径。** 不是“所有 P0 都通过”，也不是“全部实现无效”：iCode 0.43 的两个核心 P0 后端修复与大量真实测试确实通过，受支持 Node 24.22.3 上真实 Web 浏览器 23/23 组也通过；但存在可复现的 P0 合同失败、真实 Desktop 验收失败、P0 级真实 PTY 验收失败，以及多项 Wave 1 P1 缺少合同要求的真实交互证据。

| 范围 | 总数 | pass | fail | blocked（未满足完整验收/缺证据，不计通过） |
| --- | ---: | ---: | ---: | ---: |
| 全部 P0 行（含最终发布门禁 BASE-09） | 26 | 0 | 7 | 19 |
| roadmap 指定 Wave 1 必达 P1（Wave 1A/1B/门禁覆盖索引） | 56 | 10 | 14 | 32 |

主要阻断：

1. **P0-04 客户端内部适配仍有未守卫调用**：独立 VM 对真实 `src/client.js` 执行 `apply()`，在可选/内部服务形状缺失时 7 项抛错或拒绝；`src/panel.js:234` 静态直接解引用 `layout.panelInfo`。这是 Wave 1A 的 P0 合同失败（另连带 P1-01 与 P1 `DSH-INT-05`）。
2. **P0 iCode `/diff` 越界 period 未拒绝**：真实 iCode 0.43 上 `session/diff {period:99}` 返回空成功，合同要求可理解错误；`backend/sessions.py:87-88` 用字典缺省空列表吞掉了越界。
3. **真实 DSH Desktop 0.4.0-rc.2 E2E 失败**：受支持 Node 24.22.3 上启动真实 Electron 应用，首轮安装/重启 PASS、DSH 原标签回复 `DSH OK` 后，`tests/desktop.js:223`（由 :384 调用）等待 DSH 原标签按钮「打开右侧边栏」超时 15 秒。`entry-desktop FAIL`，不是环境 SKIP。
4. **真实终端 PTY 验收失败**：受支持 Node 24.22.3 的完整 node 测试 78 项中 77 通过，唯一失败 `tests/terminal.test.js:7`；`src/terminal.js:35` 报找不到 `node-pty`/`@xterm`，尝试的 app.asar 路径对普通 Node 不可解析。`DSH-OPS-04`/`IC-CAP-15` 的 P0 终端验收未过。
5. **Wave 1 P1 未全满足**：`IC-CAP-20`/`IC-CMD-24` 的 0.43 精确 85 字段断言仍是 `>=83`；真实 DSH 工具元数据/审批 guard/hook、传输白名单遍历、旧/未来版本加载等只有单元/mock 或未执行，按规则不得计为 verified。
6. **P0 证据链未闭合**：本任务没有推送或触发 GitHub Actions，没有远端四个 offline job 的成功 run URL，也没有自托管 native-windows 的成功日志；本机私有仓库文档 `README.md`/`docs/COVERAGE.md`/`docs/ACCEPTANCE.md` 仍有旧的 iCode 0.42.0、69 项、83 字段等当前口径。`BASE-04` 不能通过。

## 1. 环境与前提核对

| 项 | 本次实测 | 是否满足合同前提 |
| --- | --- | --- |
| OS | Windows x64，工作目录 `D:\dsh-icode` | 首要支持平台 |
| 本机默认 Node | v24.12.0，npm 11.6.2，系统 Python 3.12.2 | **不满足 engines.node** `^24.22.3 \|\| >=26.13.1`；只能作诊断运行，不能作为支持证据 |
| 受支持 Node 实跑 | 从 nodejs.org 官方 win-x64 ZIP 解压到 `%TEMP%\t4\node2422\node-v24.22.3-win-x64`（仓库外，不提交）；`node.exe v24.22.3`，随附 npm 11.19.1 | 满足 24 线最低版本；本报告所有“受支持 Node”原生结论均在此二进制上实跑 |
| Node 26.13.1 | 官方临时二进制存在（v26.13.1）但本任务未在其上实跑当前代码 | 未验证；不把历史 t4 的旧代码证据当 t8 通过 |
| 真实 iCode | `pythonPath()` → uv `icode-tui` 的 Python；`uv tool list`：`icode-tui v0.43.0`；该 Python `sys.version` 3.14.9，`importlib.metadata.version('iCode-TUI')` 0.43.0 | 满足 iCode 0.43.0；非 mock |
| 真实 DSH CLI/Desktop | 安装目录 `D:\Users\Shawn\AppData\Local\Programs\DeepSeek Harness`；`findCliInfo()` → `{kind:'bundled', version:'0.4.0-rc.2'}`，路径为随附 `resources/runtime/cli/bin/dsh.cmd`；`findDesktop()` 找到真实 exe 与 wrapper | 满足 DSH 0.4.0-rc.2；manifest `engines.dsh='0.4.0-rc.2'`、`testedVersion='0.4.0-rc.2'` |
| 真实 Desktop 启动日志 | `DSH Desktop 0.4.0-rc.2`，独立临时 user-data-dir；两次启动日志（首轮安装前/后） | 已实际启动，但契约测试失败，见 F-04 |
| Playwright / Chromium | Desktop profile 已安装 `playwright-core@1.66.1`（`PLAYWRIGHT_MODULE` 指向它，含 `_electron` 与 `chromium`）；Google Chrome 可执行文件 `CHROME_PATH` 存在；非仓库 npm 依赖 | 满足本次本地浏览器/Electron 驱动；项目依赖仍只有 ws |
| GitHub 远端 | 本任务未推送/触发；无 run URL；无 `icode-native` 自托管 runner 证据 | `BASE-04`/native 门禁未满足 |

版本口径：Captain 另经 `cordis_inspect Runtime.getVersion` 实测运行中 DSH 为 0.4.0-rc.2；本报告不再把旧 DSH 0.3.0-rc.1 或 iCode 0.42.0 当最终基线。本任务直接读回 iCode-TUI 0.43.0 与 CLI 0.4.0-rc.2，Desktop 进程自己打印 `DSH Desktop 0.4.0-rc.2`。

## 2. 实际执行的命令与结果

### 2.1 必需离线验证（本机默认 Node 24.12.0，诊断）

```bash
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
```

- `npm ci`：退出 0，`added 1 package`（ws）；仅有 `EBADENGINE` 警告（当前 node v24.12.0、npm 11.6.2，不支持 engines.node/engines.dsh 声明）。未改锁文件。
- `verify --suite offline`（新增测试后首次）：退出 **0**；`passed 8, failed 0, warnings 1, skipped/blocked 0`。`node-policy` 为显式 `WARN`，其余 `static-manifest`、`static-js`（71 文件当时）、`static-python`（33）、`package-build`（209 ZIP/208 tgz）、`package-artifacts`、`package-reproducible`、`tests-core`（11/11：client4+tools6+compat1）、`tests-ci`（9/9）全部 PASS。这是静态/打包/纯 Node/自测证据，**不能外推为原生通过**。
- 最终文件集（加入三份 `tests/compat/`、脚本改动与本报告）上的再次运行结果见 §9；仍为退出 0、显式 Node WARN。

### 2.2 受支持 Node 24.22.3 的真实完整 `verify --suite full --require-supported-node`

环境：`PATH` 前置官方临时 Node 24.22.3；`PLAYWRIGHT_MODULE=C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core`；`CHROME_PATH=C:/Program Files/Google/Chrome/Application/chrome.exe`；未设置 `DSH_ICODE_ALLOW_UNSUPPORTED_NODE`（受支持，无需 override）。

第一次实际运行发现验证器自身的调用兼容问题：临时官方 npm 11.19.1 缺少 `npm test` 简写命令，`npm test` 307ms 报 `Cannot find module './commands/test'`，不是产品测试结果；已把 `scripts/ci/verify.mjs` 的调用改为等价的 `npm run test`（执行同一 package.json script），并单独实跑：

```bash
# 同一受支持 Node 24.22.3 PATH 下
npm run test
```

结果：退出 **1**；`tests 78 / pass 77 / fail 1 / skipped 0 / todo 0 / duration_ms 213315.9382`（约 3 分 33 秒）。78 = 原 71 + t6 新增 client/tools/launcher 等项 + t7 新增 `tests/compat.test.js` 与 refinements 私有 API 探针；唯一失败 `tests/terminal.test.js` 真实 PTY，环境/依赖解析错误如上。

完整 harness 的关键实测（第一次运行／修补后的第二次运行）：

| 检查 | 受支持 Node 24.22.3 实际结果 | 耗时/备注 |
| --- | --- | --- |
| 离线 9 项 | 全部 PASS（node-policy PASS，无 WARN；首次 71 JS、后续运行 74 JS；两次构建摘要一致） | 约 9–11 秒；包条目数随新增文件增加，不硬编码 |
| `npm-test` | 第一次为上述 npm 简写环境错误，不计产品结论；修补后第二次按 `npm run test` 实跑。直接命令结果 77/78，1 个真实 PTY 失败 | 约 213 秒（直接命令）；失败详情见 F-05 |
| `entry-tui` | **PASS**，真实 iCode TUI 退出0，含 `TUI reference complete` | 11.3 秒（首跑）/第二次见 §9；`npm run test:tui` 真实 0.43.0 |
| `entry-browser` | **PASS**；真实 bundled DSH Web 0.4.0-rc.2 + Chrome + Playwright 1.66.1 + iCode0.43，23/23 组全通过 | 576.5 秒（约9分37秒）；逐组见下 |
| `entry-desktop` | **FAIL**；真实启动 `DSH Desktop 0.4.0-rc.2`，首轮安装/重复安装 PASS，随后在 DSH 原标签打开右侧边栏定位超时 | 40.9 秒；不是 SKIP；见 F-04 |

真实浏览器 23 组耗时（首跑日志）：standard 27s、installed 38s、missing-icode 10s、extended 34s、admin 55s、blank 19s、media 19s、activity 24s、surfaces 23s、navigation 27s、reports 37s、tools 16s、support 27s、editor 22s、review 18s、queue 23s、commands 29s、handoff 24s、layout 18s、entries 19s、side 22s、icons 21s、tabs 25s → `Browser suites passed 23/23`，exit 0。这些是真实浏览器通过证据；不替代 Desktop Electron、真实 PTY、真实 DSH each-ask/guard/hook 或统一工具注册表的证据。

修补后的完整 harness 第二次真实运行最终摘要见 §9（运行期间本报告未改产品实现）。

### 2.3 独立新增测试（`tests/compat/`）

三条命令均实际运行并留退出码；`--test-reporter=spec` 只改变输出格式：

```bash
node --test --test-reporter=spec tests/compat/wave1-platform.test.js tests/compat/wave1-client-guards.test.js
node --test --test-reporter=spec tests/compat/wave1-icode-native.test.js
node scripts/ci/verify.mjs --suite wave1
```

独立测试合计 **23 项：13 pass / 10 fail / 0 skipped**。失败保留为可重复缺陷复现，不改断言迁就实现；它们故意会使新增 `--suite wave1` 非零。

| 文件 | 个数 | pass | fail | 独立证据性质 |
| --- | ---: | ---: | ---: | --- |
| `tests/compat/wave1-platform.test.js` | 8 | 6 | 2 | 纯 Node：manifest/CLI/运行时门禁、Host inject、DOM标记、静态守卫、85字段锁 |
| `tests/compat/wave1-client-guards.test.js` | 10 | 3 | 7 | VM 执行真实 `src/client.js` 工厂与 `apply()`；缺失服务形状对抗 |
| `tests/compat/wave1-icode-native.test.js` | 5 | 4 | 1 | 真实 iCode0.43 Worker+回环模型：diff/quote、rollback、saveCopies、fork atSeq、审批/live presets/auto、backend/info探针 |

#### 2.3.1 独立测试到合同/测试 ID 映射

| 独立用例 | 合同行 / 验收测试 ID | 本次结果 |
| --- | --- | --- |
| COMPAT-DSH-VERSION-01 manifest 声明与 testedVersion | BASE-02、DSH-INT-07（P0-01） | PASS（仅静态部分） |
| COMPAT-NODE-GATE-01 bounds + 产品入口拒绝 | BASE-05、DSH-INT-06、DSH-OPS-04 | PASS（静态/拒绝）；完整 native 见 fail |
| COMPAT-DSH-CLI-01 当前 bundled 0.4.0-rc.2、错路径/旧/未来版本拒绝 | DSH-OPS-04、DSH-INT-07、BASE-06 | PASS（CLI 门禁） |
| COMPAT-HOST-INJECT-01 Host 最小 inject 且无可选能力仍 apply | DSH-INT-10、DSH-INT-26 | PASS（Host侧）；Client 侧见 7 个 fail |
| COMPAT-DOM-MARKERS-01 死选择器移除、仍用锚点保留 | DSH-INT-35、DSH-OPS-12（P2-04 随 P0-04） | PASS（只静态移除，非真实几何截图） |
| QA P0-03 primitives 空导出 fallback+诊断 | DSH-INT-25、DSH-INT-05 | PASS（VM 全缺失）；单导出/真实 iframe 降级仍 blocked |
| QA P0-04 guarded shapes 正例（冻结 fork/缺 selection.subscribe/畸形 panelInfo） | DSH-INT-29、DSH-INT-30 | PASS（3 个正例均显式诊断且不抛） |
| QA P0-04/P1-01 七个反例（见 F-01/F-02） | DSH-INT-28..33、DSH-INT-10/26、DSH-INT-05 | FAIL ×7 |
| QA P0-04 静态 panel 守卫审计 | DSH-INT-29、DSH-INT-31 | FAIL（`src/panel.js:234`） |
| QA IC-CAP-20 精确85字段锁 | IC-CAP-20、IC-CMD-24、IC-GAP-P2-17 | FAIL（仍是 >=83） |
| QA IC-DIFF-ROLLBACK-043 diff/quote+确认回滚+分支独立+atSeq | IC-CAP-04/05/14、IC-CMD-05/15/16/26、IC-GAP-P0-01 | PASS（真实 iCode，9.4s） |
| QA IC-CAP-05 saveCopies | IC-CAP-05、IC-CMD-16 | PASS（真实 iCode，8.0s） |
| QA IC-CMD-15 越界 period 拒绝 | IC-CMD-15、IC-CAP-05 | **FAIL**（真实 iCode，7.1s） |
| QA IC-APPROVAL-MODE-043 四向切换、五值 preset、auto执行、默认不误写 | IC-CAP-11、IC-CMD-17、IC-EXT-06、IC-GAP-P0-02 | PASS（真实 iCode，7.7s，含 judge 回环） |
| QA IC-ARCH-01 真实 backend/info 兼容报告 | IC-ARCH-01、IC-GAP-P1-08 | PASS（真实 iCode，4.2s；total≥300、failed=0） |

## 3. 发现（findings，按严重度）

### F-01 — blocker — P0-04 / P1-01：Client 可选与内部服务形状缺失仍抛错或拒绝

- 合同：`DSH-INT-26`（P1-01）、`DSH-INT-28..33`（P0-04）、`DSH-INT-10`；blocking rows：`DSH-INT-10`、`DSH-INT-26`、P0-04 组。
- 复现：`node --test --test-reporter=spec tests/compat/wave1-client-guards.test.js tests/compat/wave1-platform.test.js`。真实源码在 VM 执行，其他必需服务齐全，仅把一个可选/内部对象改为缺方法或畸形；正例基线 `apply()` 无诊断正常通过，因此不是夹具普遍失效。
- 期望（合同降级语义）：记录可定位诊断，对应功能关闭/降级，其余激活与 DSH 原标签可用，无未捕获异常。实际：

| 位置 | 缺失/畸形 | 实际结果（独立用例） |
| --- | --- | --- |
| `src/client.js:530` | `commandUi={}` 无 `decorate` | `apply()` 抛 `TypeError: scope.commandUi.decorate is not a function`；无诊断 |
| `src/client.js:423-428` | `contextMenus={}` 无 `register` | `apply()` 抛 `TypeError: scope.contextMenus.register is not a function` |
| `src/client.js:437` | `sidebarRightTabs={}` 无 `register` | `apply()` 抛 `TypeError: scope.sidebarRightTabs.register is not a function` |
| `src/client.js:358-388`（另 :489,:541） | `remote={}` 畸形 | `apply()` 抛 `TypeError: ctx.remote.$on is not a function` |
| `src/client.js:516` | `sessions` 缺 `refresh()` | 激活成功，但 `services.select('qa-session')` 被拒绝：`scope.sessions.refresh is not a function`，无降级诊断 |
| `src/client.js:517` | `uiWorkspace` 缺 `openSession()` | `select()` 被拒绝：`scope.uiWorkspace.openSession is not a function` |
| `src/panel.js:234-235` | `layout.panelInfo` 缺失/形状变化 | 静态审计：`services.layout.panelInfo.getSnapshot()`、`services.layout.selectPanel(...)` 未做存在性检查；独立静态断言失败 |

实现者 t6 的 `WAVE1-DSH.md` 也自述这些访问尚未全部守卫；独立执行证实其确实可触发，不是文档保留意见。对应独立失败名：`QA P0-04: missing commandUi.decorate…`、`…contextMenus.register…`、`…sidebarRightTabs.register…`、`QA P0-04: malformed remote shape…`、`QA P0-04/DSH-INT-30: selecting…refresh`、`QA P0-04/DSH-INT-29: selecting…openSession`、`P0-04 static audit: panel teardown…`。现有 `tests/client.test.js` 只覆盖完整假上下文与 primitives 缺失，未覆盖这些反例。

### F-02 — high — P0-04 / P1 `DSH-INT-05`：`__ModuleLoader__` 缺失或变形在模块求值阶段直接抛错

- 位置：`src/client.js:2` 顶层 `window.__ModuleLoader__.load(...)` 无任何探测/诊断。
- 复现：同一 `wave1-client-guards.test.js` 的 `QA P1/DSH-INT-05…`。对 `loader=undefined/{}/load非函数` 执行真实 source，实际 `TypeError: Cannot read properties of undefined (reading 'load')` / `load is not a function`，期望外层不崩并有诊断。blocking：`DSH-INT-05`，并入 P0-04 私有全局组。

### F-03 — high — P0 `IC-CMD-15`：越界 `/diff` period 被当成空成功

- 合同：`IC-CMD-15` 验收明确“period 越界/篡改 file id 返回可理解错误”；P0 路由 `IC-GAP-P0-01`。
- 位置：`backend/sessions.py:87-88`：`period=int(req.get("period") or 0)`，`entries=data.per_period_entries.get(period, []) if period else data.all_entries`；不检查 `period` 是否在有效范围。
- 复现：`node --test --test-reporter=spec tests/compat/wave1-icode-native.test.js` 的 `QA IC-CMD-15…`。真实 iCode 0.43，仅一轮对话后 `session/diff {period:99}` **成功 resolve**（应返回空 files 而非错误）；`assert.rejects(... /无效|越界|范围|过期/)` 报 `Missing expected rejection`，用例 7.1 秒。有效 period=2 的 diff/quote 在同一独立文件另一用例通过，非夹具不通。

### F-04 — blocker — P0 真实 Desktop E2E 失败；连带 BASE-01/BASE-03/DSH-OPS-01/IC-CAP-01/IC-CAP-26/DSH-INT-27/37

- 复现：受支持 Node 24.22.3 环境变量如上，`node scripts/ci/verify.mjs --suite full --require-supported-node`，或单独 `npm run test:desktop`。本任务真实启动 `DSH Desktop 0.4.0-rc.2`，不是 mock。
- 实际日志：

```
DSH Desktop 0.4.0-rc.2
PASS first-run profile and repeatable installation
DSH Desktop 0.4.0-rc.2
Desktop test errors []
Window [ null, '', [ [ 'DIV', 48 ] ] ]
locator.click: Timeout 15000ms exceeded.
waiting for getByRole('button', { name: '打开右侧边栏', exact: true }).first()
  at chat (D:\dsh-icode\tests\desktop.js:223:31)
  at async file:///D:/dsh-icode/tests/desktop.js:384:3
```

- 解读：隔离安装/重开真实应用成功；`chat()` 先断言当前为 DSH 标签、向 DSH 提交 `DSH-side-only` 并实际看到 `DSH OK`，随后在 `tests/desktop.js:223` 找 DSH 原界面右侧边栏按钮超时。此时尚未进入 `selectIcode()`，所以其后所有 iCode/桌面外观/fork/快捷键/审批/截图断言均未执行，不得计通过。可能原因是 DSH 0.4.0-rc.2 原界面按钮可访问名称/布局与测试期望不一致，或真实外壳未挂载预期控件；修复归后续任务，本任务只留证。
- 严重度：blocker（P0 最新组合实测红；Wave 1 门禁要求 entry-desktop 无 SKIP 且 PASS）。

### F-05 — blocker — P0 真实 PTY/`terminal.test.js` 在受支持 Node 24.22.3 上失败

- 复现：受支持 Node24.22.3 PATH 下 `npm run test` 或 `node --test --test-reporter=spec tests/terminal.test.js`；完整 `npm run test` 结果 78 项 77 pass / 1 fail。
- 实际：`tests/terminal.test.js:7` 用例失败（4.4 秒，非挂起），`src/terminal.js:35` 抛出：

```
DSH 终端依赖不可用（node-pty / @xterm）；iCode 自有终端入口已禁用，请在 DSH 标签使用终端或升级/切换 DSH。
尝试的解析位置：D:\Users\Shawn\AppData\Local\Programs\DeepSeek Harness\resources\app.asar\dsh\node_modules: MODULE_NOT_FOUND；
D:\dsh-icode\tests\terminal.test.js: MODULE_NOT_FOUND
  at resolveTerminalModules (src/terminal.js:35:9)
  at Terminals.create (src/terminal.js:103:20)
```

- 期望：真实 iCode 工作区 PTY 输入/输出/保留/清理通过；可读降级提示是好事，但不能把“提示可读”当 PTY 通过。受支持 Node、真实 bundled CLI 均具备仍失败，说明依赖解析锚点/模块可读性未满足合同，不能归为“未安装 Playwright/Node不受支持”。
- 合同：`DSH-OPS-04` P0、`IC-CAP-15`、`DSH-INT-21`、`DSH-INT-22`（Wave1 P1）、`DSH-GAP-P1-04`；blocker。

### F-06 — medium/high — P1 `IC-CAP-20` / `IC-CMD-24`：设置字段数验收仍为宽松下界

- 位置：`tests/configuration.test.js:143` 仍 `assert.ok(before.fields.length>=83)`。合同验收明确“把字段集合断言锁定为 0.43 的 85 项（或精确版本断言）”；仅真实运行通过不能替代精确集合断言，少于85或多出未知字段都可能被宽松通过。
- 复现：`tests/compat/wave1-platform.test.js` 的 `P1 IC-CAP-20: settings coverage is locked…` 静态断言失败。独立真实测试 `settings persistence…` 在受支持 Node 的 npm run test 中 PASS，只能证明流程可用，不能证明85字段锁。blocking：`IC-CAP-20`、`IC-CMD-24`、证据反假绿 `BASE-04/P2-17`。

### F-07 — blocker（证据链）— P0-05/`BASE-04`：远端 CI 与自托管 native 证据缺失，当前文档口径过时

- 实测：`.github/workflows/ci.yml` 的 offline 矩阵与 native-windows 未在本任务触发，无 GitHub Actions run URL/日志；本机没有 `icode-native` 自托管 runner 成功记录。不能把本地 Node24.22.3 结果冒充远端四 job 或 native job。
- 同时检查文档当前口径（只读，不在本任务修改范围）：`README.md:49` 仍写 DSH Web0.4.0-rc.1、Node26.13.1、iCode0.42.0；`README.md:104` 与 `docs/COVERAGE.md:54,87,96` 仍写83字段、69项；`docs/ACCEPTANCE.md:74,83` 仍以 iCode0.42.0/83字段作当前验收。合同 `DSH-GAP-P0-05` 明确要求修正为最新版本/计数；未满足。
- 严重度：blocker（P0 证据门槛未闭合；非代码缺陷）。

### F-08 — high（证据缺口，不计产品通过）— P1-02 真实 DSH 工具注册表/审批 guard/hook 未验证

- 合同要求真实 profile 下将 DSH `Tool.listTools`/`ctx.tools.getAll` 的 87 个可见工具与 iCode `/tools` 默认清单对照，状态工具 0 泄漏；真实 each-ask/guard/hook 日志、批准/拒绝/超时、真实附件回传、ToolFailure。实现者 `WAVE1-DSH.md` 明示仅单元元数据测试+fixture 显式 allow 的测试插件，真实工具是否带 `host:'independent'`、agentless 审批/guard/hook 未实测。
- 本任务实际：`tests/tools.test.js` 6项纯 Node/PROXY 注册表 PASS；`tests/ownership.test.js`/`workflow.test.js` 的真实夹具 DSH 工具批准/拒绝/嵌套场景在受支持 Node 全通过；浏览器 `tools` 组 PASS。但这些夹具注册的是测试自己的 `test_echo/test_media`，没有证据表明真实宿主默认暴露面/真实各工具元数据与 guard/hook 满足。按“仅 mock/夹具替代缺少合同真实交互”规则，`DSH-INT-11/12/13/24`、`IC-CAP-10`、`IC-EXT-05`、`DSH-ECO-02` 均 blocked，不得转 verified。

### F-09 — high（证据缺口）— P1-03 私有传输白名单/7 stub 的真实 iframe 遍历未完成

- 实际证据：真实 Web 浏览器23组全过（含设置、账号、插件、连接器、终端、文件选择、导出、工作区、会话等用户路径），`client.test.js` 仅证明注入 owner/guest 路由，适配源码有反向拒绝名单。没有合同要求的“逐个外壳操作/RPC method 记录、7 个 stub 帧与0.4前端逐字段对照、24MiB边界/非法 owner/非法 JSON 独立探测”。t6 报告自述 stub 静态假帧、拒绝规则可能误拦/漏拦。
- `DSH-INT-14/15/16/19/34`（及依赖它们的 IC 附件/导出真实边界证据）保持 blocked；仅作为 residual risk/后续验证项，不是已观察到的传输故障。

### F-10 — high（证据缺口）— P1-04 以外仍有大量 Desktop-dependent P1 被 F-04 阻断，旧/未来版本真实加载未做

- F-04 在进入 iCode 标签前失败，所有需要 Desktop E2E 的 iCode/DSH P1 行没有 Desktop 通过证据（详见 §5 blocked 列表），即使真实 Web23 全过也不能替代 Windows Desktop。P0-04 的逐项删单个真实导出、冻结真实宿主对象、独立恢复原方法引用等也没有在真实 iframe 上执行；`BASE-02/DSH-INT-07` 仅静态/CLI/VM 证据，旧/未来 DSH 安装加载未实机。`BASE-05` 的 Node26 native full 未运行。

## 4. P0 逐行状态（26 行）

状态严格按合同 acceptance 全部条款是否已有实测证据；不把“后端部分通过”自动升级整行。P0 **无一行可判 pass**：可复现缺陷判 fail；核心行为通过但合同还要求未获证据的 Desktop/真实加载/单导出仿真判 blocked。

| P0 ID | 状态 | 实际证据 / 阻塞或失败原因 |
| --- | --- | --- |
| BASE-01 | **fail** | Node24.22.3、iCode0.43.0/Python3.14.9、DSH Desktop/CLI0.4.0-rc.2 实读满足；但 COMPAT-LATEST-COMBO-01 要求 full exit0，实测 exit1、Desktop fail、PTY fail，最新组合不是已验证通过。 |
| BASE-02 | **blocked** | 静态 manifest/testedVersion/CLI 边界 PASS（独立 COMPAT-DSH-VERSION-01、CLI-01）；但越界/旧 DSH 在隔离 profile 真实加载的 incompatible-version 拒绝未实机，仅源码/单测/CLI版本拒绝。 |
| BASE-03 | **fail** | 最新组合 native gate 实测红：full exit1，node tests77/78、Desktop失败；不因 Web23通过而抵消。 |
| BASE-04 | **blocked** | 本地 offline可复现；远端四job/native job无 run URL/日志，文档旧计数/版本未改。F-07。 |
| BASE-09 | **blocked** | 最终发布门禁（Wave2/final阶段）；当前 full红、P0/P1大量开放，不具备最终门禁条件。 |
| IC-CAP-01 | **fail** | Web standard/installed/missing-icode 等真实23全过，核心切换可用；但真实 Desktop full fail（F-04），完整合同含 Desktop 双后端切换/失败回退未全。 |
| IC-CAP-04 | **blocked** | 独立真实 iCode fork/atSeq、分支独立PASS；supported npm `native.test.js:70`、workflow :168 PASS；真实 Web extended通过。但合同还要求 IC-CAP-26 E2E /fork 目的地选择与 Desktop；Desktop未进入iCode。核心修复通过，行未完整verified。 |
| IC-CAP-05 | **blocked** | 独立 diff/quote、确认revert、saveCopies、非法范围拒绝真实PASS；supported npm native :43/:70 PASS；Web extended/review通过。Desktop E2E未达成，且 /diff越界属 IC-CMD-15 fail；整行完整验收未闭合。 |
| IC-CAP-11 | **blocked** | 独立真实审批四向、五preset、auto judge执行、默认不误写 PASS；supported npm review/native/ownership persist用例全过；Windows sandbox回退过。Desktop审批/权限面板E2E无证据。 |
| IC-CAP-14 | **blocked** | supported npm workflow.test.js 9/9实际全过（含:168,:209）、Web extended/workflow组过；独立未重写workflow全流程；真实Desktop工作流E2E未执行。 |
| IC-CMD-05 | **blocked** | 同 IC-CAP-04：真实iCode atSeq独立+回归通过，但 Desktop /fork弹窗E2E未验证。 |
| IC-CMD-15 | **fail** | 独立 diff period2/quote4 PASS；但 period99 未拒绝（F-03）。P0合同明确越界错误。 |
| IC-CMD-16 | **blocked** | 独立 rollback/saveCopies真实PASS、回归通过；Desktop /rollback面板E2E未验证。 |
| IC-CMD-17 | **blocked** | 后端 live审批独立/回归真实PASS；Desktop /approval面板与底部权限E2E无证据。 |
| IC-CMD-26 | **blocked** | supported npm workflow9/9 PASS、Web工作流导出通过；Desktop工作流面板E2E无证据。 |
| IC-EXT-06 | **blocked** | 独立 permissionPresets五种值真实PASS；supported review等通过；真实Desktop/Web面板两条路径中Desktop无证据。 |
| DSH-INT-07 | **blocked** | 同BASE-02：engines/testedVersion/manifest静态通过；越界实际加载与缺必需服务诊断未实机。 |
| DSH-INT-25 | **blocked** | 独立VM全primitive空时fallback+诊断PASS；真实Web23无崩溃。但合同要求对真实0.4.2导出快照diff为空、隔离iframe删除单个被用导出后无slot crash/图形替代；未执行，且`src/client.js`仍直接require集中在适配器（有fallback但风险保留）。 |
| DSH-INT-28 | **blocked** | 源码entriesOfSlot/entries/label有try/type/frozen守卫，真实Web基础渲染通过；未针对真实iframe删/frozen entries逐项记录console无错，也无Desktop。 |
| DSH-INT-29 | **blocked** | 独立VM frozen forkSession/缺selection.subscribe/畸形panelInfo正例PASS并有诊断；真实Web extended等通过。但合同还要求真实Desktop/Web从原生入口与iCode内触发fork弹窗、其他调用者不受影响、卸载恢复原方法引用；Desktop未达，`openSession`缺失还由F-01反例拒绝。 |
| DSH-INT-30 | **fail** | 正例projection/selection守卫在VM通过，但独立反例 `sessions.refresh()` 缺失时select拒绝（F-01）；另有真实host具体searchStream与历史重置投影无针对验证。 |
| DSH-INT-31 | **blocked** | TUI真实F键/子集通过、真实Web浏览器若干F键与activity过、源码shortcuts registry冻结分支存在；真实Desktop快捷键转发/退出恢复引用相等未验证（Desktop早期失败）；未独立逐键/逐冻结模拟真实条目。 |
| DSH-INT-32 | **blocked** | 真实Web上传/目录/宿主路径等23组场景过，boot对Desktop transport有形状诊断；真实Desktop桥未进入；逐项移除/变形的完整降级矩阵未测，t6自述部分写入/访问仍缺守卫。 |
| DSH-INT-33 | **blocked** | 真实Web导出/下载/storage相关浏览器组过；无逐项“导出路由改名→可诊断错误且DSH原功能不受影响”的独立探测；真实Desktop未验证；localStorage逐字节对比未独立做。 |
| DSH-OPS-01 | **fail** | 真实Desktop0.4.0-rc.2启动、首轮/重复安装PASS，但后续E2E在DSH原界面右侧边栏按钮超时；F-04。安装副本≠测试源码一致性的哈希核对也未通过全门禁。 |
| DSH-OPS-04 | **fail** | CLI独立门禁PASS、bundled0.4.0-rc.2可发现、真实Web23/23 PASS；但 supported Node `tests/terminal.test.js`真实PTY失败（F-05），Desktop fail；合同明确 launcher+terminal通过且entry无SKIP。 |

## 5. Wave 1 P1 逐行状态（roadmap 覆盖索引中归属 Wave 1A/1B/Wave1门禁的 56 行）

### 5.1 iCode 范围（32 行）

| P1 ID | 状态 | 证据 / 原因 |
| --- | --- | --- |
| IC-CAP-02 | **pass** | 原verified回归：supported npm activity真实通过（commands/man/registry段），真实Web commands组等23全过，TUI通过；桩/真实分层仍由独立报告记录。 |
| IC-CAP-03 | **blocked** | supported npm refinements/activity会话恢复/标题/基础fork真实PASS，Web相关组PASS；Desktop /clear /exit /sessions等E2E无证据。 |
| IC-CAP-08 | **blocked** | supported npm refinements/activity轨迹/导出/存档PASS，Web reports等组PASS；Desktop五种下载/轨迹入口与真实Desktop ZIP核对无证据。 |
| IC-CAP-09 | **blocked** | supported npm configuration/activity模型/Agent/MCP真实PASS，Web extended/admin过；Desktop表单增删/陈旧错误/凭据不回显E2E无证据。 |
| IC-CAP-10 | **blocked** | 真实iCode子Agent DSH工具批准/拒绝/release/嵌套测试 supported npm全过、Web tools过；真实DSH工具注册表元数据/默认暴露面/each-ask guard hook无证据，且/ tools默认清单未对照。F-08。 |
| IC-CAP-12 | **blocked** | supported npm native工作区roots :147含真实并发PASS、Web entries/layout过；Desktop工作区Edit/Folder flow E2E无证据。 |
| IC-CAP-13 | **blocked** | supported npm native/activity/configuration视觉/附件PASS，Web media/extended等过；Desktop上传/图片引用/视觉回放E2E无证据。 |
| IC-CAP-15 | **fail** | ownership交接/refinements真实PASS、TUI过；真实`terminal.test.js` PTY在受支持Node失败（F-05）。 |
| IC-CAP-16 | **pass** | supported npm activity10/10、ownership迁移后、workflow嵌套真实PASS（含实时待办/sub_agent/sleep/400/429 retry-abort）；真实Web activity/tools等23过。未独立重写子Agent测试，归实际回归复跑证据。 |
| IC-CAP-20 | **fail** | supported npm configuration/support设置真实PASS；但85字段集合未锁定仍>=83（F-06），Desktop热更新/视觉E2E无证据。 |
| IC-CAP-25 | **pass** | supported npm support/refinements/activity/ownership数据归属/迁移/所有权真实PASS；TUI真实0.43过。跨客户端并发等独立后续行不在本行。 |
| IC-CAP-26 | **fail** | 真实Web23/23 PASS；真实Desktop Electron入口FAIL（F-04），合同要求23+Desktop+截图/几何断言。 |
| IC-DETAIL-01 | **blocked** | 后端native/activity/configuration视觉附件/引用PASS，Web media/editor/extended过；Desktop输入/评分/工具附件展示E2E无证据。 |
| IC-DETAIL-02 | **blocked** | TUI功能键真实PASS、Web浏览器多组F键过、boot源码shortcuts守卫存在；真实Desktop F1..F12转发/恢复/缺失降级无成功证据。 |
| IC-NATIVE-TUI-01 | **pass** | `node tests/tui.js`真实0.43.0退出0含四段完成；完整full `entry-tui PASS`受支持Node11.3秒。 |
| IC-CMD-01 | **pass** | supported npm activity `/new`真实语义通过；Web commands/navigation真实全过；原verified行未见回归。 |
| IC-CMD-02 | **blocked** | supported npm activity/native clear真实后端PASS（clear confirm实际）；Web队列/扩展部分过；Desktop /clear E2E与PTY/上传缓存清理无证据。 |
| IC-CMD-03 | **blocked** | Web installed/standard等切换/exit测试通过；后端保留策略回归过；Desktop /exit与恢复E2E无证据。 |
| IC-CMD-04 | **pass** | supported npm activity `/resume`真实通过（含命令测试）；Web queue/sessions搜索恢复相关全过；原verified保持。 |
| IC-CMD-08 | **blocked** | supported npm refinements/activity会话元数据/搜索/恢复PASS，Web search/side等组过；Desktop归档/删除/刷新E2E无证据。 |
| IC-CMD-11 | **blocked** | native工作区真实后端PASS、Web entries/layout过；Desktop /workspace面板全流程无证据。 |
| IC-CMD-12 | **blocked** | supported npm native chdir真实PASS；Web相关过；Desktop /chdir切换/MRU完整E2E无证据。 |
| IC-CMD-14 | **blocked** | supported npm activity/search折叠历史/队列PASS，Web布局/queue过；Desktop /fold分组交互/动画无证据。 |
| IC-CMD-18 | **blocked** | supported npm configuration/activity模型选择/发现/凭据不回传PASS，Web extended/admin过；Desktop /models面板E2E无证据。 |
| IC-CMD-20 | **blocked** | supported npm configuration/activity真实Agent面板/切换PASS，Web extended/admin过；Desktop /agents E2E无证据。 |
| IC-CMD-21 | **pass** | supported npm activity reload真实PASS；Web编辑后重载/投影相关组过；原verified行未见回归。 |
| IC-CMD-24 | **fail** | 真实设置后端/审批即时项回归通过；精确85字段未锁（F-06），Desktop设置面板/手机布局E2E无证据；P1 gap未关闭。 |
| IC-CMD-25 | **pass** | supported npm configuration/activity真实插件生命周期安装/授权/卸载通过，Web admin真实插件流程过；原verified未见回归。 |
| IC-CMD-28 | **blocked** | supported npm activity `/man`28命令/正文真实PASS；Web commands/entries过；Desktop /man滚动/搜索E2E无证据。 |
| IC-EXT-05 | **blocked** | tools/ownership/workflow真实夹具/DshTools单元与Web tools过；真实DSH Tool.listTools对照/默认零泄漏/guard hook无证据，F-08。 |
| IC-ARCH-01 | **pass** | 独立真实iCode `backend/info`：ok=true、installed=expected0.43.0、supported[0.43.0]、total≥300、failed0全check.ok；supported npm refinements `compat.py`真实0.43探针+模拟缺模块/属性/签名/返回类型failclosed通过；compat.test handshake unit通过。保留：旧/未来整进程实装与顶层Python崩退出文案仍非真机证据，见剩余风险。 |
| IC-ARCH-04 | **pass** | supported npm native `workspace roots...`真实iCode并发：20循环、正反启动顺序、fork incl atSeq × updateEnvironment/rename，5秒race全过、会话数n+2、backend/info兼容ok；t7澄清旧代码是编辑直接失败而非永久死锁，但加固后行为实测通过。 |

### 5.2 DSH / baseline 范围（24 行）

| P1 ID | 状态 | 证据 / 原因 |
| --- | --- | --- |
| BASE-05 | **fail** | 独立bounds/拒绝PASS；受支持Node24.22.3严格offline/full确实运行，但full exit1（PTY/Desktop红）。Node26.13.1 native未执行。合同要求同两版本full全绿，未达标。 |
| BASE-06 | **fail** | CLI错路径/旧0.2.3-alpha.1/未来0.5.0独立拒绝PASS；但Client对可选/内部形状缺失的降级反例失败（F-01），旧/未来真实DSH/缺tools等隔离加载未做；前向兼容边界未满足。 |
| DSH-INT-05 | **fail** | 独立loader缺失/畸形抛错（F-02）；真实Web正常装载过但缺降级。 |
| DSH-INT-06 | **fail** | engines.node未降、ws锁定、独立范围PASS、24.22严格offline PASS；但同版本native full红且Node26未验，npm ci受支持无EBADENGINE未在t8单独记录（系统npm仅告警），整项未达。 |
| DSH-INT-10 | **fail** | Host inject仅webServer/connection、独立无可选tools apply PASS、真实Web23过；但Client可选contextMenus/sidebarRightTabs/commandUi形状缺失抛错（F-01），P1-01未全。 |
| DSH-INT-11 | **blocked** | tools单元6项、ownership/workflow真实测试工具执行/拒绝通过、Web tools PASS；真实ctx.tools.getAll默认元数据/ToolFailure/真实附件服务未按合同记录。F-08。 |
| DSH-INT-12 | **blocked** | 独立元数据过滤单测（实现者）+真实夹具显式allow；无真实DSH Tool.listTools vs默认/tools零泄漏实测。F-08。 |
| DSH-INT-13 | **blocked** | native视觉/工具图片真实回放、activity images、测试工具文本通过；真实测试工具返回图片/文件/offloaded及readImage/readFileStream真实宿主回传无证据；t6自述未验。 |
| DSH-INT-14 | **blocked** | 真实Web23打开视图/核心交互通过、client路由auth/CSP单测；未在真实HTTP上独立探测/dsh-icode-view头/CSP与readResource缺失降级；Desktop未达。 |
| DSH-INT-15 | **blocked** | 真实Web事件流/大帧场景由浏览器组间接使用；无独立WS客户端owner/鉴权/非法owner/registerUpgrade缺失测试。 |
| DSH-INT-16 | **blocked** | 真实Web媒体/文件RPC流程过；24MiB边界、非法JSON、非owner、multipart原始响应没有独立实测。 |
| DSH-INT-18 | **blocked** | `client.test.js` owner/guest注入与静态boot可解析、独立Host版本路由注入owner通过、真实Web样式脚本加载过；Desktop owner实际注入显示无成功证据，严格整行不升级。 |
| DSH-INT-19 | **blocked** | Web23中设置/账号/插件/连接器/终端等场景过；7个壳层stub与0.4前端逐字段对照/明确不支持提示未完成，t6自述静态假帧，F-09。 |
| DSH-INT-20 | **blocked** | 真实Web文件树/预览等通过；workspaceFiles本地list/search/read/stat/readBytes/changes与hostId非local拒绝/缺失服务诊断未逐项独立实测。 |
| DSH-INT-21 | **fail** | 终端依赖解析可读错误单测PASS，但真实PTY在受支持Node失败（F-05）；不能只凭降级提示通过。 |
| DSH-INT-22 | **fail** | 真实TUI交接参数fixture通过、Web handoff组过；真实Desktop/受支持Web PTY创建输入中文/缩放/退出码/清理未通过（终端test fail）。 |
| DSH-INT-23 | **fail** | 真实worker驱动77项通过、bad python诊断/路径有回归；但合同验收写真实npm test 71/71（当前78项，77/78），完整node门禁仍失败，worker生命周期/崩溃恢复另归Wave2。 |
| DSH-INT-24 | **blocked** | 真实iCode夹具批准/拒绝/release/嵌套执行一次通过；真实DSH each-ask/guard/hook日志与执行次数、真实ToolFailure/超时/多定义冲突无证据。F-08。 |
| DSH-INT-26 | **fail** | Client可选形状缺失反例抛错（F-01）；Host侧独立通过不能补Client侧必需诊断。 |
| DSH-INT-27 | **fail** | 真实Web23组含15类slot外观/快捷键等通过；真实Desktop entry失败，Full要求两层；无逐slot删除/改名降级诊断完整证据。 |
| DSH-INT-34 | **blocked** | 真实Web用户路径23过且boot有反向拒绝名单；未按合同逐RPC遍历记录结果、7stub逐字段、owner/24MiB/ZIP等完整验证。F-09。 |
| DSH-INT-37 | **blocked** | 真实Web layout/surfaces主题语言字号偏好等过；真实Desktop主题语言同步与configForms/sidebarRight缺失降级未验证；视觉令牌完整归Wave2。 |
| DSH-ECO-01 | **blocked** | 真实Web切后端/DSH原标签并行/缺iCode等组过；真实Desktop DSH原标签会话保护/数据前后哈希、worker崩溃回DSH未全。Desktop本轮在打开原标签侧栏即失败。 |
| DSH-ECO-02 | **blocked** | 无真实DSH each-ask/guard/hook执行日志；只有iCode侧审批夹具与DSH工具单测，无法证明Host未执行/仅执行一次；F-08。 |

> 未列入 Wave1 必达的 P1（roadmap 明确归 Wave2A/2B）：`BASE-07`、`IC-CAP-18`、`IC-CAP-24`、`IC-EXT-11`、`IC-ARCH-02`、`DSH-OPS-02/03/08` 共 8 个，不作为本次 t8 必达判定；其矩阵状态仍开放，不能因本报告未列而视为通过。Wave1 范围共 64 P1 −上述8 =56。

## 6. 门禁判定与后续

roadmap `RM-V1-01` 退出条件：受支持 Node24.22.3/26.13.1 Windows runner `full exit0`、无SKIP、node tests全过、TUI、browser23/23、desktop PASS；Wave1 P0 0开放、Wave1 P1全部通过；远端offline四job与native job绿；证据绑定HEAD；否则 t8/t9 failed、禁止进入Wave2。

实测：full（受支持24.22.3）退出1，无SKIP但 `npm-test`（terminal fail）与 `entry-desktop` 真失败；Node26 native未执行；远端未执行；P0 7 fail+19 blocked，P1 14 fail+36 blocked。**因此 t8 判定 FAIL；不得进入 Wave2 或发布，不得修改矩阵把未验证行静默标 verified。** 后续建议优先：修 F-01/F-02 Client守卫、F-03 diff period、F-04 Desktop真实外壳按钮/流程回归、F-05 PTY模块锚点；再补 F-06 精确字段锁与 F-08/F-09 真实宿主合同测试，最后在专用runner执行两Node矩阵与远端证据链。

## 7. 剩余风险与限制

- 本报告没有修改产品实现，不保证发现的缺陷已关闭；所有 fail 以当前 HEAD 可重复测试为准，由后续实现/审查任务修复并复验。
- 浏览器通过组是既有真实测试对真实 DSH Web/Chrome/iCode 的宽覆盖；未做真实 iframe 对全部私有访问点/缺单个导出/stub帧逐字段的穷尽测试，不能推导 P0-04 全路径通过。
- 真实 Desktop 仅走到首轮安装/重启与 DSH 原标签一次对话，其余 Desktop 细节未被失败后的代码执行；任何依赖 Desktop 的 blocked 行均无隐式通过。
- 旧/未来 DSH/iCode 安装实机降级、iCode顶层Python未来导入失败整进程可读诊断、付费 RSI/远程第三方服务/系统通知声音、macOS/Linux 不在本次已验范围。
- 探索性观察（未作为阻塞断言，交后续评估）：真实 iCode fork 子会话 `copy` 含被编辑历史，但 `rollbackPlan` 对子会话返回 `target:1, paths:[], files:[]`；合同未明确要求分支内回滚，本任务未将其判 P0 失败，也未放宽主用例对源码会话回滚/分支独立的已验证断言。
- 本任务独立新增测试有 10 个预期失败（8 Client/静态 +1 diff period +1 settings锁），故意使 `--suite wave1` 非零；这是缺陷复现而非测试基础设施故障。`--suite offline` 不运行这些重型失败项，保持 t4 原离线接口语义，不误绿原生/合同门禁。
- `scripts/ci/verify.mjs` 新增 `--suite wave1`，原 `offline`/`full` 调用兼容；`full` 的 npm 调用改为等价 `npm run test`，修复临时官方 Node 发行中 npm 无 `test` 简写时无法启动产品测试的 harness 兼容问题，不改变被测脚本内容。t4 的 `docs/compat/CI.md` 未在 t8 可写范围，新增 suite 的用法记录于本报告与 `--help`，后续 release-ops 可合并回 CI 指引。
- 证据日志为本机临时运行产物（未入仓），不包含凭据；测试仅使用回环模型、临时目录和公开路径/版本。未输出或写入任何 token/密码。

## 8. 复核命令

```powershell
# 0) 必需离线（系统 Node 24.12 诊断，不声称受支持）
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline

# 1) 独立 QA 合同复现（默认系统 Node；真实 iCode 原生用例不依赖 DSH Web）
node --test --test-reporter=spec tests/compat/wave1-platform.test.js tests/compat/wave1-client-guards.test.js
node --test --test-reporter=spec tests/compat/wave1-icode-native.test.js
node scripts/ci/verify.mjs --suite wave1              # 预期退出1：独立缺陷复现

# 2) 受支持 Node + 真实原生（需本机已安装 Desktop/iCode/Playwright/Chrome）
$env:PATH = '<official Node v24.22.3 directory>;' + $env:PATH
$env:PLAYWRIGHT_MODULE = '<playwright-core directory>'
$env:CHROME_PATH = '<Chrome executable>'
npm run test                                           # 78: 77 pass, 1 terminal PTY fail
node scripts/ci/verify.mjs --suite full --require-supported-node  # 预期退出1，见§9
```

路径占位符不在仓库中硬编码；版本与形态以 `findCliInfo()`、`uv tool list`、`findDesktop()`、`sys.version`/`iCode-TUI` 元数据日志为准。

## 9. 最终文件集实测补记与运行产物

### 9.1 最终文件集（含三份独立测试、verify 改动与本报告）离线与合同套件

系统默认 Node v24.12.0（显式不支持，仅诊断）：

| 命令 | 退出码 | 实际 Summary / 计数 |
| --- | ---: | --- |
| `node scripts/ci/verify.mjs --suite offline` | **0** | `passed 8, failed 0, warnings 1, skipped/blocked 0`；`node-policy WARN` 是唯一警告。`static-js` 74 文件、`static-python` 33 文件；`package-build` 213 ZIP entries、`package-artifacts` 212 tgz 成员安全且核心齐；两次构建 `dist/dsh-icode-0.3.0.sha256` 完全相同；`tests-core` 11/11（client4+tools6+compat1）；`tests-ci` 9/9。 |
| `node scripts/ci/verify.mjs --suite wave1` | **1** | `passed 8, failed 3, warnings 1, skipped/blocked 0`；前8项离线/PASS+node WARN，新增三个独立 check 均 FAIL：`wave1-client-guards` tests10/pass3/fail7、`wave1-platform-contracts` tests8/pass6/fail2、`wave1-icode-native` tests5/pass4/fail1（约27秒）。失败名已缩略列在行内，均为 §3 findings 可复现缺陷，不是环境 SKIP。 |

`wave1` 退出非零是预期验证结论；`offline` 仍按原接口返回0，二者不混用、不误绿。

### 9.2 修补后的完整 harness（受支持 Node 24.22.3，第二次实际运行）

命令：`node scripts/ci/verify.mjs --suite full --require-supported-node`，环境同 §2.2。最终结果：**退出 1；`passed 11, failed 2, warnings 0, skipped/blocked 0`；`Result: FAIL`。**

| 检查 | 第二跑结果 | 耗时 | 说明 |
| --- | --- | ---: | --- |
| 离线9项 | 全部 `PASS` | 约 9 秒 | 当时快照为 74 JS、33 Python、212 ZIP entries / 211 tgz 成员（本报告尚未加入打包快照；加入后最终 offline 为 §9.1 的 213/212）。 |
| `npm-test` | **FAIL** | 207061ms（Node 报告 `duration_ms 206646.8787`，约3分27秒） | `tests 78, pass 77, fail 1, skipped 0`；唯一 `tests/terminal.test.js:7` 真失败，F-05；不再有第一次的 npm 简写 harness 错误。 |
| `entry-tui` | **PASS** | 10467ms | 真实 iCode0.43 TUI 退出0并报 `TUI reference complete`。 |
| `entry-browser` | **PASS** | 535576ms（约8分56秒） | 真实 DSH Web0.4.0-rc.2+Chrome+iCode0.43，`Browser suites passed 23/23`、退出0。 |
| `entry-desktop` | **FAIL** | 38133ms | 再次真实启动 `DSH Desktop 0.4.0-rc.2`，同样首轮安装成功、随后 `tests/desktop.js:223`/`:384` 超时；与第一跑一致。 |

直接 `npm run test`（同一受支持 Node）另外两次实际结果均为 77 pass /1 fail：`duration_ms 213315.9382` 与 harness 第二跑内 `206646.8787`，失败名相同，未见 flake 使 terminal 转绿；其余77项两跑全过。所有临时输出日志位于验证期间系统临时目录/任务日志，不提交二进制证据或凭据；版本、命令、失败位置与断言均在本报告可复核。
