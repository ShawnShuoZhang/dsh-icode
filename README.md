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

当前合同基线为 Windows x64、DSH Desktop/Web **0.4.0-rc.2**、iCode（iCode-TUI）**0.43.0**，Node 需满足 `^24.22.3 || >=26.13.1`。**最终产品/测试代码内容为 t61 `e4d00f24`**（父 t60 文档 `dc649219`；祖先 t58 `9c2d211`、t55 文档 `06b3b71`、t54 `c2da919`、t56 `b16ccd2`、t52 `3a86ec3`、t50 `83d0ec8`、t49 `9d7e13e` 等）。**t62 最终 hosted native 已全绿**：repo/run head=`4479ba52`（t59 失败证据 docs-only；父/代码内容 `e4d00f24`），真实手派 workflow_dispatch run **53091293554**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>）completed/success，5 job 全 success；t62 证据文档 `38ba9e7` 与本次 t51 用户文档均为 **docs-only**，代码内容仍是 `e4d00f24`。t62 实测：offline **4/4** job 全 success，每份 **passed9/failed0/warnings0/skipped0**（static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**）；native `verify full` **passed 13 / failed 0 / warnings 0 / skipped0**：`npm test` **114/114**（tests114/pass114/fail0/skipped0）、真实 TUI PASS（TUI reference complete）、真实 Chrome/bundled DSH Web **Browser suites passed 23/23** 全 PASS（含 t59 失败的 missing-icode、extended 均转绿）、真实 Windows Desktop 全场景 PASS（含 PTY；entry-desktop 90128ms）；托管实际版本齐全（Node24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0、DSH CLI/Desktop0.4.0-rc.2 等），verify warnings0/failed0/skipped0；GitHub 平台 Node20 deprecation/punycode 提示非 verify warning。**t62 按 NATIVE 记录关闭 BASE-03/BASE-04 的最终 hosted native 证据缺口**，但**不替代 t43 独立最终验证**（双 Node full、全部真机探针、最终 HEAD 绑定）、t13 最终独立审查、t14 整合追溯/就绪、t15 发布准备；**BASE-09 未闭合；不得称全部已验证/全部 verified/完美兼容/已发布/可发布/所有 P0 pass/已建 tag 或 Release**。**完整英文 UI（t46 M1–M5）已由 t49/t50/t52/t54 实现并有已记录真机证据**：英文元数据/真实英文详情 `docs/DETAIL.en.md`、DSH 官方 Locale 的 1744 个 zh/en 字典键、后端原生消息/手册/指南/错误本地化（t46 裁决见 [ROUND5-DECISIONS.md](docs/compat/ROUND5-DECISIONS.md)）；t54 `c2da919` 真实 Web 23/23、Desktop 13组、两 i18n 探针、offline 339 ZIP/338 tgz、npm 114/114 仍为已记录自测、t43 待独立复验；边界保留英文详情浓缩改写版、显式热切换 1600ms 去抖后仅重建隔离 iframe 刷新模块常量（外层 DSH React 不重载）、Desktop outer/inner 启动瞬时 official 可短暂不同、旧文档历史诊断不原地重翻而新文档按收敛语言生成；不自行改矩阵 status。t47/t48 真实双 GUI/草稿/OS 与真实配置页/双端视觉矩阵/hooks-skills 双向证据已有，待独立复验；存储隔离为同源功能边界**非安全沙箱**。**历史失败与修复链（均保留）**：t59 run **53088447404**（head `9c2d211`）历史 failure——offline 4/4、TUI/Desktop PASS，但 `verify full` passed11/failed2：npm **113/114** 唯一失败 `wave2_edges.py:143 retry_calls`（t58 mock 第二次仍依赖宿主 native，hosted 8.3/ACL 下继续 OSError 走回退，actual3 vs expected2；测试假设非产品 retry 缺陷）；Browser **21/23** 失败 `missing-icode`（goto 18s 超时）与 `extended`（fork 精确中文消息 18s 等待超时；测试等待假设，无产品根因证据）；t58 已使 i18n 默认断言与 line98 恢复写盘在 hosted 生效。**t61 `e4d00f24`** 修复：retry mock 第二次确定性 `Path.write_text(payload)` 成功不依赖宿主 native（calls==2/无 fallback/磁盘 `{}`/备份原字节/无 lock 等断言保留）；`tests/web.js` 仅 `page.goto` 显式 60000ms 预算（默认 18s 与全部断言/抛错保留）；`tests/web-extended.js` 仅 fork 精确中文「已创建 iCode 分支」`waitFor` 60000ms（不删、不切语言、不放宽）；t61 本地 wave2_edges exit0、i18n+refinements 16/16、offline strict passed9、真实 Web missing-icode/extended 2/2 exit0，t62 hosted 直接验证转绿。t55 run **53084461492**（head `c2da919`）历史 failure 仅 npm **112/114** 两失败（i18n 默认 locale 硬期望 + wave2_edges line98 view 恢复磁盘未写），由 **t58 `9c2d211`** 修复（根因 Windows 8.3 短路径下原生 `_windows_secure_open` 对长 final_path 与短 abspath 比较失败，在 replace 前抛 `SecureFileError`（OSError 子类，errno/winerror=None）；旧 `_recover_view` 的 `except OSError: pass` 吞掉却称已重置）：默认断言按真实 native `normalize_locale('system')` 动态 actual + simulate en/zh/不可用（产品默认未改）；view 恢复 native owner-only 3次重试、仅 UI view 同目录 mkstemp+fsync+`replace_with_retry` 原子回退、最终失败抛 `ViewWriteError(EIO)` 永不静默、备份/写失败明示未重置、成功保留旧严格文案+回退标记、英文诊断无 CJK；t62 hosted 直接验证通过。更早 t45 run **53072737720**（`9d7e13e`）failure、t53 run **53075810175** cancelled 作废、Round5 `0c3c8cc` run **53028922738** success 均仅历史，保留不删改、不外推。**测试隔离事故披露**：t49 开发调试首版探针 `{...fx.env, ...process.env}` 误叠 ambient 启动真实 `%USERPROFILE%\.dsh`、读取真实元数据并新建 `I18N-WARM-EN-49`、一次真实请求 HTTP 402 Insufficient Balance（无成功用量）；发现后最终探针仅 `fx.env`，t49 最终及 t52/t54/t58/t61 本地证据来自隔离 fixture、t62 为 GitHub 托管一次性 runner 证据，wet/真实 profile 数据从未作验证证据；已备份并最小清理、复核（复扫）0命中；详见 [TEST-ISOLATION-INCIDENT.md](docs/compat/TEST-ISOLATION-INCIDENT.md)。**关键残余/合同边界**：真实已登录账号、第三方远程 MCP/真实第三方插件、付费 RSI 优化/真实外部模型等未实测（合同外部服务边界）；生产 300s 审批超时未端到端等满（仅受控短超时/取消与 fail-closed 验证，DSH 生产审批 UI 无内建超时）；Electron 冻结父桥/VM 降级、agentless each-ask fail-closed、i18n 热切换重建/英文详情浓缩等按合同与 owner 报告保留；不把这些写成全部实测/全部 verified。旧 t60/t57 中间状态与计数、t54 真机/npm 114 历史自测、t59/t55/t45 失败、t53 cancelled、t12/t42/Round5 旧计数仅历史时点，不代替当前结论。旧版 iCode 0.42.0、DSH 0.3.0-rc.1/0.4.0-rc.1 属历史或未来前向兼容边界，不是当前支持范围。桌面版内置 Node 24.22.3。iCode 没有可用模型时，点左下角「更多」→「iCode 设置」→「新建模型」。两边各自读取原有模型配置。未找到 iCode 时 DSH 仍可使用。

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

**当前验证状态（2027-01-01，t51 最终刷新；最终产品/测试代码内容 t61 `e4d00f24`；t62 证据 docs `38ba9e7`；详见 [NATIVE-CI-EVIDENCE](docs/compat/NATIVE-CI-EVIDENCE.md) §0/§14、[CI 文档](docs/compat/CI.md) §0.2、[t54 i18n 报告](docs/compat/WAVE2-I18N-FRONTEND.md) §8/§9、[t50 后端报告](docs/compat/WAVE2-I18N-BACKEND.md) §7、[t58/t61 修复记录](docs/compat/WAVE2-ICODE.md) §6/§7、[t46 F-04 裁决](docs/compat/ROUND5-DECISIONS.md)、[事故披露](docs/compat/TEST-ISOLATION-INCIDENT.md)）**：**最终 HEAD/代码绑定**：repo HEAD `38ba9e7`（t62 证据 docs）→父 `4479ba52`（t59 失败证据 docs-only，即 hosted run head）→父 `e4d00f24`（t61 code/tests 修复，代码内容）；`git diff e4d00f24..4479ba52` 仅 NATIVE/CI 两文档；t62 与 t51 文档均 docs-only。**t62 最终 GitHub hosted 原生全绿**：手派 workflow_dispatch run **53091293554**（<https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/53091293554>）completed/success，5 job 全 success；run.head_sha=`4479ba52`（含 t59 docs；代码=e4d00f24），未复用 t59/旧 run。offline **4/4**：每份 `passed9 failed0 warnings0 skipped0`（static-js **116**、static-python **43**、**340 ZIP / 339 tgz** 可重现、tests-core **17/17**、tests-ci **9/9**）；native verify full **passed 13 / failed 0 / warnings 0 / skipped0**：`npm test` **114/114 exit0**（tests114/pass114/fail0/skipped0）、`entry-tui` PASS（TUI reference complete）、`entry-browser` PASS（Browser suites **23/23** 全 PASS、无 Failed）、`entry-desktop` PASS 90128ms（真实 Windows Desktop 全场景含 PTY exit0）；实际版本 Node24.22.3/npm11.19.1、Python3.14.9、iCode-TUI0.43.0、DSH CLI/Desktop0.4.0-rc.2 等齐全；verify warnings0/fail0/skip0，GitHub 平台 Node20 deprecation/punycode 提示非 verify warning。**t62 按 NATIVE 记录关闭 BASE-03/BASE-04 最终 hosted native 证据缺口；但不替代 t43 独立最终验证（双 Node full、全部真机探针、最终 HEAD 绑定）、t13 最终独立审查、t14 整合追溯/就绪、t15 发布准备；BASE-09 未闭合，不得称全部已验证/全部 verified/完美兼容/已发布/可发布/所有 P0 pass/已建 tag 或 Release。** **历史失败与修复链**：t59 run **53088447404**（head `9c2d211`）failure——offline 4/4、TUI/Desktop PASS，`verify full` passed11/failed2：npm **113/114** fail1 `wave2_edges.py:143 retry_calls`（实际3期望2；t58 mock第二次仍调用宿主 native，hosted 8.3/ACL下继续OSError走回退；测试假设非产品retry缺陷）；Browser **21/23** fail missing-icode（goto 18s超时）与 extended（fork精确中文消息18s等待超时；测试等待假设、无产品根因证据）；t58 已使 i18n 默认断言与 line98 恢复写盘 hosted 通过。**t61 `e4d00f24`** 修复：retry mock 第二次确定性 `Path.write_text(payload)` 成功不依赖宿主 native（`calls==2`、无 fallback、磁盘 `{}`、备份原字节、无 lock 等原断言保留）；`tests/web.js` 仅 `page.goto` 显式 60000ms 预算（默认18s与全部断言/抛错保留）；`tests/web-extended.js` 仅 fork 精确中文「已创建 iCode 分支」waitFor 60000ms（不删、不切语言、不放宽）；仅改测试/fixture/报告，不改 src/backend/产品逻辑；本地 wave2_edges exit0、i18n+refinements 16/16、offline strict passed9、真实 Web missing-icode/extended 2/2 exit0，t62 hosted 直接验证两项转绿且 retry 测试通过。t55 run **53084461492**（head `c2da919`）failure 仅 npm **112/114** 两失败（i18n 默认 locale 硬期望 + wave2_edges line98 view 恢复磁盘未写），**t58 `9c2d211`** 修复 A 默认断言按真实 native `normalize_locale('system')` 动态 actual+simulate en/zh/不可用（产品默认未改）与 B view 恢复 native owner-only 3次重试、仅 UI view 同目录 mkstemp+fsync+`replace_with_retry` 原子回退、最终失败抛 `ViewWriteError(EIO)` 永不静默、备份/写失败明示未重置、成功保留旧严格文案+回退标记、英文诊断无 CJK；t62 hosted 直接通过。更早 t45 run **53072737720**（9d7e13e）failure、t53 run **53075810175** cancelled 作废、Round5 `0c3c8cc` run53028922738 success均仅历史，保留不删改、不能外推。**完整英文 UI（t46 M1–M5）由 t49/t50/t52/t54 实现并有 t54 已记录真机证据**（真实 Web23/23 697.5s、Desktop79.2s 13组、两探针55.5s/55.8s `REAL_GUI_I18N_OK`/`REAL_DESKTOP_I18N_OK`、offline339 ZIP/338tgz py42、npm114/114；t43 待独立复验）；t58/t61 均未改 UI 行为；边界：英文详情浓缩改写版、显式热切换1600ms去抖后仅重建隔离iframe刷新模块常量（外层DSH React不重载）、Desktop outer/inner启动瞬时official可短暂不同、旧文档历史诊断不原地重翻而新文档按收敛语言生成；不自行改矩阵status。t47/t48真机证据已有待独立复验；存储隔离同源功能边界非安全沙箱。**残余/合同边界**：真实已登录账号、第三方远程MCP/真实第三方插件、付费RSI优化/真实外部模型等未实测，属合同外部服务边界；生产300s审批超时未端到端等满（受控短超时/取消与fail-closed验证，DSH生产审批UI无内建超时）；Electron冻结父桥/VM、agentless each-ask fail-closed、i18n热切换重建/详情浓缩等按合同与owner报告保留；t58根因的hosted原始OSError文本因旧代码吞错未入t55/t59日志，由源码+本地真实8.3短路径复现与t62 hosted转绿支持（t61 mock已与宿主native解耦），其他持久OSError仍由回退/明示未重置+原始原因诊断覆盖，不声称未知为零。**事故披露**：t49开发调试首版探针 `{...fx.env, ...process.env}` 误叠ambient启动真实 `%USERPROFILE%\.dsh`、读取元数据并新建 `I18N-WARM-EN-49`/`session-888dfcc1-5fb5-44e0-8ad1-70a667c4ba8c`、一次真实请求 HTTP 402 Insufficient Balance（无成功用量）；发现后最终探针仅 `fx.env`，t49最终及t52/t54/t58/t61本地证据来自隔离fixture、t62为GitHub托管一次性runner证据，wet/真实profile数据从未作验证证据；captain备份 `C:\Users\Shawn\AppData\Local\Temp\t49-incident-backup-huqody6e`、仅移除事故projcache与对应workspace sessionIds条目、保留真实会话session-8d8512...与其它workspaces、t49已删其产生的.local/dsh-icode.yml、复核（复扫）storages/sessions/logs事故ID与标题0命中、未动其它真实会话/凭据/settings；影响仅核查范围不称未知为零。准确原文见 [TEST-ISOLATION-INCIDENT.md](docs/compat/TEST-ISOLATION-INCIDENT.md)，不得称“无任何真实数据访问/全程未触碰真实 profile/所有运行都隔离/零影响”。旧 t60/t57中间计数、t54真机/npm114历史自测、t59/t55/t45失败、t53 cancelled、t12/t42/Round5旧计数仅历史时点，不代替当前；t55/t59/t45失败与t56事故文档保留历史不删不改写为通过。旧Round3/4旧口径仅历史报告。

本插件面向本机 Desktop 和 Web 所有者窗口。DSH 账号、自动化、电脑操作等继续在原标签使用。使用了两套程序的内部接口，升级后建议重新跑测试。
