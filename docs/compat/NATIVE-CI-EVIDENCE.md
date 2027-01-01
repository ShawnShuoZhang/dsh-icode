# GitHub Actions 托管原生验收证据（NATIVE-CI-EVIDENCE）

初版记录日期：2027-01-01（Asia/Shanghai）；t29 阶段更新；t37 Round5 历史成功；t45（`9d7e13e`）失败；**t62（t61 测试稳健性修复后的最终 HEAD `4479ba52`，代码 SHA `e4d00f24`）最终更新：2027-01-01（Asia/Shanghai，真实 hosted native 全绿；verify full passed 13 failed 0 warnings 0 skipped 0，npm 114/114，browser 23/23，TUI/Desktop PASS）**。本文件只报告真实 `workflow_dispatch` 的 GitHub 服务端事实与日志结论，不修改产品代码、不改既有测试断言、不降低 `verify.mjs` 的门禁，也不把部分通过或 `SKIP` 写成 native full 通过。

## 0. 现行结论（t62 最终 HEAD `4479ba52` / 代码 SHA `e4d00f24`：真实 hosted native 全绿，verify full 13/13 PASS、npm 114/114、browser 23/23、TUI/Desktop PASS）

> **口径**：§0 与 §14 是刚完成的 t62 最新且现行成功实测，绑定最终 `run.head_sha=4479ba52bc32786738806bd77d5170d4c35729c9`（t59失败证据 docs-only 提交，父 `e4d00f24ed7747f143041b7277cc6b92473c0a95` t61 code/tests修复）。§0E/§13 的 t59（9c2d2116 failure）、§0D/§12 t55（c2da919 failure）、§0C/§11 t45（9d7e13e failure）、§0A/§10 t37（0c3c8cc历史成功）、§0B/§9 t29 与 §1–§8 t26 全部保留为历史，不删改、不外推。t53取消 run作废。

**最终结论：在 captain 确认的最终稳定 HEAD `4479ba52bc32786738806bd77d5170d4c35729c9` 上，真实 GitHub hosted native run `53091293554` 结论 `completed/success`。四个 offline job 全 success；native prepare success；`verify --suite full --require-supported-node` exit0，`passed 13, failed 0, warnings 0, skipped/blocked 0`，`Result: PASS`；真实 iCode TUI PASS、真实 Chrome 浏览器 23/23 全 PASS（含 t59新失败的 missing-icode、extended 均已转绿）、真实 Windows Desktop 全场景 PASS。t62 以该最终 HEAD 的成功 run 关闭 BASE-03/BASE-04 的最终 hosted native 证据缺口；但 t43 独立复验与 t51 最终用户文档仍未终态，本任务不称已发布、未建 tag/Release、不称全矩阵 all verified。**

- **最终 HEAD 与代码 SHA**：repo HEAD=`4479ba52bc32786738806bd77d5170d4c35729c9`（release-ops t59失败证据 docs-only 提交）→ 父 **`e4d00f24ed7747f143041b7277cc6b92473c0a95`**（t61 tests稳健性修复，仅 tests/fixtures/wave2_edges.py、tests/web.js、tests/web-extended.js 与 owner报告）；祖先 `dc649219`（t60用户文档）、`9c2d2116`（t58 code）、`06b3b71`（t55 docs）、`e9febff`（t57 docs）、`c2da919`（t54）。`git diff --stat e4d00f24..4479ba52` 仅 docs/compat/NATIVE-CI-EVIDENCE.md、docs/compat/CI.md 两文件：最终 HEAD与 e4d00f24 的 src/backend/tests/package/locale/workflow 内容完全相同，代码内容 SHA=e4d00f24。t62开始时 `git rev-parse HEAD == git ls-remote origin refs/heads/main == 4479ba52...`、工作树干净、captain GO确认。t62未再 push代码或文档，remote main保持4479ba52。
- **新 run**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>，REST `workflow_dispatch`（`ref=main`, `native=true`, `native_runner=hosted`，HTTP204）；API `run.head_sha=4479ba52bc32786738806bd77d5170d4c35729c9` 与最终 HEAD 逐字符相同；created **04:56:20Z**，updated **05:19:13Z**，status **`completed`**，conclusion **`success`**，5 jobs全success。未复用 t59 run `53088447404`/9c2d2116 或任何旧 run。
- **最终五 job 全 `completed/success`**：
  - **Native job `164403207831`**：runner **`GitHub Actions 1000001057`**，started 04:56:23Z，completed **05:19:12Z**，`completed/success`。步骤 #1 Set up job success1s；#2 Checkout without persisting credentials completed/success 7s；#3 Use supported Node version completed/success 8s；#4 Use Python3.14.9 success40s；#5 Install locked dependencies success2s；#6 Prepare real native prerequisites **success137s**；#7 Full verification **success1165s**；#12/#13/#14 post均success0/0/2s；#15 Complete job success1s。
  - Offline ubuntu24 Node v24.22.3 job `164403208081` runner `1000001058`（04:56:23→04:56:40Z）success；ubuntu26 Node v26.13.1 `164403208199` runner `1000001060`（→04:56:42Z）success；win24 Node v24.22.3 `164403208264` runner `1000001061`（→04:57:01Z）success；win26 Node v26.13.1 `164403208156` runner `1000001059`（→04:57:00Z）success。
- **Offline 四份日志逐一实测**：每份 `passed 9, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0。逐项 node-policy（Node 24.22.3/26.13.1 engines符合）、static-manifest、static-js **116**、static-python **43**、package-build **340 ZIP**、package-artifacts **339 tgz**、package-reproducible **340/339 摘要一致**、tests-core **17 tests passed**（client/tools/compat/review-fixes）、tests-ci **9 tests passed**。四 raw hash见 §14.3。
- **Native `verify --suite full` 最终逐项全 `[PASS]`**：offline9项同上（Python3.14.9）→ `npm-test` **PASS 286288ms：`npm test exit 0: tests 114, pass 114, fail 0, skipped 0`**（Node `tests114/suites0/pass114/fail0/cancelled0/skipped0/todo0/duration_ms285924.8888`，日志114个`✔`、0个`✖`、无failing tests）→ `entry-tui` **PASS 12316ms**（真实iCode TUI `TUI reference complete`）→ `entry-browser` **PASS 762831ms**（`all existing browser acceptance suites exited 0`，`Browser suites passed 23/23`，无Failed）→ `entry-desktop` **PASS 90128ms**（`real Windows Desktop acceptance exited 0`，`DSH Desktop 0.4.0-rc.2`多场景含PTY全PASS）。Summary **`passed 13, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0**。无 verify FAIL/SKIP/WARN。
- **t61 修复在 hosted 直接验证**：t59 唯一 npm 失败 `wave2_edges.py:143 retry_calls` 已消失，日志 `✔ W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata (5407.4289ms)`；t55 i18n失败继续通过 `✔ RM-F04-I18N-01 M3/M4: real Localizer en/zh... (8995.885ms)`、`✔ RM-F04-I18N-01 M3/M5... (8589.7208ms)`；t52/t54回归、owner2项与旧 workflow均通过。t59 browser `missing-icode` 已 `PASS 11s`、`extended` 已 `PASS 36s`；全部23组含 standard45s、installed53s、extended36s、admin53s、blank22s、media22s、activity30s、surfaces37s、navigation36s、reports49s、tools22s、support33s、editor31s、review27s、queue32s、commands39s、handoff31s、layout37s、entries26s、side29s、icons26s、tabs37s均PASS。t61的60s等待/确定性retry mock使实际 hosted 全过，不把本地结果替代此日志。
- **实际托管安装全成功**：`runtime: node=v24.22.3 npm=11.19.1`；Python `3.14.9` hostedtoolcache；`iCode-TUI 0.43.0`（`icode --version => 0.43.0`）；`@deepseek-ai/dsh@0.4.0-rc.2`；pnpm `11.28.5`；node-pty `1.2.0-beta.15`/`@xterm/headless6.0.0`/`addon-serialize0.14.0` loaded object；playwright-core `1.66.1` loaded function/function；Chrome `159.0.8154.59`；官方Desktop `bytes=313306880`下载`2.2s`、SHA-512匹配、Authenticode Valid、`/S` exit0 `26.5s`、Desktop exe FileVersion `0.4.0-rc.2`+bundled CLI。Native环境输出真实 DSH CLI runner-temp npm入口、iCode Python runner-temp venv、真实Desktop安装路径、Playwright installed。无缺件。
- **披露**：GitHub runner 平台级 `##[warning] Node.js 20 is deprecated...actions/checkout@v4,setup-node@v4,setup-python@v5`及Node punycode DeprecationWarning仍可能出现；不是 verify WARN/失败，verify warnings=0、Result PASS、job success。详见 §14.6。
- **边界与残余**：t62真实最终HEAD hosted全绿，关闭 BASE-03/BASE-04最终hosted native证据缺口；不替代 t43独立复验，t51最终用户文档仍待完成，不称已发布/tag/Release或全矩阵all verified。产品/API透明残余（如F-07未验证独立项、i18n显式热切换重建界限等）仍按各owner/QA报告口径保留，本任务未改产品/测试/断言/门禁/.github/README/合同矩阵路线，未注册runner/Release/tag，无泄密。仅改两 in-scope 文档并本地commit不push，captain统一推送文档链。详见 §14。

## 0E. t59 历史失败（仅绑定 `9c2d2116`，已被 §0 t62 成功记录取代为历史）

> **口径**：§0E 与 §13 是 t59（代码 `9c2d2116f7b100f2e46e423aaa7bf0d25183ec13`，含 t58 对 t55 残余的修复）的历史实测，当时结论 failure；t58 i18n已修，但残余npm retry计数1项+browser2组，随后t61修此3处并在§0/§14 t62真实hosted全绿。§0D/§12的t55（`c2da919e`）、§0C/§11 t45（`9d7e13e`）、§0A/§10 t37（`0c3c8cc`）、§0B/§9 t29与§1–§8 t26均只作历史保留，不删改。t53取消run作废。旧成功/失败均按各自SHA保留，不冒充当前最终成功。

**t59 当时结论（历史）：在代码 SHA `9c2d2116f7b100f2e46e423aaa7bf0d25183ec13` 上，当次 hosted native run `53088447404` 结论为 `failure`。但结果再次改善：四个 offline job 全部 success（每份 passed9 failed0 warnings0 skip0）；native prepare success；`verify full` passed 11 / failed 2 / warnings 0 / skipped 0；真实 `entry-tui` 与 `entry-desktop` PASS；t55 的 i18n 默认 locale 失败已不再出现，npm 114 项中 113 pass / 1 fail；但新残余是 `tests/fixtures/wave2_edges.py:143` retry_calls 计数断言（期望2实际3）以及浏览器 `missing-icode`、`extended` 两组失败（21/23）。t59 仍不能关闭 BASE-03/BASE-04，也不是 t51 的最终绿灯证据。**

- **精确绑定**：t58 修复提交 `9c2d2116f7b100f2e46e423aaa7bf0d25183ec13`（父 `06b3b71` t55失败证据文档；祖先 `e9febff` t57 docs、`c2da919e` t54、`3a86ec3` t52）。t59 开始时本地 HEAD=9c2d2116、工作树干净，远端 `origin/main=c2da919e`；release-ops fast-forward `git push origin main` 成功（`c2da919..9c2d211 main -> main`，exit0，未 force），随后 `HEAD == origin/main == git ls-remote == 9c2d2116...`。captain GO 确认远端/HEAD 精确 `9c2d2116...` 并列为新最终代码 SHA。派发后 captain 的 t60 用户文档 commit `dc649219`（父9c2d211）仅本地未推、未进入本 run；`run.head_sha=9c2d2116f7b100f2e46e423aaa7bf0d25183ec13` 与代码 SHA 逐字符相同。
- **新 run**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53088447404>，GitHub REST `workflow_dispatch`（`ref=main`, `native=true`, `native_runner=hosted`，HTTP204）；created 04:27:56Z，updated 04:49:04Z，status `completed`，conclusion **`failure`**。未复用 t55 run `53084461492`/c2da919 或任何旧 run。
- **Offline 四 job 全部 `completed/success`**：ubuntu24 Node v24.22.3 job `164394198709` runner `GitHub Actions 1000001049`（04:28:00→04:28:20Z）；ubuntu26 Node v26.13.1 `164394198929` runner `1000001052`（04:27:59→04:28:19Z）；win24 Node v24.22.3 `164394198728` runner `1000001050`（→04:28:39Z）；win26 Node v26.13.1 `164394198854` runner `1000001051`（→04:28:29Z）。每份下载日志实测 `passed 9, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0：node-policy、static-manifest、static-js **116**、static-python **43**（新增 tests/fixtures/i18n_defaults.py）、package-build **340 ZIP**、package-artifacts **339 tgz**、package-reproducible 340/339 摘要一致、tests-core **17**、tests-ci **9**。实际计数与 captain 预期一致；四原始日志hash见 §13.3。
- **Native job `164394198490`**：runner **`GitHub Actions 1000001048`**，04:27:59→04:49:04Z，conclusion **`failure`**；步骤#1–#5全success；#6 Prepare real native prerequisites **success 128s**；#7 Full verification **completed/failure 1060s**；post正常。`verify full` Summary **`passed 11, failed 2, warnings 0, skipped/blocked 0`、`Result: FAIL`、exit1**：PASS 11=离线9项（native内 static-python43、340ZIP/339tgz、tests-core17、tests-ci9均PASS）+ **`entry-tui` PASS11510ms** + **`entry-desktop` PASS75211ms（真实Windows Desktop全场景exit0）**；FAIL 2=`npm-test`、`entry-browser`。
- **npm-test**：FAIL249878ms，**`tests 114, pass 113, fail 1, skipped 0`**（Node `duration_ms249557.9257`）。t55 的 `tests/i18n.test.js:32` `'en' !== 'zh-Hans'` 默认 locale 假设失败已不在失败名单；t58 的动态断言修复在 hosted 生效，112→113 pass。唯一失败为 `tests/refinements.test.js:27` W2/P2-12/13/14/19 workspace canonical identity/view.json backup recovery… → `tests/fixtures/wave2_edges.py:143 assert len(retry_calls) == 2, retry_calls` **`AssertionError: ['C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\dsh-icode-wave2-edges-mlz8unf9\\viewstore-retry\\viewstore\\dsh-icode\\view.json', <同一路径>, <同一路径>]`**（实际3次调用，expected2）。这是 t58 新增的首次 OSError retry 计数测试在 hosted 的新残余，不再是 t55 的 line98 `JSONDecodeError` 失败；需 t58/workspace owner 查重试路径调用计数/是否多写一次或mock跨平台差异。完整栈见 §13.5。
- **entry-browser**：FAIL712262ms，**`Browser suites passed 21/23`，`Failed: missing-icode, extended`**。其余 standard/installed/admin/blank/media/activity/surfaces/navigation/reports/tools/support/editor/review/queue/commands/handoff/layout/entries/side/icons/tabs 21组PASS（含 t54 曾验证的 standard/blank/layout 与 t55全绿组）；新失败：
  - `missing-icode` FAIL33s：页面停在 `HARNESS / Loading plugins…`，`page.goto: Timeout 18000ms exceeded. navigating to "http://127.0.0.1:64203/?token=<redacted>" waiting until "domcontentloaded"` at `tests/web.js:129:14 exercise`（node exit1）。属真实缺iCode fallback场景启动加载超时，未见行为断言；可能托管时序或新回归，需隔离复现。
  - `extended` FAIL53s：`locator.waitFor: Timeout18000ms exceeded waiting for locator('#dsh-icode-view').contentFrame().getByText('已创建 iCode 分支', { exact:true }).first() to be visible` at `tests/web-extended.js:214:59`（node exit1）。t55 extended 曾 PASS；t59 hosted英文locale/官方绑定或时序下等待中文分支提示未出现，需实现/测试 owner 在最终9c2d2116核查（t58未改前端）。两浏览器失败均为真实日志 exit1，不记 SKIP，不计23/23。
- **实际托管安装全成功**：Node `v24.22.3`/npm `11.19.1`、Python `3.14.9`、iCode-TUI `0.43.0`（`icode --version => 0.43.0`）、DSH CLI/Desktop `0.4.0-rc.2`、pnpm `11.28.5`、node-pty `1.2.0-beta.15`/`@xterm/headless6.0.0`/`addon-serialize0.14.0` loaded object、playwright-core `1.66.1`、Chrome `159.0.8154.59`；官方 Desktop `deepseek-harness-0.4.0-rc.2-win-x64.exe` 313306880 bytes下载3.1s、SHA-512匹配、Authenticode Valid、/S exit0 28.9s、安装 exe FileVersion0.4.0-rc.2 + bundled CLI存在。prepare exit0 128s，非环境缺件。
- **状态**：t59 仍 failure，不能关闭 BASE-03/BASE-04，也不作为 t51 最终证据；正向是 offline 4/4、TUI/Desktop PASS、npm113/114、t55 i18n 已修。残余3块：npm1项retry_calls计数、browser missing-icode与extended。t59 仅改两 in-scope 文档本地 commit 不 push；未改产品/测试/断言/门禁/.github/README/合同矩阵路线；未注册runner/Release/tag；无泄密。日志hash/完整原文见 §13。

## 0D. t55 历史失败（仅绑定 `c2da919e`，已被 §0 t59 更新记录接续为历史）

> **口径**：§0D 与 §12 是 t55（t49/t50 + t52 + t54 GUI locale 修复，代码头 `c2da919eefb0d969e57bc9f88a65493afe27362d`）的历史实测，当时结论 failure；现已被 §0/§13 的 t59 记录接续，其中 i18n 失败已在 t59 转绿，仍保留原貌作历史。§0C/§11 的 t45 是较早 `9d7e13e` 的失败历史；§0A/§10 的 t37 全绿仅绑定更早 `0c3c8cc`，是历史里程碑成功，不能外推；§0B/§9 的 t29 与 §1–§8 的 t26 也都是历史。所有旧章节保留，不删除、不改写失败为通过。t53 曾绑定 `3a86ec3` 的 run `53075810175` 已取消作废。

**t55 当时结论（历史）：在 captain 确认并已 fast-forward 推送的 `c2da919eefb0d969e57bc9f88a65493afe27362d` 上，当次 hosted native run `53084461492` 结论 `failure`。但范围已大幅收敛：四个 offline job 全 success、prepare success、`verify full` passed 12 / failed 1 / warnings 0 / skipped 0，真实 TUI、浏览器 23/23、真实 Windows Desktop 全场景都 PASS；唯一失败是 `npm-test` 的 2/114 项（i18n 默认 locale 期望与 wave2_edges 恢复落盘断言）。因此 t55 仍不能关闭 BASE-03/BASE-04/BASE-09，也不作为 t51 的成功证据；需对应 owner 修这两项后重跑。**

- **精确绑定与推送**：t53 取消后，captain 完成 t54 修复 `c2da919eefb0d969e57bc9f88a65493afe27362d`（父 `b16ccd2` 事故披露；祖先含 t45 文档 `c0718da`、t52 `3a86ec3`）。t55 开始时本地 HEAD=c2da919e、工作树干净，远端 `origin/main=3a86ec3`；release-ops fast-forward `git push origin main` 成功（`3a86ec3..c2da919 main -> main`，exit0，未 force）把 t45 docs + t54 修复+报告推上远端，随后 `HEAD == origin/main == git ls-remote == c2da919e...`。captain 来信 GO 确认远端精确为 `c2da919e...`。派发后 captain 的 t57 用户文档只在本地 `e9febff`（父 c2da919）叠一笔未推；本 run API `run.head_sha=c2da919e...` 与代码 SHA 逐字符相同，未混入任何 docs-only 提交。
- **新 run（不是旧/已取消 run）**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53084461492>，GitHub REST `workflow_dispatch`（`ref=main`, `native=true`, `native_runner=hosted`，HTTP 204）；created 03:49:07Z，updated 04:13:19Z，status `completed`，conclusion **`failure`**；`run.head_sha=c2da919eefb0d969e57bc9f88a65493afe27362d`。未复用 `9d7e13e`/`3a86ec3`/`0c3c8cc`；push 自动 run 不算手派证据。
- **Job 终态**：共 5 job。**Offline 四 job 全部 `completed/success`**（ubuntu24 job `164381514524` runner `1000001043`；ubuntu26 `164381514164` runner `1000001039`；win24 `164381514415` runner `1000001040`；win26 `164381514458` runner `1000001042`），每份实际离线 verify **`passed 9, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0**：node-policy（Node v24.22.3/v26.13.1 符合 engines）、static-manifest、static-js **116**、static-python **42**、package-build **339 ZIP**、package-artifacts **338 tgz**、package-reproducible 339/338 摘要一致、tests-core **17 tests passed**、tests-ci **9 tests passed**。实际包计数是339/338（日志权威），不是外部预估的338/337。四个 job 的日志均实际下载并逐份核对（SHA-256 见 §12）。
- **Native job `164381514482`**：runner **`GitHub Actions 1000001041`**，started 03:49:10Z，completed 04:13:18Z，conclusion **`failure`**；步骤 #1–#5 setup/checkout/Node/Python/npm ci 全 success；#6 Prepare real native prerequisites **success 181s**；#7 Full verification **completed/failure 1191s**；post steps正常。
- **`verify --suite full` 摘要**：**`passed 12, failed 1, warnings 0, skipped/blocked 0`、`Result: FAIL`、exit1**。12 PASS 为上述离线 9 项（native 内 tests-core17、tests-ci9 均 PASS）+ **`entry-tui` PASS 13043ms**（真实 `TUI reference complete`）+ **`entry-browser` PASS 754825ms，`Browser suites passed 23/23` 全 PASS、无 Failed** + **`entry-desktop` PASS 92402ms，真实 Windows Desktop 全场景 exit0**。唯一 FAIL 为 `npm-test`。
- **`npm-test` 精确结果**：FAIL 315381ms，**`tests 114, pass 112, fail 2, skipped 0`**；Node 汇总 `tests114 / suites0 / pass112 / fail2 / cancelled0 / skipped0 / todo0 / duration_ms 314977.885`。t52/t54 的回归与旧失败面已验证转绿：日志 `✔` 包括 `t52 Node regression: pure Node keeps Chinese baseline even when navigator is forced to en-US...`、`t52 browser provisional locale...`、`t54 iCode iframe official binding: bound DSH translator always wins over provisional rendered locale (zh and en)`、owner-correct writes accepted/foreign rejected、owner-correct fixture canonicalizes 8.3/junction parents 等；entry-browser/Desktop全部实过也验证 t54 GUI 修复在 hosted 生效。
- **仅有两个 npm 失败及首个原文**：
  1. 首个（日志 `failing tests:` 第一块）`tests/i18n.test.js:32` `RM-F04-I18N-01 M3/M4: real Localizer en/zh, request locale, persisted ui.locale, settings/manuals/guides/drafts`（5194.2747ms）：`AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: 'en' !== 'zh-Hans'` at `tests/i18n.test.js:53:10`，actual `'en'`，expected `'zh-Hans'`，operator `strictEqual`。hosted runner 系统默认英文，后端默认 locale 实际返回 `en`；该测试仍硬期望默认 `zh-Hans`。本地 Windows 默认 zh 的114/114不能外推 hosted。
  2. `tests/refinements.test.js:27` `W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata`（2785.6415ms）：`Error: Command failed: ...\icode-venv\Scripts\python.exe -I -B -X utf8 ...\tests\fixtures\wave2_edges.py <temp>`；stderr traceback 到 `tests/fixtures/wave2_edges.py:98 assert json.loads(view_path.read_text(encoding="utf-8")) == {}` 抛 **`json.decoder.JSONDecodeError: Expecting value: line 1 column 13 (char 12)`**。Traceback 停在 line98，说明此前 line91-97 的恢复文案/备份字节/内存 pinned/archived/aliases 断言已过，但 line98从磁盘重读 `view.json` 仍非合法空对象；col13 恰是首个损坏输入 `{"pinned": [` 的长度（推断，日志未打印实际磁盘文本），需产品/测试 owner 定位 Windows hosted 下损坏 view 恢复重写/落盘/权限或时序问题。完整 traceback 在 native 日志 normalized lines 794–856。
- **实际托管安装仍全部成功**：Node `v24.22.3`/npm `11.19.1`、Python `3.14.9`、iCode-TUI `0.43.0`（`icode --version => 0.43.0`）、`@deepseek-ai/dsh@0.4.0-rc.2`、pnpm `11.28.5`、node-pty `1.2.0-beta.15`/`@xterm/headless 6.0.0`/`addon-serialize 0.14.0` loaded object、`playwright-core 1.66.1` loaded function/function、Chrome `159.0.8154.59`；官方 Desktop `deepseek-harness-0.4.0-rc.2-win-x64.exe` 313306880 bytes 下载 `5.3s`、SHA-512匹配、Authenticode `Valid`、`/S` exit0 **29.7s**、安装 exe FileVersion `0.4.0-rc.2` + bundled CLI存在。准备 exit0，非环境缺件。
- **状态**：t55 仍是 failure，不能以“12/13 PASS、browser23/23、Desktop PASS”写成 native full 通过；BASE-03/BASE-04/BASE-09 未闭合。残余仅 npm 2/114（另 112 pass），分别交后端 locale/i18n owner 与 workspace/view 恢复 owner 处理。t55 仅改两 in-scope 文档本地 commit 不 push，未改产品/测试/断言/门禁、未注册 runner/Release/tag、无泄密；完整日志 hash/细节见 §12。

## 0C. t45 历史失败（仅绑定 `9d7e13e`，已被 §0 t55 的更新记录取代为历史）

> t45 `9d7e13e` 失败记录保留如下作历史对照：当时 offline四job fail、native npm111项50fail、browser20/23、Desktop fail；t52/t54 后已在 §0 的 t55 中收敛为仅 npm2项残余。

**t45 当时结论（历史）：在 captain 确认的 Wave2/t42 代码 SHA `9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d` 上，当次 hosted native run `53072737720` 为 `failure`；四个 offline job 全失败，native job 也失败。t45 当时不关闭 BASE-03/BASE-04/BASE-09，不将旧 `0c3c8cc` 成功复用；该红灯历史已被 §0 的 t55 更新记录接续，旧记录原样保留。**

- **实际绑定与推送**：t45 开始时本地 `HEAD=9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d`、工作树干净；远端 `origin/main=83d0ec8e`（已含 t48/t50 等），本地恰领先 t49 一笔。release-ops fast-forward `git push origin main` 成功（`83d0ec8..9d7e13e main -> main`，exit 0，未 force）；随后 `HEAD == origin/main == git ls-remote == 9d7e13e0...`。captain 来信确认最终代码 SHA 正是 `9d7e13e0...`。
- **新 run（不是旧 run）**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53072737720>，GitHub REST `workflow_dispatch`（`ref=main`, `native=true`, `native_runner=hosted`，HTTP 204）；API `run.head_sha=9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d` 与最终代码 HEAD 相同；event `workflow_dispatch`；status `completed`，conclusion **`failure`**；created 01:59:45Z，updated 02:23:16Z。
- **最终整体事实**：run 共 5 job，全部 `completed/failure`（四个 Offline + 一个 Native），没有任何 success job。Native job `164343819964` runner `GitHub Actions 1000001022`，started 01:59:48Z，completed 02:23:15Z，**completed/failure**；步骤 #1–#5 setup/checkout/node/python/npm-ci success；#6 Prepare real native prerequisites **success 164s**；#7 Full verification **completed/failure 1173s**；post Python/Node为条件 skipped，Post Checkout与Complete success。Native 失败不是因为缺少真实依赖，而是 committed 代码在干净英文 hosted 环境触发大量真实测试/UI失败。
- **Offline 四 job 全 failure（同一 tests-core 回归）**：`Offline (ubuntu-latest, Node 24.22.3)` job `164343819894` runner `GitHub Actions 1000001024`（01:59:48→02:00:03Z）；`Offline (ubuntu-latest, Node 26.13.1)` `164343819960` runner `1000001025`（→02:00:07Z）；`Offline (windows-latest, Node 24.22.3)` `164343819682` runner `1000001021`（→02:00:20Z）；`Offline (windows-latest, Node 26.13.1)` `164343819922` runner `1000001023`（→02:00:27Z）。四者均仅步骤#6 offline verify `completed/failure`，其余 checkout/setup/npm-ci success。四份日志实测相同摘要：PASS 8 项为 node-policy、static-manifest、static-js（116）、static-python（42）、package-build（338 ZIP）、package-artifacts（337 tgz）、package-reproducible（摘要一致）、tests-ci（9）；唯一 FAIL `tests-core: node --test exited 1: tests 17, pass 7, fail 10, skipped 0`。offline Summary **`passed 8, failed 1, warnings 0, skipped/blocked 0`、`Result: FAIL`、exit1**。四 OS/Node 组合（ubuntu24/ubuntu26 为 Node v24.22.3/v26.13.1 linux x64；win24/win26 为 v24.22.3/v26.13.1 win32 x64）计数与失败标题清单一致。这证明不是单个 runner 噪点。
- **Native `verify full` 逐项结果**：Summary **`passed 9, failed 4, warnings 0, skipped/blocked 0`、`Result: FAIL`、exit1**：
  - PASS（9）：`node-policy`（Node v24.22.3）；`static-manifest`；`static-js` 116；`static-python` 42/Python3.14.9；`package-build` 338 ZIP；`package-artifacts` 337 tgz；`package-reproducible` 338 ZIP/337 tgz 摘要一致；`tests-ci` 9；`entry-tui` PASS 12537ms（真实 iCode `TUI reference complete`）。
  - FAIL（4）：`tests-core` 同上 `tests 17, pass 7, fail 10, skipped 0`；`npm-test` FAIL（264590ms）：**`tests 111, pass 61, fail 50, skipped 0`**（Node `duration_ms 264171.6665`）；`entry-browser` FAIL 836744ms，**20/23 PASS，Failed: standard, blank, layout**；`entry-desktop` FAIL 45269ms，真实启动后第一场景 `PASS first-run profile and repeatable installation`、`Desktop test errors []`，随后在 `tests/desktop.js:259` 的 `chooseMore` 等待中文 `'DSH 工具'` 超时 exit1。
- **首个 npm AssertionError 原文（first failing block，activity.test.js:119）**：`AssertionError [ERR_ASSERTION]: The input did not match the regular expression /休眠已结束/. Input: 'Error: This sleep has ended'`；位置 `tests/activity.test.js:139:3`（错误经 `src/worker.js:111` 转发原生后端）；`expected: /休眠已结束/`，`operator:'rejects'`。紧随其后第2个失败 `activity.test.js:177`：`The input did not match the regular expression /主会话命令/. Input: 'Error: No main-session command can be moved to the background'`。即真实 iCode 在 hosted 默认英文输出了正确的英文语义，而 committed tests 的旧正则仍只接受中文。
- **npm 50 个失败分布（原生日志逐 `test at` 统计）**：activity 3、compat 1、configuration 6、i18n 1、native 5、ownership 4、refinements 5、review 1、support 4、tools 9、wave2-dsh 4、wave2-icode 3、workflow 4，共 50。代表原文：tools `default catalog...` 期望 `/默认不暴露任何 DSH 工具/`，实际英文 `'No DSH tools are exposed by default (... even if they claim independent ...)'`；workflow `native workflow validation...` 期望 `/确认/`，实际 `'Error: Confirm this operation first.'`；`tests/i18n.test.js:32` M3/M4 断言 `'en' !== 'zh-Hans'`（actual `'en'`，expected `'zh-Hans'`）。这些表明大量 Wave2/旧测试对默认语言的期望与 hosted 英文 locale 实际行为冲突，另有 UI 标签与后端消息混用，不能把 50 项笼统称为同一产品逻辑缺陷，也绝不能记成通过。
- **浏览器 20/23 实际**：PASS 组 installed 43s、extended 41s、admin 63s、media 29s、activity 39s、surfaces 38s、navigation 42s、reports 52s、tools 25s、support 37s、editor 35s、review 31s、queue 37s、commands 43s、handoff 34s、entries 30s、side 33s、icons 30s、tabs 41s；FAIL 组 standard、blank、layout。`Browser suites passed 20/23`，`Failed: standard, blank, layout`。失败原文：`standard` 在 `tests/web-more.js:6` `chooseMore` 等待 `.di-more-list` 的 `getByText('DSH 工具',{exact:true})` 超时18s；`blank` 同处等待 `'iCode 设置'` 超时18s；`layout` `AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal: actual ['dark',16,'zh'] expected ['dark',16,'en']` at `tests/web-layout.js:132`。即 hosted 英文浏览器下默认 UI 文案/语言输出与旧中文定位器或该场景期望不一致。这次是新的确定性失败组（不是 t29/t37 的 timing flakiness 现象），旧 navigation/support 均 PASS。
- **实际托管安装仍全部成功**：日志 `runtime: node=v24.22.3 npm=11.19.1`；`base python ... Python 3.14.9`；`iCode-TUI 0.43.0` + `icode --version => 0.43.0`；`@deepseek-ai/dsh@0.4.0-rc.2`；`pnpm 11.28.5`；node-pty `1.2.0-beta.15`/`@xterm/headless 6.0.0`/`addon-serialize 0.14.0` 实际加载；`playwright-core 1.66.1` loaded function/function；Chrome `159.0.8154.59`；官方 Desktop `deepseek-harness-0.4.0-rc.2-win-x64.exe` 313306880 bytes（本次日志下载 `elapsed=3.1s`）、SHA-512匹配、Authenticode `Valid`、`/S` exit0 **27.5s**、安装 exe FileVersion `0.4.0-rc.2` + bundled CLI存在。即失败不是环境缺依赖。
- **根因边界与后续**：已确认不是本地 Windows 默认 zh-CN 环境的行为。t45 的 committed `9d7e13e` 在 GitHub 英文 locale runner 上，纯 Node 离线也因 `src/i18n.js detect()` 对 Node 24 内建全局 `navigator.language='en-US'` 误用而选择 `en`（本地 Windows Node24.12 `navigator.language='zh-CN'` 所以 offline17/17通过）；t50 后端在 hosted 默认还原生输出英文，导致依赖中文正则/标签的旧测试与 Wave2 测试期望不一致。t52 随后提交 `3a86ec303b295c6f4a5aa0dca9078f341cd82e4a` 只针对纯 Node 不读内置 navigator + frontend-i18n 回归；t45 的 run 全程 checkout **9d7e13e**，不包含 t52，所以不能用 t52 修改覆盖本 run 结果。t52 的 hosted native 全量证据需另一新 run（t53）验证；尤其本 run 的 native npm 50 fail、浏览器3组与真实 Desktop 中文定位器失败，不能仅由 offline 纯 Node 修复推定会自动全绿，必须看 t53 真实日志。详见 §11。

## 0A. t37 Round5 历史成功（仅绑定 `0c3c8cc`，不是 Wave2 最终代码的现行结论）

> t37 成功保留为历史里程碑：以下口径只适用于 `0c3c8cc`。此后 Wave2/t42/t49/t50 改动使其不能外推到 `9d7e13e` 或 `3a86ec3`。

**t37 历史成功结论（仅 `0c3c8cc`）：在那次 Round5 稳定 HEAD `0c3c8ccdad66343a2184d580b570b7ca486050c8` 上，真实 GitHub 托管 native run 全绿；当时 native full 证据缺口关闭。该成功不复用于 Wave2 之后的 SHA，也不被删除。**

- **最终 SHA 与清洁前提**：captain 确认最终稳定 SHA 为 `0c3c8ccdad66343a2184d580b570b7ca486050c8`，包含 t28 `904ae3e2`、t30 `34ab697`、t31 `3d79871`、t32 `88ac908`、t35 `d1225c5`、t36 `205b4b6`、t38 `0c3c8cc` 及全部产品/测试修复。t37 先核对本地 `HEAD` 为该 SHA、工作树干净；远端当时为父 `205b4b6e`，release-ops 以 fast-forward `git push origin main` 将 `0c3c8cc` 推送成功（`205b4b6..0c3c8cc main -> main`，exit 0；此前本地已提交、无未提交产品改动）。派发后 `git rev-parse HEAD == git ls-remote origin refs/heads/main == 0c3c8ccdad66343a2184d580b570b7ca486050c8`。
- **最终 run**：<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>，GitHub REST `workflow_dispatch`（`ref=main`, `native=true`, `native_runner=hosted`，HTTP 204）；API `run.head_sha=0c3c8ccdad66343a2184d580b570b7ca486050c8` 与最终 HEAD 逐字符相同；event `workflow_dispatch`；status **`completed`**，conclusion **`success`**；created 19:54:41Z，updated 20:18:53Z。
- **最终 native job**：job `164200243139`，名称 `Native acceptance (manual, hosted windows-latest or trusted self-hosted)`，实际 runner **`GitHub Actions 1000000956`**（GitHub-hosted，不是自托管），started 19:54:45Z，completed 20:18:52Z，status **`completed`**，conclusion **`success`**。步骤 #1 Set up job success；#2 Checkout without persisting credentials success；#3 Use supported Node version success；#4 Use Python 3.14.9 … success；#5 Install locked dependencies success；#6 Prepare real native prerequisites … **success 185s**；#7 Full verification against real installed iCode, DSH, Desktop and browser **success 1190s**；post steps 也均 success，Complete job success。
- **最终 offline 四 job 全部真实 `completed/success`**：`Offline (ubuntu-latest, Node 24.22.3)` job `164200243422` runner `GitHub Actions 1000000957`（19:54:45→19:55:00Z）；`Offline (ubuntu-latest, Node 26.13.1)` job `164200243470` runner `1000000958`（→19:55:01Z）；`Offline (windows-latest, Node 24.22.3)` job `164200243604` runner `1000000960`（→19:55:23Z）；`Offline (windows-latest, Node 26.13.1)` job `164200243564` runner `1000000959`（→19:55:19Z）。同最终 SHA 的 push run `53028910554` 也 `completed/success`。
- **最终 `verify --suite full` 摘要**：**`passed 13, failed 0, warnings 0, skipped/blocked 0`；`Result: PASS`；step exit 0；native job success**。13 项全 `[PASS]`，没有任何 `[FAIL]`/`[SKIP]`/`[WARN]` check；日志无 `✖ failing tests:`，无 npm skipped。GitHub 平台另有一条 `##[warning] Node.js 20 is deprecated... actions/checkout@v4/setup-node@v4/setup-python@v5` 平台级提示，不是 `verify` 的 warnings，亦不影响 job success；已在 §10 如实披露。
- **npm-test 最终实测**：`[PASS] npm-test (275269ms): npm test exit 0: tests 82, pass 82, fail 0, skipped 0`；Node 报告 `tests 82 / suites 0 / pass 82 / fail 0 / cancelled 0 / skipped 0 / todo 0 / duration_ms 274893.1547`；日志 82 个 `✔` 与 0 个 `✖`。比 t29 预期的 81 多 1 项是最终 HEAD 实际服务端总数，以日志 82 为准。包括新增路径回归两项：`workflow fixture uses owner-correct writes so native owner verification accepts them, while a foreign owner is still rejected`、`owner-correct fixture writer canonicalizes 8.3 short and junction parents while raw aliases stay rejected by native iCode`；原 `tests/workflow.test.js` 9 项（validation、global directory、package inspection、preview、trust/replay、native agent workflow、DSH tools、nested review、interactive retry）全部 PASS。
- **entry-tui / entry-browser / entry-desktop 最终实测**：`entry-tui PASS (12629ms)` 输出 `TUI reference complete`；`entry-desktop PASS (90780ms)`，日志多次 `DSH Desktop 0.4.0-rc.2`、`PASS Desktop-bundled PTY` 及首次安装/重启/卸载、双后端、审批、reload、导出、回退等真实场景；`entry-browser PASS (799914ms): all existing browser acceptance suites exited 0`，真实 Chrome + 真实 DSH Web + 真实 iCode 逐组 **`Browser suites passed 23/23`**（含此前波动的 installed/support/navigation 全部 PASS，无 `Failed:`），逐组耗时见 §10。
- **最终实际安装版本**：托管 runner 日志再次实测 Node `v24.22.3`/npm `11.19.1`、Python `3.14.9`（hostedtoolcache）、`iCode-TUI 0.43.0`（`icode --version => 0.43.0`）、`@deepseek-ai/dsh@0.4.0-rc.2`、pnpm `11.28.5`、node-pty `1.2.0-beta.15`/`@xterm/headless 6.0.0`/`@xterm/addon-serialize 0.14.0` 实际加载、`playwright-core 1.66.1` chromium/_electron 可用、系统 Chrome 文件版本 `159.0.8154.59`；官方 DSH Desktop 安装包 313,306,880 bytes、SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154` 匹配、Authenticode `Valid`（Hangzhou DeepSeek Artificial Intelligence Co., Ltd.）、`/S` exit 0（27.8s）、安装后 exe FileVersion `0.4.0-rc.2`。即全部真实依赖齐备，非 mock、非部分通过。
- **对 BASE-03/BASE-04 的处置**：最终 HEAD 的真实 hosted native full 已满足关闭条件（native job success、full exit0、failed0/warnings0/skips0、npm 全通过、browser23/23、TUI/Desktop PASS、offline4/4 绿、run.head_sha=最终HEAD）。因此 t37 以本 run 为最终证据，**关闭 BASE-03/BASE-04 的 native 远端全量证据缺口**；合同/矩阵/路线/README 不在 t37 scope，未改，captain/QA 记账时引用本 run URL/head/job 即可。历史 t26/t29 失败只说明演进过程，不再代表现状。
- **边界**：t37 仅推 final code commit（由 captain/owner 完成内容）与提交两 in-scope 文档；未改产品/测试/断言/门禁、未注册自托管 runner、未创建 Release/tag、未泄露凭据。详细最终日志事实见 §10。

## 0B. t29 阶段结论（历史，已被后续 §0A 历史成功与 §0 后续现行记录取代）

> **口径说明**：§0B 与 §9 是 t29 在 head `904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a` 上的阶段实测，两次均 failure；现已被 §0/§10 的最终 HEAD 成功取代，仅保留追溯。§1–§8 是 t26 在 `19bb6d6`、`76d78ea` 上的历史记录。旧章节均不得当作最新状态。

**t29 阶段结论（历史）：t28 的主修复已在真实托管 runner 上生效，但当时 native full 仍未全绿；HEAD `904ae3e2` 当时不能关闭 BASE-03/BASE-04。**

- 触发前提：`904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a`（t28：托管 Windows 工作流夹具按 iCode 原生所有者写入并补来源跳过诊断）已推送到 `origin/main`；派发时本地 `HEAD=origin/main=904ae3e2`。两次实际 run 的 `head_sha` 都是这个精确 SHA，证据不绑定其它提交。
- 两次独立手动 `workflow_dispatch`（`native=true, native_runner=hosted`，HTTP 204）的 run 结论均为 **`failure`**；native job 均为真实 GitHub 托管 runner 上 `completed/failure`，不是 skipped/queued；每次 prepare `success`，offline 四 job 全部 `success`。

| 确认轮次 | Run URL | Native job / runner | UTC 起止 | prepare | verify full |
| --- | --- | --- | --- | ---: | --- |
| t29-R1 | <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53015925353> | job `164156982460` / `GitHub Actions 1000000922` | 18:20:20 → 18:41:26Z | success 154s | `completed/failure`，1033s |
| t29-R2（同 SHA 独立确认） | <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53019108684> | job `164167609079` / `GitHub Actions 1000000930` | 18:42:55 → 18:58:26Z | success 106s | `completed/failure`，768s |

- 两次 `verify --suite full` 都实际执行完并给出：**`passed 11, failed 2, warnings 0, skipped/blocked 0`，`Result: FAIL`，step exit 1**；不存在环境缺失型 `SKIP`（job 日志里的 Post steps `skipped` 是条件 post-action，不是 verify 项）。
- 两次共同实测：真实 `entry-tui` **PASS**；真实 Windows `entry-desktop` **PASS**（含 PTY，日志 `DSH Desktop 0.4.0-rc.2`）；offline 9 项全 PASS；`npm-test` **FAIL** 但为 `tests 80, pass 79, fail 1, skipped 0`；`entry-browser` **FAIL**，t29-R1 为 20/23、t29-R2 为 **22/23**。
- **t28 主修复有效的直接证据**：`tests/workflow.test.js` 原先在 t26 托管端失败的 9 项，在 t29 两次均通过（npm 总失败只剩新增的 `tests/workflow-owner.test.js` 1 项）；浏览器原先失败的 `extended`、`review`、`handoff` 三组在 t29 两次均 **PASS**。这证明测试夹具改走真实 iCode owner-correct 写入后，原生 workflow 来源校验在 hosted 上已接受原有用例。
- **残余 A（两次都发生，测试夹具/回归自身）**：唯一 npm 失败 `tests/workflow-owner.test.js:19` 在两次均未进入断言，而在 `writeOwnedWorkflow` 调真实 iCode `atomic_write_owner_only_bytes` 创建临时文件时抛 `SecureFileError: Secure Windows file resolved outside its validated parents.`（路径 `...\Temp\dsh-icode-owner-*\sample\.chrys\workflows\flow-demo.py`，`files.py:1176`）。这是 t28 新增回归测试自身的 hosted 失败，不是原 9 个 workflow 测试失败，也不是要放宽的断言；需要测试 owner 定位该夹具的临时路径/`final_path` 校验差异。
- **残余 B（浏览器）**：`navigation` 在 t29 两次都 FAIL，但停在不同的真实 UI 等待：t29-R1 `Timed out waiting for change selection`（`tests/web-navigation.js:144`，页面仍有清除会话弹窗/请等待任务完成提示）；t29-R2 `locator.click: Timeout ... waiting for ... '切换到分支'`（`tests/web-navigation.js:58`）。`installed`、`support` 仅在 t29-R1 FAIL（分别等待 `DSH test` 超时、`dsw-icon-download-outline-regular` 未解析），在 t29-R2 都 PASS，属 hosted 偶发/时序差异。`navigation` 在 t26-R2（旧 head `76d78ea`）曾 PASS；自那以后主线还合入了非 t28 的 `src/client.js`、`src/index.js`、`src/boot.js`、`src/tools.js`、`src/views.js` 等提交，因此需由对应实现/QA 在最新代码上判别真实回归或托管时序，不能归罪于 owner 修复。
- **状态**：t29 两次结果都绑定 `904ae3e2`，不是后续含 t31/t32 的最终 HEAD；即使未来最终 HEAD 变绿，也必须以那个精确 `head_sha` 的新 run 日志为 Round5 证据。t29 未注册自托管 runner、未创建 Release/tag、未改产品/测试/断言、未输出凭据。

详细的 t29 日志事实、残余对照与后续建议见 **§9**。

## 1. t26 历史摘要（已被 §0 取代，不得当作最新结论）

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

## 9. t29 重新验证详情（head `904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a`）

### 9.1 派发、完整性与服务端事实

- 派发前核对：本地 `HEAD` 与 `git ls-remote origin refs/heads/main` 均为 `904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a`，工作树干净；父提交 `34ab697e`。t28 报告 `docs/compat/HOSTED-WORKFLOW-FIX.md` 已读；其中根因/修复声明由本轮真实 hosted 日志验证，而不是仅凭报告宣称。
- 通过 GitHub REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches`，body `{"ref":"main","inputs":{"native":"true","native_runner":"hosted"}}`，两次均 HTTP 204。第一次 run `53015925353`；为区分确定性缺陷与偶发时序，在远端仍为同一 `904ae3e2` 时再次派发 run `53019108684`。未使用自托管 runner；本轮未改 `.github/`、`scripts/ci/`、`src/`、`backend/`、`tests/`。
- 日志通过 Actions API `GET /repos/ShawnShuoZhang/dsh-icode/actions/jobs/{job_id}/logs` 实际下载并读取：本轮 R1 job 日志文本约 105,597 bytes / 1,195 行；R2 约 100,034 bytes / 1,073 行。原始日志只在系统临时目录分析、未提交凭据或大日志进仓库；run/job ID 为服务端可复核对象。

### 9.2 t29-R1：run `53015925353`，native job `164156982460`

- Run <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53015925353>：event `workflow_dispatch`，head `904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a`，created 18:20:17Z，updated 18:41:27Z，status `completed`，conclusion **`failure`**。
- Native job `164156982460`：runner `GitHub Actions 1000000922`，started 18:20:20Z，completed 18:41:26Z，conclusion **`failure`**。步骤：#1 Set up job success；#2 Checkout without persisting credentials success；#3 Use supported Node version success；#4 Use Python 3.14.9 … success；#5 Install locked dependencies success；#6 Prepare real native prerequisites … **success 154s**；#7 Full verification against real installed iCode, DSH, Desktop and browser **failure 1033s**；条件 post steps 不属于 verify 结果。
- offline 四 job 全部 `completed/success`：`Offline (ubuntu-latest, Node 24.22.3)` `164156982683` runner `1000000924`；`Offline (ubuntu-latest, Node 26.13.1)` `164156982702` runner `1000000925`；`Offline (windows-latest, Node 24.22.3)` `164156982794` runner `1000000926`；`Offline (windows-latest, Node 26.13.1)` `164156982671` runner `1000000923`。四者约在 18:20:38–18:20:59Z 完成。
- `verify full` 逐项：离线 9 项全 PASS（`node-policy` Node v24.22.3、`static-js` 84、`static-python` 35/Python3.14.9、`package-build` 236 ZIP、`package-artifacts` 235 tgz、`package-reproducible` 摘要一致、`tests-core` 12、`tests-ci` 9）；`npm-test` **FAIL** `tests 80, pass 79, fail 1, skipped 0`（242599ms）；`entry-tui` **PASS** 13357ms；`entry-browser` **FAIL** 691024ms；`entry-desktop` **PASS** 76707ms。Summary `passed 11, failed 2, warnings 0, skipped/blocked 0`，Result FAIL。
- 浏览器 R1 逐组：`standard PASS`、`installed FAIL`、`extended PASS`、`admin PASS`、`blank PASS`、`media PASS`、`activity PASS`、`surfaces PASS`、`navigation FAIL`、`reports PASS`、`tools PASS`、`support FAIL`、`editor PASS`、`review PASS`、`queue PASS`、`commands PASS`、`handoff PASS`、`layout PASS`、`entries PASS`、`side PASS`、`icons PASS`、`tabs PASS`；`Browser suites passed 20/23`，`Failed: installed, navigation, support`。
- R1 三个浏览器失败的日志原文要点：
  - `installed`：先实际输出 `Web profile: repeated install and removal OK`，随后 `locator.waitFor: Timeout 18000ms exceeded ... waiting for getByText('DSH test', { exact: true }).first()`，`tests/web.js:119`；失败时页面为欢迎页态（“选择工作区 / 选择一个工作区开始”）。
  - `navigation`：`Error: Timed out waiting for change selection`，`tests/runtime.js:13` ← `tests/web-navigation.js:144`；当时真实 iCode 页面可见“请等待当前任务完成或停止任务后再操作。”与“清除会话 / 清除并新建 / 取消”弹窗，说明测试等待的变更选择未在超时内完成。
  - `support`：`AssertionError [ERR_ASSERTION]: dsw-icon-download-outline-regular is an empty or unresolved DSH icon`，`tests/web-icons.js:10` ← `tests/web-support.js:75`；其余 support 场景此前已通过，属图标资源/时序失败。
- npm 唯一失败：`✖ workflow fixture uses owner-correct writes so native owner verification accepts them, while a foreign owner is still rejected (710.1434ms)`。错误从 `tests/workflow-owner.test.js:19` → `writeOwnedWorkflow` (`tests/workflow-fixture.js:20`) 抛出：`workflow fixture owner-correct write failed for C:\Users\RUNNER~1\AppData\Local\Temp\dsh-icode-owner-NVAgZL\sample\.chrys\workflows\flow-demo.py: ... File "...\tests\workflow-owner.py", line 20, in <module> atomic_write_owner_only_bytes(...) → ...files.py line 1176, in _windows_secure_open raise SecureFileError("Secure Windows file resolved outside its validated parents.")`。其它 npm 79 项均 pass，含原 `tests/workflow.test.js` 9 项。

### 9.3 t29-R2：run `53019108684`，native job `164167609079`（同一 `904ae3e2` 独立确认）

- Run <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53019108684>：event `workflow_dispatch`，head `904ae3e2c1a5a6c22f369f6bca1ff61b70c6328a`（与 R1 同 SHA），created 18:42:48Z，updated 18:58:27Z，status `completed`，conclusion **`failure`**。
- Native job `164167609079`：runner `GitHub Actions 1000000930`，started 18:42:55Z，completed 18:58:26Z，conclusion **`failure`**。准备步骤再次 `success` 106s；`verify full` `failure` 768s；Node/Python/install 步骤均 success。
- offline 四 job 全 `completed/success`：`Offline (ubuntu-latest, Node 24.22.3)` `164167608806` runner `1000000931`；`Offline (ubuntu-latest, Node 26.13.1)` `164167608414` runner `1000000927`；`Offline (windows-latest, Node 24.22.3)` `164167608818` runner `1000000928`；`Offline (windows-latest, Node 26.13.1)` `164167608983` runner `1000000929`；均约 18:43:10–18:43:33Z 完成。
- `verify full` 逐项与 R1 同构：离线 9 项 PASS（static-js 84、static-python 35、package 236 ZIP/235 tgz、tests-core 12、tests-ci 9）；`npm-test` **FAIL** `tests 80, pass 79, fail 1, skipped 0`（180795ms；Node 报告 duration_ms 180539.2669）；`entry-tui` **PASS** 9859ms；`entry-browser` **FAIL** 512600ms；`entry-desktop` **PASS** 57798ms。Summary 仍为 `passed 11, failed 2, warnings 0, skipped/blocked 0`，Result FAIL，exit 1。
- 浏览器 R2 逐组：`standard PASS`、`installed PASS`、`extended PASS`、`admin PASS`、`blank PASS`、`media PASS`、`activity PASS`、`surfaces PASS`、`navigation FAIL`、`reports PASS`、`tools PASS`、`support PASS`、`editor PASS`、`review PASS`、`queue PASS`、`commands PASS`、`handoff PASS`、`layout PASS`、`entries PASS`、`side PASS`、`icons PASS`、`tabs PASS`；`Browser suites passed 22/23`，`Failed: navigation`。
- R2 `navigation` 失败与 R1 不同点：`locator.click: Timeout 6300ms exceeded. ... waiting for locator('#dsh-icode-view').contentFrame().getByRole('button', { name: '切换到分支', exact: true }).first()` at `tests/web-navigation.js:58:25`；页面当时已显示真实 iCode 对话内容（`RECALLED-917`、`iCode 手动审批`、Code Agent/ic-test、2 轮 2 步），但等待的分支切换按钮未在 6.3s 内出现。R1 的 `installed`、`support` 在 R2 都 PASS，不能算确定性回归。
- npm 唯一失败仍为 `tests/workflow-owner.test.js:19`，R2 的错误栈/原因与 R1 相同（`Secure Windows file resolved outside its validated parents.`，`files.py:1176`，临时路径 `...\dsh-icode-owner-hbp9Ct\sample\.chrys\workflows\flow-demo.py`，534ms），两次独立 runner 复现，归为确定性测试夹具问题。原 `tests/workflow.test.js` 9 项在 R2 也全部 pass。

### 9.4 t29 实际托管安装/版本日志（两轮一致）

两轮 `[native-hosted]` 日志均重新实测：`runtime: node=v24.22.3 npm=11.19.1`；`base python: C:\hostedtoolcache\windows\Python\3.14.9\x64\python.exe (Python 3.14.9)`；`iCode verified: distribution=iCode-TUI version=0.43.0 python=3.14.9`；`icode --version => 0.43.0`；`@deepseek-ai/dsh@0.4.0-rc.2` entry 在 runner temp；`pnpm verified: version=11.28.5`；`node-pty@1.2.0-beta.15`、`@xterm/headless@6.0.0`、`@xterm/addon-serialize@0.14.0` 从 CLI 入口实际解析并 `loaded=object`；`playwright-core@1.66.1` `loaded=function/function`；`chrome=C:\Program Files\Google\Chrome\Application\chrome.exe fileVersion=159.0.8154.59`；官方 Desktop `deepseek-harness-0.4.0-rc.2-win-x64.exe` bytes 313306880、SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154` 匹配、Authenticode `Valid`，`/S` exit 0（R1 27.4s，R2 19.9s），`findDesktop()` exe FileVersion `0.4.0-rc.2`。即残余不是缺少真实 iCode/DSH/Playwright/Chrome/Desktop/PTY。

### 9.5 t29 对照与归因

| 观测项 | t26-R2（旧 `76d78ea`） | t29-R1/R2（`904ae3e2`） | 结论 |
| --- | --- | --- | --- |
| `tests/workflow.test.js` 9 项 | 9 FAIL | 两轮均 9 项 pass | t28 owner-correct 夹具修复在 hosted 生效 |
| 新 `tests/workflow-owner.test.js` | 尚不存在 | 两轮均 FAIL（写夹具即抛 SecureFileError） | t28 新增回归自身未覆盖 hosted 路径校验；非产品断言放宽问题 |
| `extended/review/handoff` | 三组 FAIL（均 workflow inspect 通用错误） | 两轮三组均 PASS | t28 主修复关闭了原浏览器 workflow 残余 |
| `installed`/`support` | pass | R1 FAIL、R2 PASS | hosted 偶发/时序，不计为确定性回归 |
| `navigation` | pass | R1 与 R2 均 FAIL，但等待点不同（改选/清会话 vs 切换到分支按钮） | 需在最新主线隔离复现；可能真实 UX 回归或 hosted 时序，非 t28 owner 代码直接范围 |
| `npm-test` 总计 | 70/79（9 个原 workflow） | 两轮 79/80（仅新 owner 回归） | 主修复有效；仍非 full 绿 |
| `entry-browser` | 20/23 | R1 20/23、R2 22/23 | 仍非 23/23，不能关闭 native full |

归因建议（交 captain 与后续测试/实现 owner）：

1. **t28 owner 主方案判定成功**：不应回退为普通 Node 写；真实 iCode 校验保持原样。`workflow.test.js` 9/9 与三组真实 Web workflow 场景两轮全过是最直接证据。
2. **新增回归测试需要单独修正**：`tests/workflow-owner.test.js` 的夹具调用与生产测试同样的 helper，但其根目录直接用 `mkdtempSync(join(tmpdir(), 'dsh-icode-owner-'))`；生产夹具用 `realpathSync.native(tmpdir())`。本轮错误是 iCode 自身 `atomic_write_owner_only_bytes` 在 `_windows_secure_open` 比对 `GetFinalPathNameByHandleW` 的 `final_path` 与 `ntpath.abspath(path)` 不相等。可优先让测试 owner 比较两种路径产生/规范化的差异并在测试夹具中修正，或选用真实 fixture 同款已证可用路径；不得改为绕过 owner 校验或把失败断言吞掉。修正后仍须真实 hosted 日志确认。
3. **navigation**：需在包含 t31/t32 的最新最终 HEAD 上复跑并经实现/QA 判断。若只是 hosted 6.3s/25s 超时过紧，应修测试等待/时序而不降低核心行为断言；若最新代码已引入真实按钮/弹窗状态回归，则由实现 owner 修产品。不能把 R2 的 22/23 写成 23/23 或 native full。
4. **Round5 最终证据必须绑定最终 HEAD**：本文件 §9 只证明 `904ae3e2` 的实际结果。最终 HEAD（captain 通知含 t32 的精确 SHA）必须重新 `workflow_dispatch native=true native_runner=hosted`；只有该 run 的 native job `success`、`verify full` exit 0、`failed 0 skipped/blocked 0`、npm 全通过（80 或后续总数）、browser 23/23、TUI/Desktop PASS，且四 offline success/full 日志齐全，才可关闭 BASE-03/BASE-04 并写入新章节作为现行结论。

t29 证据对象：R1 run `53015925353` / native job `164156982460`；R2 run `53019108684` / native job `164167609079`。两 run 均 `completed/failure`，无 native full 成功证据；未将本次部分改善或历史 run 复用为最终成功。

## 10. t37 Round5 当时稳定 HEAD 运行详情（`0c3c8ccdad66343a2184d580b570b7ca486050c8`）— 当时成功证据（仅历史，仅绑定此 SHA）

### 10.1 触发前核对与推送证据

- captain 确认最终稳定 SHA = `0c3c8ccdad66343a2184d580b570b7ca486050c8`，包含 t28 `904ae3e2`、t30 `34ab697`、t31 `3d79871`、t32 `88ac908`、t35 `d1225c5`、t36 `205b4b6`、t38 `0c3c8cc` 以及全部产品/测试修复；t37 开始时本地 `HEAD=0c3c8cc...`、`git status --short --branch` 仅 `## main...origin/main [ahead 1]` 无脏文件，t38 提交文件为 `docs/compat/R5-DSH-ONLY-RPC-FIX.md`、`src/boot.js`、`src/index.js`、`tests/compat/probe-real-interactions.mjs`、`tests/compat/wave1-transport-faults.test.js`（由实现 owner 完成，t37 未修改）。
- release-ops 执行 `git push origin main`：`205b4b6..0c3c8cc main -> main`，exit 0；随后 `HEAD`、`origin/main` 与 `git ls-remote origin refs/heads/main` 均为 `0c3c8ccdad66343a2184d580b570b7ca486050c8`，工作树干净。远端父提交 `205b4b6e` 已含 t36，推送没有改写历史、没有 force。
- GitHub REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches`，body `{"inputs":{"native_runner":"hosted","native":"true"},"ref":"main"}`，HTTP **204**。返回后按 event=workflow_dispatch 查询，新 run `53028922738` 的 `head_sha` 已是最终 `0c3c8cc...`。没有复用 `53015925353`/`53019108684` 等旧 run。

### 10.2 Run / job / runner 服务端事实

- Run <https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>：event `workflow_dispatch`，head `0c3c8ccdad66343a2184d580b570b7ca486050c8`，created 19:54:41Z，updated 20:18:53Z，status **`completed`**，conclusion **`success`**，`jobs total=5` 全部 success。
- Native job `164200243139`：`Native acceptance (manual, hosted windows-latest or trusted self-hosted)`；runner `GitHub Actions 1000000956`；started 19:54:45Z，completed 20:18:52Z；status `completed`，conclusion **`success`**。实际步骤：

| # | 步骤 | 状态/结论 | 耗时 |
| ---: | --- | --- | ---: |
| 1 | Set up job | completed/success | 1s |
| 2 | Checkout without persisting credentials | completed/success | 7s |
| 3 | Use supported Node version | completed/success | 9s |
| 4 | Use Python 3.14.9 on the GitHub-hosted runner for real iCode 0.43.0 | completed/success | 41s |
| 5 | Install locked dependencies | completed/success | 2s |
| 6 | Prepare real native prerequisites on the ephemeral GitHub-hosted runner | completed/success | 185s |
| 7 | Full verification against real installed iCode, DSH, Desktop and browser | **completed/success** | 1190s |
| 12–15 | Post Python / Post Node / Post Checkout / Complete job | 全部 completed/success | 0s/0s/2s/0s |

- Offline 四 job（均 runner 为 GitHub 托管实例，全部 `completed/success`）：
  - `Offline (ubuntu-latest, Node 24.22.3)` job `164200243422` runner `GitHub Actions 1000000957`，19:54:45→19:55:00Z。
  - `Offline (ubuntu-latest, Node 26.13.1)` job `164200243470` runner `GitHub Actions 1000000958`，19:54:45→19:55:01Z。
  - `Offline (windows-latest, Node 24.22.3)` job `164200243604` runner `GitHub Actions 1000000960`，19:54:45→19:55:23Z。
  - `Offline (windows-latest, Node 26.13.1)` job `164200243564` runner `GitHub Actions 1000000959`，19:54:45→19:55:19Z。
- 同最终 SHA 的 push run `53028910554`（created 19:54:35Z）也 `completed/success`；此前 `205b4b6` push run `53026402793`、`88ac908` push run `53022465182`、doc commit `7312374` push run `53021703105` 都 success，默认离线矩阵持续绿。
- 完整 native job 日志通过 `GET /repos/ShawnShuoZhang/dsh-icode/actions/jobs/164200243139/logs` 下载：原始文本 94,400 bytes；去掉时间戳前缀后 985 行分析。日志仅在临时目录读取，不写入仓库。

### 10.3 实际安装/探测日志（最终 run 重新实测）

- `runtime: node=v24.22.3 npm=11.19.1`；`base python: C:\hostedtoolcache\windows\Python\3.14.9\x64\python.exe (Python 3.14.9)`。
- `iCode verified: distribution=iCode-TUI version=0.43.0 python=3.14.9 interpreter=D:\a\_temp\dsh-native-hosted\icode-venv\Scripts\python.exe`；`iCode console entrypoint verified: icode --version => 0.43.0 exe=...\icode.exe`。
- `npm DSH verified: @deepseek-ai/dsh@0.4.0-rc.2 entry=...\dsh-cli\node_modules\@deepseek-ai\dsh\lib\bin.js`；`pnpm verified: version=11.28.5 shim=...\dsh-cli\node_modules\.bin\pnpm.cmd`。
- `terminal module node-pty resolved=...\node-pty\lib\index.js loaded=object`；`@xterm/headless ... loaded=object`；`@xterm/addon-serialize ... loaded=object`；`playwright-core loaded=function/function module=...\playwright\node_modules\playwright-core`。
- `browser executable: chrome=C:\Program Files\Google\Chrome\Application\chrome.exe fileVersion=159.0.8154.59`。
- 官方 Desktop：`download complete bytes=313306880 elapsed=10.4s`；`installer verified: file=deepseek-harness-0.4.0-rc.2-win-x64.exe version=0.4.0-rc.2 bytes=313306880 sha512Hex=52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154`；`installer Authenticode: status=Valid signer=...Hangzhou DeepSeek Artificial Intelligence Co., Ltd.`；`installer process exit=0 elapsed=27.8s`；`Desktop verified: exe=C:\Users\runneradmin\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe fileVersion=0.4.0-rc.2 bundledCli=...\resources\runtime\cli\bin\dsh.cmd`；`PATH additions for later steps: ...icode-venv\Scripts; ...dsh-cli\node_modules\.bin`。

### 10.4 `verify --suite full` 最终逐项（全部 PASS）

```
[PASS] node-policy (1ms): Node v24.22.3 satisfies engines ^24.22.3 || >=26.13.1
[PASS] static-manifest (2ms): manifest dsh-icode@0.3.0, Node ^24.22.3 || >=26.13.1, lock/exports/locale (2 JSON files)/bundle patch consistent
[PASS] static-js (5442ms): node --check --input-type=module passed for 88 JS files (src, scripts, scripts/ci, tests, fixtures; no node_modules/dist)
[PASS] static-python (145ms): ast.parse passed for 35 Python files (backend, scripts, fixtures); interpreter Python 3.14.9
[PASS] package-build (1936ms): package.py verified 245 ZIP entries and emitted tgz/zip/sha256
[PASS] package-artifacts (51ms): 244 tgz members safe and required; ZIP header, 2/2 SHA-256 digests and package.py ZIP content verified
[PASS] package-reproducible (1836ms): second build verified 245 ZIP entries; exact sha256 manifests identical; 244 tgz members safe and required; ZIP header, 2/2 SHA-256 digests and package.py ZIP content verified
[PASS] tests-core (264ms): 13 tests passed (tests/client.test.js, tests/tools.test.js, tests/compat.test.js); exit 0
[PASS] tests-ci (821ms): 9 tests passed (tests/ci/verify.test.js); exit 0
[PASS] npm-test (275269ms): npm test exit 0: tests 82, pass 82, fail 0, skipped 0
[PASS] entry-tui (12629ms): real iCode TUI reference exited 0 and reported TUI reference complete
[PASS] entry-browser (799914ms): all existing browser acceptance suites exited 0
[PASS] entry-desktop (90780ms): real Windows Desktop acceptance exited 0
```

Summary 原文：`passed 13, failed 0, warnings 0, skipped/blocked 0`，`Result: PASS`，job 结束无 `##[error]`，native job `completed/success`。

### 10.5 npm 82 项、浏览器 23 组、Desktop 场景细节

- `npm test` 输出 `ℹ tests 82 / suites 0 / pass 82 / fail 0 / cancelled 0 / skipped 0 / todo 0 / duration_ms 274893.1547`；日志中 `✔` 82 行、`✖` 0 行、无 `failing tests:`。新增 owner/path 回归两项均通过：`✔ workflow fixture uses owner-correct writes so native owner verification accepts them, while a foreign owner is still rejected (3868.2739ms)`、`✔ owner-correct fixture writer canonicalizes 8.3 short and junction parents while raw aliases stay rejected by native iCode (9382.7372ms)`。t28 引入的 owner 修复、t35 的父路径 canonicalization 修复在 hosted 最终真机日志均验证，不再残留。原 workflow 9 项全部 `✔`（`native workflow validation...`、`global workflow directory selection...`、`package inspection...`、`preview follows...`、`workflow trust...`、`native agent workflow asks for approval...`、`workflow DSH tools...`、`workflow agent review decisions...`、`interactive workflow retry...`）。实际总数 82（日志权威），不是照抄 t29 预测的 81。
- `tests/run-web.js` 真实浏览器全部 23 组均 PASS（总 `entry-browser` 799914ms；下方为日志组耗时四舍五入）：`standard 43s`、`installed 41s`、`extended 41s`、`admin 64s`、`blank 27s`、`media 25s`、`activity 35s`、`surfaces 36s`、`navigation 38s`、`reports 51s`、`tools 23s`、`support 36s`、`editor 30s`、`review 30s`、`queue 36s`、`commands 42s`、`handoff 33s`、`layout 31s`、`entries 28s`、`side 31s`、`icons 28s`、`tabs 40s`。汇总 `Browser suites passed 23/23`，无 `Failed:`。t29 的 installed/support 偶发与 navigation 波动在 t36/最终 HEAD 修复后也全部真实 PASS，不复现。
- `entry-tui` 实际运行真实 iCode Textual TUI，verify 记录 `TUI reference complete`，12629ms PASS。
- `entry-desktop` 实际日志多次输出 `DSH Desktop 0.4.0-rc.2`，并逐项 PASS：`first-run profile and repeatable installation`、`native buddy animation, XP, response and fixed composer`、`fullscreen and native Ctrl+O draft editor`、`separate DSH / native iCode models, tools, streams and workspace`、`Desktop native caption, concurrent chat and approved plugin tool`、`reload while pending, rejection and native chat continuation`、`iCode-only Start tools, side tabs and drafts`、`Desktop workspace file preview`、`sidebar browser on a loopback page`、`Desktop-bundled PTY`、`native local file selection and iCode ZIP export`、`restart, history, Ctrl+N isolation, native picker and DSH Ctrl+O`、`unavailable Python fallback, removal, original Desktop restart and untouched Web profile`。verify 记录 `real Windows Desktop acceptance exited 0`，90780ms PASS。

### 10.6 披露与最终判定

- `verify full` 的 `warnings` 计数是 **0**、没有任何 `[WARN]` check、`skipped/blocked` 是 **0**、无 `[SKIP]`。GitHub runner 另行打印平台级 `##[warning] Node.js 20 is deprecated... actions/checkout@v4, actions/setup-node@v4, actions/setup-python@v5` 及 Node `punycode` DeprecationWarning；它们不是产品测试警告或 verify 计数，未导致失败，最终 job conclusion 仍 `success`。若未来要求消除平台级提示，应升级 action 主版本并重新验收，但当前不掩盖也不将其冒充 verify warnings。
- 与历史对照：t26 两轮 failure（69/79→70/79 npm、16/23→20/23 browser）；t29 在 `904ae3e2` 两轮 failure（79/80 npm 仅 owner 夹具失败、browser 20/23→22/23 仅 navigation 等）；t37 在最终 `0c3c8cc` **82/82 npm、23/23 browser、TUI PASS、Desktop PASS、full 13/13 PASS exit0**。演进闭环由真实服务端日志支撑，旧章节不删改。
- **最终判定**：t37 最终 run `53028922738` / native job `164200243139` / head `0c3c8cc...` 满足全部关闭条件；以该最终 run 为现行成功证据关闭 BASE-03/BASE-04 的远端 native 全量证据缺口。t37 未创建 Release/tag、未注册自托管 runner、未改产品/测试/断言、未泄露凭据；仅更新 `docs/compat/NATIVE-CI-EVIDENCE.md` 与 `docs/compat/CI.md`。

## 11. t45 当时 Wave2/t42 HEAD 重跑详情（`9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d`）— 历史失败证据（仅绑定此 SHA，已被 §0/§12 t55 更新记录取代）

### 11.1 精确绑定、新 run 与 job 终态

- t45 开始时本地 `HEAD=9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d`，工作树干净，远端 `origin/main=83d0ec8e`。t49 本地提交（前端英中字典 + DSH 官方 locale + 真实 en/zh 证据）经 release-ops `git push origin main` fast-forward `83d0ec8..9d7e13e` exit0；推送后 `HEAD == origin/main == git ls-remote == 9d7e13e0...`。captain 来信确认最终代码 SHA=9d7e13e0，要求在该 SHA 手动派发；本 run 未使用旧 `0c3c8cc`/`53028922738`。
- GitHub REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches` body `{"ref":"main","inputs":{"native":"true","native_runner":"hosted"}}`，HTTP **204**；新 run `53072737720`，event `workflow_dispatch`，API `head_sha=9d7e13e0bb1dc3e371e8f48114d0a8a090914d1d` 与最终代码 HEAD相同；created 01:59:45Z，updated 02:23:16Z，status `completed`，conclusion **`failure`**。
- Run 共 5 job，**全部 completed/failure**：

| Job ID | 名称 | runner | UTC 起止 | 结论 |
| --- | --- | --- | --- | --- |
| `164343819964` | Native acceptance (manual, hosted windows-latest or trusted self-hosted) | `GitHub Actions 1000001022` | 01:59:48 → 02:23:15Z | completed/**failure** |
| `164343819894` | Offline (ubuntu-latest, Node 24.22.3) | `GitHub Actions 1000001024` | 01:59:48 → 02:00:03Z | completed/**failure** |
| `164343819960` | Offline (ubuntu-latest, Node 26.13.1) | `GitHub Actions 1000001025` | 01:59:48 → 02:00:07Z | completed/**failure** |
| `164343819682` | Offline (windows-latest, Node 24.22.3) | `GitHub Actions 1000001021` | 01:59:48 → 02:00:20Z | completed/**failure** |
| `164343819922` | Offline (windows-latest, Node 26.13.1) | `GitHub Actions 1000001023` | 01:59:48 → 02:00:27Z | completed/**failure** |

- Native job 步骤：#1 Set up job completed/success 1s；#2 Checkout completed/success 7s；#3 Use supported Node version success 9s；#4 Use Python 3.14.9 … success 41s；#5 Install locked dependencies success 3s；#6 Prepare real native prerequisites … **completed/success 164s**；#7 Full verification … **completed/failure 1173s**；#12/#13 条件 Post Python/Node为 completed/skipped；#14 Post Checkout success 2s；#15 Complete job success。
- 日志：下载了 native job 原文 **222,186 bytes → 规范化 2,457 行**；另外四份 offline job 原文分别 20,585 / 20,830 / 20,233 / 20,473 bytes，均经 `GET actions/jobs/{id}/logs` 完整读取并转存到系统临时目录 `C:\Users\Shawn\AppData\Local\Temp\t45-evidence\`（offline-ubuntu24-job.log、offline-ubuntu26-N24.22.3.log、offline-win24-N24.22.3.log、offline-win26-N26.13.1.log、native-job-164343819964.log）。它们未提交进仓库，GitHub run/job ID 是长期证据对象。
- t45 本分支另收到 captain 通知：t52 修复 `3a86ec303b295c6f4a5aa0dca9078f341cd82e4a` 已推送并成为后续 HEAD。**本 run 的 checkout/run.head_sha 始终是 9d7e13e，不含 3a86ec3**；t45 不触发新 run（新 hosted 证据由后续任务绑定 3a86ec3 单独取得），也不把 t52 的本地修复当成此 run 已通过。

### 11.2 Offline 四 job：同一 tests-core 回归的实测

- 四 job 的步骤均仅 #6 `Offline verification (pure tests, CI self-tests, static, two package builds and artifact checks)`（运行 `node scripts/ci/verify.mjs --suite offline --require-supported-node`）失败，其余 setup/checkout/npm ci 均 success。每份日志头分别确认：ubuntu24 Node v24.22.3 linux x64；ubuntu26 Node v26.13.1 linux x64；win24 Node v24.22.3 win32 x64；win26 Node v26.13.1 win32 x64（runner Node 版本与矩阵一致，node-policy PASS）。
- 四份日志共同的逐项：`[PASS] node-policy`；`[PASS] static-manifest`；`[PASS] static-js` 116 JS 文件（ubuntu24 2219ms）；`[PASS] static-python` 42 Python 文件（Python 3.12.16 hosted）；`[PASS] package-build` 338 ZIP entries；`[PASS] package-artifacts` 337 tgz members/2 of2 digests；`[PASS] package-reproducible` 第二次338 ZIP/337 tgz/摘要清单一致；`[FAIL] tests-core: node --test exited 1: tests 17, pass 7, fail 10, skipped 0`；`[PASS] tests-ci` 9 tests。Summary `passed 8, failed 1, warnings 0, skipped/blocked 0`、`Result: FAIL`、`##[error]Process completed with exit code 1`。
- Verify 的 offline 聚合器对 tests-core 只打印失败标题列表，不附逐条 assertion 堆栈；因此 offline 日志可证 17 项中 7 pass/10 fail 与标题，但不能从中伪造断言原文。逐条实际 `AssertionError` 来自同一 run native job 的 `npm test` 实时输出（§11.3）。
- tests-core 包含 CORE_TESTS 四个文件（client/tools/compat/review-fixes），合计 17 项。offline 日志列出的失败标题包括 `backend/info is the only handshake that surfaces an incompatible iCode API`、`default catalog is closed: even independent metadata from unknown/demo tools never grants exposure`、`real DSH metadata shape: independent team_task_*...`、`explicit allow/deny/disabled/unload/abort enforced...`、`allow is the only way to expose any tool incl independent metadata`、`only model-facing text is returned...`、`text+image/file requires attachments...`、`tool failures propagate readable error info...`、`registry faults and getAll conflicts degrade with visible status`、`agentless DSH each-ask...`、`safe mode keeps its explanation...`、`native workspace roots...`、`terminal dependency resolution...`。标题数多于 Node fail 计数（10）时以 Node 计数为准，不把标题数当失败数。

### 11.3 Native job `verify full`：9 PASS / 4 FAIL，首个断言原文

Summary 原文：`passed 9, failed 4, warnings 0, skipped/blocked 0`、`Result: FAIL`。无 verify WARN/SKIP；平台 Node20 actions deprecation warning另见 §10.6 的历史说明，不是 verify 计数。

| verify 检查 | 结果 | 日志事实 |
| --- | --- | --- |
| node-policy / static-manifest / static-js / static-python / package-build / package-artifacts / package-reproducible | PASS（7） | Node v24.22.3；JS116；Python42/Python3.14.9；338 ZIP/337 tgz 两次一致 |
| tests-ci | PASS | 9 tests exit0 |
| entry-tui | **PASS** | 12537ms，`TUI reference complete` |
| tests-core | **FAIL** | 同 §11.2：tests17 pass7 fail10 skipped0，351ms |
| npm-test | **FAIL** | 264590ms：`npm test exited 1: tests 111, pass 61, fail 50, skipped 0`；Node `tests111/suites0/pass61/fail50/cancelled0/skipped0/todo0/duration_ms264171.6665`；日志50条 `test at` 失败块 |
| entry-browser | **FAIL** | 836744ms，20/23 PASS；`Failed: standard, blank, layout` |
| entry-desktop | **FAIL** | 45269ms，真实启动并执行首个场景后 exit1；见下 |

**首个 npm AssertionError 原始块（按日志出现顺序第一）**：

```
test at tests\activity.test.js:119:1
✖ live to-do list, native subagent and user interrupt of sleep (9632.9776ms)
  AssertionError [ERR_ASSERTION]: The input did not match the regular expression /休眠已结束/. Input:
  'Error: This sleep has ended'
      at async TestContext.<anonymous> (file:///.../tests/activity.test.js:139:3)
    actual: Error: This sleep has ended
    expected: /休眠已结束/
    operator: 'rejects'
```

第2个相邻失败 `tests\activity.test.js:177`：`AssertionError ... regular expression /主会话命令/. Input: 'Error: No main-session command can be moved to the background'`。两者错误均由 `src/worker.js` 转发真实 iCode 后端英文输出。这证明回归在于 hosted 默认英文实际输出与 committed tests 的旧中文期望冲突，而不是测试未运行或产品缺失。

**npm 50 个失败按文件分布**（日志 `test at` 块计数）：`tests/activity.test.js`3、`tests/compat.test.js`1、`tests/configuration.test.js`6、`tests/i18n.test.js`1、`tests/native.test.js`5、`tests/ownership.test.js`4、`tests/refinements.test.js`5、`tests/review.test.js`1、`tests/support.test.js`4、`tests/tools.test.js`9、`tests/wave2-dsh.test.js`4、`tests/wave2-icode.test.js`3、`tests/workflow.test.js`4 = **50**。代表原文：

- `tests/tools.test.js:51`（9 个 tools 失败之首个）：`The input did not match the regular expression /默认不暴露任何 DSH 工具/. Input: 'No DSH tools are exposed by default (unknown/third-party tools are not auto-authorized even if they claim independent; known shared/session-state families such as team_task_* are also hidden by default); explicitly authorize in config.tools.allow; ...'`。语义/默认关闭安全策略看起来仍存在，但输出为英文，旧测试只收中文。其余 8 个 tools 失败同文件行66/82/98/108/125/155/177/191，需逐项按英文/中英字典预期校准或产品修正，不得算通过。
- `tests/workflow.test.js:42`：`The input did not match the regular expression /确认/. Input: 'Error: Confirm this operation first.'` at `tests/workflow.test.js:48:3`；同文件失败4项（行42 validation、62 global dir、107 preview、125 trust/replay），另5项未列失败。原 t28/t35 的 workflow-owner 路径回归两项在本次 npm 失败名单中未出现；但整个 npm 仍因其它50项失败为FAIL。
- `tests/i18n.test.js:32`：`M3/M4: real Localizer en/zh, request locale, persisted ui.locale, settings/manuals/guides/drafts` — `AssertionError ... 'en' !== 'zh-Hans'` at `tests/i18n.test.js:53:10`，actual `'en'`，expected `'zh-Hans'`。说明后端测试对默认语言/持久 locale 的期望与实际 hosted 选择不一致，需 owner 定位是测试基线假设还是默认 locale 语义实现缺陷，不能笼统当同一原因全部通过。
- 此外 activity 3 项中第一、二项已给原文；其余 configuration/native/ownership/refinements/review/support/wave2-dsh/wave2-icode 等失败原文均在本次 GitHub job 日志中可复核（本次仅摘首个与关键代表，不宣称逐一完成根因判定）。

**浏览器三个失败原文（20/23 PASS）**：

- `standard` FAIL 41s：真实页面已加载并输出 iCode 手动审批等中文/本地化标签，但 `tests/web-more.js:6 chooseMore` `locator.click: Timeout 18000ms` waiting `.di-more-list` `getByText('DSH 工具', {exact:true})` at `tests/web.js:183`。hosted Chrome 英文默认下更多菜单标签可能为英文或与旧定位器不同。
- `blank` FAIL 38s：同 `chooseMore` 等待 `getByText('iCode 设置', {exact:true})` 超时18s at `tests/web-extended.js:33/321`、`tests/web.js:179`。
- `layout` FAIL 23s：`AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal: + actual - expected ['dark',16,+ 'zh' - 'en']` at `tests/web-layout.js:132:10`，actual `['dark',16,'zh']`，expected `['dark',16,'en']`。
- 其余 20 组实测 PASS：installed43s、extended41s、admin63s、media29s、activity39s、surfaces38s、navigation42s、reports52s、tools25s、support37s、editor35s、review31s、queue37s、commands43s、handoff34s、entries30s、side33s、icons30s、tabs41s，共20组；standard/blank/layout三组FAIL；最终 `Browser suites passed 20/23`。旧 t29/t37 的 timing 波动项 navigation/support/installed 本次均PASS；新失败组是默认英文 UI/标签与测试期望问题，不混同旧历史。

**真实 Desktop 失败原文**：日志 `DSH Desktop 0.4.0-rc.2`、`PASS first-run profile and repeatable installation`、`Desktop test errors []`、`Window [ '', '48px', [ [ 'DIV', 48 ] ] ]` 均表明真实签名应用已启动并首场景通过；随后 `locator.click: Timeout 15000ms exceeded ... locator('#dsh-icode-view').contentFrame().locator('.di-more-list').getByText('DSH 工具', { exact: true })`，`at chooseMore (tests/web-more.js:6:50)` ← `chat (tests/desktop.js:259:3)` ← `tests/desktop.js:412:3`，exit1。即真实 Desktop 不是缺 Playwright/Electron/PTY条件，而是在 default-English UI 定位旧中文菜单项失败；不能沿用 t37 的 Desktop PASS 到本 HEAD。

### 11.4 t45 实际安装日志（全部成功，排除环境缺件）

`[native-hosted] runtime: node=v24.22.3 npm=11.19.1`；`base python: C:\hostedtoolcache\windows\Python\3.14.9\x64\python.exe (Python 3.14.9)`；`iCode verified: distribution=iCode-TUI version=0.43.0 python=3.14.9 interpreter=...\icode-venv\Scripts\python.exe`；`icode --version => 0.43.0`；`@deepseek-ai/dsh@0.4.0-rc.2` entry、`pnpm 11.28.5` 验证；`node-pty@1.2.0-beta.15`/`@xterm/headless@6.0.0`/`@xterm/addon-serialize@0.14.0` resolved+loaded object；`playwright-core@1.66.1 loaded=function/function`；Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe fileVersion=159.0.8154.59`；官方 Desktop 安装包 `bytes=313306880`、下载 `3.1s`、SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154` 匹配、Authenticode `Valid`、`/S` exit0 **27.5s**、`Desktop verified exe=...\DeepSeek Harness.exe fileVersion=0.4.0-rc.2 bundledCli=...\dsh.cmd`。准备步骤 exit0 164s，真实依赖齐备；失败在 committed code 行为/测试期望。

### 11.5 根因线索、范围边界与后续

- **hosted-only offline 差异已定位到 committed 纯 Node locale 检测**：本机 Windows 系统 Node v24.12.0 的 `globalThis.navigator.language` 为 `zh-CN`，所以 9d7e13e 本地离线 tests-core 17/17 通过；GitHub 英文 locale runner 的 Node v24.22.3/26.13.1 内建 `navigator.language='en-US'`，而 9d7e13e 的 `src/i18n.js detect()` 在纯 Node 无 document/localStorage/window 情况下仍读取 `navigator`，选择 `en`，使 tools/compat 等纯 Node 断言期待中文/`zh-Hans` 时失败。四个 hosted 组合均表现10 fail，支持该解释；t50 后端真实 iCode 在 hosted 也输出英文，所以 native npm 的 activity/configuration/workflow/tools 等旧中文正则失败，i18n.test 甚至断言 `en !== zh-Hans`。
- **t52 修复不在本 run**：captain 后告知 t52 `3a86ec3...`（仅 `src/i18n.js` 纯 Node 不读内置 navigator + `tests/frontend-i18n.test.js` 回归）已推送。它能解释/修复本地强制 en-US 下 offline tests-core 恢复17/17与 frontend-i18n 5/5，但本轮 run 完全绑定9d7e13e，不含3a86ec3；而且本 native 日志还暴露 npm50失败（多种旧中文正则/默认 locale i18n期望）、browser3组中文定位器/`layout` en期望、真实Desktop中文菜单定位器失败；这些是否随 t52/t后续测试校准一并消失，必须由新 run 的真实日志决定，t45 不推定全绿。
- **BASE 状态**：t45 在 Wave2/t42/t49/t50 最终代码头 `9d7e13e` 上是明确 failure；t37的 Round5 成功只属于旧 `0c3c8cc`，不能覆盖当前最终代码。当前 BASE-03/BASE-04/BASE-09 不关闭；旧成功与旧失败都保留为历史。t45 未降低门禁、未改产品/测试/断言、未注册runner/Release/tag、未泄密；仅修改本文件与CI.md并按要求本地commit不push。

## 12. t55 t52+t54 修复后重跑详情（`c2da919eefb0d969e57bc9f88a65493afe27362d`）— 现行失败证据（仅 npm 2 项残余）

### 12.1 精确提交链、绑定与派发

- t55 开始时本地链（工作树干净）：`3a86ec3`（t52 纯 Node locale 修复）→ `c0718da`（t45 失败证据文档，父3a86）→ `b16ccd2`（t49 profile 隔离事故独立披露文档）→ **`c2da919eefb0d969e57bc9f88a65493afe27362d`**（t54 GUI locale 修复，父 b16ccd2，7路径 +249/-33：src/i18n.js、src/client.js、tests/frontend-i18n.test.js、tests/web-layout.js、tests/web-surfaces.js、tests/compat/probe-real-desktop-i18n.mjs、docs/compat/WAVE2-I18N-FRONTEND.md）。远端当时为 `3a86ec3`，本地 ahead 3。
- release-ops `git push origin main` fast-forward `3a86ec3..c2da919 main -> main` exit0（未 force、未改写）；随后 `git rev-parse HEAD == git ls-remote origin main == c2da919e...`。captain 来信 GO 确认远端精确 `c2da919e...`、祖先 c0718da/b16ccd2。t55 未修改/覆盖任何源码或 t45/t57 文档。
- GitHub REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches` body `{"ref":"main","inputs":{"native":"true","native_runner":"hosted"}}`，HTTP **204**；新 run **`53084461492`**，API `head_sha=c2da919eefb0d969e57bc9f88a65493afe27362d`、`head_branch=main`、event `workflow_dispatch`；created **03:49:07Z**，updated **04:13:19Z**。派发时与整个 run checkout 均绑定 c2da919e；captain 后续本地 t57 用户文档提交 `e9febff784c60b25cedef4093cbd2680a5f40b0c`（父 c2da919，只 README/COVERAGE/ACCEPTANCE/ENTRY-AUDIT）未推远端，不参与本 run；release-ops 写本文时本地 HEAD 已是 e9febff，仅在其上改两 in-scope 文档，remote main 仍 c2da919e。
- t53 的 run `53075810175`（head 3a86ec3）已被 captain 接管，release-ops cancel API HTTP202，最终 `completed/cancelled`、native job `completed/cancelled`；它不作成功、失败或最终证据，也不用于本文任何计数。

### 12.2 五 job 终态与步骤

| Job ID | 名称 | runner | UTC 起止 | 结论 |
| --- | --- | --- | --- | --- |
| `164381514482` | Native acceptance (manual, hosted windows-latest or trusted self-hosted) | `GitHub Actions 1000001041` | 03:49:10 → 04:13:18Z | completed/**failure** |
| `164381514524` | Offline (ubuntu-latest, Node 24.22.3) | `GitHub Actions 1000001043` | 03:49:10 → 03:49:27Z | completed/**success** |
| `164381514164` | Offline (ubuntu-latest, Node 26.13.1) | `GitHub Actions 1000001039` | 03:49:09 → 03:49:25Z | completed/**success** |
| `164381514415` | Offline (windows-latest, Node 24.22.3) | `GitHub Actions 1000001040` | 03:49:10 → 03:49:39Z | completed/**success** |
| `164381514458` | Offline (windows-latest, Node 26.13.1) | `GitHub Actions 1000001042` | 03:49:10 → 03:49:46Z | completed/**success** |

Native 步骤：#1 Set up job completed/success 1s；#2 Checkout without persisting credentials completed/success 13s；#3 Use supported Node version completed/success 9s；#4 Use Python 3.14.9 … completed/success 40s；#5 Install locked dependencies completed/success 3s；#6 Prepare real native prerequisites **completed/success 181s**；#7 Full verification **completed/failure 1191s**；#12/#13 条件 Post Python/Node `completed/skipped`；#14 Post Checkout completed/success 2s；#15 Complete job completed/success。Run 共5 job，4 success + native failure → run conclusion failure。

### 12.3 四份 Offline 日志逐一实测（全部成功）

日志来源：每 job `GET https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/jobs/{id}/logs`（系统凭据存储，不输出 token），响应原文保存到 `C:\Users\Shawn\AppData\Local\Temp\t55-evidence\`；以下为对保存原文直接计算的 SHA-256（非规范化文本）：

| 组合（日志头） | job | 原始字节 | SHA-256 | 实测摘要 |
| --- | ---: | ---: | --- | --- |
| ubuntu-latest linux x64 **Node v24.22.3** | 164381514524 | 19079 | `3a95ad396023dfb39bb70e3d36532e0968143945018fbda54d574e744f690363` | passed9 failed0 warnings0 skip0 exit0 |
| ubuntu-latest linux x64 **Node v26.13.1** | 164381514164 | 19319 | `d59c662e0926e2ada85f7bf83bfa97ae6530167f5e6a423826a760160daef37e` | passed9 failed0 warnings0 skip0 exit0 |
| windows-latest win32 x64 **Node v24.22.3** | 164381514415 | 18735 | `727e1a08b3927131d1386c4dd756d50dc4db79c4767c444037ed5110883ebf17` | passed9 failed0 warnings0 skip0 exit0 |
| windows-latest win32 x64 **Node v26.13.1** | 164381514458 | 18981 | `54d0dcc91ed95017fc9fd81c291bae52fc43dea0b9ede53303fa6a106f777e44` | passed9 failed0 warnings0 skip0 exit0 |

四份相同逐项结果：`[PASS] node-policy`；`static-manifest`；`static-js` 116 JS 文件；`static-python` 42 文件（ubuntu Python3.12.16 / win Python3.12.10 hosted setup-python）；`package-build` 339 ZIP entries；`package-artifacts` 338 tgz members/2/2 digest；`package-reproducible` 第二次339 ZIP/338 tgz/摘要清单一致；`tests-core` **17 tests passed**（client/tools/compat/review-fixes exit0）；`tests-ci` **9 tests passed** exit0。每份 Summary `passed 9, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`。实际包条目339/338来自日志（因 t54 修复/文档/测试增加），比任务参考预期338/337多1；以服务端实测为准。

### 12.4 Native 日志逐项、版本与 hash

- 原生 job 日志原始输出 **106,549 bytes**，保存 `t55-evidence\native-job-164381514482.log`，原始 SHA-256 **`2cad17881f5ba9e5feada80e8db8a503ec2705e3f5fa078f9dcbdc8d64cce346`**；去时间戳前缀后分析1,076行。原始日志哈希是对保存的 API 响应原文直接计算的 Get-FileHash SHA-256；GitHub run/job ID 可重新下载复核，日志本身未提交仓库。
- `[native-hosted]` 准备实测：`runtime: node=v24.22.3 npm=11.19.1`；`base python ... Python 3.14.9`；`iCode verified iCode-TUI version=0.43.0 python=3.14.9`；`icode --version => 0.43.0`；`@deepseek-ai/dsh@0.4.0-rc.2` entry；`pnpm verified 11.28.5`；`node-pty 1.2.0-beta.15`、`@xterm/headless 6.0.0`、`@xterm/addon-serialize 0.14.0` resolved+loaded object；`playwright-core loaded=function/function`；`Chrome fileVersion=159.0.8154.59`；Desktop `download complete bytes=313306880 elapsed=5.3s`；`installer verified` SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154`；Authenticode `Valid`；`installer process exit=0 elapsed=29.7s`；`Desktop verified exe=...\DeepSeek Harness.exe fileVersion=0.4.0-rc.2 bundledCli=...\dsh.cmd`。
- `verify full` `[PASS]/[FAIL]` 原文要点：`[PASS] node-policy`；`[PASS] static-manifest`；`[PASS] static-js (7696ms)`116；`[PASS] static-python (169ms)`42/Python3.14.9；`[PASS] package-build (2118ms)`339 ZIP；`[PASS] package-artifacts (74ms)`338 tgz/2of2；`[PASS] package-reproducible (2755ms)`339/338一致；`[PASS] tests-core (358ms)`17 tests exit0；`[PASS] tests-ci (949ms)`9 exit0；**`[FAIL] npm-test (315381ms): npm test exited 1: tests 114, pass 112, fail 2, skipped 0`**；`[PASS] entry-tui (13043ms): ... TUI reference complete`；`[PASS] entry-browser (754825ms): all existing browser acceptance suites exited 0`；`[PASS] entry-desktop (92402ms): real Windows Desktop acceptance exited 0`。Summary `passed 12, failed 1, warnings 0, skipped/blocked 0`，`Result: FAIL`，`##[error]Process completed with exit code 1`。
- npm Node 报告：`tests114 / suites0 / pass112 / fail2 / cancelled0 / skipped0 / todo0 / duration_ms314977.885`。112通过包含 t52/t54 新回归（`t52 Node regression...`、`t52 browser provisional locale...`、`t54 iCode iframe official binding...` 均✔）与 owner2项；浏览器23组全部PASS（standard/blank/layout等旧失败组均转绿）；真实Desktop全场景PASS；t54 修复在 hosted 的 GUI 效果得到直接验证。t55 不再出现 t45 的 offline tests-core、旧中文正则50项、broader browser/desktop失败。

### 12.5 仅有的两项 npm 失败（原始堆栈摘要）

**失败 1（首块）— `tests/i18n.test.js:32`**

```
test at tests\i18n.test.js:32:1
✖ RM-F04-I18N-01 M3/M4: real Localizer en/zh, request locale, persisted ui.locale, settings/manuals/guides/drafts (5194.2747ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  'en' !== 'zh-Hans'
      at TestContext.<anonymous> (file:///.../tests/i18n.test.js:53:10)
    actual: 'en'
    expected: 'zh-Hans'
    operator: 'strictEqual'
```

Body/位置：`tests/i18n.test.js:53:10`。hosted 英文系统默认下真实后端默认 locale 为 `en`，本地 Windows zh 默认下该测试114/114通过；此测试对默认 **zh-Hans** 的硬期望与 hosted 环境不符。需 i18n/后端测试 owner 判定是测试必须显式设置持久 `ui.locale/zh-Hans` 基线，还是后端默认 locale 应固定 zh-Hans（两者语义不同，t55 不擅改断言/产品）。t54/T52 已修的 UI 绑定失败与本项是不同层次：本项在后端原语默认 locale。

**失败 2 — `tests/refinements.test.js:27` → `tests/fixtures/wave2_edges.py:98`**

```
test at tests\refinements.test.js:27:1
✖ W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata (2785.6415ms)
  Error: Command failed: D:\a\_temp\dsh-native-hosted\icode-venv\Scripts\python.exe -I -B -X utf8 D:\a\dsh-icode\dsh-icode\tests\fixtures\wave2_edges.py C:\Users\runneradmin\AppData\Local\Temp\dsh-icode-test-SlLctS
  ...
    File ".../tests/fixtures/wave2_edges.py", line 98, in main
      assert json.loads(view_path.read_text(encoding="utf-8")) == {}
    ...
  json.decoder.JSONDecodeError: Expecting value: line 1 column 13 (char 12)
```

Fixture 行88遍历 corrupt 输入 `['{"pinned": [', "not json at all", "[1,2,3]"]`；行90 `recovered=make_ws(store_root)`；行91要求恢复文案 `无法读取/已重置/原生会话历史与配置未改动`，行92-94备份存在且字节相同，行97内存 pinned/archived/aliases 已归零；这些在 traceback停在98之前未失败。行98从磁盘重读 view.json 期望 `{}` 却得到非法 JSON，col13/char12恰是第一个 corrupt 字符串长度（推断磁盘仍原损坏文本；日志无实际文件正文）。需 workspace/view 恢复 owner 在 Windows hosted 英文 locale 环境检查损坏文件恢复重写是否落盘/权限/时序，或 fixture 环境假设。t45时该项也失败过，t52/t54未针对它修复；本轮它在 clean hosted Python3.14.9 venv 再次确定性失败（本地 Windows t54 npm114/114不含此环境差异）。

### 12.6 最终判定与残余

- `t55` run `53084461492` / native job `164381514482` / head `c2da919e...` 结论 failure，**不关闭** BASE-03/04/09，也不作为 t51 成功证据。正向进展：offline4/4且每份9/9、TUI PASS、真实 browser23/23、真实 Desktop PASS、npm112/114；残余仅2项（i18n默认期望、wave2_edges恢复落盘断言）。需对应 owner 修复后对新的最终 SHA 重派 hosted。
- t45 `9d7e13e` 红灯历史与 t37 `0c3c8cc` 历史成功保留在 §0C/§11、§0A/§10，未删改。t53取消历史单独保留。
- t55 文档仅改 `docs/compat/NATIVE-CI-EVIDENCE.md` 与 `docs/compat/CI.md`，本地 commit 不 push；未改 src/backend/tests/断言/门禁/.github/README/合同矩阵路线；未创建 runner/Release/tag，未泄密。原始日志在 `%TEMP%\t55-evidence\` 可读，hash 如上。

## 13. t59 t58 修复后重跑详情（`9c2d2116f7b100f2e46e423aaa7bf0d25183ec13`）— 现行失败证据（npm仅1项retry计数 + browser2组）

### 13.1 精确提交链、绑定与派发

- t59 开始时本地链：`c2da919e`（t54）→ `e9febff`（t57 docs）→ `06b3b71`（t55失败证据文档）→ **`9c2d2116f7b100f2e46e423aaa7bf0d25183ec13`**（t58 fix，父06b3b71，8路径 +395/-23：backend/i18n_catalog.py、backend/workspaces.py、docs/compat/WAVE2-I18N-BACKEND.md、docs/compat/WAVE2-ICODE.md、tests/fixtures/compat.py、tests/fixtures/i18n_defaults.py、tests/fixtures/wave2_edges.py、tests/i18n.test.js）。远端当时 `c2da919e`，本地 ahead3，worktree clean。
- release-ops fast-forward `git push origin main`：`c2da919..9c2d211 main -> main` exit0（未 force）；随后 `HEAD == origin/main == git ls-remote == 9c2d2116...`。captain 来信 GO 确认新最终代码 SHA=9c2d2116。派发后 captain 本地 t60 docs `dc649219d216eafcc9d937ec3ddc6fc57780465a`（父9c2d211，仅 README/COVERAGE/ACCEPTANCE/ENTRY-AUDIT）未推、未参与本 run。release-ops 写本文时本地 HEAD=dc649219，只在其上改两 in-scope docs，remote main 保持9c2d2116。
- GitHub REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches` body `{"ref":"main","inputs":{"native":"true","native_runner":"hosted"}}`，HTTP **204**；新 run **`53088447404`**，event `workflow_dispatch`，API `run.head_sha=9c2d2116f7b100f2e46e423aaa7bf0d25183ec13`、`head_branch=main`；created **04:27:56Z**，updated **04:49:04Z**。未复用 t55 `53084461492`/c2da或旧 run；t53取消run作废未纳入。

### 13.2 五 job 终态与步骤

| Job ID | 名称 | runner | UTC 起止 | 结论 |
| --- | --- | --- | --- | --- |
| `164394198490` | Native acceptance (manual, hosted windows-latest or trusted self-hosted) | `GitHub Actions 1000001048` | 04:27:59 → 04:49:04Z | completed/**failure** |
| `164394198709` | Offline (ubuntu-latest, Node 24.22.3) | `GitHub Actions 1000001049` | 04:28:00 → 04:28:20Z | completed/**success** |
| `164394198929` | Offline (ubuntu-latest, Node 26.13.1) | `GitHub Actions 1000001052` | 04:27:59 → 04:28:19Z | completed/**success** |
| `164394198728` | Offline (windows-latest, Node 24.22.3) | `GitHub Actions 1000001050` | 04:27:59 → 04:28:39Z | completed/**success** |
| `164394198854` | Offline (windows-latest, Node 26.13.1) | `GitHub Actions 1000001051` | 04:27:59 → 04:28:29Z | completed/**success** |

Native 步骤（Actions API）：#1 Set up job completed/success 2s；#2 Checkout without persisting credentials completed/success 8s；#3 Use supported Node version completed/success 12s；#4 Use Python 3.14.9 … completed/success 44s；#5 Install locked dependencies completed/success 4s；#6 Prepare real native prerequisites **completed/success 128s**；#7 Full verification **completed/failure 1060s**；#12/#13 条件 Post Python/Node completed/skipped 0s；#14 Post Checkout completed/success 2s；#15 Complete job completed/success 0s。Run conclusion failure（4 offline success + native failure）。

### 13.3 四份 Offline 日志逐一实测（全部成功）

日志来源每 job `GET https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/jobs/{id}/logs`，保存原文到 `C:\Users\Shawn\AppData\Local\Temp\t59-evidence\`，SHA-256 为保存原文直接 Get-FileHash：

| 组合（日志头实际） | job | 原始字节 | SHA-256 | 摘要 |
| --- | ---: | ---: | --- | --- |
| ubuntu-latest linux x64 **Node v24.22.3** | 164394198709 | 19080 | `8e22948d46f42a5dc888175fd0086c5c26d0c7b6b3a226af52de39571584db45` | passed9 failed0 warnings0 skip0 exit0 |
| ubuntu-latest linux x64 **Node v26.13.1** | 164394198929 | 19319 | `5fa25c8636f0a34190e0e076f8d557020063534971b25bbba427ee7da57ea3f9` | 同上 |
| windows-latest win32 x64 **Node v24.22.3** | 164394198728 | 18735 | `c6ca1ec9048dec6529f09bee6fcfce50e549323505e0802b7de008fc260f3be4` | 同上 |
| windows-latest win32 x64 **Node v26.13.1** | 164394198854 | 18976 | `cd1b306dcdba6c726248169dcca54fee7e072208cc9036e26d08ccb1e4ae74ed` | 同上 |

四份共同实际逐项：`[PASS] node-policy`（Node v24.22.3 或 v26.13.1 符合 engines）；`static-manifest`；`static-js` **116**；`static-python` **43**（ubuntu Python3.12.16 / win Python3.12.10）；`package-build` **340 ZIP entries**；`package-artifacts` **339 tgz members**/2of2 digest；`package-reproducible` 第二次340 ZIP/339 tgz/摘要清单一致；`tests-core` **17 tests passed**；`tests-ci` **9 tests passed**；Summary `passed 9, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0。t58新增 tests/fixtures/i18n_defaults.py 使 static-python 42→43、包条目339/338→340/339，与 captain 预期一致。

### 13.4 Native 日志 hash、版本与逐项结果

- Native 日志原文保存 `t59-evidence\native-job-164394198490.log`：**108,765 bytes**，SHA-256 **`cea8b8004c2449cf315a8315b93e175edec19dc7f0f4be83c7699de028ecfc1e`**；去时间戳前缀后分析1,137行。哈希针对保存的 API 响应原文，GitHub run/job ID 可重下载，原始日志不入库。
- `[native-hosted]`准备日志：`runtime: node=v24.22.3 npm=11.19.1`；`base python ... Python 3.14.9`；`iCode verified iCode-TUI version=0.43.0 python=3.14.9`；`icode --version => 0.43.0`；`@deepseek-ai/dsh@0.4.0-rc.2` entry；`pnpm 11.28.5`；`node-pty 1.2.0-beta.15`/`@xterm/headless6.0.0`/`addon-serialize0.14.0` loaded object；`playwright-core loaded=function/function`；Chrome `159.0.8154.59`；Desktop `download complete bytes=313306880 elapsed=3.1s`；installer SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154`；Authenticode `Valid`；installer exit0 `elapsed=28.9s`；Desktop exe FileVersion `0.4.0-rc.2` + bundled CLI存在。prepare步骤 API success128s。
- `verify full` `[PASS]/[FAIL]`：`[PASS] node-policy`；`static-manifest`；`static-js (5959ms)`116；`static-python (134ms)`43/Python3.14.9；`package-build (1701ms)`340 ZIP；`package-artifacts (73ms)`339 tgz；`package-reproducible (1744ms)`340/339一致；`tests-core (257ms)`17；`tests-ci (692ms)`9；**`[FAIL] npm-test (249878ms): npm test exited 1: tests 114, pass 113, fail 1, skipped 0`**；`[PASS] entry-tui (11510ms)` `TUI reference complete`；**`[FAIL] entry-browser (712262ms): npm run test:browser exited 1`**；`[PASS] entry-desktop (75211ms): real Windows Desktop acceptance exited 0`。Summary `passed 11, failed 2, warnings 0, skipped/blocked 0`、`Result: FAIL`、exit1。
- npm Node 汇总：`tests114 / suites0 / pass113 / fail1 / cancelled0 / skipped0 / todo0 / duration_ms249557.9257`。t55 的 i18n 默认 locale 失败已消失（`-`不再在失败块），t58的动态断言修复在hosted生效；旧t45/t55多项未再出现。仅余下面 npm1 + browser2。

### 13.5 失效三处原文与边界

**npm 唯一失败 — `tests/refinements.test.js:27` → `tests/fixtures/wave2_edges.py:143`**：

```
test at tests\refinements.test.js:27:1
✖ W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata (1721.4227ms)
  Error: Command failed: D:\a\_temp\dsh-native-hosted\icode-venv\Scripts\python.exe -I -B -X utf8 D:\a\dsh-icode\dsh-icode\tests\fixtures\wave2_edges.py C:\Users\runneradmin\AppData\Local\Temp\dsh-icode-test-hfVPim
  Traceback ...
    File ".../tests/fixtures/wave2_edges.py", line 310, in <module> asyncio.run(main())
    File ".../tests/fixtures/wave2_edges.py", line 143, in main
      assert len(retry_calls) == 2, retry_calls
  AssertionError: ['C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\dsh-icode-wave2-edges-mlz8unf9\\viewstore-retry\\viewstore\\dsh-icode\\view.json', <同一路径>, <同一路径>]
```

这是 t58 新增的“首次 OSError native重试成功”mock计数断言：hosted实际记录 **3次**调用，期望2，失败于 line143，不再停在 t55 的 line98 `JSONDecodeError`。需 workspace/t58 owner 核查为何重试路径调用3次（是否包含一次额外状态读取/写入、或mock只适用于本地路径/平台计数差异）；不能改断言吞掉。其余113 npm测试（含t58改后的i18n动态断言、原t55 view恢复其它断言、t52/t54回归）均过。

**browser `missing-icode` FAIL33s**（`Failed: missing-icode, extended`，21/23）：

```
>>> Testing missing-icode
HARNESS
Loading plugins…
page.goto: Timeout 18000ms exceeded.
  - navigating to "http://127.0.0.1:64203/?token=<redacted>", waiting until "domcontentloaded"
    at exercise (.../tests/web.js:129:14)
<<< missing-icode FAIL 33s
```

真实缺iCode fallback场景，页面停在 `HARNESS / Loading plugins…`，`tests/web.js:129` goto超时18s，进程exit1。没有行为断言失败原文，属启动加载时序/回归需要隔离复现；t58未改前端，t55同项PASS。不记SKIP。

**browser `extended` FAIL53s**：

```
>>> Testing extended
locator.waitFor: Timeout 18000ms exceeded.
  - waiting for locator('#dsh-icode-view').contentFrame().getByText('已创建 iCode 分支', { exact: true }).first() to be visible
    at extended (.../tests/web-extended.js:214:59)
<<< extended FAIL 53s
```

t55 extended曾PASS；t59 hosted英文环境/官方locale绑定或时序下未等到该中文分支提示。t58只改backend/tests fixtures未改前端；需实现/测试owner在最终9c2d2116隔离判断真实locale文案定位器回归或hosted慢超时。其余 standard/installed/admin/blank/media/activity/surfaces/navigation/reports/tools/support/editor/review/queue/commands/handoff/layout/entries/side/icons/tabs 21组实际 PASS（测试日志输出各PASS耗时），不是旧t45 的 standard/blank/layout失败，也不是t55全绿。

### 13.6 最终判定与残余

- t59 run `53088447404` / native job `164394198490` / head `9c2d2116...` 结论 failure：offline4/4 success且每份9/9；prepare success128s；TUI PASS11510ms；真实Desktop PASS75211ms；npm113/114；browser21/23；verify passed11 failed2 warnings0 skip0 exit1。**不关闭 BASE-03/04，不作为 t51 终态证据。**
- 残余3处：① npm唯一 `wave2_edges.py:143 retry_calls`实际3期望2（t58新增mock计数假设）；② browser missing-icode goto/plugin加载18s超时；③ browser extended 等中文分支提示18s超时。t55历史2项中 i18n 已转绿，view恢复原line98不再失败但t58新增retry断言失败；t61已派修复这3个测试假设/等待，须修复后新最终SHA重新hosted验证。
- 历史保留：t55 `c2da919e`失败(112/114、20/23、passed12 failed1)在§0D/§12；t45 `9d7e13e`失败在§0C/§11；t37 `0c3c8cc`成功在§0A/§10；t29/t26均保留。本文仅改两docs本地commit不push；未改产品/测试/断言/门禁/.github/README/合同矩阵路线；未创建runner/Release/tag，无泄密。原始日志在 `%TEMP%\t59-evidence\` 可读。

## 14. t62 t61 修复后的最终 HEAD 全绿证据（run.head `4479ba52bc32786738806bd77d5170d4c35729c9`；代码内容 SHA `e4d00f24ed7747f143041b7277cc6b92473c0a95`）

### 14.1 最终 HEAD、代码 SHA 与等价性

- t62 开始时 `git rev-parse HEAD == git ls-remote origin refs/heads/main == 4479ba52bc32786738806bd77d5170d4c35729c9`，工作树干净；captain 来信 GO 明确这是 t59/t61 完成后的最终 HEAD，代码修复 SHA=e4d00f24，其上 4479ba5 为 docs-only。t62 没有再 push 代码或文档，remote main 全程=4479ba52。
- 提交链（由新到旧）：`4479ba52`（release-ops t59失败证据 docs-only，仅 docs/compat/NATIVE-CI-EVIDENCE.md + CI.md）→ **`e4d00f24`**（t61 tests稳健性修复，父 dc649219；仅 tests/fixtures/wave2_edges.py、tests/web.js、tests/web-extended.js 与 docs/compat/WAVE2-I18N-FRONTEND.md、WAVE2-ICODE.md，+39/-5）→ `dc649219`（t60用户文档 docs-only）→ `9c2d2116`（t58 code/tests修复）→ `06b3b71`（t55 docs）→ `e9febff`（t57 docs）→ `c2da919`（t54）。`git diff --stat e4d00f24..4479ba52` 仅上述两份 docs：**最终 HEAD 与代码 SHA e4d00f24 的 src/backend/tests/package/locale/workflow 内容逐字节相同**，差异仅证据文档。
- REST `POST /repos/ShawnShuoZhang/dsh-icode/actions/workflows/ci.yml/dispatches` body `{"ref":"main","inputs":{"native":true,"native_runner":"hosted"}}`（JSON key 实际compact），HTTP **204**；新 run **`53091293554`**，event `workflow_dispatch`，API `run.head_sha=4479ba52bc32786738806bd77d5170d4c35729c9` 与最终 repo HEAD逐字符相同；created **04:56:20Z**，updated **05:19:13Z**。未复用 t59 `53088447404`/9c2d2116 或旧 run；t53取消run作废。

### 14.2 五 job 全终态 success

| Job ID | 名称 | runner | UTC 起止 | 结论 |
| --- | --- | --- | --- | --- |
| `164403207831` | Native acceptance (manual, hosted windows-latest or trusted self-hosted) | `GitHub Actions 1000001057` | 04:56:23 → 05:19:12Z | completed/**success** |
| `164403208081` | Offline (ubuntu-latest, Node 24.22.3) | `GitHub Actions 1000001058` | 04:56:23 → 04:56:40Z | completed/**success** |
| `164403208199` | Offline (ubuntu-latest, Node 26.13.1) | `GitHub Actions 1000001060` | 04:56:23 → 04:56:42Z | completed/**success** |
| `164403208264` | Offline (windows-latest, Node 24.22.3) | `GitHub Actions 1000001061` | 04:56:23 → 04:57:01Z | completed/**success** |
| `164403208156` | Offline (windows-latest, Node 26.13.1) | `GitHub Actions 1000001059` | 04:56:23 → 04:57:00Z | completed/**success** |

Native job 步骤（Actions API + 日志）：#1 Set up job completed/success 1s；#2 Checkout without persisting credentials success 7s；#3 Use supported Node version success 8s；#4 Use Python 3.14.9 on the GitHub-hosted runner for real iCode 0.43.0 success 40s；#5 Install locked dependencies success 2s；#6 Prepare real native prerequisites **completed/success 137s**；#7 Full verification against real installed iCode, DSH, Desktop and browser **completed/success 1165s**；#12 Post Python success0s；#13 Post Node success0s；#14 Post Checkout success2s；#15 Complete job success1s。Run 结论 `success`。

### 14.3 四份 Offline 日志实测与 hash（全部成功）

日志来源每 job `GET https://api.github.com/repos/ShawnShuoZhang/dsh-icode/actions/jobs/{id}/logs`（系统凭据存储，不打印 token），保存 API 原文到 `C:\Users\Shawn\AppData\Local\Temp\t62-evidence\`，SHA-256 为保存原文 Get-FileHash：

| 组合（日志头实际） | job | 原始字节 | SHA-256 | 摘要 |
| --- | ---: | ---: | --- | --- |
| ubuntu-latest linux x64 **Node v24.22.3** | 164403208081 | 19080 | `60148f51bd2d3f3ef61a12492803086c29fb7cb5e3e3f1ee3a30580bcdf289e3` | passed9 failed0 warnings0 skip0 exit0 |
| ubuntu-latest linux x64 **Node v26.13.1** | 164403208199 | 19321 | `056f1c453c7fec136eec2bc75bbeea2fbc9b4995d67a59c1107dcb236d918eee` | 同上 |
| windows-latest win32 x64 **Node v24.22.3** | 164403208264 | 18734 | `fdb2ae7fdeedd3dd130128cb3a536db1093ca9c63a8d6661f7ce95400c81e59d` | 同上 |
| windows-latest win32 x64 **Node v26.13.1** | 164403208156 | 18973 | `72af41eaf650051557d5f62ca53ca3e6ef62ae9c25d88b51c13d1e05a1c2e422` | 同上 |

四份共同逐项：`[PASS] node-policy`（Node v24.22.3 或 v26.13.1 符合 engines）；`static-manifest`；`static-js` **116 JS**；`static-python` **43 Python**（ubuntu Python3.12.16 / win Python3.12.10 hosted）；`package-build` **340 ZIP entries**；`package-artifacts` **339 tgz members**/2of2 digest；`package-reproducible` 第二次340 ZIP/339 tgz/摘要清单逐字节一致；`tests-core` **17 tests passed**（client/tools/compat/review-fixes exit0）；`tests-ci` **9 tests passed** exit0。每份 Summary `passed 9, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0。与 captain 预期计数一致。

### 14.4 Native 日志 hash、版本与最终逐项

- Native 日志原文保存 `t62-evidence\native-job-164403207831.log`：**100,223 bytes**，SHA-256 **`28687807c3f5bcdbdbdcc449c5dc8bf529f9b638db6d602bfc2d32fcc617372c`**；去时间戳前缀后分析 **1,020 行**。hash 为保存 API 原文 Get-FileHash，GitHub run/job ID 可重下载，日志不入库。
- `[native-hosted]`实测：`runtime: node=v24.22.3 npm=11.19.1`；`base python: C:\hostedtoolcache\windows\Python\3.14.9\x64\python.exe (Python 3.14.9)`；`iCode verified: distribution=iCode-TUI version=0.43.0 python=3.14.9 interpreter=D:\a\_temp\dsh-native-hosted\icode-venv\Scripts\python.exe`；`iCode console entrypoint verified: icode --version => 0.43.0`；`@deepseek-ai/dsh@0.4.0-rc.2` entry runner-temp；`pnpm verified: version=11.28.5`；`node-pty@1.2.0-beta.15`、`@xterm/headless6.0.0`、`@xterm/addon-serialize0.14.0` resolved+loaded object；`playwright-core loaded=function/function`；`browser executable chrome=C:\Program Files\Google\Chrome\Application\chrome.exe fileVersion=159.0.8154.59`；Desktop `download complete bytes=313306880 elapsed=2.2s`；installer SHA-512 hex `52b4da23b4df0077a72bcf1ca2f7f6228c55bc58c59e47db7a84ae1508de1a6fb4103853ef959a96660f68f0e3b7bf1a7cc332106f3ba89fcc64717ee736d154`；Authenticode `Valid`；`installer process exit=0 elapsed=26.5s`；`Desktop verified: exe=C:\Users\runneradmin\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe fileVersion=0.4.0-rc.2 bundledCli=...\resources\runtime\cli\bin\dsh.cmd`。
- NativeEnvironment 实测：`DSH CLI: D:\a\_temp\dsh-native-hosted\dsh-cli\node_modules\@deepseek-ai\dsh\lib\bin.js`；`installed iCode Python: D:\a\_temp\dsh-native-hosted\icode-venv\Scripts\python.exe`；`DSH Desktop: C:\Users\runneradmin\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe (wrapper CLI ...\dsh.cmd)`；`Playwright: Playwright module is installed`；`PLAYWRIGHT_MODULE=...\dsh-native-hosted\playwright\node_modules\playwright-core`。
- `verify --suite full --require-supported-node` 13 项全部 `[PASS]`：`node-policy (1ms)` Node v24.22.3；`static-manifest (1ms)`；`static-js (7027ms)` 116；`static-python (177ms)` 43/Python3.14.9；`package-build (2049ms)` 340 ZIP；`package-artifacts (76ms)` 339 tgz/2of2；`package-reproducible (2421ms)` 340/339一致；`tests-core (312ms)` 17 tests exit0；`tests-ci (867ms)` 9 tests exit0；**`npm-test (286288ms): npm test exit 0: tests 114, pass 114, fail 0, skipped 0`**；`entry-tui (12316ms): ... TUI reference complete`；`entry-browser (762831ms): all existing browser acceptance suites exited 0`；`entry-desktop (90128ms): real Windows Desktop acceptance exited 0`。Summary **`passed 13, failed 0, warnings 0, skipped/blocked 0`、`Result: PASS`、exit0**，无 `[FAIL]`/`[SKIP]`/`[WARN]` check、无 `##[error]`、native job success。

### 14.5 npm 114/114、浏览器 23/23、TUI/Desktop 与原残余关闭

- npm Node 汇总：`tests114 / suites0 / pass114 / fail0 / cancelled0 / skipped0 / todo0 / duration_ms285924.8888`；日志中 `✔` **114**、`✖` **0**、无 `failing tests:`。t61 修复点直接通过：`✔ W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata (5407.4289ms)`；t55/t58 i18n回归继续通过 `✔ RM-F04-I18N-01 M3/M4: real Localizer en/zh, request locale, persisted ui.locale, settings/manuals/guides/drafts (8995.885ms)`、`✔ RM-F04-I18N-01 M3/M5: approvals, question validation, buddy, export and native reply localized en vs zh (8589.7208ms)`；t52/t54回归、owner2项、原workflow均通过。t59 的 retry_calls mock 计数失败已消失。
- 真实浏览器 23/23 全 PASS（总 `entry-browser` 762831ms；日志逐组）：`standard PASS45s`、`installed PASS53s`、**`missing-icode PASS11s`**、**`extended PASS36s`**、`admin PASS53s`、`blank PASS22s`、`media PASS22s`、`activity PASS30s`、`surfaces PASS37s`、`navigation PASS36s`、`reports PASS49s`、`tools PASS22s`、`support PASS33s`、`editor PASS31s`、`review PASS27s`、`queue PASS32s`、`commands PASS39s`、`handoff PASS31s`、`layout PASS37s`、`entries PASS26s`、`side PASS29s`、`icons PASS26s`、`tabs PASS37s`。`Browser suites passed 23/23`、无 `Failed:`。t61 给两处 waiting/goto 60s 后 hosted实际 missing-icode11s、extended36s完成；t59的21/23两失败在最终run验证关闭；旧t45 standard/blank/layout与t29 timing亦均PASS。
- `entry-tui`：真实iCode Textual TUI PASS12316ms，verify输出 `TUI reference complete`。
- `entry-desktop`：真实Windows Desktop PASS90128ms，日志多次 `DSH Desktop 0.4.0-rc.2`，实际PASS场景：`first-run profile and repeatable installation`、`native buddy animation, XP, response and fixed composer`、`fullscreen and native Ctrl+O draft editor`、`separate DSH / native iCode models, tools, streams and workspace`、`Desktop native caption, concurrent chat and approved plugin tool`、`reload while pending, rejection and native chat continuation`、`iCode-only Start tools, side tabs and drafts`、`Desktop workspace file preview`、`sidebar browser on a loopback page`、`Desktop-bundled PTY`、`native local file selection and iCode ZIP export`、`restart, history, Ctrl+N isolation, native picker and DSH Ctrl+O`、`unavailable Python fallback, removal, original Desktop restart and untouched Web profile`。verify记录 `real Windows Desktop acceptance exited 0`。

### 14.6 披露、关闭范围与残余边界

- verify warnings= **0**、skipped= **0**、failed= **0**、13/13 PASS；GitHub 平台另打印 `##[warning] Node.js 20 is deprecated... actions/checkout@v4/setup-node@v4/setup-python@v5` 与 Node punycode DeprecationWarning，非 verify 警告/失败，job conclusion success。完整披露同 §10.6。
- **关闭范围**：t62最终HEAD `4479ba52`（代码内容 `e4d00f24`）的真实 hosted native 五job全success，满足最终 full exit0、failed0、verify warnings0、skips0、npm全过114/114、browser23/23、TUI/Desktop PASS、offline4/4各9/9、run.head_sha=最终HEAD；以该 run 关闭 BASE-03/BASE-04 的最终 hosted native 证据缺口。t59失败（113/114、21/23）与 t61 修复为真实历史，保留于§0E/§13；t55/t45/t37/t29/t26原记录不删改。
- **未终态/不声称**：本证据只说明最终代码的 hosted native gate 全绿；t43独立复验、t51最终用户文档仍由captain/QA推进，尚未终态；不称全矩阵 all verified、不称已发布；未创建 tag/Release/自托管 runner；未改src/backend/tests/断言/门禁/.github/README/合同矩阵路线；无泄密。t62只改两 in-scope docs并本地commit不push（captain统一推文档链）。
- 产品/透明残余仍按各owner报告保留（如i18n显式热切换1600ms去抖重建隔离iframe界限、Desktop outer/inner启动瞬时不同、旧文档诊断不重翻等），不属于本CI任务修改范围；本run无verify残余。
