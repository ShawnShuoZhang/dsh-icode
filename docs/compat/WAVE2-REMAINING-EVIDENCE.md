# Wave 2 残余证据补齐（t48）— 真实配置页、视觉矩阵与 hooks/skills 双向隔离

日期：2027-01-01（Asia/Shanghai）。基线：`HEAD=632da51`（t10/t11/t42/t46 后当前工作树），本轮仅修改 `src/`、`tests/`、`docs/compat/screens/` 与本文。未修改 `backend/`、合同/矩阵/路线/README/CHANGELOG/其他 owner 报告或 `.github`。所有真实探针使用受支持 **Node 24.22.3 + 真实 DSH 0.4.0-rc.2（bundled CLI/真实 Electron Desktop）+ 干净 iCode 0.43.0 venv + 真实 Chrome/Electron**，只写 `%TEMP%/dsh-icode-test-*` 隔离 profile/fixture；不写用户真实 profile。

## 0. 结论（供 t43 独立复验）

| ID | t48 状态 | 关键结果 |
| --- | --- | --- |
| **DSH-INT-09** | **pass 候选（真实修复+真实 UI/行为证据）** | 修复前真实 `cordis_inspect Config.listConfigs {entry:"include:dsh-icode"}` 返回 `status:"unsupported"`（仅 Standard Schema、非 DSH native 图）。修复后 `status:"schema"`, `acceptsMissing:true`, `limitations:[]`, 返回 JSON Schema 2020-12（tools/enabled/allow/deny）。真实 DSH Plugin Manager 已安装 `dsh-icode` → 组件行设置页渲染 `tools.enabled/allow/deny`，合法保存写入隔离 profile patch 并实时改变 iCode `/tools`/policy（allow 2、deny 1）；重复工具名与空项被拒、patch 字节不变、UI 恢复已接受值；`enabled:false`→`true` 可保存。iCode `/tools` 实际显示来源/mode/allow/deny。 |
| **DSH-INT-35** | **pass 候选（真实 Desktop 几何+截图）** | 真实 Windows Desktop：发现并修复 inner iframe 标题栏高度同步竞态（修复前 inner `--dsh-windows-titlebar-height` 为空→通知按 fallback 14px；修复后 inner inline/computed 均为 `40px`）。实测 expanded `--di-caption-start=48px`、native `[data-windows-menu]` rect `x=48..183.6,y=0..40`；collapsed `84px`、menu `x=84..219.6`；restored 回 48；tabs rect `x=141..265,y=95..124` 与 menu 在 2D 上不重叠；fullscreen outer/inner 同步 `data-fullscreen`、menu 0 rect、通知 top=14px；退出全屏恢复 menu x48、通知 top=54px(40+14)。浅/深主题及 critical 状态新截图已保存。 |
| **DSH-INT-36** | **pass 候选（真实双端视觉矩阵+静态 fallback）** | 真实 Web 12 状态、真实 Desktop 12 状态（light/dark × 14/16px × 320/390/1380）全部新截图/DOM；静态扫描 66 处私有 `--dsw/--dsh` `var()` **全部有 fallback**、无 `data-windows-menu` 死依赖、保留 titlebar fallback/light-dark；双端 iframe `scrollWidth==clientWidth` 无横向溢出；可见关键 rect 未裁切；Aside 实际计算字号 14px→16px 随 DSH 内容字号变化。 |
| **DSH-OPS-10** | **pass 候选（主题/字号/对比度/窄屏）** | 双端 Web/Desktop 浅色 active tab 对比度 **6.47**、dark **9.46**；正文对比度 light **18.9**、dark **17.45**（均 ≥4.5）；DSH `--dsh-content-font-size` 14px/16px 实际应用；Web 通知 top=14px；Desktop 通知 top=54px(标题栏 40+14)，全屏 14px。320/390 移动响应式 off-canvas 抽屉 rect 在视口外属隐藏态，实际可见 composer 16..297/16..367、无水平滚动；Desktop 320/390 原生 caption 自动折叠为 84px 且菜单 x84 不裁切。 |
| **DSH-ECO-04** | **pass 候选（真实 Web+Desktop 双向隔离）** | Web 与 Desktop 分别实测：DSH 用户技能 `$DSH_HOME/skills/dsh-only-skill/SKILL.md` 进入 DSH 模型目录并由真实 `skill` 工具读取正文；iCode 全局技能 `config_dir/skills/icode-only-skill/SKILL.md` 由真实 iCode resource API 创建、`resource/list` 与真实 `/skills` UI 仅列 iCode-only skill、无 DSH skill；iCode `/hooks` UI 仅列 iCode-only hook，真实 iCode prompt 触发其 blocking command hook（marker 写入、hookLog 2 条）；DSH fixture 真实 `tools/pre-execute` + `guard` + `tools/execute` + `result` observer 仅在 DSH 原标签 `test_echo` 触发（6 事件、receipt 1），iCode 原生 prompt 不增加其 audit 行；DSH 原标签 prompt 不触发 iCode hook；DSH 模型请求无 iCode skill/hook 内容，iCode 模型请求与共享 `dsh_test_echo` 工具 schema 无 DSH skill/hook 内容。 |

**F-07 中不在本任务范围、仍 blocked 的项**：`IC-ARCH-07`（真实 TUI 交接窗口/系统 openFolder/openTerminal 弹窗实机）、`DSH-OPS-07`（两窗口分别重启恢复/发送前主草稿与 btw 持久化/杀 worker 后浏览器 UI 返回重试）未由 t48 处理，仍是 blocked；本任务不冒充其通过。`DSH-OPS-12` 相关标题栏/死选择器在真实 Desktop 本轮也得到 `40px/54px/48↔84px` 几何支持，所列证据可供 t43 复核（矩阵状态仍由独立审查裁决）。

## 1. 本轮必要产品修复（真实探针发现）

1. **`src/config-schema.js` + `src/vendor/`**：原导出只有 Standard Schema `~standard`，DSH 0.4 `Config.listConfigs` 按 native Schemastery 协议识别（`Symbol.for('schemastery')===true`, `type`, `meta`, `dict`, `toJSON`），所以真实状态为 `unsupported`，DSH 插件设置页空白。现将 DSH 0.4.0-rc.2 随附的 MIT 许可 `@deepseek-ai/schemastery` 3.21.0 与它依赖的 `@deepseek-ai/cosmokit` 1.11.0 ESM lib 原样 vendored 到 `src/vendor/`（各自 LICENSE 同目录；schemastery 仅把 import 改为本地 `./cosmokit.js`），无新增 npm 依赖/锁文件变化；`Config` 是真实 `Schema.object({tools: ...volatile()})`，同时以 own property 保留本项目严格 `~standard.validate`（非空/不重复工具名仍由 Cordis `resolveConfig` 与 `apply` 校验，`vendor` 仍为 `dsh-icode`）。`tools` 标 volatile 以便 DSH 设置表单投影并可热保存。`toJSON`/projector 实测通过。
2. **`src/client.js`**：新增 `ToolsConfigPage` 组件并仅在外层 DSH Client（`!isIcode`）注册 `plugins.row.config` key `dsh-icode#dsh-icode`。它消费 DSH settings/configForm 传入的 `form.state.value.tools` 和 `form.mutate`，用可读中文呈现 enabled/allow/deny、保存/失败消息与当前生效值；合法时把完整 tools 写入真实 profile patch；失败时恢复已接受值到草稿。DSH 原标签与 iframe 内 iCode UI 不受影响。
3. **`src/tools.js` + `src/views.js`**：`DshTools.status()` 增加 `source`（正常 `dsh-icode config.tools`，安全模式 `DSH_ICODE_SAFE_MODE=1`）；iCode `/tools` 面板新增“生效来源 · 源 · 模式 · enabled”与“生效 allow · … · deny · …”（空 allow 明示不授权任何工具；空显式列表提示）。
4. **`src/boot.js`**：真实 Desktop 探针发现 inner iframe boot 早于 outer titlebar CSS 应用时，`--dsh-windows-titlebar-height` 曾为空，`.di-notice` 按 fallback 0+14px 偏移。新增 `syncTitlebar()`：镜像 outer `data-windows-titlebar` 属性与当前计算高度；boot 同步调用、RAF 一次、`icode:show`、`resize` 再同步，空值才移除属性。修复后 Desktop 全部 12 状态 inner=40px、notice top54px；全屏 top14px。
5. **`tests/desktop.js`**：仅为隔离安全补清理宿主环境泄漏的 `DSH_PROFILE_DIR/DSH_INSTALL_DIR/DSH_NODE_EXECUTABLE/DSH_SHELL/DSH_SESSION_ID/DSH_WEB_URL`，防止嵌套在真实 DSH 宿主中的测试把 CLI/安装/切换操作导向用户真实 profile/安装；测试断言未放宽。t48 Desktop 探针同样清理这些环境变量，并仅在隔离 `%TEMP%` DSH_HOME/userData 中安装。

## 2. DSH-INT-09 真实配置链证据

探针：`tests/compat/probe-real-config-ui.mjs`（新增，手动真实证据脚本；不在默认 npm test 中自动启动兑换环境）。隔离 Web profile 由真实 `scripts/start.js --install-web` 创建，fixture patch 放入该隔离 profile 的 `profiles/web/cordis.patch.yml`（不是 command-line `--patch` overlay；实测 overlay 时 DSH settings 会明确拒绝 `settings/rejected: overridden by a home patch or command-line overlay`）。卡片截图：`docs/compat/screens/dsh-int09-plugin-config-before.png` / `...-saved.png` / `...-invalid-restored.png` / `dsh-int09-icode-tools-effective.png`；结构化 DOM/保存值见 `docs/compat/screens/dsh-int09-config-ui.json`。

- **Config.listConfigs（真实 DSH Agent 调 `cordis_inspect`）**：`CONFIG_INSPECT_OK`：`id=include:dsh-icode`, `patchId=dsh-icode`, `name=dsh-icode`, **`status=schema`**, `acceptsMissing=true`, `limitations=[]`, `packageDir=<隔离 profile>/node_modules/dsh-icode`，`schemaKeys=[$schema,$defs,description,default,anyOf]`；JSON Schema 含 `tools`、`enabled`、`allow`、`deny`、`$schema draft/2020-12`、`default:{}`。DSH settings describe 也包含 `ns=dsh-icode` 且 `schema` 为 Schemastery JSON。
- **真实 DSH 插件页**：侧栏插件 → 搜索 dsh-icode → 已安装 “iCode 后端切换” → 组件行 aria “配置 iCode 后端切换” 打开 `[data-plugin-row-detail="dsh-icode#dsh-icode"]`；`[data-dsh-tools-config]` 真实渲染 checkbox + allow/deny textarea + 保存按钮，初值来自 fixture 显式 allow `test_echo/test_media/test_media_offload/test_fail`。
- **合法保存**：allow `test_echo,test_media`、deny `test_media_offload` 保存成功；UI 消息 `已保存到 DSH profile patch；下一次模型请求生效。`；profile patch 的真实 `- id: dsh-icode` 段更新为 `allow:[test_echo,test_media] deny:[test_media_offload]`；随后切 iCode 调真实 `session/tools`：`items=[test_media,test_echo]`、`bridge={enabled:true,mode:explicit-allow,allow:[test_echo,test_media],deny:[test_media_offload],source:"dsh-icode config.tools"}`。真实 `/tools` UI 文本含 `生效来源 · dsh-icode config.tools · 模式 explicit-allow · enabled true`、`生效 allow · test_echo, test_media · deny · test_media_offload`；截图保存。**真实运行时证实 tools.allow+deny 同时生效（deny 排除 offload），且变更无需重启即时进入下一模型请求。**
- **非法值**：真实 UI 输入重复 `test_echo,test_echo` 与空项 `test_echo,,test_media`，两次均显示 `保存失败：配置不合法（工具名必须非空、不重复）或已被其他窗口修改；已恢复上次生效值。`；profile patch 与保存前逐字节一致；UI 当前值恢复 accepted allow/deny，textarea 也恢复 accepted 文本；iCode 策略仍为上一次合法值。类型级非法（如 `tools.allow:"test_echo"`、数字/重复/未知键）由 `tests/wave2-dsh.test.js`/`wave2-final-regression` 的 Config standard + native graph 单测覆盖；真实 Web 配置页输入控件产出数组，不产出标量字符串。
- **enabled 合法切换**：UI uncheck enabled 保存成功，current 显示 `enabled false` 且 patch 含 `enabled:false`；再 check 保存回 `enabled true`，最终 iCode policy enabled true。`dsh-int09-config-ui.json` 保留完整保存/拒绝值。
- 与 t11 Config schema 一致并增强：声明的仍是 tools.enabled/allow/deny（未来可调项边界未扩大）；`~standard.vendor=dsh-icode`、invalid 消息、default-closed 语义保持；新增 native graph 使 DSH 实际投影/表单可用。

## 3. 视觉矩阵证据（DSH-INT-35 / DSH-INT-36 / DSH-OPS-10）

脚本：`tests/compat/probe-real-web-visual.mjs`（真实 Web + Chrome）、`tests/compat/probe-real-desktop-visual.mjs`（真实 Windows Desktop Electron）。所有图为本轮当前代码新拍，不用历史图冒充：`docs/compat/screens/web-*.png`（12 主态 + 2 Aside 字号图）、`desktop-*.png`（12 主态 + 1 Aside + 3 INT35 几何图），共 40 PNG；完整 DOM/rect/颜色/字号与状态见 `docs/compat/screens/web-visual-matrix.json`、`desktop-visual-matrix.json`（各 12 条 states）。

### 3.1 双端共同测量

| 项目 | Web 结果 | Desktop 结果 |
| --- | --- | --- |
| 状态覆盖 | 2 主题×2 字号×3 宽度=12，全部 exit0 | 2×2×3=12，全部 exit0（真实 BrowserWindow content size 320×568/390×844/1380×865） |
| 静态私有 token | 66 处 `--dsw/--dsh` `var()`，0 无 fallback；`data-windows-menu` 在插件 CSS **不存在**；titlebar fallback `,0px`、light-dark 保留 | 同；另真实 DOM 中 native Host `[data-windows-menu]` 存在（见 §3.2） |
| 主题实际生效 | light/dark service 值一致；bodyBg 明显不同；ES 背景/文字计算色驱动截图 | 同；DSH `theme.setTheme` + setFontSize 在真实 Electron iframe 内生效 |
| 对比度 | active tab light **6.47** / dark **9.46**；body light **18.9** / dark **17.45**；全部≥4.5 | 同（6.47/9.46，18.9/17.45） |
| 字号两档 | DSH body `--dsh-content-font-size` =14px/16px；iCode Aside `.di-asides p` 实际 computed **14→16px**（规则 `var(--dsh-content-font-size,14px)`） | 同：14px→16px；DSH body var 与 iCode Aside computed 一致；截图 `*-btw-aside.png` |
| 无水平溢出 | 12/12 `html scrollWidth-clientWidth=0`、body 0 | 12/12 iframe html/body 0；outer native menu rect within viewport |
| 通知偏移 | 所有状态 `.di-notice` top=**14px**（Web 无 Windows titlebar 属性） | 所有状态 iframe `data-windows-titlebar=true`、inline/computed `--dsh-windows-titlebar-height=40px`、notice top=**54px**；全屏 top=**14px** |
| 可见 critical rect | 1380：sidebar/tabs/nav x12..268，footer8..272，composer458..1194；320/390：mobile off-canvas 抽屉 rect x 为负（隐藏态），实际可见 composer 16..297 / 16..367、无裁切；无可见组件越界 | 1380：sidebar/tabs/nav x12..268，footer8..272，composer458..1194；320/390：native responsive 折叠 captionStart84/menu x84，DSH rail/iCode小条 x0..30，composer16..297/16..367，无裁切 |

Web 320/390 的 tabs/nav/footer rect 为负是真实 DSH 移动布局把侧栏 off-canvas 隐藏（截图只显示移动 composer/顶栏），不是横向溢出；探针只对可见关键 rect 断言在视口内，并对 html/body scrollWidth 全量断言。Desktop 320/390 同样真实响应式把 outer caption 折叠成 84px（原生 `data-windows-sidebar-collapsed=true`），1380 展开回 48px。

### 3.2 DSH-INT-35 真实 Desktop 几何（`DESKTOP_INT35_GEOMETRY_OK`）

真实 `desktop.js` 探针直接读 native DOM `[data-windows-menu]`（Tag DIV,w135.6,h40）与 outer/iframe 属性：

| 状态 | `--di-caption-start` | sidebarCollapsed | native menu rect | outer/iframe titlebar | fullscreen outer/iframe | notice top |
| --- | --- | --- | --- | --- | --- | --- |
| expanded | **48px** | false | x=**48**, y=0, right=183.6, bottom=40 | 40px / inner **40px** | false/false | **54px** |
| collapsed | **84px** | true (`data-windows-sidebar-collapsed`) | x=**84**, y=0, right=219.6, bottom=40 | 40px / 40px | false/false | **54px** |
| restored | **48px** | false | x=**48**, y=0, right=183.6, bottom=40 | 40px / 40px | false/false | **54px** |
| fullscreen | 48px | false | rect 0×0（native 全屏隐藏） | 40px / 40px | **true/true** | **14px** |
| after fullscreen | 48px | false | x=**48**, y=0, right=183.6, bottom=40 | 40px / 40px | false/false | **54px** |

- 2D 重叠检查：iCode DSH-side tabs rect `x141..265,y95..124`；menu `y0..40` / `x48..183.6`（或 collapsed x84..219.6），y 区间不相交→**无重叠**；menu 始终完整在 viewport。
- `html[data-di-desktop-active]` 在 iCode 选中时为 true；`outer data-windows-titlebar=true`；iframe `html` 同步 titlebar/fullscreen 属性。修复前 inner titlebar inline 为空使 notice 走 fallback；本轮 boot syncTitlebar 修复后上表全绿。
- 截图：`docs/compat/screens/desktop-int35-expanded.png`、`...-collapsed.png`、`...-fullscreen.png`；浅/深 12 状态见 `desktop-light/dark-{14,16}-{320,390,1380}.png`。

## 4. DSH-ECO-04 真实 Web / Desktop 双向资源隔离

脚本：`tests/compat/probe-real-eco-web.mjs` 与 `probe-real-eco-desktop.mjs`，共享真实场景 `tests/compat/eco-isolation-core.js`。结构化输出：`docs/compat/screens/eco-web-isolation.json`、`eco-desktop-isolation.json`（两平台均 `ECO_ISOLATION_OK` exit0）；截图 `eco-{web,desktop}-{dsh-original,icode-skills,icode-hooks}.png` 共 6 张。

隔离资源（均在当前 `%TEMP%/dsh-icode-test-*` fixture）：
- DSH 技能：`<fx.env.DSH_HOME>/skills/dsh-only-skill/SKILL.md`（frontmatter name `dsh-only-skill`, description `DSH-only skill marker T48_DSH_SKILL_9f3a`, body `T48_DSH_ONLY_SKILL_BODY_ECO04`）。
- iCode 技能：经真实 iCode `resource/save(kind=skills,scope=global)` 写入 `<fx.config>/skills/icode-only-skill/SKILL.md`（description `iCode-only skill marker T48_ICODE_SKILL_c41e`, body `T48_ICODE_ONLY_SKILL_BODY_ECO04`）；`resource/list` 返回 `skillList=["icode-only-skill"]`（无 dsh-only-skill）。
- iCode Hook：经真实 `resource/save(kind=hooks,scope=global)` 写 `<fx.config>/hooks/hooks.yaml`：`t48-icode-hook`, event `user_prompt_submit`, enabled true, command `[process.execPath, <temp>/t48-icode-hook-script.cjs]`, blocking timeout10s。脚本只写自有 marker 文件，无 result 决策=allow（不拦截模型）。
- DSH hooks/规则等价资源：实测 DSH 0.4.0-rc.2 随附 `@deepseek-ai` 包没有面向用户的独立 Hooks 管理子系统/可枚举 hooks 文件目录（包名/源码文件名扫描无 hook 模块），因此按合同“用实际支持技能/钩子/规则做等价”，使用真实 DSH Host 工具策略链：fixture `tests/fixtures/echo/index.js` 在隔离 profile `insert` 为 DSH 插件，启用 env `DSH_ICODE_POLICY_AUDIT` 后由真实 DSH Host 调用 `tools/pre-execute`、`ctx.tools.guard`、`tools/execute` wrapper、`tools/result` observers。该资源只作为 DSH 工具策略，不进入 iCode hooks/skills。此 DSH 无用户 hooks UI 的事实如实作为边界披露，不把 fixture policy 冒充 DSH 用户 hook 文件。

双向断言（Web 与 Desktop 独立均为 true）：
1. **DSH 技能只在 DSH 生效**：DSH 原标签真实模型请求消息包含 `dsh-only-skill` 与 description（skill catalog），真实 `skill` 工具调用返回结果包含 `T48_DSH_ONLY_SKILL_BODY_ECO04`；同名/body/description 不出现在 iCode `resource/list`，不出现在真实 `/skills` UI 文本，不出现在任何 iCode 模型请求或共享 DSH 工具 schema。
2. **iCode 技能只在 iCode 生效**：真实 `/skills` UI 列 `/icode-only-skill` 与 iCode description/路径，且不含 `dsh-only-skill`；iCode composer 执行 `/icode-only-skill ...` 后 iCode 模型请求含 `[Skill Reference]` + `icode-only-skill`；DSH 原标签在 iCode 技能已存在后发起的模型请求（catalog 与工具结果）均不含 `icode-only-skill`/iCode description/body。
3. **iCode hook 只在 iCode 触发**：在 iCode 提示前 DSH 两轮真实交互未创建 iCode hook marker；iCode 真实 prompt 后 marker 出现、真实 `session/hookLog` 记录 2 条（native iCode hook 路径），真实 `/hooks` UI 列 `t48-icode-hook`（command · 已启用）及 hook 文件路径。
4. **DSH hook/规则只对 DSH 工具触发**：DSH 原标签 fixture action 调 `test_echo(ECO04-DSH-HOOK)` 产生 receipt `DSH-ECO04-DSH-HOOK-*`；audit JSONL 对 text=ECO04-DSH-HOOK 记录 `pre-execute,guard,execute-wrapper-before,body,execute-wrapper-after,result` 六事件各一次、body name=test_echo；iCode 原生 prompt（含 skill 调用与普通 prompt）前后 DSH audit 行数完全相同、不含 iCode prompt 文本/`t48-icode-hook`，证明 iCode 原生工具/hooks 不经过 DSH hooks/guard 策略。
5. **共享工具不传技能/hook**：iCode 模型请求中的 `tools` 仅真实 fixture allow 的 `dsh_test_echo` 等工具 schema（函数名/description/parameters），序列化不含 DSH-only/iCode-only skill marker 或 iCode hook 脚本/id；DSH 模型请求不含 iCode skill/hook 内容。

记录到的路径（web/desktop 各自 temp 根不同）与最终 receipt/hookLog 数见两份 JSON；不把系统临时路径当作持久资源。

## 5. 命令、退出码与证据文件

| 命令（全部当前工作树） | 结果 |
| --- | --- |
| `npm ci --ignore-scripts --no-audit --no-fund`（系统 npm 11.6.2/Node24.12 诊断） | **exit0**，added 1 package |
| `node scripts/ci/verify.mjs --suite offline`（系统 Node24.12，仅诊断） | **exit0，passed 8 failed0 warnings1(node-policy) skipped0**；static-js **113**（含 vendor 2+新探针）、static-python40、package **329 ZIP/328 tgz** 两次摘要一致、tests-core17、tests-ci9 |
| 受支持 Node24.22.3 + 干净 iCode0.43 venv：`node scripts/ci/verify.mjs --suite wave1 --require-supported-node` | **exit0，passed15 failed0 warnings0**；guards13/platform8/真实 iCode native5/evidence10/transport-faults18/wave2-final-regression10 全部通过；offline9 PASS |
| 受支持 Node：`node tests/compat/probe-real-config-ui.mjs`（真实 Web/Chrome/DSH/iCode） | **exit0** `CONFIG_INSPECT_OK`/`CONFIG_VALID_SAVE_OK`/`CONFIG_INVALID_REJECT_OK`/`CONFIG_ENABLED_TOGGLE_OK`/`REAL_CONFIG_UI_OK` |
| 受支持 Node：`node tests/compat/probe-real-web-visual.mjs` | **exit0** 12×`WEB_VISUAL_STATE_OK` + `WEB_ASIDE_FONT_FOLLOW_OK` + `REAL_WEB_VISUAL_OK` |
| 受支持 Node + 真实 Windows Desktop（`PLAYWRIGHT_MODULE`、`DSH_DESKTOP_EXE=D:/Users/Shawn/AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe`）：`node tests/compat/probe-real-desktop-visual.mjs` | **exit0** 12×`DESKTOP_VISUAL_STATE_OK` + `DESKTOP_INT35_GEOMETRY_OK` + `REAL_DESKTOP_VISUAL_OK`；真实 Desktop `0.4.0-rc.2`；探针结束无隔离 Electron 残留 |
| 受支持 Node：`node tests/compat/probe-real-eco-web.mjs` | **exit0** `ECO_ISOLATION_OK platform=web` + `REAL_ECO_WEB_OK` |
| 受支持 Node + 真实 Desktop：`node tests/compat/probe-real-eco-desktop.mjs` | **exit0** `ECO_ISOLATION_OK platform=desktop` + `REAL_ECO_DESKTOP_OK` |
| 受支持 Node 单测：`node --test tests/wave2-dsh.test.js tests/tools.test.js tests/review-fixes.test.js` | **exit0 23/23 pass**（含更新 native Config graph/status.source/boot titlebar sync 断言） |

产物：`docs/compat/screens/` 40 PNG（Web 14、Desktop16、Config4、ECO6）+5 JSON（web/desktop visual matrix、config UI、eco web/desktop），总计约 1.6 MiB（另有 JSON 约 72KB）。所有 PNG 为本轮 probe 新拍；JSON 保存完整 DOM 数值，供 t43 或 CI 复算核对。

## 6. 残余与边界（不宣称超范围通过）

- **DSH 用户 hooks 子系统**：DSH 0.4.0-rc.2 未提供用户可配置 hooks 目录/UI；本报告以真实 DSH Host 工具策略 hooks/guards（fixture policy）作等价实测，并如实披露该产品边界，未伪称 DSH hooks 文件 UI。iCode hooks/skills 是真实原生配置与真实 UI/触发。
- **配置 UI 非法标量类型**：真实表单控件输入 allow/deny 数组，已实测重复/空项拒绝；标量字符串/未知键/非对象由 native+Standard schema 单测及 Cordis resolve 路径约束覆盖，未通过 UI 制造非数组 JSON。
- **视觉对比**：矩阵为基于真实 CSS computed 色值的 WCAG 对比度断言与截图/DOM（active tab/body 主文字 4.5+），未执行像素级视觉 diff 或第三方 axe 审计；off-canvas 移动抽屉按真实隐藏态记录，不当作可见裁切。Desktop 光/深/字号/窄屏截图是真实 Electron 窗口截图。
- **ECO 共享 `.agents/skills` 路径**：本合同条款验证的是各自配置根（DSH `$DSH_HOME/skills` 与 iCode `config_dir/skills`）的隔离；两产品都支持项目 `.agents/skills` 作为各自生态兼容路径，不在本 probe 中混用该共享约定路径，避免将约定共享路径当隔离失败或通过。
- **未在本任务执行**：完整 `verify full`、全 23 组浏览器、桌面全量回归、Node26/托管 CI/用户真实 profile 运行。本任务只运行上述真实专项与 offline/wave1 当前代码回归；最终门禁由 t43/t12 独立复验。
