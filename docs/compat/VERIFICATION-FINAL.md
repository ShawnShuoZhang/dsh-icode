# dsh-icode 最终独立兼容性矩阵验证（t12 / QA）

日期：2027-01-01 07:06–07:51（Asia/Shanghai）。验证对象：**HEAD `b196abc16fd2b5a1d3f30cd54764cce406805125`**（Wave 2A `a5506a4` + Wave 2B `b196abc`；t12 起始工作树 `git status --porcelain` 为空）。远端 `origin/main` 在验证期间由 owner 推送至同一 `b196abc`（`git fetch` 后本地 tracking 与 `git ls-remote` 一致），本任务未推送、未改产品。本任务只新增/修改允许路径：`tests/compat/wave2-final-regression.test.js`、`tests/compat/probe-real-safe-mode.mjs`、`scripts/ci/verify.mjs`（仅把独立回归接入 wave1 分类，接口/offline/full 分类不变）、本报告。未改 `src/`、`backend/`、既有 `tests/*.test.js`/fixtures、`package.json`、合同/矩阵/路线/README/其他 owner 报告；既有断言零放宽，产品缺陷只报告不修。

## 0. 最终结论

**判定：FAIL（验证未通过；不得进入发布/BASE-09，不得称“完美兼容”）。**

本轮真实发现 **合同内 P1 产品缺陷**，并存在 **P0 最终托管 native 证据缺口** 与多项未闭合 P2；按任务验收“任何 P0 失败或合同内未关闭 P1/P2 即未通过”，不能以既有全绿套件或旧 Wave1 结论覆盖。

| 范围 | pass | fail | blocked（证据缺口/受控未闭） | 合计 |
| --- | ---: | ---: | ---: | ---: |
| P0 | **23** | **0** | **3**（BASE-03/04/09） | 26 |
| P1 | **60** | **2**（IC-CAP-02、IC-CMD-28） | **2**（DSH-OPS-02、DSH-OPS-08） | 64 |
| P2 | **52** | **5**（IC-CMD-10、IC-ENV-01、DSH-INT-39、DSH-OPS-09、DSH-OPS-11） | **7**（IC-ARCH-07、DSH-INT-09/35/36、DSH-ECO-04、DSH-OPS-07/10） | 64 |
| 全矩阵 | **135** | **7** | **12** | **154** |

说明：矩阵 `status` 字段仍是实现前计数（`verified33/partial65/gap49/unverified7`）且本轮禁止修改；上表是 QA 按合同 target/验收与**本轮真实证据**给出的最终判定，不是把旧 `partial/unverified` 自动转 verified。标注“受控/显式降级/合同边界”的 pass 只表示其证据满足矩阵明示边界，不代表完整英文、付费 RSI、已登录账号、300s 实等或全平台已实测。

### 0.1 阻塞 findings 摘要

| ID | 严重度 | 合同项 | 结论与复现 |
| --- | --- | --- | --- |
| **F-01** | **high** | P1 `IC-CAP-02`、`IC-CMD-28` | **真实 `/man` 两行正文为空。** 真实 iCode 0.43 `backend/commands.manuals()` 返回 28 行，其中 `workflow`、`help` 的 `body` 只有 `"\n"`；真实原生 `man_page` 为 `None`。已有 `tests/activity.test.js:298-302` 用 `assert.ok(c.body)`（空白换行是真值）造成假绿。QA 独立 `tests/compat/wave2-final-regression.test.js` 用例 `FINAL-W2-Manual REPRO` 与 `wave1 --suite` 实际非零退出。见 §4.1。 |
| **F-02** | **high（门禁证据）** | P0 `BASE-03`、`BASE-04` | **最终 b196 没有托管原生 job 结果。** GitHub API：b196 push run `53053022968` 四离线 job success，native job `164279685514` **skipped**；最新 workflow_dispatch 仅 `53028922738` head `0c3c8cc`（早于 Wave2 两个实现提交）success。本地 Node24/26 full 全绿不能冒充托管最终 SHA 成功。见 §3.7。 |
| **F-03** | **medium** | P1 `DSH-OPS-02`、`DSH-OPS-08` | **W2 P1 两项未闭合。** `DSH-OPS-02` 只实跑 first-run install/重复 install/remove；没有“旧其他目录 link 已安装 → desktop install 升级新目录”的隔离实测。`DSH-OPS-08` QA 独立实测了两 OS 进程的 `view.json` 锁（通过），但真正同时 Desktop+Web 或同 Web 两上下文并发同会话 `inUse`/终端/队列/视图端到端从未执行，WAVE2 报告自承未做。见 §4.3。 |
| **F-04** | **medium** | P2 `DSH-OPS-11`、`IC-CMD-10`；`IC-ENV-01` | **英文 UI 未实现，仅元数据声明回退；用户文档/计数仍停在 Round5。** 独立扫描：`en.meta.title/description` 英文但 `en.meta.detail=docs/DETAIL.md` 仍为中文、`fallback=zh-Hans`；源文件仍有大量硬编码中文（`src/boot.js` 751 个汉字字符、`client.js` 1279、`views.js` 1918、`support-ui.js` 581、`management-ui.js` 742、`panel.js` 362）。README/ACCEPTANCE 仍写 Round5 产品 `0c3c8cc`、静态 85 项，当前实际 npm104、最终文件集包 261 ZIP 前/262 ZIP 后；矩阵固定 71/85 口径也未被 t15 同步。见 §4.2、§4.4。 |
| **F-05** | **medium** | P2 `DSH-OPS-09` | **安全模式功能可用但诊断被清空/误归因。** QA 新真实 probe `probe-real-safe-mode.mjs`：启用 `DSH_ICODE_SAFE_MODE=1` 后 boot integration 有安全模式提示、终端可读拒绝、工具禁用/零泄漏、DSH 原 Agent 与 iCode 原生聊天可用；但真实 `session/tools` 后 `bridge.problem=""`、`bridge.mode="explicit-allow"`、`bridge.summary="DSH 工具桥已关闭（config.tools.enabled=false）"`（配置明明是显式 allow 且因安全模式关闭）。根因 `src/tools.js:153-154 catalog(){this.problem=''}` 清掉了 `src/index.js:150-152` 的安全模式 note。见 §4.5。探针实际 exit1。 |
| **F-06** | **medium** | P2 `DSH-INT-39` | **非 localStorage 存储隔离未实现。** 独立源审查只确认 localStorage 前缀与 boot `sessionStorage` 的 `dsh-icode.active` preference key；IndexedDB/cookie/Service Worker 没有隔离实现/真正跨 DSH/iCode 写入对照，矩阵 notes 明言缺口，Wave2 未改。见 §4.6。 |
| **F-07** | **medium** | P2 `IC-ARCH-07`、`DSH-INT-09`、`DSH-INT-35/36`、`DSH-ECO-04`、`DSH-OPS-07/10` | **证据缺口（非已证产品失败）。** OS 系统弹窗/TUI launch 实机；真实 Cordis `Config.listConfigs` schema/配置页/`/tools` 来源；浅/深×字号×宽度完整截图/几何/对比度矩阵；真实 DSH hooks/skills 与 iCode 双向资源对照；双窗口恢复/发送前草稿/sessionStorage 探针，均未执行；Wave2 报告自述或仅静态/单元证据。见 §4.7。 |

**诚实区分**：本轮本地**没有观察到 P0 产品功能失败**：官方 Node24.22.3 与 Node26.13.1 full（b196 产品/测试）都 exit0 13/13，npm104/104；真实 iCode-TUI、真实 Web23/23、真实 Desktop 全场景、真实 PTY 全过。FAIL 的直接产品证据是 F-01（P1 真实行为）与 F-05（P2 真实行为）；P0 是托管最终证据未取到，其他 P1/P2 为合同要求未执行或 Wave2 明确未实现。

## 1. 环境与版本（独立读回）

- 主机 Windows x64；仓库 `D:\dsh-icode`；workspace 新 `HEAD=origin/main=b196abc16fd2b5a1d3f30cd54764cce406805125`。
- 系统默认 Node **v24.12.0** / npm 11.6.2（不满足 engines，只用于必跑 offline/wave1 的诊断 WARN，不当受支持证据）。
- 官方 Node **v24.22.3**：`/tmp/t4/node2422/node-v24.22.3-win-x64/node.exe`，npm11.19.1；官方 Node **v26.13.1**：`/tmp/t4/node2613-full/node-v26.13.1-win-x64`，npm11.20.0。
- 真实 iCode-TUI：`icode.exe --version` = **0.43.0**；uv Python `Scripts/python.exe` = **3.14.9**，`importlib.metadata.version('iCode-TUI')=0.43.0`；`DSH_ICODE_PYTHON` 用于真实运行时/独立回归。
- 真实 DSH：`scripts/dsh.js findCliInfo()` = bundled **0.4.0-rc.2**，`D:\Users\Shawn\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd`；`findDesktop()` = `...\DeepSeek Harness.exe`；Playwright-core1.66.1 + 本机 Chrome（探针既用配置）。
- `package.json`：`dsh-icode@0.3.0 private type=module`，engines `node ^24.22.3 || >=26.13.1`、`dsh 0.4.0-rc.2`，仅依赖 `ws 8.23.4`。

## 2. 本轮 QA 文件与可重复性

- `tests/compat/wave2-final-regression.test.js`：**QA 独立** 10 用例（9 pass / 1 fail），不复用实现者 wave2 测试断言/夹具主体；覆盖 Config schema、入口 Node/profile 拒绝未写盘、cwd、package.py 真实所需源校验、theme fallback/locale 回退、两真实 OS 进程 view 锁竞争/stale、真实 iCode Python UTF-8/保留名/manual/29th命令补丁/view恢复/junction、真实 DraftEditors 停 >2s Vim/insert/17+ parked恢复/组合字符、安全模式终端 gate。命令：`node --test --test-reporter=spec tests/compat/wave2-final-regression.test.js`；系统 Node24.12 与官方 Node24.22.3 均 exit1 `tests10 pass9 fail1`（唯一 fail=F-01，刻意保留为缺陷复现）。
- `tests/compat/probe-real-safe-mode.mjs`：QA 新真实 DSH Web+Chrome+iCode probe，独立断言安全模式 boot 诊断、DSH 原 Agent 可用、iCode 原生聊天可用、工具零泄漏/enabled=false、终端命令可读拒绝；实际 exit1（唯一失败=F-05 bridge.problem 丢失，其余功能通过，输出 `REAL_SAFE_MODE_OBSERVED`）。
- `scripts/ci/verify.mjs`：仅 `WAVE1_CHECK_IDS` 追加 `'wave2-final-regression'` 并在 `runWave1` 运行该文件。原 CLI/`offline`/`full` ID/参数/故障注入/非零语义不变；`tests/ci/verify.test.js` 9/9 通过。由此 `--suite wave1` 对 F-01 真实返回 **exit1**；不是放宽门禁或让其跳过。未把新回归加入 offline/full（保持已测 off/full 13/13 阶段定义；其发现由 wave1 门禁负责，报告明确 disclose）。

## 3. 实际命令、退出码、结果与证据位置

> 临时原始日志保存在系统 `%TEMP%/t12-*.txt`（OS 临时目录；含 `t12-full-node24.txt` SHA-256 `8141393686fd790eccc811811b764247d804e5ce486923f823dc768eea7627b2`；其余摘要/关键行在下表与 §3.6–3.7 逐字摘录）。本报告即证据文件 `docs/compat/VERIFICATION-FINAL.md`。

### 3.1 最终必要离线（系统 Node24.12 诊断）

`npm ci --ignore-scripts --no-audit --no-fund` → **exit0**，`added 1 package`，仅 `EBADENGINE` 对系统 Node24.12 显式 WARN。

最终文件集（含 QA 新测试/probe；本报告写入前）`node scripts/ci/verify.mjs --suite offline` → **exit0**：`passed 8, failed 0, warnings 1, skipped/blocked 0`。
- `node-policy` WARN（显式：Node24.12 不满足 engines）。
- `static-manifest` PASS；`static-js` **95** 文件；`static-python` **40** 文件（解释器系统3.12.2，仅静态 AST）。
- `package-build` **261 ZIP entries**；`package-artifacts` **260 tgz** 安全/必需成员、ZIP头、2/2 SHA-256、package.py ZIP内容一致；`package-reproducible` 第二次仍261、两次 `.sha256` 清单逐字节一致。
- `tests-core` **16/16**（client/tools/compat/review-fixes）；`tests-ci` **9/9**。
- 最终报告写入后重跑离线新增1成员（见 §8）：实际 **262 ZIP / 261 tgz**，两次sha一致、exit0、passed8 failed0 warnings1。产品/实现者 npm 测试数不受 QA 文档/独立测试增加影响。

### 3.2 `wave1` 最终套件（系统 Node24.12，诊断）

`node scripts/ci/verify.mjs --suite wave1` → **exit1（真实 FAIL）**：`passed 13, failed 1, warnings 1, skipped/blocked 0`；结果 `FAIL`。
- offline9项全 PASS（其中 static-js95/package261）。
- `wave1-client-guards` 13/13 PASS；`wave1-platform-contracts` 8/8 PASS；`wave1-icode-native` 5/5 PASS（真实 iCode，28688ms）；`wave1-evidence` 10/10；`wave1-transport-faults` **18/18**（Wave2新增 W2-R-02 等，t39后续+W2）。
- `wave2-final-regression` **FAIL**（11911ms）：`tests 10, pass 9, fail 1`，failing = `FINAL-W2-Manual REPRO IC-CAP-02/IC-CMD-28: every one of the 28 real iCode manual rows must have a non-whitespace body`。这是最终门禁对真实缺陷返回非零的直接证据。
- 独立文件在官方 Node24.22.3 同结果（§0.1 F-01）。Round5 曾 `wave1` exit0/13项，现在因独立 F-01 回归而红；不将旧绿冒充最终通过。

### 3.3 官方 Node24.22.3 完整 `full --require-supported-node`（b196 产品/测试）

命令（PATH/PLAYWRIGHT_MODULE/CHROME_PATH）运行于仓库，退出 **0**；`passed 13, failed 0, warnings 0, skipped/blocked 0; Result PASS`。此进程在 QA 新增 `tests/compat` 文件/**verify接线前**启动，加载的是 b196 的 `src/backend/tests scripts` 与实现者 `tests/*.test.js`（不含 QA 独立文件，不影响产品/实现者测试数）；最终文件集离线另见 §3.1。
- `static-js`93、`static-python`40；`package-build` **259 ZIP**、258 tgz、两次sha一致；`tests-core`16、`tests-ci`9。
- `npm-test` PASS **263099ms**：`tests104 pass104 fail0 skipped0`，Node `duration_ms 250405.4398`。真实 iCode 0.43 驱动全量 native。包含 Wave2 真实行为：`W2/P1-05`真实编辑器停2s/park17/组合emoji 5004ms、`W2/P1-09`真实超时/取消/发现 ceiling 6950ms、`W2/P2-12/13/14/19`真实工作区身份/view恢复/UTF-8/附件边界 3844ms、`W2/P1-10`两路径答题校验 8912ms、`W2/P2-15`真实workflow 9794ms、`W2/P2-20/21`续写/模式 13831ms、`W2/P2-19`SIGKILL恢复 15514ms、`W2-R-05`直接RPC拒绝 3433ms；`W2/P2-01/P1-07/P2-05/P2-02/P2-03/P2-04/P1-06/P2-07` 共10项通过。注意 W2/P2-03 通过文案本身承认回退；activity `assert.ok(c.body)` 对空白假绿未被这些实现者测试发现。
- `entry-tui` PASS **11414ms**：真实 iCode TUI `TUI reference complete`。
- `entry-browser` PASS **555964ms**：真实 bundled DSH Web 0.4.0-rc.2 + Chrome + iCode，**Browser suites passed 23/23**，无Failed。23组均PASS：standard29s、installed30s、missing-icode8s、extended28s、admin43s、blank16s、media17s、activity24s、surfaces23s、navigation27s、reports39s、tools15s、support27s、editor24s、review20s、queue23s、commands31s、handoff27s、layout19s、entries18s、side22s、icons20s、tabs。
- `entry-desktop` PASS **80655ms**：真实 `DSH Desktop 0.4.0-rc.2` 全场景 exit0：
  - first-run profile and repeatable installation；
  - native buddy animation, XP, response and fixed composer；
  - fullscreen and native Ctrl+O draft editor；
  - separate DSH / native iCode models, tools, streams and workspace；
  - Desktop native caption, concurrent chat and approved plugin tool；
  - reload while pending, rejection and native chat continuation；
  - iCode-only Start tools, side tabs and drafts；
  - Desktop workspace file preview；sidebar browser on a loopback page；Desktop-bundled PTY；
  - native local file selection and iCode ZIP export；
  - restart, history, Ctrl+N isolation, native picker and DSH Ctrl+O；
  - unavailable Python fallback, removal, original Desktop restart and untouched Web profile。

### 3.4 官方 Node26.13.1 完整 `full --require-supported-node`（b196 冻结快照）

从 `git archive b196abc...` 解包到 `/tmp/t12-wt-b196`（先于 QA 新文件；产品/实现者测试字节相同），官方 Node26/npm11.20.0 `npm ci --ignore-scripts --no-audit --no-fund` → **exit0** `added 1 package`，**无 EBADENGINE**。命令：`cd /tmp/t12-wt-b196 && node scripts/ci/verify.mjs --suite full --require-supported-node`，结果：**exit0**；`passed 13, failed 0, warnings 0, skipped/blocked 0; Result PASS`。
- static-js93、static-python40；package-build **259 ZIP** / package-artifacts **258 tgz** 安全，两次构建 `.sha256` 清单逐字节一致；tests-core16、tests-ci9。
- `npm-test` PASS **257160ms**：`tests104 pass104 fail0 skipped0`，Node `duration_ms 256761.5852`（真实 iCode 驱动，Wave2 `W2/*` 真实用例与 Node24 同样全过）。
- `entry-tui` PASS **11213ms**：真实 iCode TUI `TUI reference complete`。
- `entry-browser` PASS **548860ms**：真实 bundled DSH Web + Chrome + iCode **Browser suites passed 23/23**（standard27s、installed30s、missing-icode8s、extended28s、admin44s、blank16s、media17s、activity24s、surfaces23s、navigation28s、reports39s、tools15s、support27s、editor24s、review20s、queue23s、commands28s、handoff25s、layout18s、entries18s、side22s、icons20s、tabs）。
- `entry-desktop` PASS **78958ms**：真实 Windows `DSH Desktop 0.4.0-rc.2` 全场景exit0，PASS行与§3.3相同（first-run/重复安装、buddy、fullscreen/Ctrl+O、双后端、native caption并发审批、reload pending/继续、Start工具/tabs、workspace preview、sidebar browser、PTY、native picker+ZIP、restart/history/Ctrl+N/Ctrl+O、Python fallback/remove/原Desktop重启/Web profile untouched）。
- 原始日志 `/tmp/t12-full-node26.txt` 350行，SHA-256 `b1c646e27e990640523639e1ec9a27700a59da537a5a339c6ff495d5fa47a424`。

因此两受支持 Node 在最终 b196 产品字节上均完整覆盖，不再引用 Round5 的旧 `0c3c8cc` 或 t23 `d3d19ae`。Node26 快照的 static-js93/package259 与最终含 QA 文件的95/261差异仅为 QA 新增证据文件；未污染产品结果。

### 3.5 QA 独立回归（真实/边界表）

| # | 用例 | 结果 | 实测要点/位置 |
| ---: | --- | --- | --- |
| 1 | Config DSH-INT-09 | pass | Config frozen、Standard Schema version1/vendor、undefined/null/{}→tools{}；非法 allow字符串/空/重复/类型/未知根与tools键逐项按 issue.path 拒；输入不重写、输出独立；`normalizedConfig` 可读抛错。为纯边界，不替代真实配置页（见 F-07）。 |
| 2 | Entry BASE-07/05/OPS03/05 | pass | `platformSupport` 仅win32；真实 `node scripts/start.js` 在系统24.12拒绝 Node，在诊断override下仍因 `DSH_PROFILE` 冲突/非法在写前拒绝；`node scripts/desktop.js install` 同样；DSH_HOME从未创建；darwin gate明确拒绝；profile helpers不落盘。 |
| 3 | Cwd DSH-OPS-05/INT-23 | pass | DSH_ICODE_WORKDIR 不存在抛错且不创建；文件型拒绝；有效目录生效；未设置非Electron返回 process.cwd()。 |
| 4 | Package INT-08/OPS-06 | pass | 真实Python加载 scripts/package.py，复制其 required_resources(root)=**241**成员到独立temp后 `validate_sources` 通过；删 `src/config-schema.js`、`locale/en.json`、`docs/compat/contract.md` 均报 `Missing required source resources` 含路径。自动发现保证现有资源全部入包，不要求可选报告必须存在。 |
| 5 | ThemeLocale INT-36/OPS10/11/12 | pass（扫描） | CSS全部私有 `--dsw/--dsh` var()读取均有fallback（≥60项），`data-windows-menu` 完全消失，titlebar token fallback存在，`light-dark()`保留；en/zh title/description/detail路径存在且language正确，en.fallback=zh-Hans、en.detail中文检测命中：证明“受控回退”而非英文完成。 |
| 6 | Lock DSH-OPS-08 | pass（仅锁） | 真实两个OS Python进程：holder持锁写 inside-locked，contender timeout0.08在毫秒级被拒且读 bytes 等于 inside-locked、未写；holder续写 last-writer-A 后退出，锁文件释放；独立stale 40s锁被回收并写当前PID后释放。证明view写序列化；不替代真实双Host（F-03）。 |
| 7 | SafeMode DSH-OPS-09 | pass（gate） | 独立 `Terminals(spy,{disabled:true})` command/create与stream/attach均在worker调用前可读拒绝，spy touched=0；正常构造disabled=false。为单元边界，真实UI由 §3.6 新probe补证。 |
| 8 | Backend IC-ARCH05/CAP23/UNICODE/ARCH03 | pass | 真实iCode Python：UTF-8尾对中文/emoji/ZWJ/组构字符串多预算严格有效且后缀/不超限；`media.safe_leaf`中和CON/aux/COM1/LPT9/CONIN$/CONOUT$/尾点空格，`resources.reserved_windows_name`对路径段严格正/负；真实NTFS junction identity等目标、不同目标不等；真实 `commands.manuals` 28条且模拟追加第29条不崩，使用真实native man block，新行 description回退“iCode 原生命令”、别名保留；真实 `Workspaces` 损坏view备份字节原样/内存8键完整/恢复合法JSON/未知合法键保留/原生history bytes不变，合法已知键混合类型时保留合法键、重置archived。观察：损坏首次落盘为 `{}` 待下次save写入完整键（低，不改变内存功能），未据为阻塞。 |
| 9 | Manual REPRO IC-CAP02/CMD28 | **FAIL** | 真实iCode Python `commands.manuals()` 28行按原生顺序；`blank=workflow,help`，两行body仅`\n`；见 F-01。 |
| 10 | Editor IC-CAP18/EXT11/CAP23 | pass | 真实 `DraftEditors` 使用实际iCode类：Vim normal停**2.15s**后x有效删除并保持normal/同一token/不接受文本；insert停**2.05s**后追加“Z中seed”并`:wq`仅accept草稿；显式close后过期；18编辑器并存16 active+2 parked，旧token恢复有效、最新token独立保留，跨会话/关闭token拒绝；组合 `é ❤️ 👩‍👩‍👧 👍🏽` 与中文按簇一次输入，不改模式。总耗时约4.9s。所有独立Python用 `PYTHONDONTWRITEBYTECODE=1`，没有新增 `__pycache__` 入包。 |

### 3.6 QA 本轮亲自重跑真实探针（受支持 Node24.22.3 + 真实 DSH/iCode/Chrome/Electron；不并发full）

| 探针（`node tests/compat/probe-real-*.mjs`） | exit | 秒 | QA本轮实际输出摘要 |
| --- | ---: | ---: | --- |
| engine-gate | **0** | 2 | `REAL_ENGINE_GATE_OK`：future99/old0.3 status1 bundles只base/web-app dependencies{} installed=false；current0.4.0-rc.2 status0 bundles含dsh-icode、deps link临时插件；真实用户 profile 哈希前后相同。 |
| default-tools | **0** | 14 | `REAL_DEFAULT_TOOLS_OK {"node":"24.22.3","items":[],"mode":"default-closed","allow":null,"runtimeDshTools":[],"modelDshTools":[]}`；比Round5旧`independent-metadata`已收紧。 |
| host-evidence | **0** | 22 | 8场景真实pipeline：iCode批准 `pre/guard/execute-wrapper-before/body/execute-wrapper-after/result` 全各1、receipts1；iCode拒绝 audit0；pre-execute deny→pre/result、guard deny→pre/guard/result、body无；agentless each-ask→pre/result APPROVAL_UNAVAILABLE body0；body throw `ToolFailure`到桥；真实非offload图片/文件、offloaded图片→`imageHostPath`摘要（非base64）audit含host-attachments。 |
| native-data-protection | **0** | 55 | `REAL_NATIVE_CROSS_PROTECTION_OK`：DSH持久10文件/iCode原生11+config，`dshChangedByICode=[]`、`icodeChangedByDsh=[]`、`icodeConfigChangedByDsh=[]`；DSH只改自身session/projcache；`REAL_NATIVE_WORKER_RECOVERY_OK` kill pid19512→respawn44232、persistedTurns1、nativeFilesBefore10 after13、continuedAfterRestart true；总 `REAL_NATIVE_DATA_PROTECTION_OK`。 |
| client-faults | **0** | 94 | `REAL_CLIENT_BASELINE_OK` uiPrimitives[]、Button真实forwardRef对象、more真实`<svg><use>`、back rootInert false panelHidden true pageErrors[]；`REAL_CLIENT_FAULTS_OK {exported371,keysSha256:"acca7fe5…",required37,singleExportRemovalsPassed37,allReturnedToDsh:true}`。 |
| boot-faults | **0** | 44 | 真实baseline transport keys fetch/streamBaseUrl、upload fetch、outerStorageKeys四键、outerICodePrefixedKeys[]、integrationFeatures[]；7故障 fetch-undefined/string、localStorage-undefined/throws/malformed、anchor-undefined/throws 全部READ_OK/pageErrors[]/DSH原键保持；`REAL_BOOT_FAULTS_OK scenarios7`。 |
| transport（t30/t38更新后） | **0** | 22 | `REAL_IFRAME_WS_OK sent12 received15`、10自动端；`REAL_TRANSPORT_OK attempts39 shared4 denied6 rpc13 stubs7`、stubShapeDiffs remoteAccess/follow[] pluginEvents/follow[]、baselineSlotDiagnostics0/crashes0、iframe slotDiagnostics0/crashes0；5不支持流（deviceHub/presence、account/watch、connectorAccounts/watch、cuaAccess/sessionApps、productAnalytics/watchPolicy）均显式error `gateway/invocation-unavailable`+请在DSH标签指引；owner/协议/24MiB/allowlist通过。 |
| interactions（t38新期望） | **0** | 106 | 15/15 `INTERACTION_CASE_OK`，`INTERACTION_AUDIT_OK`；`INTERACTION_SUMMARY` contract revision1 workerAllowlist159 startup39、cases15 attempts535 nativeSuccess131 deniedExplicit26 workerSuccess378 workerError0 nativeError0 unknown0 wsItems201 wsDisabledExplicit94 wsWorkerError0 wsOtherError0 violations0。覆盖设置/Agent/模型/远程/插件刷新/安装/Connectors官方+自定义+MCP添加导入/终端/目录/工作区编辑添加/归档/停止/重命名；真实worker异常0。 |
| host-eachask | **0** | 22 | `REAL_HOST_EACHASK_OK scenarios6 pageErrors0`：DSH原Agent真实UI允许一次→audit全pipeline receipt1、真实UI拒绝→pre/result APPROVAL_REJECTED receipts0；iCode原生批准→agentless桥执行DSH工具一次6阶段receipt1、拒绝Host0；桥each-ask无Agent→APPROVAL_UNAVAILABLE body0；iCode原生取消→无Host调用worker继续。 |
| host-approval-timeout | **0** | 18 | `REAL_HOST_TIMEOUT_OK`：受控fixture `DSH_ICODE_APPROVAL_ANSWERER=timeout:250` +真实DSH Agent each-ask → outcome cancelled elapsed250ms code APPROVAL_CANCELLED body0 receipts0，audit pre→approval-request→approval-answer→result；iCode `CHRYS_APPROVAL_TIMEOUT_SECONDS=1` → approval出现/Allow自动dismiss elapsed2201ms、hostAudit0/bridgeTrace0/receipts0、workerContinued true；pageErrors0。**生产300s未等满、fixture非生产UI，按D1/D2保留。** |
| desktop-faults | **0** | 63 | `REAL_DESKTOP_FAULTS_OK node24.22.3 desktop0.4.0-rc.2 totalPageErrors0`：真实Desktop外层基线descriptors frozen/configurablefalse；输出__DSH_TRANSPORT__/UPLOAD frozen；parent transport removed/reshaped-nonloopback/without-ownsHost三故障→可读notice+console诊断、回DSH、DSH原Agent可用；dshIcode.shortcut缺→唯一desktop.shortcuts诊断不造假桥；输出注入篡改防护/无法修复回退/冻结；预加载真实loader缺失仅VM残余。 |
| **safe-mode（QA新）** | **1** | 12 | `REAL_SAFE_MODE_OBSERVED`：boot integration `safeMode`诊断存在（安全模式已启用…）；DSH原Agent返回DSH OK；iCode原生对话返回 iCode OK；`session/tools` items0 enabled=false runtime.dsh_tools[] modelDshTools[]；终端environment请求可读拒绝“安全模式已启用…DSH终端依赖已关闭…DSH原标签…原生对话与双后端切换仍可用”；pageErrors[]。**唯一失败**：`bridgeProblem=""`、`bridgeMode="explicit-allow"`、summary误称config.tools.enabled=false，断言安全原因保留失败→exit1，见F-05。 |

所有既有11探针本轮 exit0；新safe-mode功能主路径通过但真实诊断缺陷 exit1。本轮探针安排不与full并发，未重现 Round4 手动时序 flake；不把旧轮日志冒充本轮。

### 3.7 GitHub Actions 独立读取（最终 b196 与历史分界）

只读 API `GET /repos/ShawnShuoZhang/dsh-icode/actions/runs?...`、`/runs/{id}/jobs?per_page=100`、`/runs/{id}` 与 `git ls-remote`：

- 远端 main 实际已为 **b196abc16fd2b5a1d3f30cd54764cce406805125**；push run **`53053022968`**：event push，head_sha=b196全SHA，status completed，conclusion **success**，created 2026-12-31T23:06:50Z，updated 23:07:30Z，URL <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53053022968>。5 jobs：
  - Offline (windows-latest, Node26.13.1) id164279683074 runner GitHub Actions1000000989 completed/success，install/offline各步 success；
  - Offline (ubuntu-latest, Node24.22.3) id164279683319 runner1000000991 completed/success；
  - Offline (windows-latest, Node24.22.3) id164279683349 runner1000000990 completed/success；
  - Offline (ubuntu-latest, Node26.13.1) id164279683372 runner1000000992 completed/success；
  - **Native acceptance (manual, hosted windows-latest or trusted self-hosted) id164279685514 conclusion=skipped，runner=null，steps=[]**。
- 同 Wave2 前序 push：a5506a4 run53051076325 completed/success 四离线job全success、native id164273381558 skipped；4897883 run53047033420 四离线success、native164260049653 skipped。push 工作流不运行 native（manual-only），所以最终与两个Wave2提交都没有托管 native 结果。
- `event=workflow_dispatch` 最新仅 **run53028922738**：head **0c3c8ccdad66343a2184d580b570b7ca486050c8**（Round5/t37，早于t39/Wave2），completed/success，native job164200243139 hosted runner GitHub Actions1000000956 success。它只可作历史解锁 BASE-03/04 在Round5；不能重标为b196/a550验证。无任何针对 b196 或 a550 的新 workflow_dispatch run。
- 原始 job log REST 下载此前403 `Must have admin rights to Repository`；本轮未再依赖旧留存 log。最终部署证据缺口按API事实报告，不把push离线success/旧native log说成b196 hosted native。

**结论**：BASE-04 的最终代码托管 native 证据未取到，BASE-03 的托管最终门禁未跑；本地双Node full全绿只证明产品行为与实现者套件，不消除P0最终证据缺口。

## 4. Findings 详细复现（P0/P1/P2）

### 4.1 F-01 high：`/man workflow`、`/man help` 正文实际为空（P1 IC-CAP-02 / IC-CMD-28）

- 合同：IC-CAP-02 target“/man 28条、body非空”；IC-CMD-28“全部28条主命令手册（body非空、别名显示）”；IC-CAP-02 当前原矩阵 `verified` 的行亦被本轮证据推翻为 fail。
- 真实复现（受支持环境真实 iCode Python3.14.9/iCode0.43；不涉及mock）：

```powershell
$env:PYTHONDONTWRITEBYTECODE='1'
& 'C:/Users/Shawn/AppData/Roaming/uv/tools/icode-tui/Scripts/python.exe' -c "import sys;sys.path.insert(0,'backend');import commands;rows=commands.manuals();print(len(rows));print([(r['name'],repr(r['body'])) for r in rows if not r['body'].strip()])"
# 实际：28
# [('workflow', '\\n'), ('help', '\\n')]
```

- 真实原生检查：`MainSlashCommandRegistry(actions=Metadata(),buddy=Metadata()).build()` 中 `workflow.man_page is None`、`help.man_page is None`；`backend/commands.py:99-126` `manuals()` 对无 `man_page` 返回 `"\n"`（拼接空blocks + 换行），未用 description 等生成非空正文。
- 独立的 `tests/compat/wave2-final-regression.test.js` 用例 `FINAL-W2-Manual REPRO...` 输出 `REAL_MANUAL_BODY_AUDIT 28 blank=workflow,help` 并断言失败；`verify --suite wave1` 因它 exit1。系统/官方Node24.22.3独立spec相同9/10 fail1。
- 既有假绿：`tests/activity.test.js:298-302` 只 `assert.ok(c.body)`；`"\n"` 为真值，故 npm104/104 与历史 Wave1 通过未覆盖真正可见正文为空。未改既有断言；QA新增非空白断言保留失败。
- 影响：两个核心原生命令的用户手册在iCode `/man` UI无说明正文；其余26条及29th命令扩展健壮性通过（独立测）。修复方向：对无原生man_page的命令生成可读本地化正文/fallback，或合同与测试明确允许这两条仅显示标题/描述；在当前合同文本下为未闭合P1。严重度high（真实用户可见合同功能缺口）。

### 4.2 F-03 P2：英文 UI 未实现（DSH-OPS-11 / IC-CMD-10）

- t11实现仅增 `locale/en.json meta.title/description/language/fallback`；真实en.meta：`title='iCode backend switcher'`、`description`英文、`detail='docs/DETAIL.md'`、`language='en'`、`fallback='zh-Hans'`；`docs/DETAIL.md`内容中文。源码硬编码汉字字符扫描（去注释前粗略计）：`src/boot.js`751、`client.js`1279、`views.js`1918、`support-ui.js`581、`management-ui.js`742、`panel.js`362；locale/en只有meta无UI字典。
- t10/t11报告明确不声称完整英文UI、只称受控回退；但矩阵target DSH-OPS-11“英文DSH locale下iCode界面、错误、插件详情页可读完整”，IC-CMD-10“iCode界面/错误/帮助与DSH外壳语言按选择切换并保持一致”，且contract/matrix本轮未增加接受该回退的条款/状态。真实full Web admin/layout等通过不回填未实现英文文案。
- 结论：DSH-OPS-11 fail、IC-CMD-10 fail（P2未闭）；en元数据与回退声明合格部分记入DSH-INT-02受控pass，不重复夸大。

### 4.3 F-02 medium：P1 证据/实现未闭合（DSH-OPS-02 / DSH-OPS-08）

- `DSH-OPS-02` 矩阵 target/acceptance 要旧目录已安装profile→`desktop install` 指向新目录，检查exit/profile package/junction/lock/patch与remove四类残留。当前 `tests/desktop.js:397-430` 真实执行 first-run install/重复install幂等/remove幂等/恢复原profile；`tests/launcher.test.js`只验DSH_HOME/Web不动与缺Desktop拒绝。`scripts/desktop.js:100-121` 有旧link非here则remove再add代码，但**没有实际构造旧其他目录已安装的测试/日志**，WAVE2-DSH §8仅陈述路径。P1合同未闭环→blocked；需隔离旧目录升级实测（不可只凭代码路径）。
- `DSH-OPS-08` target/acceptance明确同时Desktop+Web或同Web两浏览器上下文同会话并发发送/切换/终端，断言session/prompt inUse拒绝、view.json最终一致、终端/队列不串话、无损坏重连。Wave2只在 `backend/viewlock.py` 加view锁与 `Workspaces.save`接线，`W2/P1-06`用真实Python子进程测lock；QA独立§3.5#6又证真实两OS进程lock竞争/stale通过。然而两个真实Host/浏览器上下文并发整个矩阵从未运行，WAVE2-DSH §6自承“完整同时启动Desktop+Web两真实应用并发压测未在本任务执行；设计为view-only last-writer-wins…”。因此核心新写锁有真实证据，但P1端到端验收仍blocked。

### 4.4 F-04 P2：文档/计数口径过期（IC-ENV-01）

- `README.md:49,104,150`、`docs/ACCEPTANCE.md:3-10,17`、`docs/COVERAGE.md:3`、`docs/ENTRY-AUDIT.md:3` 仍声明当前验证为 Round5 产品/测试 `0c3c8cc`、HEAD`24f8e41`、npm82/82真实、静态85；实际最终 b196 产品含Wave2 新测试，锁Node24/26 full npm **104/104**；最终QA文件集离线 **262ZIP/261tgz**（前版261/260），static-js95、static-python40、tests-core16。
- 矩阵 IC-ENV-01 target字面仍要求“测试计数71、字段85并与matrix baseline一致”，但当前合同/历史实际85字段与104测试早已演化，t10/t11均把文档/最终计数留t15、未改矩阵/合同/README；本轮scope禁止动这些文件。因此不能给IC-ENV-01 pass；需t15发布准备以最终实际数字同步用户文档并处理矩阵历史验收计数（PS：85设置字段本身真实不变；变化的是测试总数/基线SHA/版本结论）。
- 严重度medium（证据链/口径，不是产品功能失败）；按最终验收P2未闭仍阻断“全部通过”。

### 4.5 F-05 medium：安全模式 bridge 诊断在真实 `/tools` 读取后丢失/误归因（DSH-OPS-09）

- 新 `tests/compat/probe-real-safe-mode.mjs` 真实启动 bundled DSH Web + iCode，spawn env `DSH_ICODE_SAFE_MODE:'1'`，fixture patch仍有 `tools.allow:[test_echo,test_media,test_media_offload,test_fail]`（故显式allow存在），真实Chrome：
  - boot integration：`[{feature:'safeMode',message:'安全模式已启用：DSH 工具共享、面板终端与 Desktop 快捷键转发已关闭；iCode 原生对话、双后端切换与 DSH 原标签仍可用'}]`；
  - DSH原Agent聊天返回 DSH OK；切iCode后原生聊天 `iCode OK`；pageErrors[]；
  - `session/tools`: `items=[]`, `bridge.enabled=false`, `runtime.dsh_tools=[]`，真实模型请求无dsh_工具；终端environment请求错误“安全模式已启用：iCode 面板的 DSH 终端依赖已关闭；请在 DSH 原标签使用终端，iCode 原生对话与双后端切换仍可用”；
  - **问题**：同响应 `bridge.problem=""`；`bridge.mode="explicit-allow"`（实际安全模式忽略allow禁用）；`bridge.summary="DSH 工具桥已关闭（config.tools.enabled=false）"`。源码 `src/index.js:150-152` 先 `new DshTools(...enabled:false)` 再 `tools.note('安全模式已启用…')` 设problem；但 `DshTools.catalog()` (`src/tools.js:153-154`) 每次开始 `this.problem=''`，而 `session/tools` 调用 catalog/status 时清空，最终真实的 `/tools` 面板和bridge status失安全原因。实现者 `tests/wave2-dsh.test.js W2/P2-07`只检查apply阶段warning/injection与Terminals gate，没有调用真实catalog后的status，npm104全绿漏检。
- 结论：安全模式核心功能（DSH原标签/iCode原生对话保留、工具和终端关闭、zero泄漏、boot诊断）真实通过；但bridge诊断可读性/模式/摘要合同未满足，P2 DSH-OPS-09 记 **fail**（not blocked；有确定复现）。建议保留safe mode note不被catalog清空、合理mode/summary（不谎称config.tools.enabled=false），并加入真实safe probe回归。

### 4.6 F-06 medium：非 localStorage 隔离未实现（DSH-INT-39）

- 矩阵target要求DSH/iCode在同一窗口的 localStorage/sessionStorage/IndexedDB/cookie/草稿互不串写；notes明确“仅 localStorage 名称被前缀化；sessionStorage/IndexedDB/cookie/Service Worker 未隔离”。独立读源：localStorage以 `prefix='dsh-icode:'` 包装，Web preferenceSource 直接 `window.sessionStorage` 仅用于`dsh-icode.active`键（其余偏好网络/内存），未发现 IndexedDB/cookie/Service Worker 隔离适配器/跨realm测试；boot-faults只真实故障验证 localStorage/anchor/fetch与outerStorageKeys，client-faults只primitives导出，不覆盖IndexedDB/cookie。
- t11未实现该行、仍未在contract/matrix标N/A或受控边界（其§9宣称仅边界清楚），故target未闭合，P2 **fail**（功能/未来DSH存储API隔离缺口；矩阵自注“非安全边界”）。不能把localStorage前缀成立自动转全API隔离通过。

### 4.7 F-07 P2 证据缺口（blocked，非已证失败）

- **IC-ARCH-07**：真实Web PTY输入中文/缩放/退出/保留/清理、PTY随会话策略通过；但target还要求真实TUI交接/launch_new_chrys_window/openFolder/openTerminal实际弹出/关闭，t10 §3.1明示这些OS弹窗未逐个实机，只能力探测/可读禁用。受控降级披露有价值，但无合同修订/完整实测，留blocked。
- **DSH-INT-09**：Wave2 Config schema/真实Cordis接受显式配置/不存在非法类型被接受已由独立边界+full过；矩阵acceptance还要`cordis_inspect Config.listConfigs`显示schema、DSH插件配置页真机可见/可改、iCode `/tools`显示生效allow/deny/source。t11 W2/P2-01只纯函数/进程边界，WAVE2-DSH §1“配置页UI由DSH机制承担”未运行真实inspect/config页；真实default-tools/host-evidence只证运行时策略，不证配置页/来源展示。blocked。
- **DSH-INT-35、DSH-INT-36、DSH-OPS-10**：独立扫描私有CSS变量全部有fallback、dead `data-windows-menu`消失、light-dark保留；真实full Web23/23与Desktop功能/响应式（含layout/editor/icons/tabs/native caption/fullscreen）通过；但矩阵明确需浅/深×字号两档×320/390/1380截图回归/几何boundingRect对`--di-caption-start`/对比度等，t11 §5明示完整视觉矩阵未重拍、仅静态fallback+历史/当前正常功能回归，不能把静态与常规E2E当完整像素/几何矩阵。三项区分：OPS10/INT36完整视觉矩阵未跑，INT35精确菜单几何/截图未采集。blocked。DSH-OPS-12仅固定deadselector与真实Desktop标题栏功能，标pass但完整截图归OPS10残。
- **DSH-ECO-04**：npm104 configuration真实iCode stdio MCP/技能/钩子校验、边界文件分离；但矩阵要求真实DSH配置与iCode `/skills` `/hooks`各自加资源并真实UI/触发双向不出现，t11 §9仅说静态边界清楚+真实iCode自身测试；没有DSH真实hook/skill资源与iCode对照实测。blocked（ECO-03/05/06有真实interactions/显式disabled/独立模型/真实stdio对应，可受控pass）。
- **DSH-OPS-07**：Desktop真实单机重启/历史/偏好恢复、Web重启偏好已有；矩阵target还要求两窗口不同后端退出重启偏好规则、刷新iCode发送前主草稿/btw草稿持久化、杀worker UI错误可返回/重试、sessionStorage迁移探针。本轮真实native-data kill仅后端重连，不验证浏览器UI返回/重试；两窗口/刷新草稿无本轮实测；t11 §6/7仅单机恢复与确认未完整压测；blocked。
- 另有低观察（不单独判blocker）：真实 `Workspaces` 损坏JSON恢复立即落盘为`{}`，完整8键在内存与下次save才落盘；功能/备份/原生数据保护通过，报告t10声称“写回规范化文件”不够精确；建议保存规范化state。IC-ARCH-06产品决策只写在WAVE2报告，合同/README审批模式说明待t15。

## 5. 逐合同 ID 最终状态与证据追溯（154/154）

> 状态取值：**pass**（含明确标注受控/边界）、**fail**（已证产品/实现未达合同或已证诊断缺失）、**blocked**（合同验收要求的真实场景/证据未执行，不能算通过）。证据中的 npm104/104、Web23/23、Desktop、TUI、真实探针与独立测试均见 §3。原矩阵无任何行被本QA改status。全部154行如下：

| 合同ID | 优先级 | 最终 | 证据（测试/命令/结果/位置） |
| --- | --- | --- | --- |
| BASE-01 | P0 | **pass** | 双Node官方full（24.22.3 / 26.13.1）13/13无skip；findCliInfo/Desktop 0.4.0-rc.2，iCode-TUI 0.43.0 / Python 3.14.9；§1、§3.3–3.4 |
| BASE-02 | P0 | **pass** | package engines.dsh精确0.4.0-rc.2；真实DSH loader engine-gate future99/old0.3拒绝、current接受；§3.6 |
| BASE-03 | P0 | **blocked** | 本地双Node full全绿（§3.3–3.4）；但最终b196无托管native job，push run native skipped；§3.7 |
| BASE-04 | P0 | **blocked** | b196 push run离线四job success；托管native未在b196运行，最新manual仅绑旧0c3；文档口径旧；§3.7、F-02/F-04 |
| BASE-05 | P1 | **pass** | 双Node官方full/离线全绿；Node26 npm ci无EBADENGINE；独立Entry实测Node24.12产品入口拒绝；§3.2–3.4 |
| BASE-06 | P1 | **pass** | engine-gate旧/未来DSH拒绝且不安装零污染；boot/desktop真实故障降级与健康基线；能力边界非旧未来全能力承诺 |
| BASE-07 | P1 | **pass** | 仅win32声明支持；独立测试darwin受控拒绝、DSH_PROFILE异profile在写前拒绝无DSH_HOME；不声明macOS/Linux原生 |
| BASE-08 | P2 | **pass** | N/A边界：isOwner/owner-only注入，DSH TUI不加载插件，原生iCode TUI只记IC-NATIVE-TUI-01；合同范围排除 |
| BASE-09 | P0 | **blocked** | 最终发布门禁：t12本报告FAIL，t13审查/t14追溯/t15发布未完成；不得称完美兼容/可发布 |
| IC-CAP-01 | P0 | **pass** | npm104含client/launcher；真实Web23/23与Desktop全场景双后端/隔离/失败回退；§3.3–3.4 |
| IC-CAP-02 | P1 | **fail** | F-01：真实0.43 /man的workflow、help两行body仅换行空白，违反body非空；独立wave2-final-regression失败；§4 F-01 |
| IC-CAP-03 | P1 | **pass** | npm104真实activity/refinements会话生命周期+Web commands/queue/Desktop restart/history全过；§3.3–3.4 |
| IC-CAP-04 | P0 | **pass** | npm104 native真实atSeq fork与原会话/工作树/失败清理断言；真实Web/Desktop fork入口通过 |
| IC-CAP-05 | P0 | **pass** | npm104 native真实diff/rollback计划、恢复字节/副本/过期拒绝/revert:false；Web review/Desktop全过 |
| IC-CAP-06 | P2 | **pass** | npm104 activity/refinements侧问并行/追问/撤回/历史/重放；真实Web queue/标准23组通过 |
| IC-CAP-07 | P2 | **pass** | npm104 activity/search/native上下文投影/usage/fold；真实Web usage/fold响应式套件通过 |
| IC-CAP-08 | P1 | **pass** | npm104 activity/refinements轨迹/导出；真实Web reports/Desktop原生文件选择与iCode ZIP导出通过 |
| IC-CAP-09 | P1 | **pass** | npm104 configuration真实模型/Agent发现、增删、陈旧拒绝、无凭据回环；真实Web/Desktop模型切换通过 |
| IC-CAP-10 | P1 | **pass** | 真实host-evidence允许一次仅执行一次/拒绝0/guard/hook/body错误/附件；default-tools零泄漏；true npm104 ownership/workflow |
| IC-CAP-11 | P0 | **pass** | npm104 native/ownership/review真实manual-auto-bypass、沙箱拒绝/告警；真实Web review/Desktop审批并发通过 |
| IC-CAP-12 | P1 | **pass** | npm104 native工作区/附加目录/MRU/切换；真实Desktop workspace preview/add；真实interactions工作区编辑/添加流程 |
| IC-CAP-13 | P1 | **pass** | npm104 native/activity/config附件与引用；真实host-evidence非offload/offload图片及文件；真实Web media套件通过 |
| IC-CAP-14 | P0 | **pass** | npm104 workflow9项真实运行/审批/重试/取消/历史/回滚/嵌套DSH工具；真实Web review/Desktop workflow通过 |
| IC-CAP-15 | P1 | **pass** | npm104真实PTY terminal及ownership/handoff；真实Web handoff、Desktop-bundled PTY通过 |
| IC-CAP-16 | P1 | **pass** | npm104 activity/ownership/workflow真实子Agent调用树、暂停/重试/中止、阻塞hook、后台shell/kill；Web activity/queue过 |
| IC-CAP-17 | P2 | **pass** | npm104 activity/refinements 28物种原生帧一致；真实Desktop buddy animation/XP/response；Web通过 |
| IC-CAP-18 | P1 | **pass** | Wave2：独立真实DraftEditors停2s+保持Vim/insert/parked恢复/组合输入；npm104真0.43编辑器及真实Web editor通过 |
| IC-CAP-19 | P2 | **pass** | npm104 support任务文件编码/超限/二进制；真实Web media/standard UTF-16导入通过 |
| IC-CAP-20 | P1 | **pass** | npm104 configuration精确85字段/校验/热更新；真实Web/Desktop设置主题字号窄屏与settings通过 |
| IC-CAP-21 | P2 | **pass（受控边界）** | npm104真实stdio MCP/插件/技能/hooks校验；真实Web admin/support；付费真实RSI/第三方远程MCP按合同明确不声明，入口可读拒绝/job |
| IC-CAP-22 | P2 | **pass** | npm104 support/configuration通知条件、日志过滤、凭据不回传；真实Web support通知/日志/诊断；Desktop全过 |
| IC-CAP-23 | P2 | **pass** | Wave2独立真实UTF-8尾/保留名/组合输入+真实Web layout 320×568/390×844/中文aria；npm104 support/refinements通过 |
| IC-CAP-24 | P1 | **pass** | Wave2：npm104真实长任务超时/取消子进程无晚写、worker SIGKILL重连、view恢复/continuation；独立OS进程view锁；§3.6 |
| IC-CAP-25 | P1 | **pass** | npm104 support/refinements/activity/ownership真实迁移/所有权/跨聊天引用；真实Desktop历史重启/Web handoff通过 |
| IC-CAP-26 | P1 | **pass** | 真实full双Node Web23/23（Node24 555964ms、Node26见§3.4）与Desktop所有场景；TUI独立证据 |
| IC-DETAIL-01 | P1 | **pass** | npm104 native/activity/configuration输入/附件/引用/评分；真实Web支持/媒体与Desktop文件预览/选择通过 |
| IC-DETAIL-02 | P1 | **pass** | 真实TUI功能键、Web editor/commands/Desktop Ctrl+O/N/fullscreen；transport-faults18含快捷键失败降级 |
| IC-NATIVE-TUI-01 | P1 | **pass** | 双Node full entry-tui真实iCode TUI exit0含TUI reference complete（Node24 11414ms，Node26见§3.4） |
| IC-ENV-01 | P2 | **fail** | F-04：用户文档仍Round5/0c3cc/85静态计数；实际b196 npm104、离线261 ZIP/260tgz；矩阵固定71/85口径未更新；§4 |
| IC-CMD-01 | P1 | **pass** | npm104 activity真实/new新id+真实Web commands新建套件+Desktop通过 |
| IC-CMD-02 | P1 | **pass** | npm104 activity /clear及真实Web commands/Desktop清除流程；无残留PTY/缓存回归 |
| IC-CMD-03 | P1 | **pass** | npm104 activity /exit面板+真实Web commands/Desktop双后端切回DSH且历史保留 |
| IC-CMD-04 | P1 | **pass** | npm104 activity /resume精确/前缀恢复与native历史；真实Web命令/Desktop恢复通过 |
| IC-CMD-05 | P0 | **pass** | npm104 native真实/fork atSeq+真实Web commands/Desktop fork目的地通过 |
| IC-CMD-06 | P2 | **pass** | npm104 activity真实/btw独立并行保存；真实Web queue/commands侧问套件通过 |
| IC-CMD-07 | P2 | **pass** | npm104 activity/refinements rename与空标题恢复自动；真实Web commands/Desktop标题通过 |
| IC-CMD-08 | P1 | **pass** | npm104 refinements/activity会话列表恢复与元数据；真实Web commands/queue归档删除搜索及Desktop历史通过 |
| IC-CMD-09 | P2 | **pass** | npm104 support真实/theme生命周期；真实Web/Desktop主题外观切换回归通过 |
| IC-CMD-10 | P2 | **fail** | F-03：/language持久化通过但英文DSH locale下完整UI/错误/帮助仍硬编码中文，仅en元数据+zh-Hans回退；§4 |
| IC-CMD-11 | P1 | **pass** | npm104 native/真实interactions工作区Edit/Folder/rename；真实Web/Desktop工作区布局通过 |
| IC-CMD-12 | P1 | **pass** | npm104 native/chdir真实移动并保留历史；真实interactions目录迁移/工作区套件通过 |
| IC-CMD-13 | P2 | **pass** | npm104 activity /copy all真实；真实Web commands复制/回退套件通过 |
| IC-CMD-14 | P1 | **pass** | npm104 activity/search /fold及历史；真实Web surfaces/commands折叠DOM通过 |
| IC-CMD-15 | P0 | **pass** | npm104 native真实/diff多轮文件、unified patch、quote、period严格整数/越界拒绝；真实Web review通过 |
| IC-CMD-16 | P0 | **pass** | npm104 native真实/rollback预览/执行/拒绝/恢复；真实Web review/Desktop恢复通过 |
| IC-CMD-17 | P0 | **pass** | npm104 native/ownership真实/approval四向与非法拒绝；真实Web review/Desktop权限面板通过 |
| IC-CMD-18 | P1 | **pass** | npm104 activity/config /models直接选择/面板/发现测试陈旧拒绝；真实Web/Desktop模型选择通过 |
| IC-CMD-19 | P2 | **pass** | npm104 activity/refinements伙伴操作；真实TUI 28物种及真实Desktop buddy通过 |
| IC-CMD-20 | P1 | **pass** | npm104 config/activity /agents克隆/自定义工具/切换/reload；真实Web/Desktop模型Agent切换通过 |
| IC-CMD-21 | P1 | **pass** | npm104 activity /reload真实投影刷新/历史保留；真实Web review/admin/Desktop reload pending通过 |
| IC-CMD-22 | P2 | **pass** | npm104 activity /runtime非敏感字段/无凭据；真实Web admin/runtime与Desktop runtime套件通过 |
| IC-CMD-23 | P2 | **pass** | npm104 activity usage汇总/日期边界；真实Web reports/usage周合计趋势通过 |
| IC-CMD-24 | P1 | **pass** | npm104 configuration/support真实85设置项校验热更新/审批即时项；真实Web layout/settings与Desktop设置通过 |
| IC-CMD-25 | P1 | **pass** | npm104 configuration真实本地插件安装/权限计划/激活/卸载；真实Web admin/Desktop approved plugin tool通过 |
| IC-CMD-26 | P0 | **pass** | npm104 workflow真实/ workflow面板与全生命周期；真实Web review/Desktop workflow执行通过 |
| IC-CMD-27 | P2 | **pass** | npm104 activity /help面板+真实Web support/guide本机指南与语言/可访问性通过；与/man空body分开 |
| IC-CMD-28 | P1 | **fail** | F-01：真实0.43 commands.manuals 28条中workflow/help的body仅换行空白，不满足全部28条body非空；§4 |
| IC-ALIAS-01 | P2 | **pass** | npm104 activity别名注册/解析；真实commands/list/执行Web套件覆盖5别名 |
| IC-EXT-01 | P2 | **pass** | npm104 activity真实/retry失败请求；真实Web queue Continue/Desktop重启继续通过 |
| IC-EXT-02 | P2 | **pass** | npm104 activity真实/inject运行中任务；真实Web queue/interactions运行控制通过 |
| IC-EXT-03 | P2 | **pass** | npm104 activity真实/steer运行中任务；真实Web queue/Desktop streams通过 |
| IC-EXT-04 | P2 | **pass** | npm104 activity/workflow /tasks后台/子Agent/待办树；真实Web activity/queue运行状态通过 |
| IC-EXT-05 | P1 | **pass** | 真实default-tools零泄漏default-closed；host-evidence真实显式allow批准一次/拒绝0；真实interactions /tools与npm104 tools过 |
| IC-EXT-06 | P0 | **pass** | npm104 native/ownership真实/permission五预设与状态同步；真实Web review/Desktop审批通过 |
| IC-EXT-07 | P2 | **pass** | npm104 activity真实/trajectory分析；真实Web reports/Desktop native轨迹入口通过 |
| IC-EXT-08 | P2 | **pass** | npm104 activity真实/export会话；真实Web reports/Desktop iCode ZIP导出通过 |
| IC-EXT-09 | P2 | **pass** | npm104 support真实/logs日志；真实Web support日志弹窗/隐私过滤通过 |
| IC-EXT-10 | P2 | **pass** | npm104 activity真实/history开关；真实Web命令/历史重放通过 |
| IC-EXT-11 | P1 | **pass** | Wave2独立真实DraftEditors与npm104浏览器editor真实Vim/Emacs停2.6s仍工作；§3.5 |
| IC-EXT-12 | P2 | **pass** | npm104 activity/refinements离线Mermaid真实解析/错误拒绝；真实Web review /diagram放大编辑重绘通过 |
| IC-EXT-13 | P2 | **pass** | npm104 support真实/guide本机指南与en/zh；真实Web support指南通过 |
| IC-EXT-14 | P2 | **pass** | npm104 support /diagnostics集成信息/日志；真实Web support诊断/日志与boot/safe诊断通过 |
| IC-EXT-15 | P2 | **pass** | npm104 support真实/migrate预览/复制/不覆盖/陈旧拒绝；真实Web support通过 |
| IC-EXT-16 | P2 | **pass** | npm104 configuration真实/skills资源校验/激活；真实Web admin/Desktop skills通过 |
| IC-EXT-17 | P2 | **pass** | npm104 configuration真实/shortcuts校验/托管；真实Web admin/support通过 |
| IC-EXT-18 | P2 | **pass** | npm104 configuration真实/hooks加载/校验/真实阻塞hook；真实Web admin/Desktop通过 |
| IC-EXT-19 | P2 | **pass** | npm104 configuration真实stdio MCP发现调用/reload；真实Web admin/connectors显式边界与Desktop通过 |
| IC-EXT-20 | P2 | **pass** | npm104 config/管理真实/sandbox状态/能力告警；真实Web admin/Desktop通过 |
| IC-EXT-21 | P2 | **pass** | npm104 ownership/review可复用授权范围/陈旧拒绝；真实Web review/Desktop授权通过 |
| IC-EXT-22 | P2 | **pass（合同边界）** | npm104 configuration RSI隔离/模拟生命周期；真实Web/Desktop admin RSI面板；Wave2真实长任务job/poll/cancel；付费真实RSI按合同不声明 |
| IC-ARCH-01 | P1 | **pass** | npm104 refinements真实0.43私有API探针307、未来0.44/漂移子进程零写入可读拒绝；真实engine/current iCode运行通过 |
| IC-ARCH-02 | P1 | **pass** | Wave2 npm104真0.43两路径校验/非法题保留pending/跨会话拒绝/重复拒绝/合法自定义；独立审阅测试实跑非桩；§3.3 |
| IC-ARCH-03 | P2 | **pass** | Wave2独立真实/man28且模拟29不崩；npm104真workflow非法模型/timeout bool/NaN/inf/负超界拒绝、空rename恢复自动；§3.5 |
| IC-ARCH-04 | P1 | **pass** | npm104 native真实fork×workspace并发回归（Round5独立20循环无pending）当前字节full通过；锁顺序无新反向 |
| IC-ARCH-05 | P2 | **pass** | Wave2独立真实NTFS junction与目标identity相等、不同目标不等；npm104 refinements/native别名去重/refresh通过；§3.5 |
| IC-ARCH-06 | P2 | **pass（实现/决策）** | Wave2产品书面决定保留已确认auto/bypass；npm104真runtime workspace编辑/显式release后模式保持且真实聊天继续；合同/README同步留t15 |
| IC-ARCH-07 | P2 | **blocked** | 真实Web PTY/中文/清理与PTY保留策略通过；但真实TUI交接/launch_new_chrys_window/openFolder/openTerminal OS弹窗实机弹出关闭未逐个执行，仅能力探测/受控边界；需实测或合同接受 |
| DSH-INT-01 | P2 | **pass** | 静态manifest/test-core通过；profile link加载真实Desktop全场景与源b196一致；npm104 launcher核manifest |
| DSH-INT-02 | P2 | **pass（受控回退）** | 独立扫描exports/locale meta完整，en title/description英文；en.detail仍指向中文DETAIL，源声明fallback=zh-Hans；真实Web admin/plugin locale过，不等同完整英文 |
| DSH-INT-03 | P2 | **pass** | cordis.patch bundle仅include dsh-icode；真实Desktop/Web加载outer slot active、npm104全场景；static-manifest |
| DSH-INT-04 | P2 | **pass** | static-manifest dsh.client platform web/immediately/inject；真实Web/Desktop模块图正常；npm104 full |
| DSH-INT-05 | P1 | **pass** | transport-faults18含真实HTTP upgrade+WS malformed loader降级；真实Web/Desktop iframe渲染；npm104 full |
| DSH-INT-06 | P1 | **pass** | 官方Node24.22.3/26.13.1 npm ci/full通过无EBADENGINE，ws8.23.4锁；独立Entry Node24.12拒绝 |
| DSH-INT-07 | P0 | **pass** | package engines.dsh精确pin+scripts testedVersion一致；真实loader旧/未来拒绝当前link；engine-gate本轮重跑exit0 |
| DSH-INT-08 | P2 | **pass** | 独立真实package.py复制required241成员，删schema/locale/contract均可读拒绝；offline归档261成员与260tgz安全核对；§3.5 |
| DSH-INT-09 | P2 | **blocked** | Wave2导出Config schema、独立边界单测与真实DSH接受显式配置；但矩阵要求的cordis_inspect Config.listConfigs/schema与DSH配置页实际可见可改、/tools来源未真机验证；需补真实证据 |
| DSH-INT-10 | P1 | **pass** | transport-faults18缺tools/attachments/host服务仍激活/诊断；真实host-probes健康五服务及Desktop/Web回归；npm104 |
| DSH-INT-11 | P1 | **pass** | 真实host-evidence本轮exit0：批准一次、ToolFailure正文、pre/guard deny零body、附件；npm104 tools真实metadata/registry冲突 |
| DSH-INT-12 | P1 | **pass** | 真实default-tools本轮default-closed/allow:null/items/runtime/model全零；host-evidence显式allow与拒绝；npm104 tools |
| DSH-INT-13 | P1 | **pass** | 真实host-evidence本轮readImage/fileHostPath/non-offload与offloaded-image summary审计、receipts；npm104 host真实回传 |
| DSH-INT-14 | P1 | **pass** | 真实Web/Desktop路由、owner拒绝/CSP；transport-faults18缺/抛route不中止并诊断；npm104 full |
| DSH-INT-15 | P1 | **pass** | 真实remote.mux本轮owner WS sent12 received15、协议/401/24MiB边界通过；transport-faults18缺registerUpgrade诊断；full |
| DSH-INT-16 | P1 | **pass** | 真实transport协议边界与大帧本轮exit0；npm104 full真实JSON/multipart附件字节往返；owner/415/400 |
| DSH-INT-17 | P2 | **pass** | 真实Web/Desktop原生iCode ZIP导出与文件选择（npm104 Desktop套件）、boot导出路由；合法ZIP内容/非法sessionId边界由wave1 evidence/协议套件覆盖 |
| DSH-INT-18 | P1 | **pass** | 真实Web/Desktop owner页面注入CSS/JS及iframe启动；非owner不注入fault单元；npm104 full；安全模式真实注入标志由新probe确认 |
| DSH-INT-19 | P1 | **pass（t30/显式降级）** | 真实transport本轮exit0：2 item stubs字段diff=[]，5条不支持流显式error gateway/invocation-unavailable+指引，baseline slotDiagnostics0/crashes0；full |
| DSH-INT-20 | P1 | **pass** | Wave1真实workspaceFiles读取/搜索/stat/边界；真实interactions工作区/终端/目录本轮535 attempts覆盖；npm104 full |
| DSH-INT-21 | P1 | **pass** | npm104 terminal真实PTY解析node-pty/xterm双Node；真实Web/Desktop PTY中文/缩放/退出；transport-faults缺模块降级 |
| DSH-INT-22 | P1 | **pass** | npm104 terminal真实environment/shells/create/close/watch/attach/handBack unavailable、清理；真实Web handoff/Desktop PTY通过 |
| DSH-INT-23 | P1 | **pass** | 双Node full与托管iCode worker真实启动；独立Entry/Dsh workdir拒绝不存在不静默建；真实native-data kill/respawn；Python错误回退Desktop过 |
| DSH-INT-24 | P1 | **pass under D1/D2** | 真实host-eachask/timeout本轮exit0：iCode批准一次/拒绝0、DSH Agent allowed-once/reject/受控250ms取消、iCode cancel/1s超时worker继续；300s未等满如实保留 |
| DSH-INT-25 | P0 | **pass** | 真实client-faults本轮371导出SHA、37单删全部回DSH、pageErrors0；npm104 full真实按钮forwardRef图标；fallback诊断VM |
| DSH-INT-26 | P1 | **pass** | transport-faults18缺可选Client服务逐项诊断/其余可用；真实boot故障7场景；npm104 full真实Web/Desktop |
| DSH-INT-27 | P1 | **pass** | transport-faults18逐slot缺失/改名可见诊断保留其他族、迟到注册撤回；真实transport本轮baseline slotDiagnostics0/crashes0；full Web/Desktop |
| DSH-INT-28 | P0 | **pass** | Wave1/VM entries缺失/冻结降级；真实full iframe会话头/详情与Desktop交互；npm104 full |
| DSH-INT-29 | P0 | **pass** | Wave1恢复引用/冻结降级；真实desktop-faults本轮outer故障与DSH原Agent可用；npm104 full真实fork/切换/恢复 |
| DSH-INT-30 | P0 | **pass** | Wave1真实searchStream/投影降级；npm104 native真实fork/rollback/历史重置；真实Web search/queue/navigation全过 |
| DSH-INT-31 | P0 | **pass** | 真实Desktop shortcuts故障降级及输出桥/受控父桥证据；npm104 full F键/Ctrl+O/N/fullscreen；transport-faults18 guard |
| DSH-INT-32 | P0 | **pass under D3** | 真实desktop-faults本轮exit0：基线descriptor冻结、parent transport removed/nonloopback/no-ownsHost回DSH且DSH Agent可用、输出注入protected/cannot-repair、totalPageErrors0；缺形VM边界透明 |
| DSH-INT-33 | P0 | **pass** | 真实boot-faults本轮7场景fetch/storage/anchor exit0，健康baseline；真实client-faults导出回退；npm104 full正常导出/存储 |
| DSH-INT-34 | P1 | **pass** | 真实interactions本轮15/15、attempts535、native131/denied26/worker378、workerError/nativeError/unknown/wsWorkerError/wsOtherError/violations全0；allowlist transport/faults18 |
| DSH-INT-35 | P2 | **blocked** | 真实Desktop full桌面native caption/fullscreen/侧栏功能通过、死选择器已移除；但合同要求浅/深截图+菜单boundingRect对--di-caption-start精确几何矩阵未采集；列为视觉矩阵残余 |
| DSH-INT-36 | P2 | **blocked** | 独立扫描所有私有--dsw/--dsh读取有fallback、死选择器移除；真实Web layout/完整视觉功能通过；但浅/深×字号两档×320/390/1380完整截图/对比度矩阵未执行 |
| DSH-INT-37 | P1 | **pass** | Wave1真实宿主theme/locale/configForms/command/api-session桥与失败降级；真实Web layout/support主题语言持久化与Desktop完整外观回归通过 |
| DSH-INT-38 | P2 | **pass** | 真实client-faults primitives单删降级；真实Web layout/editor/review/icons/tabs、Desktop全场景及独立a11y/窄屏通过；npm104 full |
| DSH-INT-39 | P2 | **fail** | F-07：仅localStorage前缀/宿主隔离实现；独立源审查确认sessionStorage仅用于preference key，IndexedDB/cookie/ServiceWorker隔离无实现/测试；矩阵target未闭合 |
| DSH-ECO-01 | P1 | **pass** | 真实native-data本轮DSH10文件/iCode11文件跨写0、DSH只改自身会话、kill/respawn继续；Desktop原标签与并发审批通过；full |
| DSH-ECO-02 | P1 | **pass under D1/D2** | 真实host-eachask本轮agentless each-ask→APPROVAL_UNAVAILABLE、body0/receipt0、允许一次仅一次、DSH Agent allowed-once/reject/受控超时；300s/生产UI非内建透明标注 |
| DSH-ECO-03 | P2 | **pass（合同边界）** | 真实interactions connectors/watchServers本轮显式disabled且无iCode connector fetch；npm104真实stdio MCP独立；账号/远程MCP登录态外部边界不声明 |
| DSH-ECO-04 | P2 | **blocked** | npm104 configuration真实iCode技能/钩子校验、tools默认不传技能；但矩阵要求的真实DSH配置与iCode /skills /hooks互相添加资源并双向验证互不触发仅静态边界，无实测对照证据 |
| DSH-ECO-05 | P2 | **pass（显式降级）** | 真实transport/interactions显示account/connectorAccounts/deviceHub显式gateway/invocation-unavailable提示、无假登录；iCode模型仅ic-test；DSH原标签模型/账号不受影响；外部真实已登录态不声明 |
| DSH-ECO-06 | P2 | **pass（独立边界）** | 真实interactions automations/schedule等DSH-only显式disabled、worker无错；npm104 workflow/RSI走真实iCode Python；源码无DSH已删workflow/Ralph依赖；独立边界 |
| DSH-OPS-01 | P0 | **pass** | 真实full双Node Desktop0.4.0-rc.2所有场景通过（Node24 80655ms、Node26见§3.4）；安装/重装幂等/重启与Web profile未改；npm104 |
| DSH-OPS-02 | P1 | **blocked** | 真实Desktop测试覆盖first-run profile、install/重复install幂等、remove幂等、恢复原profile；未实际构造旧其他目录已link→desktop install升级新目录并核对lock/patch/junction残留；WAVE2报告仅描述代码路径 |
| DSH-OPS-03 | P1 | **pass** | 真实Desktop测试确认安装/移除不创建/改写Web profile；launcher隔离DSH_HOME与仅临时overlay；npm104全过；共享iCode历史/并发限制写报 |
| DSH-OPS-04 | P0 | **pass** | 真实Web bundled CLI 0.4.0-rc.2 entry-browser23/23与Desktop入口；npm104 launcher/terminal真实PTY；独立Entry拒绝错profile；旧/错版本诊断unit/engine |
| DSH-OPS-05 | P2 | **pass** | 独立真实进程launch在DSH_PROFILE冲突/路径名非法拒绝且不创建DSH_HOME；独立workdir不存在不创建/file拒绝/有效生效；双Node真实Desktop/Web cwd通过 |
| DSH-OPS-06 | P2 | **pass** | 最终文件集offline package-build/reproducible真实两次构建SHA一致，artifact独立校验ZIP头/2摘要/安全成员；§3.1；解压smoke由完整ZIP真实使用证据补 |
| DSH-OPS-07 | P2 | **blocked** | 真实Desktop单机restart/history/Ctrl+N隔离与Web重启偏好通过；合同要求的两个窗口设不同后端后退出重启偏好规则、刷新发送前主/btw草稿和sessionStorage迁移探针未单独实测 |
| DSH-OPS-08 | P1 | **blocked** | 独立真实两OS进程view锁本轮exit0：fresh contention拒绝且字节不变、退出后last-writer生效、stale回收；但真正同时Desktop+Web或同Web两浏览器上下文同会话inUse/终端/队列/视图端到端未执行；P1未闭 |
| DSH-OPS-09 | P2 | **fail** | F-05：真实safe-mode probe确认integration安全诊断、tools/terminal关闭、DSH原Agent及iCode原生对话可用；但session/tools catalog将bridge.problem清空、mode仍explicit-allow且summary误称config.tools.enabled=false；诊断契约未完全满足 |
| DSH-OPS-10 | P2 | **blocked** | 独立扫描全部私有变量有fallback及deadselector移除；真实full Web/Desktop功能响应式通过；但合同要求浅/深×字号两档×320/390/1380截图对比/字号跟随完整矩阵未重拍，Wave2报告自述未执行 |
| DSH-OPS-11 | P2 | **fail** | F-03：仅英文meta标题/描述+显式fallback=zh-Hans，en.detail指向中文DETAIL；源码仍大量硬编码中文，未实现完整英文UI/错误/帮助，t11明示不声称；矩阵target未闭合 |
| DSH-OPS-12 | P2 | **pass** | 独立CSS扫描data-windows-menu死选择器完全移除、titlebar token有0px fallback；真实Desktop full native caption/fullscreen/侧栏标题布局通过；详细截图矩阵归OPS10未测 |

## 6. 残余风险与限制（透明披露）

1. **托管权限/日志**：REST原始job log仍403（admin required）；本轮未用旧留存日志补b196 native（因b196没有native job），仅独立API读回jobs/steps/conclusion，未假冒下载。
2. **受控验收语义**：D1/D2/D3/D4经t34/contract§7接受并继续沿用：agentless each-ask fail-closed、受控250ms/1s超时/取消、Electron冻结父桥用真实可注入故障+VM缺形边界、迟到slot控制台噪声。生产300s未等满、fixture answerer非生产UI、真实已登录账号/connector/第三方远程MCP/付费真实RSI、macOS/Linux不声明，均不算缺陷假绿也不宣称已实测。D3预加载loader真实缺失/畸形仅VM/晚移除边界保留；若未来DSH升级需重跑全部探针/快照/矩阵。
3. **探针时机**：本轮真实probe在full完成后安静环境执行，不并发；单次运行即可复现的F-01/F-05不属时序；Round4 R4-05手动探针固定等待设计注意仍保留，本轮未重现。
4. **独立回归与full范围**：QA新增独立回归在 `--suite wave1` 接线并由该入口非零；保留full既有13项构成未改（b196产品运行已独立做），最终交付运行应同时给出 full 与 wave1，不能仅以full exit0掩盖wave1 F-01。新probe默认手动（真实Node/Chrome环境），未加入自动offline以避免无Chrome环境假SKIP；其真实缺陷由F-05明确记录。
5. **未改用户profile**：仅探针使用临时fixture/隔离DSH_HOME；用户`.dsh/profiles/web|desktop` package.json与cordis.patch.yml四文件前后sha256/size/mtime在收尾对照基线一致（见§8），只清理QA临时fixture/Node26 ABI cache。未清其他角色产物/官方临时二进制。
6. **判断边界**：F-01是真实产品P1；F-05是真实P2诊断；其他blocked为合同严格验收证据缺口，不是已证P0功能失败。因为本轮任务是“只有全部通过且无开放P0/P1/P2才通过”，结论保持FAIL；不宣称发布就绪/全154 verified/完美兼容。后续需要：修F-01/F-05（禁止本任务改应用）并补真实回归；补P1 OPS02/08；取最终b196 hosted native；t15 sync docs/i18n/visual/storage合同边界或实现；再由t13/t14/t15独立门禁。

## 7. 复核命令速查

```powershell
# 必需离线（系统Node24.12仅诊断；WARN非受支持证据）
npm ci --ignore-scripts --no-audit --no-fund
node scripts/ci/verify.mjs --suite offline
node scripts/ci/verify.mjs --suite wave1   # 预期 exit1，因F-01独立回归；修复后必须变0

# QA独立回归（系统或官方Node24.22.3；真实iCode Python由pythonPath解析）
node --test --test-reporter=spec tests/compat/wave2-final-regression.test.js

# 官方Node24.22.3 full（真实DSH/Chrome/Desktop/iCode）
$env:PATH = '<node24.22.3-dir>' + ';' + $env:PATH
$env:PLAYWRIGHT_MODULE='C:/Users/Shawn/.dsh/profiles/desktop/node_modules/playwright-core'
$env:CHROME_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/ci/verify.mjs --suite full --require-supported-node
# 官方Node26.13.1：从 git archive b196… 冻结快照装wscd，npm ci再同上full

# 真实探针（受支持Node24.22.3 + 真实环境；安静、不与full并发）
node tests/compat/probe-real-safe-mode.mjs        # 预期exit1，F-05 bridge诊断
foreach($p in 'engine-gate','default-tools','host-evidence','native-data-protection','client-faults','boot-faults','transport','interactions','host-eachask','host-approval-timeout','desktop-faults'){ node tests/compat/probe-real-$p.mjs }

# 远端只读核对
curl -sS -H 'Accept: application/vnd.github+json' https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs/53053022968/jobs?per_page=100
curl -sS -H 'Accept: application/vnd.github+json' 'https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/runs?event=workflow_dispatch&per_page=10'
git ls-remote origin refs/heads/main
```

## 8. 收尾实测与清理

- 用户 `.dsh/profiles/web` 与 `desktop` 的 `package.json`、`cordis.patch.yml` 四文件：本轮前后对 `/tmp/t23-profile-before.txt` 做 `diff` 退出 **0**，sha256、size、mtime 全一致；未改真实安装/用户 profile。
- 清理：删除本轮 Node26 ABI 缓存 `%TEMP%/dsh-icode-terminal-deps/aab5505f9538edb8e44078a0`、冻结快照 `%TEMP%/t12-wt-b196`、探针/测试遗留 `%TEMP%/dsh-icode-test-9v1zEX`；验证后无 `dsh-icode-test-*`、快照已删除。保留系统临时原始日志与本轮报告供审计。`backend/__pycache__` 为 `.gitignore` 生成目录（部分 06:59 早于本任务，package.py/static 排除），未作为产物。
- 最终含本报告文件集重跑必需的 `node scripts/ci/verify.mjs --suite offline`（系统Node24.12仅诊断）：**exit0，passed8/failed0/warnings1（只node-policy）**；新增本报告1成员后实际 **262 ZIP / 261 tgz**，两次 SHA-256 清单逐字节一致；`static-js`95、`static-python`40、`tests-core16/16`、`tests-ci9/9`；`wave1` 维持 exit1（13 pass/1 fail=独立F-01；18 transport pass），未因写报告改变产品/缺陷/运行结果。最终 `git status` 仅本任务四处允许路径，提交仅 `tests/compat/wave2-final-regression.test.js`、`tests/compat/probe-real-safe-mode.mjs`、`scripts/ci/verify.mjs`、`docs/compat/VERIFICATION-FINAL.md`；不推送报告、不改/混入前序 owner 提交。
