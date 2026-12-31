# t36 托管 Web navigation 波动定位与修复

日期：2027-01-01（Asia/Shanghai）。基线：受支持 Node 24.22.3 + 真实 DSH Web 0.4.0-rc.2 + 真实 iCode 0.43.0 + Chrome + Playwright-core 1.66 系列；当前工作从 `c6b5fdc`（含 t31/t28）开始，只改测试等待与本文，未改产品 `src/`、`backend/`、`.github/`、`scripts/ci/`、contract/matrix/roadmap/README/CHANGELOG/其他 owner 报告。托管最终验证留给 t37 在新 HEAD 重派 hosted native。

## 1. t29 托管失败事实对照

读取 `docs/compat/NATIVE-CI-EVIDENCE.md` §0/§9（t29 在 `904ae3e2` 的两次独立 hosted run；与任务所述 run3/run4 数字一致）：

| 观测 | 托管 R1（run `53015925353` / native job `164156982460`） | 托管 R2（run `53019108684` / native job `164167609079`） |
| --- | --- | --- |
| 浏览器总计 | **20/23**；FAIL `installed, navigation, support` | **22/23**；仅 FAIL `navigation` |
| `navigation` 失败位置 | `tests/web-navigation.js:144` `await switched(fresh)`：`Timed out waiting for change selection`（`until` 超时 5s）。失败页面仍显示“请等待当前任务完成或停止任务后再操作。”及“清除会话 / 清除并新建 / 取消”弹窗。 | `tests/web-navigation.js:58` `await button('切换到分支').click()`：`locator.click: Timeout 6300ms ... waiting for ... '切换到分支'`。页面已显示真实 iCode 对话内容（`RECALLED-917`、`iCode 手动审批`、`Code Agent/ic-test`、2 轮 2 步），但没有分支切换按钮。 |
| 其它波动 | `installed` 18s 等 `DSH test` 出现欢迎页；`support` `glyph download-outline-regular` 判空/未解析（`web-icons.js:10` ← `web-support.js:75`） | `installed`、`support` 均 PASS |
| 历史对照 | 旧 `76d78ea` run2 navigation PASS；`904ae3e2` 相对 `76d78ea` 的 t28 是 owner-correct workflow 夹具，不涉及 iCode 前端 navigation 动作；t30/t31 的 stub/slot/输出桥改动在当时尚未包含在此托管 SHA | 同 SHA 独立重跑在另一等待点失败，说明不是单一断言固定失败 |

## 2. 根因：测试只等“文字可见”，未等 native turn idle；产品 idle guard 正常工作

- **真实状态顺序**：`backend/engine.py` 的 turn 在流式输出时先发出 assistant/tool 事件，UI 随后渲染最终文字；`self.running = False` 在该 turn 的 `finally`（约 `engine.py:337-342`）才清。两者之间在开发机很快，但在托管较慢负载/IPC 调度下会产生可观察窗口。
- **backend 的合理串行门**：`backend/sessions.py:51-55` `require_idle` 在 `chat.running` 时拒绝并给出“请等待当前任务完成或停止任务后再操作。”。`fork()`（`sessions.py:380-387`）先取 chat.lock 再 `require_idle`；`remove/clear` 经 `require_releasable()`（`:526-553`）调用 `require_idle`；`rollbackPlan` 也经 `require_idle` 保护。旧导航无权趁 turn 未结束时 clear/fork；提示是正确安全语义，不是 UI 白屏/按钮缺失回归。
- **R1 clear/modal 定位**：旧 `tests/web-navigation.js` 在 `/chdir` 后只 `await visible(ic,'iCode OK')`，随后立刻 `/clear` + 点“清除并新建”。页面 busy 提示精确来自 `require_idle`；clear RPC 被拒，modal 保留，`switched(fresh)` 只观察 `panel.current()` 是否换 id 且上限 5s，自然超时。`switched()` 的条件本身没错，错的是前置状态未 idle，且 5s 观察口径过窄、失败时没有页面/弹窗诊断。
- **R2 fork/按钮定位**：真实浏览器请求跟踪确认点击“在新对话中分支”会发 `session/fork {sessionId:<current>, atSeq:9}`，返回成功后 `panel` 才打开 `forked` 视图并出现“切换到分支”。旧测试在 `RECALLED-917` 文字可见后立刻 `/rename` 再点 fork，没有等待 `running=false`；托管 R2 在 fork 时被 `require_idle` 拒绝（或服务端尚未完成），`forked` 视图未渲染，于是 `button('切换到分支').click()` 在 `page.setDefaultTimeout(6300)` 下超时。开发机快速运行时该窗口通常已关闭，所以单次本地 pass 不能否定托管日志。
- **固定/过窄等待审计**：旧 navigation 把整页默认超时压到 6.3s，并有 2.5/2.6/3/3.5/4/5s 的 `until` 或 click 等待；这些数值不是业务断言，只是观察上限。`switched` 只看 id、按钮 wait 只看“出现即点”；在托管较慢时文字先到但状态未到就误判失败。
- **并发 console/log 检查**：navigation 的辅助函数只在 `DSH_ICODE_DEBUG` 下挂请求日志，不改变控制流；`web.js` 的 RPC error/console listener 持续收集到 `errors`，但旧 navigation 分支未等待这些异步 response 写回的短暂 busy 错误。实际失败由后续等待超时暴露；本轮用后端 monitor 条件从根上避免 busy 拒绝，未通过吞错转绿。

### 2.1 新发现：support 的 rollback 等待是同源时序（开发机可复现）

在当前开发镜像上对未修改 support 连续跑 3 次（见 §4）：run1/run2 均 FAIL，位置与托管 R1 的 icon 失败不同，停在 `tests/web-support.js:102` `undo.getByLabel('文件处理').inputValue()`（7s timeout）。`web.js` 失败页面尾部实际显示：

```
回滚
请等待当前任务完成或停止任务后再操作。
```

support 在 `web-support.js:69` 只等 `visible(ic,'TOOL-FINISHED')`，随即 `/diff`、行评论与 dock 操作，再 `window.dshIcode.panel.open('rollback')`；rollback 页面异步请求 `session/rollbackPlan`，backend `require_idle` 发现 turn 尚未清 running 就返回同一 busy 错误，所以“文件处理”控件不会渲染。run3 在该窗口关闭时通过。这与 R1/R2 是同一类测试状态等待缺陷，不是 icon/rollback 页面确定性坏掉；托管 R1 的 icon glyph 失败只出现一次且开发机未复现，另列残余。

### 2.2 完整 23 组顺带暴露并修复了 t31 `fixture-model` 的回归

在导航修复后的第一次本地完整 23 组回归中，`navigation` 已 PASS、`support` 在新 idle 等待下 PASS，但 `tools` / `media` / `activity` 分别 FAIL：`tools` 日志反复出现 iCode 原生 `Error: Concurrency limit reached. Wait for a report.` 7 次并超时等 nested DSH tool result；`media` 第二次 `ALT OK` 8s 未出现；`activity` `iCode OK` 18s 未出现。根因是 t31 为让 DSH 外层 Agent 的 action fixture 能在环境 reminder 后匹配，把 `tests/fixture-model.js` 的条件放宽为“最新消息 role=user 时，任意历史 user 消息含 trigger 就重发 action”。在已有 assistant/tool 历史的会话里，iCode 子 Agent/tool 的 user-role reminder 会再次命中旧 prompt trigger，形成重复 sub_agent/tool 调用；tools 的并发上限错误直接证实了重触发，media/activity 也因同类重发未得到期望的下一条回复。这不是导航修复导致，但与完整 Web 套件交付直接冲突，必须修正。

修复（`tests/fixture-model.js`）：保留原始 `input.role==='user' && last.includes(trigger)` 规则，并只把“外层 DSH 环境 reminder 后可匹配”的扩展限制为**当前 turn**——即只扫描最后一个 `assistant` 消息之后的 user 消息；历史 user prompt/tool reminders 不再触发旧 action。修复后立即重跑 `tools media activity`：**3/3 PASS**（tools 16s、media17s、activity24s，`run-web.js` exit0），随后重跑最终完整 23 组。

## 3. 修复（只针对测试 harness；保留全部原功能断言）

### 3.1 `tests/web-navigation.js`

- 页面默认超时恢复为通用套件值 **18s**；不再依赖 2.5–6.3s 的短固定上限。
- 新增 `idle(label, timeout=25s)`：轮询真实 `session/monitor`，直到 `monitor.running === false`；超时错误附加 `current()` 与页面尾部 560 字（可看到 busy/弹窗）。
- 在每次真实模型回复可见后、以及 fork/rename/workspace/clear 等可能调用 `require_idle` 的动作前，等待真实 idle：初始 `TEST-917`、`RECALLED-917`、fork 前、fork child、fork `remember-me`、cross-chat reference、native CLI refresh、change-directory 后、restore original、reopen original，共 10 个条件等待。没有删除任何功能断言或跳过任何步骤。
- `switched(last,label,timeout=25s)` 仍以“当前会话 id 改变”为必要业务事实，保留原条件，但给托管慢路径合理上限并附加 current/page 诊断。
- fork 操作改为：等 idle → 点击“在新对话中分支” → `waitButton('切换到分支',18s)` 明确等真实 forked 视图按钮并附页面诊断 → 点击 → 等新 session id → 等 forked panel 关闭。clear 操作：等 idle → `/clear` → “清除并新建” → 等新 session id（25s）→ 等 panel 关闭。仍严格断言 `fork` 新 id 与原 id 不同、`fresh` 分支/新会话、clear 后旧 `fresh` 不在 `icode/chats`、会话内容/引用/草稿/工作区/cwd 等全部原断言。
- 保留的条件等待如 approval mode、agent 切换、cross-chat reference、handoff、draft refresh、remove root 等从 2.5–5s 调到 10–20s，只针对真实后端/UI 条件，不把失败断言改成 warnings。
- 新增仅 `DSH_ICODE_NAV_TIMING=1` 时输出的 `NAV_STEP`、`NAV_IDLE`、`NAV_SWITCH`、`NAV_TIMINGS_OK`（每步耗时与 idle 等待），默认运行不增加日志，不影响断言/流程；用于稳定性证据。

### 3.2 `tests/web.js`

- 新增 `waitTurnIdle(ic,label,timeout=25s)`，同样轮询真实 `session/monitor.running===false`。
- 仅在 `--extended --support` 分组，将传给 extended 的 `visible` 包装为：在 iCode 中看到 `TOOL-FINISHED` 或 `iCode OK` 后继续等真实 turn idle，再让 support 后续 `/diff`/rollback 继续；其它 22 个分组等待语义不变。未改 `web-support.js`、`web-icons.js`（不在本任务允许文件列表）、未放宽其任何断言。
- `tests/run-web.js`、`src/`、`backend/` 无需修改；未观察到需要改产品代码的真实 UI 回归。

### 3.3 `tests/fixture-model.js`（修复 t31 遗留回归，完整 Web 必需）

- action 匹配只考虑当前 turn（最后 assistant 之后的 user 消息）；外层 DSH 的 reminder 场景仍可命中当前 prompt，但历史 prompt 不再因 user-role reminder 重触发。`tests/fixture-model.js` 位于任务 In scope `tests/`；未改弱 t31 任何证据断言。t31 真实探针 outer-DSH action 场景回跑结果见 §4.3。

## 4. 开发机实测（全部受支持 Node 24.22.3 + 真实 DSH 0.4.0-rc.2 + iCode 0.43.0 + Chrome/Playwright，隔离 fixture）

统一环境：`$nodeDir="$env:TEMP\t4\node2422\node-v24.22.3-win-x64"; $env:PATH="$nodeDir;$env:PATH"`；`PLAYWRIGHT_MODULE=%APPDATA%\npm\node_modules\@playwright\cli\node_modules\playwright-core`；`CHROME_PATH=%ProgramFiles%\Google\Chrome\Application\chrome.exe`；每个 suite 独立真实 `scripts/start.js` Web 服务 + 临时 DSH profile/iCode 数据/回环模型。

### 4.1 修复前开发机基线

| 命令 | 退出码/耗时 | 结果 |
| --- | --- | --- |
| `node tests/run-web.js navigation`（旧代码一次） | **0 / 30.7s** | 开发机快，单次 PASS 31s；不能据此否定托管两次失败 |
| `node tests/run-web.js installed` ×3 | 3/3 **0** / 30.5–31.4s | 开发机暂未复现托管 R1 欢迎页启动超时；未修改该组 |
| `node tests/run-web.js support` ×3（未改 support 等待策略前） | **FAIL,FAIL,PASS** / 28.6–30.9s | 两次均 `web-support.js:102` 超时，页面尾部“回滚 请等待当前任务完成或停止任务后再操作。” → 确认同源 idle 竞态；第三次通过 |

### 4.2 修复后 navigation 连续重复 6 次（`DSH_ICODE_NAV_TIMING=1`）

| 运行 | suite 退出码 | run-web 墙钟 | navigation 内部总耗时 | idle 次数 / 最长等待 | fork-selected 步耗时 | clear-new-session 步耗时 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0 | 28.9s | 16821ms | 10 / 95ms | 1429ms | 319ms |
| 2 | 0 | 27.8s | 16209ms | 10 / 62ms | 1476ms | 255ms |
| 3 | 0 | 30.5s | 18857ms | 10 / 89ms | 2100ms | 272ms |
| 4 | 0 | 29.8s | 16964ms | 10 / 51ms | 1493ms | 252ms |
| 5 | 0 | 28.3s | 16549ms | 10 / 63ms | 1440ms | 255ms |
| 6 | 0 | 29.6s | 16678ms | 10 / 97ms | 1433ms | 260ms |

6/6 PASS，每次真实出口均有 `<<< navigation PASS`、`Browser suites passed 1/1`；navigation 自身总步耗时 16.2–18.9s，开发机 idle 窗口通常仅 9–97ms，说明为什么快机旧代码往往不触发竞态。每轮完整步骤日志保存在开发临时目录（未提交）。

### 4.3 修复后 support / installed 重复与完整 23 组

- **support 修复后重复 4 次**（真实 Node24.22.3/DSH Web/iCode，`node tests/run-web.js support`）：**4/4 PASS exit0**，墙钟 33.3s、32.9s、32.5s、33.1s；每次完成 guide/localization、diff/rollback、function keys/approval/notifications、release/preview/Unicode reopen 全流程并 `<<< support PASS`。对照修复前同机 2/3 FAIL 在 rollback busy，条件等待关闭该同源竞态。未改 web-support/图标断言。
- **installed**：修复前/后逻辑未改，开发机 3/3 PASS（30.5–31.4s），最终完整 23 组中 installed 再次 PASS33s。
- **fixture-model 回归修正验证**：单独 `node tests/run-web.js tools media activity` 从旧中间 run 的 0/3 变为 **3/3 PASS exit0**（tools16s、media17s、activity24s）。t31 真实探针回归：`probe-real-host-eachask.mjs` exit0（outer DSH Agent allowed-once/reject 等 6 场景仍过；`REAL_HOST_EACHASK_OK`）；`probe-real-host-approval-timeout.mjs` exit0（Host controlled timeout 263ms APPROVAL_CANCELLED、iCode timeout2181ms，`REAL_HOST_TIMEOUT_OK`）。
- **最终完整 23 组**（`node tests/run-web.js`，全部顺序独立真实 Web 服务，修正后工作树在提交前）**23/23 PASS，退出码 0，总墙钟 567.2s**。逐组：standard30s、installed33s、missing-icode9s、extended30s、admin47s、blank17s、media18s、activity24s、surfaces24s、**navigation30s**、reports40s、tools16s、**support30s**、editor22s、review20s、queue23s、commands28s、handoff25s、layout18s、entries18s、side21s、icons20s、tabs24s。输出 `Browser suites passed 23/23`、`T36_FULL23_FINAL_EXIT=0 ELAPSED=567.2s`。

### 4.4 提交快照静态/离线复核（不替代托管 run）

最终提交在临时 detached clean worktree（含所有已提交父提交、不含并发未提交目录，随后已删除）中实跑：`npm ci --ignore-scripts --no-audit --no-fund && node scripts/ci/verify.mjs --suite offline` 退出 **0**：`passed 8, failed 0, warnings 1 (node-policy Node24.12 显式 WARN), skipped/blocked 0`；static-js **88**、static-python35、package-build **244 ZIP / 243 tgz**、package-reproducible 两次 SHA-256 一致、tests-core13/13、tests-ci9/9。`node scripts/ci/verify.mjs --suite wave1` 退出 **0**：`passed 13, failed 0, warnings 1, skipped/blocked 0`；client-guards13、platform8、icode-native5、evidence10、transport-faults11、离线9项 PASS。仅静态/单元与打包复核；真实浏览器证据为 §4.2/§4.3 开发机完整23组，托管仍需 t37。

## 5. 残余与未验证边界

- **仍未验证托管 run**：上述只是开发机证据；GitHub hosted 新 HEAD 的真实 run 由 t37 重新派发，必须以该精确 SHA 的日志确认 23/23、installed/support 稳定、navigation 通过；不能把开发机 6/6 当托管结果。
- **installed 托管偶发启动超时**：开发机 3/3 PASS，托管 R1 欢迎页等待 18s 失败而 R2 PASS；未在本地复现、未改该组或盲目延长以掩盖；保留为托管环境观察项。
- **support 托管 R1 icon glyph**：R1 `dsh-icon download-outline-regular` 空/未解析只出现一次且同轮后续 unknown；开发机未复现。开发机复现的是 rollback idle busy（已通过 allowed `web.js` 条件等待修复）；`web-support.js/web-icons.js` 不在允许改动范围。需 t37 托管日志确认 icon 是否再现。
- 未对 navigation 做“删除/跳过断言/吞错重试”；所有新超时均为条件等待，失败仍抛出并使 suite exit1。测试中的固定 `delay(500)` 仅用于 mention 快照采样，实际点击引用由 Playwright 条件 auto-wait 与后续真实发送断言保障。

## 6. 本轮变更文件（提交后更新最终 SHA/验证）

- `tests/web-navigation.js`（idle/switched/waitButton/条件等待/可选耗时证据，全部原断言保留）
- `tests/web.js`（support 分组的真实 turn idle 条件等待）
- `tests/fixture-model.js`（仅修正 t31 fixture action 当前 turn 匹配，消除完整套件重触发）
- `docs/compat/HOSTED-WEB-NAVIGATION-FIX.md`（本文）

`tests/run-web.js`、`src/`、`backend/`、`.github/`、`scripts/ci/` 与其它文档未改；本轮为本地 commit，不推送。最终 SHA、完整 23 组结果和 clean offline/wave1 复核见完成报告/下文更新。
