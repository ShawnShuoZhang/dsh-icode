# CI 与离线验证底座（CI）

本文最初于 2026-12-31 记录 `dsh-icode` fork 上新增的验证入口、GitHub Actions 离线矩阵、真实原生入口的受控运行方式，以及本机初始基线实测结果。2027-01-01 起 t26（托管原生路径）、t28（托管 Windows workflow owner 修复）、t29（阶段重跑）、t35/t36/t38 修复、t37（Round5 `0c3c8cc` 全绿历史里程碑）、Wave2/t42/t49/t50、t45失败（`9d7e13e`）、t52纯Node locale修复、t54 GUI locale修复、t55失败（`c2da919e`）、t58 view/locale测试修复、t59失败（`9c2d2116`）、t61 retry/browser慢载稳健性修复及 **t62 在最终 HEAD `4479ba52`（代码 SHA `e4d00f24`）的真实 hosted 重跑全绿（verify full passed13 failed0 warnings0 skip0；npm114/114；browser23/23；TUI/Desktop PASS）** 已推进状态；**现行口径以 §0（尤其 §0.2）和 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§14 为准**，§0.3及 §3–§12 中标注“初始/历史”的记录只用于追溯，不再代表当前远端或当前 full 结果。

版本口径：运行中宿主实测 **DSH 0.4.0-rc.2**，真实 **iCode-TUI 0.43.0**（Python 3.14）。初始记录时 `scripts/dsh.js` 仍硬编码旧的 CLI 期望 `0.4.0-rc.1`；后续已改为从 `package.json engines.dsh` 派生支持范围并接受 `0.4.0-rc.2`，现行以代码与真实托管日志为准。本文不把旧版 DSH 0.3.0-rc.1 或旧参考 iCode 0.42.0 当作最终基线。

## 0. 现行状态（优先阅读；历史章节不得覆盖本节）

### 0.1 现行 CI 形态与远端 offline 事实

- `.github/workflows/ci.yml` 的 `offline` 矩阵仍为 `ubuntu-latest`/`windows-latest` × Node `24.22.3`/`26.13.1`，执行 `npm ci --ignore-scripts --no-audit --no-fund` 与 `node scripts/ci/verify.mjs --suite offline --require-supported-node`；权限仅 `contents: read`，checkout `persist-credentials: false`，无 secrets/GITHUB_TOKEN。
- 远端 offline 曾多次实际执行全绿：t26 的 push run `53002971022`、`53007431764`，手动 run `53002992041`、`53007443281`，以及后续 push run `53008976949` 均 offline 4/4 `success`；t29 在 `904ae3e2` 的两次手动 run `53015925353`、`53019108684` 的 offline 四 job 也全部 `success`；t37 的 Round5 run `53028922738` 与 push run `53028910554` 也 offline 4/4 success；t45在`9d7e13e`的四offline曾tests-core 17/7 fail（历史）。t59在`9c2d2116`的四offline全success（python43/340ZIP339tgz）；**现行 t62 在 t61修复后的最终HEAD `4479ba52`（代码SHA e4d00f24）上，新 run `53091293554` 的四个 offline job 全部 success，每份实测 passed9 failed0 warnings0 skipped0 exit0（static-js116、static-python43、tests-core17、tests-ci9、340 ZIP/339 tgz reproducible、node-policy Node24.22.3/26.13.1符合）；现行 offline 全绿。** 这些是服务端事实，不再声称“远端只是配置/未触发”。
- 手动 `workflow_dispatch` 保留布尔输入 `native`（默认 false），另新增 `native_runner` choice（默认 `hosted`，可选 `self-hosted`）。`native-windows` 仅在 `native=true` 时运行：默认在临时 GitHub 托管 `windows-latest`，显式 `self-hosted` 时才用原 `[self-hosted, windows, icode-native]` 标签数组。仓库未注册任何自托管 runner；非手动 push/PR 的 native job 按设计 skipped，skipped 从不计通过。
- 托管 native 路径：`actions/setup-python@v5` 固定 Python `3.14.9 x64`，运行 `scripts/ci/prepare-native-hosted.ps1`，再原样运行 `node scripts/ci/verify.mjs --suite full --require-supported-node`。准备脚本仅允许 `GITHUB_ACTIONS=true && RUNNER_ENVIRONMENT=github-hosted` 实际执行，`-DryRun` 只打印 pins；在 runner 临时目录/官方默认程序目录安装并核验真实 iCode-TUI `0.43.0`（`icode --version=0.43.0`）、`@deepseek-ai/dsh@0.4.0-rc.2`、`pnpm@11.28.5`、`node-pty@1.2.0-beta.15`、`@xterm/headless@6.0.0`、`@xterm/addon-serialize@0.14.0`、`playwright-core@1.66.1`、系统 Chrome `159.0.8154.59`，以及官方签名 DSH Desktop `0.4.0-rc.2` 安装包（SHA-512 校验、Authenticode Valid、`/S` 静默安装、安装后 exe FileVersion 核对）。并把 `DSH_ICODE_PYTHON`、`DSH_CLI`、`PLAYWRIGHT_MODULE`、`CHROME_PATH`、`DSH_DESKTOP_EXE` 导出到 `GITHUB_ENV`，把 icode/pnpm shim 目录导出到 `GITHUB_PATH`。

### 0.2 现行最终 HEAD 托管 full 实测（t62，run.head `4479ba52`，代码 SHA `e4d00f24`，全绿 PASS）

- **最终 HEAD / 等价代码 SHA**：repo `HEAD=origin/main=4479ba52bc32786738806bd77d5170d4c35729c9`（release-ops t59失败证据 docs-only 提交），父 **`e4d00f24ed7747f143041b7277cc6b92473c0a95`**（t61 retry mock+web慢载等待修复）。`git diff --stat e4d00f24..4479ba52` 仅 docs/compat/NATIVE-CI-EVIDENCE.md、docs/compat/CI.md 两文件，src/backend/tests/package/locale/workflow内容与e4d00f24相同。祖先链：9c2d2116 t58 code → dc649219 t60 docs → e4d00f24 t61 fix → 4479ba52 t59 docs。t62开始时HEAD=remote=4479ba52、worktree clean；captain GO确认。t62未push，remote保持4479ba52。
- **新最终 run 53091293554**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>，REST workflow_dispatch native=true native_runner=hosted HTTP204；API `run.head_sha=4479ba52...` 与最终HEAD逐字符相同；created04:56:20Z updated05:19:13Z，status completed，conclusion **success**；5 jobs全completed/success。未复用t59 run53088447404/9c2d2116或旧run。
- **五 job**：Native `164403207831` runner `GitHub Actions 1000001057` 04:56:23→05:19:12Z success；步骤#1-5全success，prepare real native prerequisites **success137s**，Full verification **success1165s**，post全success。Offline四job：ubuntu24 Node24.22.3 `164403208081` runner1000001058（→04:56:40Z）；ubuntu26 Node26.13.1 `164403208199` runner1000001060（→04:56:42Z）；win24 Node24.22.3 `164403208264` runner1000001061（→04:57:01Z）；win26 Node26.13.1 `164403208156` runner1000001059（→04:57:00Z）。全部completed/success。
- **Offline四份逐项**：每份passed9 failed0 warnings0 skipped/blocked0 Result PASS exit0：node-policy符合、static-manifest、static-js116、static-python43、package-build340 ZIP、package-artifacts339 tgz、package-reproducible340/339摘要一致、tests-core17、tests-ci9。原始日志hash见证据§14.3。
- **Native `verify full` 全绿**：Summary **`passed 13, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0**。13项全[PASS]：offline9项（Python3.14.9）→ **npm-test PASS286288ms `tests 114, pass 114, fail 0, skipped 0`**（duration285924.8888，114个✔0个✖无failing tests；t59唯一npm失败retry_calls已消失，W2/P2-12/…canonical identity/view backup recovery✔5407ms；i18n M3/M4✔8995.885ms、M3/M5✔8589.721ms；t52/t54/owner回归全过）→ **entry-tui PASS12316ms TUI reference complete** → **entry-browser PASS762831ms，Browser suites passed 23/23全PASS无Failed**（standard45s、installed53s、missing-icode11s、extended36s、admin53s、blank22s、media22s、activity30s、surfaces37s、navigation36s、reports49s、tools22s、support33s、editor31s、review27s、queue32s、commands39s、handoff31s、layout37s、entries26s、side29s、icons26s、tabs37s）→ **entry-desktop PASS90128ms，真实Windows Desktop全场景exit0**（DSH Desktop0.4.0-rc.2、first-run/重启/卸载、双后端/审批/reload/Start/ZIP/picker/PTY/Python fallback等PASS）。无verify FAIL/SKIP/WARN；t61修复在hosted直接验证关闭t59三处残余。
- **实际版本**：Nodev24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0(icode --version0.43.0)、DSH CLI/Desktop0.4.0-rc.2、pnpm11.28.5、node-pty1.2.0-beta.15/@xterm/headless6.0.0/@xterm/addon-serialize0.14.0 loaded object、playwright-core1.66.1 loaded function/function、Chrome159.0.8154.59；官方Desktop安装包313306880bytes下载2.2s SHA512匹配、Authenticode Valid、/S exit0 26.5s、exe FileVersion0.4.0-rc.2+bundled CLI。NativeEnvironment实测真实npm CLI入口、iCode Python runner-temp venv、真实Desktop路径、Playwright installed。prepare exit0 137s，无缺件。
- **披露/关闭范围/残余**：verify warnings0 skipped0 failed0；GitHub平台另有Node20 actions deprecation及Node punycode DeprecationWarning，非verify警告/失败，job仍success（证据§14.6）。**t62最终HEAD（代码e4d00f24）真实hosted native五job全success，满足全部门禁；据此关闭BASE-03/BASE-04最终hosted native证据缺口。t43独立复验与t51最终用户文档仍未终态，不替代其结论；不称已发布/tag/全矩阵all verified。** 产品透明残余仍按owner报告保留，本任务不改产品/测试/断言/门禁/.github/README/合同矩阵路线，未注册runner/Release/tag，无泄密；仅改两docs本地commit不push，captain统一推文档链。原始native日志100223bytes SHA-256 `28687807c3f5bcdbdbdcc449c5dc8bf529f9b638db6d602bfc2d32fcc617372c`，四offline hash见证据§14.3，完整原文见 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§14。

### 0.2-t59 历史失败（仅绑定旧 `9c2d2116`，已被 §0.2 t62最终全绿接续为历史）

- **精确代码 SHA / 提交链**：`9c2d2116f7b100f2e46e423aaa7bf0d25183ec13`（t58 fix，父 `06b3b71` t55失败证据；祖先 `e9febff` t57 docs、`c2da919e` t54）。t59开始时本地HEAD=9c2d2116、worktree clean，远端c2da919e；release-ops fast-forward push `c2da919..9c2d211 main -> main` exit0，随后HEAD=origin/main=ls-remote=9c2d2116。captain GO确认新最终代码SHA。**t60 docs `dc649219` 派发后仅本地未推未参与run**。
- **新 run 53088447404**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53088447404>，REST workflow_dispatch native=true native_runner=hosted HTTP204；API `run.head_sha=9c2d2116...` 与代码SHA逐字符相同；created04:27:56Z updated04:49:04Z，completed **failure**。未复用t55 run53084461492/c2da。
- **Job终态**：共5。**Offline四job全部completed/success**：ubuntu24 `164394198709` runner1000001049；ubuntu26 `164394198929` runner1000001052；win24 `164394198728` runner1000001050；win26 `164394198854` runner1000001051。每份实际 passed9 failed0 warnings0 skipped0 Result PASS exit0：node-policy Nodev24.22.3/v26.13.1、static-manifest、static-js116、**static-python43**、**package-build340 ZIP**、**package-artifacts339 tgz**、reproducible340/339一致、tests-core17、tests-ci9。四份原始日志SHA-256见证据§13.3。
- **Native job164394198490** runner `GitHub Actions 1000001048`，04:27:59→04:49:04Z completed/failure；#1-5全success；prepare real native prerequisites **success128s**；verify full failure1060s。**Summary `passed 11, failed 2, warnings 0, skipped/blocked 0, Result FAIL, exit1`**。PASS11=offline9项（native内 static-python43、340ZIP/339tgz、tests-core17、tests-ci9均PASS）+**entry-tui PASS11510ms**+**entry-desktop PASS75211ms真实Windows Desktop全场景exit0**。FAIL2=npm-test、entry-browser。
- **npm-test精确**：FAIL249878ms，**tests114 pass113 fail1 skipped0**，duration249557.9257。t55 i18n默认locale失败已不再出现（t58动态断言修复hosted生效），112→113 pass。唯一失败 `tests/refinements.test.js:27` → `tests/fixtures/wave2_edges.py:143 assert len(retry_calls)==2, retry_calls` → **AssertionError实际列表3次同一 view.json路径，期望2**。这是t58新增首次OSError retry计数mock测试的新残余，不再停t55 line98 JSONDecodeError；需t58/workspace owner查调用次数/回退或平台假设，不得改断言吞掉。
- **Browser**：FAIL712262ms，**Browser suites passed21/23，Failed: missing-icode, extended**。其余standard/installed/admin/blank/media/activity/surfaces/navigation/reports/tools/support/editor/review/queue/commands/handoff/layout/entries/side/icons/tabs 21组实际PASS。missing-icode FAIL33s：页面`HARNESS / Loading plugins…`，`page.goto Timeout18000ms exceeded navigating http://127.0.0.1:64203/?token=<redacted> waiting domcontentloaded` at tests/web.js:129:14 exercise，真实缺iCode fallback启动超时。extended FAIL53s：locator.waitFor Timeout18000ms等待 `#dsh-icode-view` frame getByText('已创建 iCode 分支', exact) 可见 at tests/web-extended.js:214:59。t55两场景曾PASS、t58未改前端，可能是hosted时序或新回归；需实现/测试owner在最终SHA复现定位。两失败exit1不记SKIP不计23/23。
- **版本真实齐全**：Nodev24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0(icode --version0.43.0)、DSH CLI/Desktop0.4.0-rc.2、pnpm11.28.5、node-pty1.2.0-beta.15/@xterm/headless6.0.0/@xterm/addon-serialize0.14.0 loaded object、playwright-core1.66.1、Chrome159.0.8154.59；官方Desktop313306880B下载3.1s SHA512匹配 Authenticode Valid /S exit0 28.9s exe FileVersion0.4.0-rc.2+bundled CLI。prepare exit0 128s，非环境缺件。
- **最终判定/状态**：t59仍failure，不关闭BASE-03/BASE-04，也不作为t51终态证据。残余3处：npm唯一retry_calls计数、browser missing-icode与extended；t61已派修这3个测试假设/等待，之后需对新的最终SHA重派hosted。原始native日志108765B SHA-256 `cea8b8004c2449cf315a8315b93e175edec19dc7f0f4be83c7699de028ecfc1e`；四offline raw hash见证据§13.3。完整t59原文/版本/根因边界见 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§13。t59只改两in-scope docs本地commit不push（remote main保持9c2d2116）；未改产品/测试/断言/门禁/.github/README/合同矩阵路线；未注册runner/Release/tag，无泄密。

### 0.2-t55 历史失败（仅绑定旧 `c2da919e`，已被 §0.2 t59记录接续为历史）

- **精确代码 SHA / 提交链**：`c2da919eefb0d969e57bc9f88a65493afe27362d`（t54 GUI locale 修复，父 `b16ccd2` 事故披露文档，祖先 `c0718da` t45失败证据文档、`3a86ec3` t52纯Node locale修复、`9d7e13e` t49/t50）。t55 开始时本地HEAD=c2da919e、worktree clean，远端3a86ec3；release-ops fast-forward push `3a86ec3..c2da919 main -> main` exit0，随后HEAD=origin/main=ls-remote=c2da919e。captain GO 确认。**本 run 不含 t57 docs commit e9febff（本地未推）**。
- **新 run 53084461492**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53084461492>，REST workflow_dispatch native=true native_runner=hosted HTTP204；API `run.head_sha=c2da919eefb0d969e57bc9f88a65493afe27362d` 与代码SHA逐字符相同；created03:49:07Z updated04:13:19Z，completed **failure**。t53的3a86ec3 run53075810175已cancel作废不纳入。
- **Job终态**：共5。**Offline四job全部completed/success**：ubuntu24 `164381514524` runner1000001043；ubuntu26 `164381514164` runner1000001039；win24 `164381514415` runner1000001040；win26 `164381514458` runner1000001042。每份离线日志实际 `passed 9, failed 0, warnings 0, skipped/blocked 0, Result PASS, exit0`：static-js116、static-python42、**339 ZIP / 338 tgz**（实际比预期338/337多1，以日志为准）、package reproducible一致、tests-core17、tests-ci9、Node v24.22.3/v26.13.1符合。四份原始日志SHA-256见证据§12.3。
- **Native job164381514482** runner `GitHub Actions 1000001041`，03:49:10→04:13:18Z completed/failure；#1-5 setup/checkout/node/python/npm ci全success；prepare real native prerequisites **success181s**；verify full failure1191s。**Summary `passed 12, failed 1, warnings 0, skipped/blocked 0, Result FAIL, exit1`**。12 PASS=离线9项（含tests-core17、tests-ci9）+ **entry-tui PASS13043ms** + **entry-browser PASS754825ms，Browser suites passed23/23全PASS无Failed** + **entry-desktop PASS92402ms真实Windows Desktop全场景exit0**。唯一FAIL npm-test。
- **npm-test精确**：FAIL315381ms，**tests 114, pass 112, fail 2, skipped 0**；Node duration314977.885。t52/t54回归均✔（t52纯Node强制en、browser provisional、t54 iframe official bound优先zh/en、owner2项），真实浏览器/Desktop全过直接验证t54 GUI修复在hosted生效。仅两失败：
  1. 首个 **tests/i18n.test.js:32** `RM-F04-I18N-01 M3/M4...`：`AssertionError [ERR_ASSERTION] 'en' !== 'zh-Hans'` at i18n.test.js:53:10，actual 'en' expected 'zh-Hans' strictEqual。hosted英文系统默认后端locale en，该测试硬期望默认zh-Hans；本地Windows zh默认114/114不能外推。
  2. **tests/refinements.test.js:27** `W2/P2-12/13/14/19 workspace canonical identity...`：`Error: Command failed: <icode-venv python> -I -B -X utf8 tests/fixtures/wave2_edges.py <temp>`；fixture line98 `assert json.loads(view_path.read_text(encoding="utf-8")) == {}` → `JSONDecodeError: Expecting value: line 1 column 13 (char 12)`。此前91-97恢复文案/备份/内存断言已过，但line98从磁盘重读view.json仍非{}（col13推断为原损坏`{"pinned": [`，需owner定位落盘/权限/时序）。完整traceback在native日志normalized794-856。
- **实际安装成功**：Nodev24.22.3/npm11.19.1、Python3.14.9、iCode0.43.0(icode --version0.43.0)、dsh CLI/Desktop0.4.0-rc.2、pnpm11.28.5、node-pty1.2.0-beta.15/xterm6.0.0/addon0.14.0 loaded、playwright-core1.66.1、Chrome159.0.8154.59、官方Desktop313306880bytes下载5.3s SHA512匹配Authenticode Valid /S exit0 29.7s fileVersion0.4.0-rc.2。非缺依赖。
- **状态与源码证据**：t55仍failure，不以12/13或浏览器23/23/Desktop PASS写成native full；BASE-03/04/09未闭合，t51不能据此当全绿。残余仅npm2/114交后端locale/i18n owner与workspace/view恢复owner。原始native日志106549bytes SHA-256 `2cad17881f5ba9e5feada80e8db8a503ec2705e3f5fa078f9dcbdc8d64cce346`；四offline日志原始hash见 `docs/compat/NATIVE-CI-EVIDENCE.md` §12.3/§12.4（完整t55详情与原文）。t55仅改两in-scope docs并本地commit不push，remote main保持c2da919e；未改产品/测试/门禁/runner/Release/tag，无泄密。

### 0.2-t45 历史失败（仅绑定旧 `9d7e13e`，已被 §0.2 t55记录取代为历史）

- **绑定与最终代码 SHA**：`9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d`（t49 前端/DSH locale + 父 `83d0ec8e` t50 后端，含 t42 `632da518`、t44 `d1e8cde3`、Wave2 t47/t48 等；captain 确认这是本轮最终代码 SHA）。t45 开始时本地 HEAD 即该 SHA、工作树干净、远端为父 `83d0ec8e`；release-ops fast-forward 推送 `83d0ec8..9d7e13e main -> main` exit0，随后 `HEAD == origin/main == git ls-remote == 9d7e13e0...`。**本 run 不含后来 t52 `3a86ec3` 修复。**
- **新 run 53072737720**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53072737720>，REST workflow_dispatch（`native=true`, `native_runner=hosted`）HTTP204；API `run.head_sha=9d7e13e0...` 与最终代码 HEAD 相同；created 01:59:45Z，updated 02:23:16Z，status `completed`，conclusion **`failure`**；5 job 全部 `completed/failure`，无一 success。没有复用旧 `0c3c8cc` 的 run。
- **Offline 四 job 全部 failure**：ubuntu24 job `164343819894` runner `GitHub Actions 1000001024`；ubuntu26 `164343819960` runner `1000001025`；win24 `164343819682` runner `1000001021`；win26 `164343819922` runner `1000001023`。四者仅步骤#6 offline verify failure；四份日志相同：PASS 8 项为 node-policy/static-manifest/static-js116/static-python42/package-build338ZIP/package-artifacts337tgz/package-reproducible/tests-ci9；唯一 `[FAIL] tests-core: tests 17, pass 7, fail 10, skipped 0`；offline Summary `passed 8, failed 1, warnings 0, skipped/blocked 0`、Result FAIL、exit1。
- **Native job 164343819964**：runner `GitHub Actions 1000001022`，01:59:48→02:23:15Z，`completed/failure`；准备步骤 success 164s（真实依赖全安装），`verify full` failure 1173s。Summary **`passed 9, failed 4, warnings 0, skipped/blocked 0`，Result FAIL，exit1**：PASS 为 node-policy、static-manifest、static-js116、static-python42、package-build338ZIP、package-artifacts337tgz、package-reproducible、tests-ci9、**entry-tui PASS12537ms**；FAIL 为 `tests-core`（同17/7/10）、`npm-test`（**tests 111, pass 61, fail 50, skipped 0**，264590ms）、`entry-browser`（**20/23 PASS，Failed: standard, blank, layout**，836744ms）、`entry-desktop`（failure45269ms，真实 Desktop0.4.0-rc.2首场景 `PASS first-run profile...`、`Desktop test errors []` 后在 `tests/desktop.js:259 chooseMore` 等中文 `'DSH 工具'` 超时）。无 verify SKIP/WARN。
- **首个 npm AssertionError 原文**：`tests/activity.test.js:119` `live to-do list...` — `The input did not match the regular expression /休眠已结束/. Input: 'Error: This sleep has ended'` at `activity.test.js:139:3`，expected `/休眠已结束/`，actual 经 `src/worker.js` 转发真实 iCode 英文错误。第2项 `activity.test.js:177` 期望 `/主会话命令/` 实际 `'Error: No main-session command can be moved to the background'`。tools9项代表：`tests/tools.test.js:51` 期望 `/默认不暴露任何 DSH 工具/`，实际英文 `'No DSH tools are exposed by default (...)'`；`i18n.test.js:32` 断言 `'en' !== 'zh-Hans'`；workflow4项代表期望 `/确认/` 实际 `'Error: Confirm this operation first.'`。50失败分布 activity3/compat1/configuration6/i18n1/native5/ownership4/refinements5/review1/support4/tools9/wave2-dsh4/wave2-icode3/workflow4。
- **浏览器/Desktop 原文**：`standard` 在 `chooseMore` 等 `getByText('DSH 工具')` 超时18s；`blank` 等 `getByText('iCode 设置')` 超时18s；`layout` actual `['dark',16,'zh']` expected `['dark',16,'en']`（`web-layout.js:132`）。旧 timing 组 installed/support/navigation 本次均 PASS；新失败是 hosted 英文默认 UI/标签与旧中文定位器/期望冲突。真实 Desktop 同样在旧中文菜单定位器超时，不是缺 Electron/PTY。
- **实际安装仍全 success**：Node v24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0(icode --version0.43.0)、dsh0.4.0-rc.2、pnpm11.28.5、node-pty1.2.0-beta.15/xterm6.0.0/addon0.14.0 loaded、playwright-core1.66.1、Chrome159.0.8154.59、官方Desktop包313306880bytes/SHA512匹配/Authenticode Valid//S exit0 27.5s/exe FileVersion0.4.0-rc.2。准备 exit0 164s。
- **根因/状态**：hosted 为英文 locale；committed `9d7e13e` 的 `src/i18n.js detect()` 在纯 Node 也读到 Node24 内建 `navigator.language='en-US'` 而选择 en（本地 Windows 为 zh-CN 所以本地 offline17/17、hosted四组合7/10），t50 后端在 hosted 默认输出英文，旧中文正则/标签与部分新测试期望失败。后推送的 t52 `3a86ec303b295c6f4a5aa0dca9078f341cd82e4a` 针对纯 Node navigator + frontend-i18n 回归，但不在本 run；其 hosted 最终全量结果须新 run 验证（尤其 npm50、browser3组/Desktop定位器不可推定已解）。**t45 是 failure，当前 Wave2/t42 代码的 BASE-03/BASE-04/BASE-09 未闭合；不得把旧 `0c3c8cc` t37成功外推。** 完整原文/分布见证据文档 §0、§11；四份offline与native原始日志已在临时目录保存，GitHub run/job ID 可复核。

### 0.2-Round5 t37 历史成功（仅绑定旧 `0c3c8cc`，已被 §0.2 后续最新记录接续为历史，保留为里程碑）

- **最终稳定 SHA**：`0c3c8ccdad66343a2184d580b570b7ca486050c8`（含 t28 `904ae3e2`、t30/t31/t32/t35/t36/t38 全部修复与产品提交）。t37 开始时本地 HEAD 已是该 SHA 且工作树干净、远端为父 `205b4b6e`；release-ops fast-forward 推送 `205b4b6..0c3c8cc main -> main` exit0，随后 `HEAD == origin/main == git ls-remote == 0c3c8cc...`。未 force、未改写历史。
- **最终 run**：[run `53028922738`](https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738)，GitHub REST workflow_dispatch（`native=true`, `native_runner=hosted`）HTTP204；API `head_sha=0c3c8cc...` 与最终 HEAD 完全相同；status `completed`，conclusion **`success`**；created 19:54:41Z，updated 20:18:53Z。未复用旧 `904ae3e2` runs。
- **最终 native job**：`164200243139`，runner `GitHub Actions 1000000956`，19:54:45→20:18:52Z，`completed/success`；准备步骤 success 185s，真实 `verify full` 步骤 **success 1190s**；其它 setup/checkout/setup-node/setup-python/npm ci/post 步骤全 success。
- **offline 四 job 全 success**：ubuntu24 `164200243422` runner1000000957；ubuntu26 `164200243470` runner1000000958；win24 `164200243604` runner1000000960；win26 `164200243564` runner1000000959。同最终 SHA push run `53028910554` 也 success。
- **最终 `verify full`**：**`passed 13, failed 0, warnings 0, skipped/blocked 0`，`Result: PASS`，exit 0**；13 项全部 `[PASS]`，无 FAIL/SKIP/WARN check。真实 `npm-test` PASS `tests 82, pass 82, fail 0, skipped 0`（含新增 owner 路径回归2项与原 `workflow.test.js` 9项，82为最终日志权威总数；预期81的差异已按真实结果记录）；`entry-tui PASS` 12629ms；`entry-browser PASS` 799914ms、`Browser suites passed 23/23`（installed/support/navigation 全部实过）；`entry-desktop PASS` 90780ms，`DSH Desktop 0.4.0-rc.2` 与 PTY 等全场景 PASS。offline9项含 static-js88/python35、245 ZIP/244 tgz、tests-core13/tests-ci9 均 PASS。
- **最终实际版本**：Node v24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0（`icode --version=0.43.0`）、@deepseek-ai/dsh0.4.0-rc.2、pnpm11.28.5、node-pty1.2.0-beta.15/@xterm/headless6.0.0/@xterm/addon-serialize0.14.0 实际加载、playwright-core1.66.1 chromium/_electron 可用、Chrome159.0.8154.59、官方 Desktop 313306880 bytes SHA-512匹配/Authenticode Valid//S exit0 27.8s/exe FileVersion0.4.0-rc.2；六项指标与日志见 `docs/compat/NATIVE-CI-EVIDENCE.md` §0、§10。
- **t37 当时判定（历史）**：t37 当时 Round5 HEAD `0c3c8cc` 的真实 hosted native job success、full exit0、failed0、verify warnings0、skipped0、npm 全过、browser23/23、TUI/Desktop PASS、offline4/4 绿、run.head_sha=该 HEAD，当时满足关闭条件并以该 run 关闭当时证据缺口。平台级 `##[warning] Node.js 20 is deprecated`（actions v4 被 runner 强制用 Node24）是 GitHub runner 提示，不是 verify WARN 或失败；已在证据 §10.6 披露。t37 未创建 Release/tag/自托管 runner、未改产品/测试/断言、未输出凭据；仅改本文件与证据文档。**该成功仅绑定 `0c3c8cc`，已被后续 Wave2/t42/t49/t50 代码头 `9d7e13e` 的 t45 failure 取代为历史，不可外推当前。**

### 0.3 t29 阶段实测（历史，已被后续 §0.2-Round5 成功与 §0.2 当前失败记录取代，保留失败记录）

- t28 修复提交 `904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a`（父 `34ab697e`）推送后，t29 在该精确 SHA 上真实手动派发两次：
  - R1 [run `53015925353`](https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53015925353) / native job `164156982460` runner `GitHub Actions 1000000922`：prepare success 154s，verify full failure 1033s。
  - R2 [run `53019108684`](https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53019108684) / native job `164167609079` runner `GitHub Actions 1000000930`：同 SHA 独立确认，prepare success 106s，verify full failure 768s。
- 两次 run/native job 结论均 `failure`；每次 offline 4/4 `success`。每次 `verify full` 摘要均为 `passed 11, failed 2, warnings 0, skipped/blocked 0`，`Result: FAIL`，exit 1；无环境缺失型 SKIP。真实 `npm-test` 为 `tests 80, pass 79, fail 1, skipped 0`；`entry-tui` PASS；`entry-desktop` PASS（含 PTY，`DSH Desktop 0.4.0-rc.2`）；`entry-browser` R1 `20/23`、R2 `22/23`。
- **t28 主修复已生效**：原 `tests/workflow.test.js` 9 项在 t29 两轮全过；原失败的 Web `extended`、`review`、`handoff` 在 t29 两轮全 PASS。真实托管日志不再出现旧通用 workflow 错误主导的 9+3 失败。
- **残余 1（确定性测试夹具）**：`tests/workflow-owner.test.js:19` 是两轮 npm 唯一失败；在 `writeOwnedWorkflow` 调真实 iCode `atomic_write_owner_only_bytes` 写 `dsh-icode-owner-*\sample\.chrys\workflows\flow-demo.py` 时抛 `SecureFileError: Secure Windows file resolved outside its validated parents.`（原生 `files.py:1176` 的 final path 比对），未进入断言。需要测试 owner 修新增回归夹具，不应绕过或放宽 iCode owner 校验。
- **残余 2（浏览器）**：`navigation` 两轮均 FAIL，但 R1 是等待 `change selection` 超时（`tests/web-navigation.js:144`，真实页面仍有清除会话/等待任务完成提示），R2 是等待 iCode“切换到分支”按钮点击超时（`:58`）；`installed`、`support` 仅 R1 失败、R2 通过，属 hosted 偶发/时序。`navigation` 在旧 `76d78ea` 曾 PASS，之后主线还合入了 t28 之外的 `src/` 修改，需在最新最终 HEAD 上由实现/QA 判别真实回归或托管时序，不能归咎于 owner 修复。
- **阶段结论（历史）**：`904ae3e2` 当时不是 Round5 最终 HEAD；t29 结果仅作 `904ae3e2` 的阶段证据，当时 BASE-03/BASE-04 未关闭。后续 t35/t36/t38 等修复进入 Round5 HEAD `0c3c8cc`，t37 重新 hosted native 当时全绿（见 §0.2-Round5 与证据 §10）；再之后 Wave2/t42/t49/t50 代码头 `9d7e13e` 的 t45 为 failure（§0.2、证据§11），不能把 Round5成功外推。完整 t29 失败日志、归因表见该证据文档 §9。
- 约束：不因求绿降低 `verify.mjs` 门禁、删改断言或 mock iCode；不把部分通过/历史旧 SHA run 冒充最终成功；本轮未创建 Release/tag/自托管 runner，未输出凭据。

## 1. 文件与入口

| 文件 | 作用 |
| --- | --- |
| `scripts/ci/verify.mjs` | 唯一验证入口；实现 `--suite offline`、`--suite full`、分项状态、退出码和失败注入。 |
| `tests/ci/verify.test.js` | 辅助测试（9 项）：参数/退出码、Node 引擎边界、manifest 漂移、静态发现、语法失败、tar/SHA-256 篡改、摘要解析。不会被现有 `npm test` 的 `tests/*.test.js` glob 收集，也不递归调用离线套件。 |
| `.github/workflows/ci.yml` | 托管 runner 的离线矩阵，以及仅手动触发的 Windows 原生验收 job；默认托管 `windows-latest`，可显式选原可信自托管入口。 |
| `scripts/ci/prepare-native-hosted.ps1` | 仅在 GitHub-hosted 执行的固定版本真实原生依赖准备脚本（t26 新增，现行见 §0）。 |
| `docs/compat/NATIVE-CI-EVIDENCE.md` | t26/t29/t37/t45/t55/t59/t62 真实托管 native run 服务端证据；§0/§14 为现行最终HEAD `4479ba52`（代码SHA e4d00f24）全绿权威证据；§0E/§13 t59、§0D/§12 t55、§0C/§11 t45失败及§0A/§10 t37历史成功均按各自SHA保留。 |
| `docs/compat/HOSTED-WORKFLOW-FIX.md` | t28 对托管 elevated Windows 工作流 owner 校验失败的根因、夹具修复与本地验证。 |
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

## 3. 离线套件边界（`--suite offline`）（机制现行；表中数字为 2026-12-31 初始本机基线）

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

## 4. 完整套件边界（`--suite full`）（机制现行；下述红色为初始本地基线，不是最新远端结果）

full 先执行上述 9 个离线检查，然后打印原生环境诊断并执行：

| 检查 id | 行为 | 环境缺失时 |
| --- | --- | --- |
| `npm-test` | 原样执行 `npm test`（`node --test --test-concurrency=3 tests/test... tests/*.test.js`），不裁剪用例、不改断言，实时输出；解析 `tests/pass/fail/skipped`。退出码非零、fail>0 或通过数不等于总数均为 `FAIL`。 | 真实 iCode/DSH 缺失会表现为用例自身失败或超时，仍记 `FAIL`。 |
| `entry-tui` | 若 `pythonPath()` 找到已安装 iCode Python，运行原 `tests/tui.js`，要求退出 0 且输出 `TUI reference complete`。 | 标记 `SKIP`（未运行），整体非零。 |
| `entry-browser` | 检查 Playwright、`findCli()` 可用 DSH CLI、已安装 iCode Python；全部具备才执行原 `npm run test:browser`（23 组串行），退出 0 才 `PASS`。 | 任一缺失即 `SKIP` 并列出缺失项，整体非零。 |
| `entry-desktop` | 检查 Windows、Playwright（Electron）、`findDesktop()` 找到已安装 DSH Desktop、已安装 iCode Python；全部具备才执行原 `npm run test:desktop`。 | 任一缺失即 `SKIP` 并列出缺失项，整体非零。 |

full 只报告，不把环境缺失或 `npm test` 失败伪装成成功。**2026-12-31 初始本机基线**执行 `node scripts/ci/verify.mjs --suite full` 当时退出 1：离线 9 项中 `node-policy WARN`、其余 8 项 PASS；`npm-test FAIL`（`tests 71, pass 58, fail 13, skipped 0`）；`entry-tui PASS`；`entry-browser SKIP`（缺 Playwright 与可解析 DSH CLI）；`entry-desktop SKIP`（缺 Playwright）；Summary `passed 9, failed 1, warnings 1, skipped/blocked 2`。这是历史初始红色基线，**不得当作现行结果**。现行结果见 §0.2 与 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§14：**t62 在最终 HEAD `4479ba52`（代码 SHA `e4d00f24`）的真实 hosted full 为 `passed 13, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0；npm-test PASS tests114/pass114/fail0/skipped0；entry-tui PASS12316ms；entry-browser PASS762831ms 23/23；entry-desktop PASS90128ms真实Windows Desktop全场景；offline9项全PASS（static-python43、340ZIP/339tgz、tests-core17、tests-ci9）。** 这是现行最终代码的native full全绿。历史 t59 `9c2d2116` `passed11 failed2`、t55 `c2da919e` `passed12 failed1`、t45旧`9d7e13e` `passed9 failed4`（§0.2-t45/证据§11）、t37旧`0c3c8cc` `passed13 failed0`全绿（§0.2-Round5/证据§10）、t29 `passed11 failed2`（§0.3/证据§9）均保留为历史，不是现行。CI 默认离线矩阵仍不调用 full。

## 5. Node 版本政策与实测证据

`package.json engines.node` 为 `^24.22.3 || >=26.13.1`。因此 Node 24 线最低 24.22.3，Node 26 线最低 26.13.1；低于任一线最低补丁的 Node 24.12.0 不在声明支持范围。`verify` 内置的小型范围求值只支持 engines 使用的比较符（`||`、`^`、`~`、`>=`、`>`、`<=`、`<`、`=`），不联网、不依赖 semver 包；不支持表达式会显式失败。

CI 矩阵固定 `ubuntu-latest`、`windows-latest` 与 Node `24.22.3`、`26.13.1`（四个组合），并传 `--require-supported-node`，用 `actions/setup-node@v4` 的 `check-latest: false` 与 `actions/setup-python@v5`（3.12）提供可复现运行时。**这些远端 job 已在 GitHub 上实际执行并持续通过**：见 §0.1 的 push/手动 run 列表与 `docs/compat/NATIVE-CI-EVIDENCE.md`；§5 表格下半部分是本机 2026-12-31 初始测量，仅作当时运行时对照。现行托管 native 固定使用 Node 24.22.3 + Python 3.14.9（供真实 iCode），不复用早期 3.12 计划口径。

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

## 6. 初始 71 项与入口的依赖分层（2026-12-31 历史实测；当前测试总数已变化）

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

## 7. 初始已知环境失败（2026-12-31 历史基线；后续已修复，不再是现行失败清单）

以下 13 项来自 2026-12-31 初始基线 `npm test` 的真实输出，保留为历史证据；它们不是现行已知失败清单。后续实现/测试与 t28 已修复其中 DSH CLI/PTY 解析、iCode API 适配与真实行为断言等缺口；当前测试总数也从71增长。`verify --suite full` 从不跳过或伪造这些检查；最新托管结果与残余以 §0 和 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§9 为准。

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

## 8. 其他原生入口与初始受控运行方式（下表为 2026-12-31 本机历史；现行托管入口见 §0）

入口均不属于 `npm test` 的 71 项，依赖真实程序，不能用离线矩阵替代：

| 入口 | 实测（2026-12-31，本机） | 真实依赖与边界 |
| --- | --- | --- |
| `npm run test:tui` → `node tests/tui.js` | **实际退出 0**。输出包括 `TUI: 28 species, native idle, blink and petting frames`、`TUI: real chat, approval selector, composer, model, agent, tools, undo and function keys`、`TUI: workspace, conversation outline, tabs...`、`TUI reference complete: workflow, slash list, six settings tabs, queue, interrupt and continue`。 | 真实已安装 iCode Python 的 Textual 无窗口 TUI 与本机回环模型；本机 v0.43.0 可完成该参考入口。full 的 `entry-tui` 在找到 iCode Python 时实跑并报告通过。 |
| `npm run test:browser -- standard` → `node tests/run-web.js standard`，再 spawn `tests/web.js` | **实际退出 1**，`Error: Cannot find module 'playwright'`（从 `tests/web.js`），`Browser suites passed 0/1`。尚未进入任何浏览器步骤。 | 需要 Playwright 模块（`PLAYWRIGHT_MODULE` 可指定）、Chromium/Chrome（或 `CHROME_PATH`）、`findCli()` 可用且兼容的 DSH、真实 iCode、Git（README 说明）。`npm run test:browser` 全量串行 23 组；`npm run test:web` 是直接 `tests/web.js` 的 standard 入口，同样先 require Playwright（本任务未单独运行 `test:web` 命令）。 |
| `npm run test:desktop` → `node tests/desktop.js` | **实际退出 1**，`Error: Cannot find module 'playwright'` 从 `tests/desktop.js`，在任何 Electron 启动前失败。`findDesktop()` 已找到已安装 Desktop，但桌面验收本身未执行，不能声称通过。 | 仅 Windows；需要 Playwright 的 Electron 支持、真实已安装 DSH Desktop（签名应用，本机 `findDesktop()` 找到其 exe 与随附 wrapper）、真实 iCode Python、回环模型。测试会使用独立 `--user-data-dir`、临时 `DSH_HOME`/native iCode 目录，并检查注册表协议未被意外改变；不会用离线 mock 冒充。 |

**现行受控原生 job（t26 起的实际形态，已在 hosted 实跑）**：`.github/workflows/ci.yml` 的 `native-windows` 只在 GitHub 手动 `workflow_dispatch` 且输入 `native: true` 时运行，并执行 `node scripts/ci/verify.mjs --suite full --require-supported-node`。

- 默认 `native_runner=hosted`：在一次性 GitHub 托管 `windows-latest` 运行；checkout（`persist-credentials:false`）、`actions/setup-node@v4` 固定 Node 24.22.3、`actions/setup-python@v5` 固定 Python 3.14.9 x64、`npm ci --ignore-scripts --no-audit --no-fund`、`pwsh -NoProfile -File scripts/ci/prepare-native-hosted.ps1`，然后 full verify。准备脚本要求 `GITHUB_ACTIONS=true` 且 `RUNNER_ENVIRONMENT=github-hosted`，否则拒绝；它只在 runner 临时目录/官方默认安装位置准备真实 iCode、DSH CLI/PTY、pnpm、Playwright、Chrome 与官方签名 DSH Desktop，并做版本/哈希/签名/安装后版本核验，随后把非秘密工具路径写入 `GITHUB_ENV`/`GITHUB_PATH`。实际版本、t26/t29/t37/t45/t55/t59历史见证据 §0A/§0C/§0D/§0E/§9–§13；**现行 t62 最终 HEAD `4479ba52`（代码 SHA e4d00f24）的准备 success137s、真实依赖齐全，full verify success1165s；见证据 §0/§14**。
- 显式 `native_runner=self-hosted`：保留原手动自托管入口，`runs-on` 返回 `[self-hosted, windows, icode-native]`。该专用可信 runner 不在本仓库配置，当前仓库注册 runner 数为 0；需预先具备真实 iCode Python、兼容 DSH CLI（含 node-pty/xterm）、真实 DSH Desktop、支持 Electron 的 Playwright 与 Chromium、Git。未提供时该入口无法执行，绝不是通过；不要把不可信 PR 代码路由到私有 runner，仅由可写成员手动触发，必要时用受保护 Environment。
- push、PR、默认 dispatch（`native` 非 true）均跳过 native；skipped 不代表原生通过。只有手动 hosted/可信自托管真实运行的 job 结论才算证据。**现行 t62 最终 HEAD `4479ba52`（代码内容 SHA `e4d00f24`）的手动 hosted run `53091293554` / native job `164403207831` 是 `completed/success`：prepare success137s、verify full success1165s，Summary passed13 failed0 warnings0 skipped0，Result PASS exit0；npm-test tests114/pass114/fail0/skipped0；真实entry-tui PASS12316ms；entry-browser PASS762831ms Browser suites passed23/23（含missing-icode PASS11s、extended PASS36s）；真实Desktop PASS90128ms全场景；四个offline全success各9/9（340ZIP/339tgz、static-js116、static-python43、tests-core17、tests-ci9）。这是现行最终代码的hosted native全绿证据，满足关闭BASE-03/04最终hosted证据缺口条件；不替代t43独立复验/t51最终文档，不称发布/tag/all verified。** 历史 t59 `53088447404`/9c2d2116 failure（113/114、browser21/23、passed11 failed2）保留在§0.2-t59/证据§13；t55 `53084461492`/c2da919失败在§0.2-t55/证据§12；t37 `53028922738`全绿仅绑定旧Round5`0c3c8cc`（§0.2-Round5历史）；t45 `53072737720`为更早9d7e历史；t29在904ae3e2两次failure为阶段历史；t53 run53075810175已取消作废。不得把旧成功当现行，也不得把部分通过混同为最终成功。

## 9. GitHub Actions 工作流（现行结构与服务端实测）

`.github/workflows/ci.yml`：

- 触发：push 到 `main`、`pull_request`、手动 `workflow_dispatch`（布尔 `native` 默认 false；choice `native_runner` 默认 `hosted`，可选 `self-hosted`）。权限仅 `contents: read`，checkout `persist-credentials: false`。无秘密引用、无令牌、无私人机器路径、无用户 profile、无缓存注入。
- `offline` job：`fail-fast: false`，矩阵 `{ubuntu-latest, windows-latest} × {24.22.3, 26.13.1}`；依次 checkout、setup-node（精确版本、不自动追 latest）、setup-python 3.12、`npm ci --ignore-scripts --no-audit --no-fund`、`node scripts/ci/verify.mjs --suite offline --require-supported-node`。verify 离线内部执行两次 `npm run --silent package` 并核对摘要与归档，因此每个矩阵 job 都包含可重复打包/产物校验。超时 20 分钟。
- `native-windows` job：条件 `github.event_name == 'workflow_dispatch' && inputs.native == true`，`runs-on` 由 `native_runner` 决定（默认单标签 `windows-latest`；`self-hosted` 时 `fromJSON` 返回原三标签数组），Node 24.22.3，`npm ci ...`。hosted 路径额外 setup Python 3.14.9 与 `scripts/ci/prepare-native-hosted.ps1` 准备，再 `node scripts/ci/verify.mjs --suite full --require-supported-node`；自托管路径不跑下载准备步骤。它不再只存在于配置：t26两run、t29两run、t37 `53028922738`、t45 `53072737720`、t55 `53084461492`、t59 `53088447404` 与 **t62当前最终 run `53091293554`** 都在真实GitHub托管runner上执行并产出日志。t37旧`0c3c8cc`success/full13/13历史；t45旧`9d7e13e` failure passed9 failed4历史；t55旧`c2da919e` failure passed12 failed1历史；t59旧`9c2d2116` failure passed11 failed2（npm113/114、browser21/23）历史；**t62在当前最终HEAD `4479ba52`（代码SHA e4d00f24）上completed/success、full passed13 failed0 warnings0 skipped0 exit0；npm114/114、TUI PASS12316ms、browser23/23 PASS762831ms、真实Desktop PASS90128ms、offline4/4各9/9。** 因为使用真实固定版本软件与未放宽的full门禁，不把部分通过、旧SHA成功或hosted假通过当成功。

**YAML 校验与现状**：t26 改 workflow 后用临时 `yaml@2.8.1`（仓库外）`parseDocument(..., {strict:true, uniqueKeys:true})` + `toJS()` 解析无 errors；结构断言含权限/事件/离线矩阵/两步骤命令、hosted 与 self-hosted 条件、无 `secrets.`/`GITHUB_TOKEN`。该 workflow 已实际推送到 GitHub `main` 并触发；t62 在最终HEAD成功派发并在hosted runner上完整执行，offline4/4 success、native verify full 13/13 PASS、job success。t26/t29/t37/t45/t55/t59/t62 的 run URL、job ID、步骤结论见 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§14。本地解析只证明语法/结构，不替代服务端日志。

## 10. 复现的打包与产物观测

离线 verify 的 `package-build` → `package-artifacts` → `package-reproducible` 在同一工作区快照连续构建两次，`dist/dsh-icode-0.3.0.sha256` 两次逐字节相同，sha256 清单与 zip/tgz 实际摘要匹配，tar 成员全部安全且核心文件存在。摘要值以每次 `dist/dsh-icode-0.3.0.sha256` 和 verify 输出为准，不在会随打包变化的本文里写死。**初始 2026-12-31 基线**当时报告 `Verified 199 ZIP entries`、tgz `198` 个成员；随任务新增脚本、测试、文档与报告，条目数自然增长：t29 `904ae3e2` 236 ZIP/235 tgz，t37 `0c3c8cc` 245 ZIP/244 tgz，t45 `9d7e13e` 338 ZIP/337 tgz，t55 `c2da919e` 339 ZIP/338 tgz，**现行 t62 最终HEAD `4479ba52`（代码e4d00f24）托管实测为 `package-build/reproducible` 各验证 340 个 ZIP 条目、`package-artifacts` 339 个 tgz 成员，四组合 offline 与 native内三次打包检查全部 PASS**。harness 只核对必需成员、安全规则与摘要绑定，不硬编码总数。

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
| full 退出 1，`npm-test FAIL` | 读实时 `npm test` 输出与 Summary；§7 的13项是初始历史清单。**现行 t62 最终HEAD `4479ba52`（代码 e4d00f24）：`npm-test PASS 286288ms，tests 114, pass 114, fail 0, skipped 0`（duration285924.8888，114个✔、0个✖、无failing tests）。t59 唯一retry_calls mock问题已由t61修复并在hosted直接验证：`✔ W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata (5407.4289ms)`；t55/t58 i18n默认断言继续通过（M3/M4✔8995.885ms、M3/M5✔8589.721ms）；t52/t54回归/owner2项/原workflow全过。** 历史t59 `9c2d2116` 113/114（仅retry_calls实际3期望2）、t55 `c2da919e`112/114、t45 `9d7e13e`61/111、t37旧`0c3c8cc`82/82 PASS均保留为历史。不得改断言/把fail记skip；若未来再红按具体失败交owner。不得改断言/把fail记skip，按具体失败交owner。 |
| full 退出 1，`entry-browser`/`entry-desktop SKIP` | 报告环境缺失：先补 Playwright（可设 `PLAYWRIGHT_MODULE`）、受支持且可解析的 DSH CLI、Desktop、iCode、Chromium。托管手动 `native=true, native_runner=hosted` 准备步骤已实测提供真实依赖，不再缺 Playwright/Electron/PTY；**现行 t62 最终HEAD `4479ba52`（代码e4d00f24）：entry-tui PASS12316ms；entry-desktop PASS90128ms真实Windows Desktop全场景exit0；entry-browser PASS762831ms `Browser suites passed 23/23`全PASS无Failed（standard45s、installed53s、missing-icode11s、extended36s、admin53s、blank22s、media22s、activity30s、surfaces37s、navigation36s、reports49s、tools22s、support33s、editor31s、review27s、queue32s、commands39s、handoff31s、layout37s、entries26s、side29s、icons26s、tabs37s）；t59曾FAIL的missing-icode/extended在最终run均已实过，t61的60s等待验证生效。** t59 `9c2d2116` entry-browser21/23（missing-icode goto18s、extended等中文分支18s）与Desktop/TUI绿为历史（§0.2-t59/证据§13）；t55 `c2da919e` browser23/23/Desktop PASS历史；t45旧9d7e browser20/23/Desktop定位器失败亦历史。`SKIP` 仍是从不计通过的诚实结果。 |
| 远端 Actions 失败/未运行 | 远端 offline 已验证：先看具体 run/job 与 `docs/compat/NATIVE-CI-EVIDENCE.md`；offline 四矩阵多次 success。托管 native 检查准备步骤日志（版本/哈希/签名）、再用受支持 Node 本地复跑同一最终 SHA，不要用本机 Node24.12 的 WARN 结果替远端断言。 |
| native 失败指向默认 locale / view 恢复断言 | **现行 t62 最终HEAD `4479ba52`（代码e4d00f24）：verify full全13项[PASS]，无FAIL/SKIP/WARN，warnings0 skipped0 failed0 exit0；t61已解决t59三处残余并在hosted直接验证：wave2_edges确定性retry mock通过（W2/P2-12/13/14/19✔5407ms，calls==2/磁盘{}/备份原字节/不走fallback），missing-icode PASS11s、extended PASS36s（60s等待内完成，未放宽断言），npm114/114、browser23/23、TUI/Desktop PASS。** 历史t59 `9c2d2116` npm113/114仅retry计数假设+browser21/23两慢载为历史（§0.2-t59/证据§13）；t55 `c2da919e` npm112/114（i18n默认+line98 JSONDecodeError）历史；t45旧9d7e中文输出50fail历史；t37旧0c3全绿仅历史；t28/t35 owner-correct夹具已由t29/t37 hosted验证。不得为绿改断言、mock或绕过owner/恢复校验；若未来回归按具体失败交owner。 |

## 12. 初始任务未做/不声称（2026-12-31 历史边界；现行已推进，见 §0）

- 未改 `src/`、`backend/`、`scripts/dsh.js`、`scripts/desktop.js`、`scripts/package.py`、`tests/*.test.js`、`package.json`、`cordis.patch.yml`；未修第 7 节任何既有失败。
- 未安装 Playwright/Chromium，也未把可选验收依赖加入项目依赖或锁文件；Desktop 未实际启动验证，浏览器未进入执行；仅如实记录缺失模块的非零基线。
- 初始 2026-12-31 任务当时未推送/触发 GitHub Actions，远端与自托管 native job 当时只是已解析配置；后续 t26 已推送 workflow、实际触发 hosted native、安装真实 Desktop/Playwright/Chrome 并得到真实日志，t29在t28修复上阶段重跑，t37在旧Round5代码`0c3c8cc`曾全绿（历史里程碑），t45在`9d7e13e`失败、t55在`c2da919e`失败、t59在`9c2d2116`失败均保留为历史。**现行 t62 在 t61修复后的最终 HEAD `4479ba52`（代码内容 SHA `e4d00f24`；docs-only差别仅两证据文档）上新 hosted run `53091293554` 全绿：5 jobs全completed/success（native job164403207831 runner GitHub Actions1000001057，prepare success137s，verify full success1165s）；四offline job各passed9 failed0 warnings0 skip0 exit0（340 ZIP/339 tgz reproducible、tests-core17、tests-ci9、static-js116、static-python43）；native verify full `passed 13, failed 0, warnings 0, skipped/blocked 0, Result PASS, exit0`；npm tests114 pass114 fail0 skipped0；entry-tui PASS12316ms；entry-browser PASS762831ms Browser suites passed23/23（missing-icode11s/extended36s恢复）；真实Desktop PASS90128ms全场景；实际托管安装全部版本/签名核验成功。** 现行事实见 §0.2 与证据 §0/§14；以t62最终HEAD真实hosted成功关闭BASE-03/BASE-04最终hosted native证据缺口。仍待t43独立复验与t51最终用户文档终态，本任务不称已发布/tag/全矩阵all verified；产品透明残余按owner报告保留。t53 run53075810175已取消作废。初始离线套件历史、t37历史成功、t45/t55/t59失败均保留；不再声称“未触发远端”或“未运行 Desktop/浏览器”，不把旧结果当当前最终代码结论。
