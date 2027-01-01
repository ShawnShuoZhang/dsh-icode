# DSH / iCode 双后端 · 0.3.0

在 **DeepSeek Harness Desktop** 或 **DSH Web** 里，点左上角的 **DSH** 或 **iCode** 切换后端。两边分别保留工作区、会话、草稿、模型和运行状态。切走时任务继续运行，蓝点表示另一边有任务正在运行或等待处理。

iCode 标签直接使用本机 iCode 的 `ChrysSessionHost`，包括工具选择、上下文、审批、持久化和工作流。原有 DSH Agent 只处理 DSH 标签的对话。插件不使用 iCode ACP。

![Windows Desktop 中的双后端、伙伴和右侧「开始」页](docs/desktop.png)

## 启动

### Windows Desktop

1. 安装 [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md) 和本机 iCode。保留原有安装目录，将插件 ZIP 解压到另一个固定目录。
2. 如果 Desktop 正在运行，从「应用」菜单或托盘完全退出。双击 [start-desktop.cmd](start-desktop.cmd)。首次使用 Desktop 时，先在自动打开的窗口里完成初始化并完全退出一次，启动器会继续安装并重新打开应用。
3. 以后直接打开 Desktop 即可。应用会记住上次选中的后端。切到 iCode 后，在左侧添加项目目录。空白配置的默认目录是 `%USERPROFILE%\Documents\iCode`。

Desktop 和 Web 分别管理插件。Desktop 使用[官方内置命令](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md#bundled-command-runtime)维护 `profiles/desktop`，无需额外启动 Web 服务或安装 npm 版 DSH。两个入口使用同一套本机 iCode 历史。两端同时打开时，请先交还会话再到另一端续写。

如果安装在自定义目录，或想手动操作，可在插件目录运行以下命令。源码检出需要先执行 `npm ci`，ZIP 已包含依赖。

```powershell
$env:DSH_DESKTOP_EXE = 'D:\Apps\DeepSeek Harness\DeepSeek Harness.exe'
.\start-desktop.cmd
```

| 操作 | ZIP 启动器 | 源码命令 |
| --- | --- | --- |
| 安装或升级并打开应用 | `.\start-desktop.cmd` | `npm run start:desktop` |
| 仅安装或更新插件目录 | `.\start-desktop.cmd install` | `npm run install:desktop` |
| 仅移除 Desktop 中的插件 | `.\start-desktop.cmd remove` | `npm run remove:desktop` |

安装采用本地目录链接。升级时先完全退出 Desktop，从新目录运行启动器，确认生效后再清理旧目录。卸载时也请先完全退出，Web 配置和 iCode 历史都会保留。

### Web

![Web 中的会话顶部标签与输入框](docs/session-tabs.png)

Windows 用户解压 ZIP 后，双击 [start.cmd](start.cmd)。随包附带 `ws`。启动器复用现有 DSH Web 配置并在本次启动加载插件。请打开**这次启动输出的地址**。从旧版升级时重新启动服务，再刷新浏览器。若默认端口被占用，在插件目录运行 `.\start.cmd --port 0`。

从源码启动可用以下命令。

```powershell
npm ci
npm start -- --port 0
```

### 环境与模型

当前合同基线为 Windows x64、DSH Desktop/Web **0.4.0-rc.2**、iCode（iCode-TUI）**0.43.0**，Node 需满足 `^24.22.3 || >=26.13.1`。当前产品/测试代码为 **Wave 2A + Wave 2B + t42 修复 `632da51`**（其后 `1df096b` 仅 t46 合同裁决文档；用户文档由本次 t44 刷新）。**t12 在 Wave 2 最终提交 `b196abc` 上的独立最终验证结论为 FAIL**：本地官方 Node 24.22.3 与 26.13.1 的 `full --require-supported-node` 均 13/13 PASS（`npm test` 实测 **104/104**、真实 TUI、真实 Chrome + bundled DSH Web **23/23**、真实 Windows Desktop 全场景与 PTY 通过），但真实 `/man workflow`、`/man help` 正文为空（F-01，P1 假绿）、安全模式诊断清空（F-05，P2）、最终 `b196` 托管 native job skipped（F-02，P0 证据缺口）等成立（F-01..F-07 详见下方 t12 报告），全矩阵逐项判定 **135 pass / 7 fail / 12 blocked（154 项）**，`BASE-09` 未到；**不得称全部已验证/完美兼容/已发布/所有 P0 pass**。**t42 已修复 F-01/F-05，并补 F-03/F-06 实现与真实探针，仍待 t43 独立复验**：t42 clean 快照 offline **8/8 passed**（static-js **98**、static-python **40**、**265 ZIP / 264 tgz**、tests-core **17/17**、tests-ci **9/9**），官方 Node24.22.3 `wave1 --require-supported-node` **passed15/15**（QA `wave2-final-regression` 10/10、真实 safe-mode 探针 exit0），但 t42 **未重跑完整 full、完整 23 组浏览器、Desktop E2E、Node26 full 或托管 CI**。当前 `npm test` 静态测试定义为 **106 项**（19 个 `tests/*.test.js`：t12 于 `b196` 实测 104/104；t42 增 `tests/tools.test.js` +1、`tests/wave2-dsh.test.js` +1；activity 仅强化断言仍 10 项；完整 106 项实跑待 t43）。**最终托管 native 成功结果只有历史 Round 5 `0c3c8cc` 的 run `53028922738`**；`a5506a4`/`b196abc`/t42 `632da51` 的 push run 只有离线四 job success、native job skipped，尚无 hosted native 最终成功（t45 待跑），`BASE-03/04/09` 未闭合。**英文 UI 仍开放**：当前仅 `locale/en.json` 元数据（标题/描述）英文，`meta.detail=docs/DETAIL.md` 与插件自有面板/错误/帮助/原生后端消息仍为中文（显式 `zh-Hans` 回退）；t42 未实现英文全 UI。t46 已裁决真实 iCode 0.43 具完整 en+zh-Hans 资源、DSH 0.4.0-rc.2 Locale 可注册插件 zh/en 字典，**完整英文 UI 可达且必须实现**，回退只是未实现前的临时受控残余、不是已验收边界、不得称英文 UI 已完成；后续 `RM-F04-I18N-01`（t49 前端/DSH locale、t50 后端，队列中待完成）实施并经独立复验前 `DSH-OPS-11`/`IC-CMD-10` 保持未 pass。详见下文「自测」当前验证状态与 [t12 最终验证](docs/compat/VERIFICATION-FINAL.md)、[t42 修复记录](docs/compat/WAVE2-DSH.md)、[t46 F-04 裁决](docs/compat/ROUND5-DECISIONS.md)；[Round 5 报告](docs/compat/VERIFICATION-WAVE1-ROUND5.md) 属历史。旧版 iCode 0.42.0、DSH 0.3.0-rc.1/0.4.0-rc.1 属历史或未来前向兼容边界，不是当前支持范围。桌面版内置 Node 24.22.3。iCode 没有可用模型时，点左下角「更多」→「iCode 设置」→「新建模型」。两边各自读取原有模型配置。未找到 iCode 时 DSH 仍可使用。

Web 启动器会查找本地依赖、全局安装目录及匹配版本的 npx 缓存。两种客户端都会查找 uv 的 `icode-tui` 环境。可用 `DSH_ICODE_PYTHON` 指定 iCode 的 Python，或用 `DSH_ICODE_WORKDIR` 指定已有的默认工作目录。桌面版需在启动应用前设置。Web 示例见下。

```powershell
$env:DSH_CLI = 'D:\Tools\node_modules\@deepseek-ai\dsh\lib\bin.js'
$env:DSH_ICODE_PYTHON = Join-Path $env:APPDATA 'uv\tools\icode-tui\Scripts\python.exe'
npm start
```

## 在 iCode 标签中操作

**工作区、会话列表、搜索、新会话、Agent、模型、审批、附件、用量、轨迹和终端都在 DSH 原来的位置。** 切回 DSH 后，下面的 iCode 操作和快捷键随之停用。

| 位置 | 在 iCode 里能做什么 |
| --- | --- |
| 左上角 | 点「工作流」查看流程图、预览和执行，点「iCode 插件」管理原生扩展。 |
| 会话面板 | 有待办时自动显示「待办」，点击内容打开「运行状态」。后台命令在 DSH 原有的「后台任务」里查看和停止。输入 `/tasks` 可查看子任务、消息队列和完整记录。 |
| 输入框旁的浮动伙伴 | 首次点猫形图标孵化。伙伴会动、会眨眼，拖动后记住位置。点头像查看等级和属性、摸摸、改名、静音或恢复默认位置。抚摸会将当前会话的近期片段发给伙伴模型。静音后仍能摸摸、计数和获得经验，不请求模型。 |
| 输入框 | 输入 `/` 查找命令，`@` 引用文件、会话或插件。空输入框中键入 `#` 选 Agent，`$` 选模型，`!` 打开终端。`Ctrl+O` 编辑草稿、导入任务文件，`F3` 切换标准、Emacs 和 Vim 键位，`Ctrl+J` 换行，`Ctrl+R` 查提示历史。 |
| 模型菜单 | 点「管理模型」或「编辑 Agent 预设」修改配置，也可按 `F4` 或 `F2`。 |
| 会话标题和消息 | 点工具数打开「运行环境」弹窗，点进度查看运行状态，点盾牌检查文件沙箱。钩子运行时显示数量。消息旁的撤回按钮可预览反向差异、恢复或另存文件。 |
| 会话顶部标签 | 「对话」看消息，「执行轨迹」查哪一步耗时、出了什么问题，「运行状态」跟进任务和消息队列。 |
| 输入框下方 | 点 Token 数或上下文百分比查看 DSH 摘要。浮层底部的「用量统计」和「上下文与压缩历史」打开详情弹窗。 |
| 右栏[「开始」](docs/side-start.png) | 在「新建终端」下方点「顺便问」或「文件变更」。右栏已有标签时点「＋」回到「开始」。同一栏里再次选择会回到原标签，保留草稿。也可用 `/btw` 和 `/diff`。 |
| 会话右上角 | 「更多操作」里有「iCode 会话记录」。点最右侧的侧栏图标展开工具区。 |
| 左侧会话菜单 | 点「会话信息」修改或恢复标题、复制原生 ID、打开存档目录。点「终端交接」释放或接回空闲会话。`F1` 或 `/sessions` 打开原生会话管理，支持搜索正文和恢复会话，`/migrate` 可迁移会话。 |
| 左下角「更多」 | 打开 iCode 设置、DSH 工具、钩子记录、调试事件、日志和指南。钩子记录和调试事件在弹窗里查看。`Ctrl+Alt+,` 打开设置。 |

打开已有会话或发送第一条消息后就能看到[顶部标签](docs/session-tabs.png)。切换标签时底部仍能输入，草稿会保留。每条会话会记住自己的视图。窄屏点标签栏的「…」打开[更多会话视图](docs/tabs-mobile.png)。

[执行轨迹](docs/analysis.png)的[明细](docs/trace-details.png)提供会话日志、存档和 [DSH 轨迹](docs/requests-detail.png)。在 DSH「设置 → 通用设置」中开启「显示代码工作视图」后，也可以从[标签栏的「…」](docs/dsh-trajectory-entry.png)进入 DSH 轨迹。点[导出](docs/trace-export.png)选择文件格式。[运行状态](docs/run-status.png)默认只看关键事件。

[上下文入口](docs/context-pill.png) · [压缩历史](docs/context.png) · [用量入口](docs/usage-pill.png) · [用量统计](docs/usage.png) · [运行环境](docs/runtime.png)

[轨迹和侧栏并排](docs/tabs-side.png) · [顺便问](docs/btw.png) · [文件变更](docs/diff.png) · [会话记录](docs/session-history.png) · [回滚预览](docs/rollback.png)

在「顺便问」里，回答下方的三个图标依次是**复制、引用、追问**。先选中一段回答再点引用，就能带着这段话继续问。点蓝色上箭头发送，点正在生成的回答旁的方块停止。主聊天的草稿会保留。

[更多菜单](docs/more.png) · [会话待办](docs/todos.png) · [新会话](docs/home.png) · [孵化后](docs/buddy-start.png) · [桌面伙伴](docs/buddy-composer.png) · [手机伙伴](docs/buddy-mobile.png) · [伙伴详情](docs/buddy.png)

[28 种伙伴](docs/buddy-species.gif)在三个会话标签里都按 iCode 的原版节奏活动，开启「减少动态效果」也会播放。点[摸摸](docs/buddy-pat.gif)立即播放约两秒的动作。经验条下方显示还可计入或待计入的次数。直接输入 `/buddy pet` 可以留在会话里看回复。

![输入框旁的螃蟹动画实录](docs/buddy-animation.gif)

「iCode 设置」→「模型与智能体」显示模型名称。实际模型 ID 与名称不同时，两者都会显示。未指定的角色模型会标出跟随的会话模型。保存时仍使用原来的 iCode 配置 ID。

[查看模型配置示例](docs/model-preferences.png)

回复中断且可恢复时，清空输入框，原发送按钮会变成「继续生成」。队列中有待发消息时，按钮会先显示「继续发送队列」。可以用 `/retry` 为重试补充说明。

检查和预览第三方 Python 工作流定义会执行其代码，请先核对源码和环境。工具审批、工作流提问和回滚确认需要你处理。切换标签不会替你决定。

![iCode 设置](docs/settings.png)

[功能核对表](docs/COVERAGE.md) 列出 28 条原生主命令、5 个别名、22 条扩展命令及验收范围。`/settings` 按本机安装生成设置表单，当前基线 iCode 0.43.0 实测 **85 个**可持久化字段（测试精确锁定 85 键集合；旧 0.42.0 的 83 项为历史口径）。[接入说明](docs/DETAIL.md) 介绍任务文件导入、数据归属和工具共享。[验收记录](docs/ACCEPTANCE.md) 给出测试结果和适用范围。

[入口核对与新增操作](docs/ENTRY-AUDIT.md) 说明各项功能放在哪里、怎样验证，以及与终端的交互差异。`F12` 的「查看 session.json」会在确认后加载完整原始存档，可能包含对话和工具输出。

## 让 iCode 使用 DSH 插件工具

在 iCode 标签点左下角「更多」→「DSH 工具」，查看工具桥状态与当前会话的共享范围。**当前默认策略为 `default-closed`：未在 DSH 配置中显式 `allow` 时，不暴露任何 DSH 工具，面板为空并明确提示不能在面板内自助开启；需管理员按下方在 `tools.yml`/DSH 配置补丁中显式列出 `tools.allow` 后刷新或重启。** 显式 `allow` 后，清单取决于 DSH 启用的插件与允许列表，模型看到的工具名带 `dsh_` 前缀。截图中的 `test_echo` 只用于测试。

![iCode 会话的 DSH 工具初始范围](docs/tools.png)

- 显式 `allow` 后，`/tools` 可按会话控制主会话和子 Agent 的工具共享范围。主会话范围保存在本机，子 Agent 默认关闭，释放会话或重启后需重新选择。工作流的 Agent 节点和子 Agent 分别按次开启。
- DSH 全局 `ctx.tools` 注册表中的工具**当前默认关闭（`default-closed`）**：未显式配置 `allow` 时不暴露任何 DSH 工具——t12 于 `b196` 真机默认探针确认 `/tools`、runtime 与模型请求默认零 `dsh_*`（`items:[]`、`mode: default-closed`、`allow:null`）；t39（`4876fbd`）起取消对自报 `host:'independent'` 的未知/第三方工具的默认信任，只有显式 `allow` 可授权（`deny` 优先、`enabled:false`/unload/abort 语义不变）。只存在于 DSH Agent 对象上的工具没有所需上下文。历史策略（名称正则、后为 independent 元数据+共享/状态族黑名单）均为旧口径，不再代表当前默认。真实 DSH each-ask 在 iCode agentless 桥为 `APPROVAL_UNAVAILABLE` fail closed、不执行 body，`/tools` 面板、bridge status、Host logger 与 bridge trace `agentless-ask` 可见；allowed-once 仅作 DSH 自有 Agent 路径正向证据，不要求 iCode 无 Agent 时伪造批准。t12 独立重跑真实 host 探针覆盖批准一次/拒绝 Host0、guard/hook、真实附件/offload 回传；超时以受控短超时（DSH Agent + fixture 250ms / iCode 1s）与取消验证，生产 300s 未端到端等满、DSH 生产审批 UI 无内建超时须如实保留。安全模式 `DSH_ICODE_SAFE_MODE=1` 强制关闭工具桥并保留可读诊断与终端拒绝：t12 发现诊断被清空/误归因（F-05），t42 已修复并自测真实安全模式探针 exit0，仍待 t43 独立复验。未知第三方工具经显式 `allow` 授权的风险仍属合同边界，不把工具共享写成全部已验证。
- 工具名称、描述、参数结构和模型可见的结果会送到选中的 iCode 模型。插件在 DSH 宿主内运行。涉及文件路径时应核对工作区并优先使用绝对路径。iCode 文件沙箱不约束 DSH 插件或手动终端。

可以用 DSH 注册原名配置整个服务的允许和排除列表。将下面内容另存为 `tools.yml`，运行 `npm start -- --patch .\tools.yml`。

```yaml
- id: dsh-icode
  config:
    tools:
      enabled: true
      allow: [my_lookup, my_build]
      deny: [my_build]
```

省略 `allow` 时执行当前默认 `default-closed`：不暴露任何 DSH 工具；显式提供 `allow` 时以该列表为准（可授权 DSH 工具，含共享/状态/第三方），`deny` 始终优先。`allow: []` 或 `enabled: false` 关闭桥接。

## 可选的常驻安装

若希望普通的 DSH Web 启动也加载插件，执行 `npm run install:web` 并重启服务。DSH 会将当前目录作为本地插件加入 `DSH_HOME` 下的 web profile。安装后请保留该目录和依赖。如需撤销，执行 `npm run remove:web` 并重启。这个操作保留 iCode 会话。

## 自测

```powershell
npm test
npm run test:tui
npm run test:web
npm run test:browser
npm run test:desktop
npm run test:browser -- layout entries side reports editor support
```

`npm test` 检查前端脚本并运行后端和工具测试。`test:tui` 启动本机原版 iCode 的无窗口终端界面，核对一级入口。`test:web` 运行一次 Chrome 主流程，`test:browser` 串行运行全部浏览器场景，也可传入测试组名称。浏览器测试需要 Playwright、Chromium 或 Chrome、Git、可用的 DSH 和 iCode。可以通过 `PLAYWRIGHT_MODULE`、`CHROME_PATH`、`ICODE_CLI` 指定路径。测试使用隔离的临时目录和只监听本机的回环模型。

`npm run test:desktop` 使用 Playwright 启动真实 Windows Desktop，单独创建临时用户数据和插件配置。需要已安装的客户端或独立的官方应用目录，可用 `DSH_DESKTOP_EXE` 指定。测试经过桌面端的目录选择接口，在系统文件夹对话框处提供测试目录。详见[验收记录](docs/ACCEPTANCE.md)。

**当前验证状态（2027-01-01，t44 刷新；产品/测试代码 t42 `632da51`，其后 `1df096b` 仅 t46 文档；详见 [t12 最终验证](docs/compat/VERIFICATION-FINAL.md)、[t42 修复记录](docs/compat/WAVE2-DSH.md) 与 [t46 F-04 裁决](docs/compat/ROUND5-DECISIONS.md)）**：**t12 对 Wave 2 最终提交 `b196abc` 的独立最终判定为 FAIL**——本地官方 Node 24.22.3 与 26.13.1 的 `node scripts/ci/verify.mjs --suite full --require-supported-node` 均 13/13 PASS（`npm test` **104/104**、真实 TUI、真实 Chrome + bundled DSH Web **23/23**、真实 Windows Desktop 0.4.0-rc.2 全场景与 PTY），但真实 `/man workflow`、`/man help` 正文为空（F-01，P1；旧断言对换行假绿）、安全模式诊断被清空/误归因（F-05，P2）、最终 b196 托管 native skipped（F-02，P0 证据缺口），并有 F-03（P1 OPS-02/08 证据不足）、F-04（英文 UI 未实现、文档/计数过期）、F-06（非 localStorage 隔离未实现）、F-07（证据缺口）；全矩阵逐项判定 **135 pass / 7 fail / 12 blocked（154）**，`BASE-09` 未到，**不得称“全部已验证/完美兼容/已发布/所有 P0 pass”**。**t42 修复进展（自测，待 t43 独立复验）**：修复 F-01（空正文生成可读本地化 fallback；`tests/activity.test.js` 改为非空白强断言，真实 iCode 10/10；QA `FINAL-W2-Manual` 1/1 pass）、修复 F-05（安全模式诊断保留/正确归因；真实 safe-mode 探针 exit0），并补 F-03/F-06 真实探针与实现（旧已 link 目录升级/移除残留清理；两独立 OS backend 进程 inUse/释放与 view 锁串行——last-writer-wins 覆盖丢失为受控限制，未替代真实 Desktop+Web 双 GUI Host；sessionStorage/IndexedDB/cookie 前缀命名空间与 SW 注册禁用、真实跨写及 `tests/web.js` standard exit0，属同源功能隔离、不是安全沙箱）。t42 clean 快照 offline **passed8 / failed0 / warnings1（仅 Node24.12 诊断 WARN）**：static-js **98**、static-python **40**、package **265 ZIP / 264 tgz** 两次摘要一致、tests-core **17/17**、tests-ci **9/9**；官方 Node24.22.3 `wave1 --require-supported-node` **passed15 / failed0 / warnings0**（`wave2-final-regression` 10/10、真实 safe-mode 探针 exit0）；定向真实测试 activity 10/10、tools 9/9、transport 18/18。**t42 未重跑完整 full、完整 23 组浏览器、真实 Desktop E2E、Node26 full 或托管 CI；t12 的 F-01/F-05 是否最终关闭、F-03/F-06 是否判过均待 t43 独立复验，本次文档不写成最终通过。** 当前 `npm test` 静态测试定义为 **106 项**（19 个 `tests/*.test.js`：`tests/tools.test.js` 8→9、`tests/wave2-dsh.test.js` 10→11 各 +1，activity 仍 10 项但强化断言；t12 在 `b196` 实测 104/104；t42 后完整 106 项 `npm test` 待 t43，不得把 104 写成 t42 实测或把 106 写成已通过）。**托管 native 与发布门禁**：最终托管 native 成功结果只有历史 Round 5 `0c3c8cc` 的 workflow_dispatch run **53028922738**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>）；它早于 Wave 2/t42，不能重标为 `a550`/`b196`/`632da51` 证据。`a5506a4`（run 53051076325）、`b196abc`（push run 53053022968，四离线 job success，native job 164279685514 skipped）与 t42 `632da51` 均无 hosted native 成功结果（push 工作流 native 设计为 manual/skipped）；**t45 最终 hosted native 尚待运行**，`BASE-03/04/09` 未闭合，`t43` 最终复验与发布准备未完成。**英文 UI 仍开放**：仅 en 元数据（标题/描述）英文，`meta.detail=docs/DETAIL.md`、插件自有面板/错误/帮助及后端原生消息仍为中文/zh-Hans 回退；t42 未实现全 UI，t46 已裁决完整英文 UI 可达且必须实现，回退只作诚实临时残余、未验收，由 `RM-F04-I18N-01`（t49 前端/DSH locale、t50 后端，队列中待完成）实施并独立复验，未完成前不得称英文 UI 已完成/已支持/已通过。其他透明残余：F-07 的 OS 弹窗/TUI 交接实机、真实 Config 配置页、浅/深×字号×宽度完整视觉矩阵、真实 hooks/skills 对照、双窗口恢复/草稿/sessionStorage 迁移探针仍开放；DSH-OPS-08 真实 Desktop+Web 双 GUI Host 未测；生产 300s 审批超时未端到端等满、agentless each-ask fail-closed、Electron 冻结父桥/VM 边界等按合同与 ROUND4 裁决保留。**旧 Round 5（`0c3c8cc`/HEAD `24f8e41`）的 PASS 仅覆盖当时 Wave 1；旧 Round 3/Round 4 的旧 FAIL 或 79 项等口径仅见各自历史报告，均不再代表当前状态。**

本插件面向本机 Desktop 和 Web 所有者窗口。DSH 账号、自动化、电脑操作等继续在原标签使用。使用了两套程序的内部接口，升级后建议重新跑测试。
