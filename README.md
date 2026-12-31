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

当前合同基线为 Windows x64、DSH Desktop/Web **0.4.0-rc.2**、iCode（iCode-TUI）**0.43.0**，Node 需满足 `^24.22.3 || >=26.13.1`。**Round 5 已在产品/测试代码 `0c3c8cc` 上通过 Wave 1 门禁**：官方 Node 24.22.3 与 Node 26.13.1 双版本完整 `full --require-supported-node` 均 13/13 PASS，`npm test` 82/82、真实 Web 23/23、真实 Windows Desktop 全场景、TUI 与 PTY 通过；托管 windows-latest native run `53028922738`（head `0c3c8cc`）success，托管 offline 四 job 与最终 push run 亦 success。详见下文「自测」的当前验证状态与 [Round 5 报告](docs/compat/VERIFICATION-WAVE1-ROUND5.md)。**该 PASS 只覆盖 Wave 1 适用范围**（适用 P0 25/25、Wave1 必达 P1 56/56），不包含最终发布门禁 `BASE-09`，也不含 Wave 2 的 8 个 P1 与剩余 P2/中低项；t9 审查为 needs_revision 后，t39 `4876fbd` 已补 W1-R-01..13 与回归，但 t39 未重跑完整 full/Desktop/Node26/托管 CI，最终 HEAD 以 t40/t12 复核为准，**尚不能称“全部已验证/完美兼容/已发布”**。旧版 iCode 0.42.0、DSH 0.3.0-rc.1/0.4.0-rc.1 属历史或未来前向兼容边界，不是当前支持范围。桌面版内置 Node 24.22.3。iCode 没有可用模型时，点左下角「更多」→「iCode 设置」→「新建模型」。两边各自读取原有模型配置。未找到 iCode 时 DSH 仍可使用。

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

在 iCode 标签点左下角「更多」→「DSH 工具」，查看工具并调整本会话的共享范围。模型看到的工具名带 `dsh_` 前缀。**当前默认策略为 `default-closed`：未在 DSH 配置中显式 `allow` 时，默认不暴露任何 DSH 工具；** 清单取决于 DSH 启用的插件与显式 `allow`。截图中的 `test_echo` 只用于测试。

![iCode 会话的 DSH 工具初始范围](docs/tools.png)

- `/tools` 可按会话勾选主会话和子 Agent 的工具。主会话范围保存在本机，子 Agent 默认关闭，释放会话或重启后需重新选择。工作流的 Agent 节点和子 Agent 分别按次开启。
- DSH 全局 `ctx.tools` 注册表中的工具**当前默认关闭（`default-closed`）**：未显式配置 `allow` 时不暴露任何 DSH 工具——Round 5 真机默认探针在 `0c3c8cc` 上确认 `/tools`、runtime 与模型请求默认零 `dsh_*`；t39（`4876fbd`）进一步取消对自报 `host:'independent'` 的未知/第三方工具的默认信任，只有显式 `allow` 可授权（`deny` 优先、`enabled:false`/unload/abort 语义不变）。只存在于 DSH Agent 对象上的工具没有所需上下文。历史策略（名称正则、后为 independent 元数据+共享/状态族黑名单）均为旧口径，不再代表当前默认。真实 DSH each-ask 在 iCode agentless 桥为 `APPROVAL_UNAVAILABLE` fail closed、不执行 body，`/tools` 面板、bridge status、Host logger 与 bridge trace `agentless-ask` 可见；allowed-once 仅作 DSH 自有 Agent 路径正向证据，不要求 iCode 无 Agent 时伪造批准。真实审批/guard/hook、真实附件/offload 回传已有 Round 5 探针证据；超时以受控短超时（DSH Agent + fixture 250ms / iCode 1s）与取消验证，生产 300s 未端到端等满、DSH 生产审批 UI 无内建超时须如实保留。未知第三方工具经显式 `allow` 授权的风险仍属合同边界，不把工具共享写成全部已验证。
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

**当前验证状态（2027-01-01，Round 5，产品/测试代码 `0c3c8cc`，HEAD `24f8e41`；详见 [Round 5 报告](docs/compat/VERIFICATION-WAVE1-ROUND5.md)）**：官方 Node 24.22.3 与 Node 26.13.1 的 `node scripts/ci/verify.mjs --suite full --require-supported-node` 均 **13/13 PASS、0 FAIL、0 SKIP**，其中 `npm test` **82/82**、`test:tui` PASS、`test:browser` 真实 Chrome + bundled DSH Web **23/23**、`test:desktop` 真实 Windows Desktop 0.4.0-rc.2 全场景与 PTY 通过；离线 9 项双 Node 全 PASS、两次打包摘要一致。GitHub 托管 windows-latest native run **53028922738**（head `0c3c8cc`，<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53028922738>）**success**，native job 全步骤 PASS，托管 offline 四 job 与最终 push run 亦 success。**Wave 1 门禁 PASS**：Wave 1 适用 P0 25/25（不含最终发布门禁 `BASE-09`）、Wave 1 必达 P1 56/56；全部 26 个 P0 为 25 pass / 0 fail / 1 blocked（仅 `BASE-09` 最终发布门禁，尚未到），Wave 2 的 8 个 P1（`BASE-07`、`IC-CAP-18/24`、`IC-EXT-11`、`IC-ARCH-02`、`DSH-OPS-02/03/08`）与剩余 P2/中低项待后续。**t9 审查（`d2d4791`）为 needs_revision**；t39 `4876fbd` 已补 W1-R-01..13（其中 W1-R-03 由本轮用户文档更新关闭）并新增回归测试；t39 自测受支持 Node offline 9/9、wave1 14 项及真实探针 exit0，但**未重跑完整 full/Desktop/Node26/托管 CI**。当前 HEAD `4876fbd` 的 `npm test` 测试定义静态计数为 **85 项**（t39 在 `tests/refinements.test.js` 增 1、`tests/review-fixes.test.js` 增 2；Round 5 在 `0c3c8cc` 实测 82/82），**最终 HEAD 的计数、完整复验、最终独立审查与发布门禁（t40/t12/t13/t14/t15）尚未完成，最终计数以 t40/t12 为准**。因此当前不得称“全部已验证/完美兼容/已发布/所有 P0 pass”；旧版“未来前向兼容原则”不是当前支持；生产 300s 超时未端到端等满、agentless each-ask fail-closed、Electron 冻结父桥与 VM 边界等透明残余继续按合同与 ROUND4 裁决保留。Round 3/Round 4 的旧 FAIL 口径仅见各自历史报告，不再代表当前状态。

本插件面向本机 Desktop 和 Web 所有者窗口。DSH 账号、自动化、电脑操作等继续在原标签使用。使用了两套程序的内部接口，升级后建议重新跑测试。
